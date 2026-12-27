"""
System Settings Routes
Superuser management of platform-wide configuration settings.
"""
from datetime import datetime
import base64
import hashlib
import hmac
import json
import time
from typing import Any, Dict, List, Optional
import logging
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy import select

from core.audit import write_audit_log
from core.auth import require_admin, get_current_user
from core.config import SYSTEM_SETTINGS_METADATA, apply_setting_to_runtime, get_settings
from core.database import get_db
from models import SystemSetting, User

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/system-settings", tags=["system-settings"])


def _mask_secret(val: Any) -> str:
    return ""


async def load_system_settings_from_db_session(session) -> None:
    """Load DB overrides into the runtime settings instance."""
    stmt = select(SystemSetting)
    res = await session.execute(stmt)
    records = res.scalars().all()
    records_map = {row.key: row for row in records}

    for row in records:
        if row.key in SYSTEM_SETTINGS_METADATA:
            meta = SYSTEM_SETTINGS_METADATA[row.key]
            if not meta.get("readonly", False):
                apply_setting_to_runtime(row.key, row.value)

    # Auto-generate and persist VAPID keys on startup if missing
    runtime_settings = get_settings()
    pub = getattr(runtime_settings, "vapid_public_key", "")
    priv = getattr(runtime_settings, "vapid_private_key", "")

    if not (pub and pub.strip() and priv and priv.strip()):
        from core.push_notifications import generate_vapid_keypair
        new_pub, new_priv = generate_vapid_keypair()
        for k, v in [("vapid_public_key", new_pub), ("vapid_private_key", new_priv)]:
            if k in records_map:
                records_map[k].value = v
                records_map[k].updated_at = datetime.utcnow()
            else:
                session.add(SystemSetting(key=k, value=v, updated_at=datetime.utcnow()))
            apply_setting_to_runtime(k, v)
        try:
            await session.commit()
            logger.info("[Push] Auto-generated and persisted new VAPID keypair in system settings")
        except Exception as e:
            logger.error("[Push] Failed to persist auto-generated VAPID keypair: %s", e)


@router.get("/public", response_model=Dict[str, Any])
async def get_public_system_settings() -> Dict[str, Any]:
    """Retrieve public non-secret client settings for all authenticated users."""
    settings_obj = get_settings()
    return {
        "history_batch_size": getattr(settings_obj, "history_batch_size", 2000),
        "history_max_api_limit": getattr(settings_obj, "history_max_api_limit", 10000),
        "trip_min_distance_km": getattr(settings_obj, "trip_min_distance_km", 0.1),
        "trip_min_duration_seconds": getattr(settings_obj, "trip_min_duration_seconds", 60),
        "llm_enabled": getattr(settings_obj, "llm_enabled", False),
        "smtp_enabled": getattr(settings_obj, "smtp_enabled", False),
        "voip_enabled": getattr(settings_obj, "voip_enabled", False),
    }


@router.get("", response_model=Dict[str, Any])
async def get_system_settings(
    current_user: User = Depends(require_admin),
) -> Dict[str, Any]:
    """Retrieve all system settings grouped by category (Superuser only)."""
    settings_obj = get_settings()
    db = get_db()

    # Load custom DB overrides to be accurate
    db_values: Dict[str, str] = {}
    try:
        async with db.get_session() as session:
            stmt = select(SystemSetting)
            res = await session.execute(stmt)
            for row in res.scalars().all():
                db_values[row.key] = row.value
    except Exception as e:
        logger.warning("Could not read system_settings table: %s", e)

    from core.i18n import t
    user_lang = getattr(current_user, "language", "en") or "en"
    categories: Dict[str, List[Dict[str, Any]]] = {}

    for key, meta in SYSTEM_SETTINGS_METADATA.items():
        if meta.get("hidden"):
            continue
        cat = meta.get("category", "General")
        cat_label = t(f"backend.systemSettings.categories.{cat}", lang=user_lang, default=cat)
        is_secret = meta.get("secret", False)
        is_readonly = meta.get("readonly", False)

        raw_val = getattr(settings_obj, key, None)
        if raw_val is None and "default" in meta:
            raw_val = meta["default"]

        if is_secret:
            display_val = _mask_secret(raw_val)
        else:
            display_val = raw_val

        item = {
            "key": key,
            "label": t(f"backend.systemSettings.fields.{key}.label", lang=user_lang, default=meta.get("label", key)),
            "type": meta.get("type", "str"),
            "category": cat,
            "category_label": cat_label,
            "description": t(f"backend.systemSettings.fields.{key}.description", lang=user_lang, default=meta.get("description", "")),
            "secret": is_secret,
            "readonly": is_readonly,
            "value": display_val,
            "has_value": bool(raw_val),
            "options": meta.get("options", None),
        }

        if cat not in categories:
            categories[cat] = []
        categories[cat].append(item)

    return {
        "categories": categories,
        "count": sum(len(v) for v in categories.values()),
        "gmail_oauth_connected": bool(getattr(settings_obj, "gmail_oauth_refresh_token", "")),
        "gmail_oauth_email": getattr(settings_obj, "gmail_oauth_email", "") or "",
    }


class SystemSettingsUpdateRequest(BaseModel):
    settings: Dict[str, Any]


@router.put("", response_model=Dict[str, Any])
async def update_system_settings(
    request_body: SystemSettingsUpdateRequest,
    req: Request,
    current_user: User = Depends(require_admin),
) -> Dict[str, Any]:
    """Batch update system settings (Superuser only)."""
    updates = request_body.settings
    settings_obj = get_settings()
    db = get_db()

    updated_keys = []

    async with db.get_session() as session:
        for key, new_val in updates.items():
            if key not in SYSTEM_SETTINGS_METADATA:
                continue

            meta = SYSTEM_SETTINGS_METADATA[key]

            # Ignore read-only settings
            if meta.get("readonly", False):
                continue

            # Ignore empty or masked secrets if unchanged
            if meta.get("secret", False) and (not new_val or new_val == "********"):
                continue

            # Convert boolean & numeric types to standard str for DB storage
            val_type = meta.get("type", "str")
            if val_type == "bool":
                if isinstance(new_val, str):
                    clean_str_val = "true" if new_val.lower() in ("true", "1", "yes", "on") else "false"
                else:
                    clean_str_val = "true" if bool(new_val) else "false"
            else:
                clean_str_val = str(new_val) if new_val is not None else ""

            # Check existing record in DB
            stmt = select(SystemSetting).where(SystemSetting.key == key)
            res = await session.execute(stmt)
            rec = res.scalar_one_or_none()

            if rec:
                rec.value = clean_str_val
                rec.updated_at = datetime.utcnow()
                rec.updated_by = current_user.id
            else:
                rec = SystemSetting(
                    key=key,
                    value=clean_str_val,
                    updated_at=datetime.utcnow(),
                    updated_by=current_user.id,
                )
                session.add(rec)

            # Update runtime singleton
            apply_setting_to_runtime(key, clean_str_val)
            updated_keys.append(key)

        await session.commit()

    if updated_keys:
        await write_audit_log(
            action="update_system_settings",
            actor=current_user,
            target_type="system",
            target_id="system_settings",
            request=req,
            metadata={"updated_keys": updated_keys},
        )

    return {
        "success": True,
        "updated_keys": updated_keys,
        "message": f"Successfully updated {len(updated_keys)} system settings.",
    }


@router.post("/purge-history", response_model=Dict[str, Any])
async def trigger_history_purge(
    days: int = None,
    current_user: User = Depends(require_admin),
) -> Dict[str, Any]:
    """Manually trigger truncation of historical position data older than specified or configured days."""
    from core.retention import purge_old_positions
    settings_obj = get_settings()
    target_days = days if days is not None else settings_obj.history_retention_days

    if target_days <= 0:
        raise HTTPException(status_code=400, detail="Retention days must be greater than 0")

    count = await purge_old_positions(target_days)
    return {
        "success": True,
        "deleted_records": count,
        "message": f"Successfully truncated {count} position records older than {target_days} days.",
    }


@router.post("/downsample-history", response_model=Dict[str, Any])
async def trigger_history_downsample(
    days: Optional[int] = None,
    interval_seconds: Optional[int] = None,
    current_user: User = Depends(require_admin),
) -> Dict[str, Any]:
    """Manually trigger time-series downsampling of historical position data older than specified days."""
    from core.retention import downsample_old_positions
    settings_obj = get_settings()
    target_days = days if days is not None else getattr(settings_obj, "history_downsample_days", 30)
    target_interval = interval_seconds if interval_seconds is not None else getattr(settings_obj, "history_downsample_interval_seconds", 60)

    if target_days <= 0 or target_interval <= 0:
        raise HTTPException(status_code=400, detail="Days and interval seconds must be greater than 0")

    count = await downsample_old_positions(target_days, target_interval)
    return {
        "success": True,
        "pruned_records": count,
        "message": f"Successfully downsampled historical positions: pruned {count} redundant points older than {target_days} days.",
    }


class SmtpTestRequest(BaseModel):
    recipient_email: Optional[str] = None
    config_override: Optional[Dict[str, Any]] = None


@router.post("/test-smtp", response_model=Dict[str, Any])
async def test_smtp_configuration(
    payload: Optional[SmtpTestRequest] = None,
    current_user: User = Depends(require_admin),
) -> Dict[str, Any]:
    """Test SMTP email configuration by sending a test message."""
    from core.email import send_email_async
    recipient = ((payload.recipient_email if payload else None) or "").strip() or current_user.email
    if not recipient or "@" not in recipient:
        raise HTTPException(status_code=400, detail="A valid recipient email address is required.")

    override = payload.config_override if payload else None

    subject = "Routario Email Test"
    body_text = (
        f"Hello {current_user.username},\n\n"
        f"This test email confirms that your outgoing email configuration in Routario is working properly.\n\n"
        f"Sent at: {datetime.utcnow().strftime('%Y-%m-%d %H:%M:%S UTC')}\n"
    )
    body_html = f"""
    <div style="font-family:'Outfit','Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:520px;margin:0 auto;padding:28px 24px;background:#131825;color:#e5e7eb;border-radius:16px;border:1px solid #2a3447;">
        <h2 style="color:#ffffff;margin-top:0;font-size:22px;font-weight:700;">Routario Email Test</h2>
        <p style="color:#9ca3af;font-size:14px;line-height:1.5;">Hello <strong style="color:#ffffff;">{current_user.username}</strong>,</p>
        <p style="color:#9ca3af;font-size:14px;line-height:1.5;">This test email confirms that your outgoing email configuration in Routario is working properly!</p>
        <div style="background:#1a2035;padding:16px;border-radius:8px;border:1px solid #2a3447;margin:20px 0;font-size:13px;color:#cbd5e1;">
            <div><strong>Status:</strong> <span style="color:#22c55e;">Connected & Verified</span></div>
            <div style="margin-top:4px;"><strong>Sent at:</strong> {datetime.utcnow().strftime('%Y-%m-%d %H:%M:%S UTC')}</div>
            <div style="margin-top:4px;"><strong>Recipient:</strong> {recipient}</div>
        </div>
        <p style="color:#6b7280;font-size:12px;margin-bottom:0;">Routario GPS Telematics Platform</p>
    </div>
    """

    ok = await send_email_async([recipient], subject, body_text, body_html, config_override=override)
    if not ok:
        raise HTTPException(
            status_code=400,
            detail="Failed to send test email. Please check your email provider credentials and settings.",
        )

    return {
        "success": True,
        "message": f"Test email sent successfully to {recipient}!",
    }


async def _upsert_setting(session, key: str, value: str) -> None:
    res = await session.execute(select(SystemSetting).where(SystemSetting.key == key))
    row = res.scalar_one_or_none()
    if row:
        row.value = value
        row.updated_at = datetime.utcnow()
    else:
        session.add(SystemSetting(key=key, value=value, updated_at=datetime.utcnow()))
    apply_setting_to_runtime(key, value)


def _sign_gmail_oauth_state(user_id: int, redirect_uri: str) -> str:
    settings_obj = get_settings()
    payload = json.dumps({"uid": user_id, "ru": redirect_uri, "ts": int(time.time())}, separators=(",", ":"))
    b64 = base64.urlsafe_b64encode(payload.encode("utf-8")).decode("ascii").rstrip("=")
    sig = hmac.new(settings_obj.secret_key.encode("utf-8"), b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def _verify_gmail_oauth_state(state: str, max_age_seconds: int = 600) -> Dict[str, Any]:
    if not state or "." not in state:
        raise ValueError("Invalid OAuth state")
    b64, sig = state.rsplit(".", 1)
    settings_obj = get_settings()
    expected = hmac.new(settings_obj.secret_key.encode("utf-8"), b64.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        raise ValueError("Invalid OAuth state signature")
    pad = "=" * (-len(b64) % 4)
    data = json.loads(base64.urlsafe_b64decode(b64 + pad).decode("utf-8"))
    if int(time.time()) - int(data.get("ts", 0)) > max_age_seconds:
        raise ValueError("OAuth state expired")
    return data


class GmailOAuthStartRequest(BaseModel):
    client_id: Optional[str] = None
    client_secret: Optional[str] = None


@router.post("/gmail-oauth/start", response_model=Dict[str, Any])
async def start_gmail_oauth(
    request: Request,
    payload: Optional[GmailOAuthStartRequest] = None,
    current_user: User = Depends(require_admin),
) -> Dict[str, Any]:
    """Generate a Google OAuth 2.0 authorization URL for sending emails via Gmail API."""
    settings_obj = get_settings()
    client_id = ((payload.client_id if payload else None) or getattr(settings_obj, "gmail_oauth_client_id", "") or "").strip()
    client_secret = ((payload.client_secret if payload else None) or getattr(settings_obj, "gmail_oauth_client_secret", "") or "").strip()

    if not client_id or not client_secret:
        raise HTTPException(
            status_code=400,
            detail="Gmail OAuth Client ID and Client Secret are required before connecting.",
        )

    # Persist provided credentials so the callback can exchange the code
    db = get_db()
    async with db.get_session() as session:
        if payload and payload.client_id:
            await _upsert_setting(session, "gmail_oauth_client_id", client_id)
        if payload and payload.client_secret:
            await _upsert_setting(session, "gmail_oauth_client_secret", client_secret)
        await session.commit()

    base_url = str(request.base_url).rstrip("/")
    forwarded_proto = request.headers.get("x-forwarded-proto")
    if forwarded_proto and base_url.startswith("http://") and forwarded_proto.split(",")[0].strip().lower() == "https":
        base_url = "https://" + base_url[len("http://"):]
    redirect_uri = f"{base_url}/api/system-settings/gmail-oauth/callback"

    state = _sign_gmail_oauth_state(current_user.id, redirect_uri)
    params = urlencode({
        "client_id": client_id,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": "https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/userinfo.email",
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
    })
    return {
        "auth_url": f"https://accounts.google.com/o/oauth2/v2/auth?{params}",
        "redirect_uri": redirect_uri,
    }


@router.get("/gmail-oauth/callback")
async def gmail_oauth_callback(
    code: Optional[str] = None,
    state: Optional[str] = None,
    error: Optional[str] = None,
):
    """Handle Google OAuth 2.0 callback, store refresh token, and redirect back to System Settings."""
    def _err_redirect(msg: str) -> RedirectResponse:
        q = urlencode({"gmail_oauth": "error", "reason": msg})
        return RedirectResponse(url=f"/user-settings.html?{q}#system", status_code=302)

    if error:
        return _err_redirect(error)
    if not code or not state:
        return _err_redirect("Missing authorization code or state")

    try:
        state_data = _verify_gmail_oauth_state(state)
    except Exception as exc:
        return _err_redirect(str(exc))

    settings_obj = get_settings()
    client_id = (getattr(settings_obj, "gmail_oauth_client_id", "") or "").strip()
    client_secret = (getattr(settings_obj, "gmail_oauth_client_secret", "") or "").strip()
    redirect_uri = state_data.get("ru") or ""
    if not client_id or not client_secret or not redirect_uri:
        return _err_redirect("Gmail OAuth client configuration is missing")

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            token_resp = await client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "code": code,
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "redirect_uri": redirect_uri,
                    "grant_type": "authorization_code",
                },
            )
            if token_resp.status_code != 200:
                return _err_redirect(f"Token exchange failed ({token_resp.status_code})")
            token_json = token_resp.json()
            granted_scopes = (token_json.get("scope") or "").split()
            if "https://www.googleapis.com/auth/gmail.send" not in granted_scopes:
                return _err_redirect(
                    "Gmail send permission was not granted. Please reconnect and check the 'Send email on your behalf' permission box."
                )
            refresh_token = token_json.get("refresh_token") or getattr(settings_obj, "gmail_oauth_refresh_token", "")
            access_token = token_json.get("access_token")
            if not refresh_token or not access_token:
                return _err_redirect("Google did not return a refresh token. Please try again.")

            connected_email = ""
            user_resp = await client.get(
                "https://www.googleapis.com/oauth2/v2/userinfo",
                headers={"Authorization": f"Bearer {access_token}"},
            )
            if user_resp.status_code == 200:
                connected_email = (user_resp.json().get("email") or "").strip()

        db = get_db()
        async with db.get_session() as session:
            await _upsert_setting(session, "gmail_oauth_refresh_token", refresh_token)
            if connected_email:
                await _upsert_setting(session, "gmail_oauth_email", connected_email)
            await _upsert_setting(session, "email_provider", "gmail_oauth")
            await _upsert_setting(session, "smtp_enabled", "true")
            await session.commit()

        return RedirectResponse(url="/user-settings.html?gmail_oauth=connected#system", status_code=302)
    except Exception as exc:
        logger.error("Gmail OAuth callback error: %s", exc, exc_info=True)
        return _err_redirect("Failed to complete Gmail OAuth connection")


@router.post("/gmail-oauth/disconnect", response_model=Dict[str, Any])
async def disconnect_gmail_oauth(
    request: Request,
    current_user: User = Depends(require_admin),
) -> Dict[str, Any]:
    """Clear stored Gmail OAuth refresh token and connected email."""
    db = get_db()
    async with db.get_session() as session:
        await _upsert_setting(session, "gmail_oauth_refresh_token", "")
        await _upsert_setting(session, "gmail_oauth_email", "")
        await session.commit()

    await write_audit_log(
        action="disconnect_gmail_oauth",
        actor=current_user,
        target_type="system",
        target_id="gmail_oauth",
        request=request,
        metadata={"action": "Disconnected Gmail OAuth account"},
    )
    return {"success": True, "message": "Gmail account disconnected"}


class VoipTestRequest(BaseModel):
    target_extension: Optional[str] = None
    config_override: Optional[Dict[str, Any]] = None


@router.post("/test-voip", response_model=Dict[str, Any])
async def test_voip_configuration(
    payload: Optional[VoipTestRequest] = None,
    current_user: User = Depends(require_admin),
) -> Dict[str, Any]:
    """Test VoIP / SIP calling configuration by placing a test call with TTS message."""
    from core.voip import test_voip_call_async
    target = ((payload.target_extension if payload else None) or "").strip()
    if not target:
        target = getattr(current_user, "phone_number", None) or ""
        target = target.strip()
    if not target:
        raise HTTPException(
            status_code=400,
            detail="A target phone number or SIP extension is required for the test call.",
        )

    override = payload.config_override if payload else None
    msg = f"Hello {current_user.username}. This test voice call confirms that your outgoing VoIP SIP configuration in Routario is working properly."
    ok, error_msg = await test_voip_call_async(
        target_extension=target,
        message=msg,
        config_override=override,
        user_id=getattr(current_user, "id", None),
        company_id=getattr(current_user, "company_id", None),
    )
    if not ok:
        raise HTTPException(
            status_code=400,
            detail=f"VoIP test call failed: {error_msg}",
        )

    return {
        "success": True,
        "message": f"Test VoIP voice call completed successfully to '{target}'!",
    }


@router.post("/generate-vapid-keys", response_model=Dict[str, Any])
async def generate_vapid_keys_endpoint(
    request: Request,
    current_user: User = Depends(require_admin),
) -> Dict[str, Any]:
    """Generate a fresh VAPID keypair, persist it in system settings, and update runtime."""
    from core.push_notifications import generate_vapid_keypair
    pub_key, priv_key = generate_vapid_keypair()
    db = get_db()
    async with db.get_session() as session:
        for k, v in [("vapid_public_key", pub_key), ("vapid_private_key", priv_key)]:
            res = await session.execute(select(SystemSetting).where(SystemSetting.key == k))
            row = res.scalar_one_or_none()
            if row:
                row.value = v
                row.updated_at = datetime.utcnow()
            else:
                session.add(SystemSetting(key=k, value=v, updated_at=datetime.utcnow()))
            apply_setting_to_runtime(k, v)
        await session.commit()

    await write_audit_log(
        action="generate_vapid_keys",
        actor=current_user,
        target_type="system",
        target_id="vapid_keys",
        request=request,
        metadata={"action": "Generated new VAPID keypair for Web Push"},
    )
    return {
        "success": True,
        "vapid_public_key": pub_key,
        "message": "New VAPID keypair generated and saved successfully",
    }
