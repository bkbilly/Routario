"""
app/core/email.py

Asynchronous multi-provider email dispatch utility for Routario platform.
Supports SMTP and Gmail OAuth 2.0 (Gmail REST API over HTTPS).
"""
from __future__ import annotations

import asyncio
import base64
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
import logging
import smtplib
from typing import Any, Callable, Dict, List, Optional

import httpx

from core.config import get_settings

logger = logging.getLogger(__name__)


def _cfg_val(config_override: Optional[dict], settings_obj: Any, key: str, default: Any = "") -> Any:
    if config_override and key in config_override and config_override.get(key) is not None:
        return config_override.get(key)
    val = getattr(settings_obj, key, default)
    return default if val is None else val


def _as_bool(val: Any, default: bool = False) -> bool:
    if isinstance(val, bool):
        return val
    if isinstance(val, str):
        return val.strip().lower() in ("true", "1", "yes", "on")
    if val is None:
        return default
    return bool(val)


def _build_mime_message(
    from_email: str,
    from_name: str,
    to_addresses: List[str],
    subject: str,
    body_text: str,
    body_html: Optional[str] = None,
) -> MIMEMultipart:
    msg = MIMEMultipart("alternative")
    msg["Subject"] = subject
    msg["From"] = f"{from_name} <{from_email}>" if (from_name and from_email) else (from_email or from_name)
    msg["To"] = ", ".join(to_addresses)
    msg.attach(MIMEText(body_text, "plain", "utf-8"))
    if body_html:
        msg.attach(MIMEText(body_html, "html", "utf-8"))
    return msg


def _send_via_smtp(
    clean_to: List[str],
    subject: str,
    body_text: str,
    body_html: Optional[str],
    settings_obj: Any,
    config_override: Optional[dict],
) -> bool:
    host = str(_cfg_val(config_override, settings_obj, "smtp_host", "") or "").strip()
    port_val = _cfg_val(config_override, settings_obj, "smtp_port", 587)
    try:
        port = int(port_val)
    except (ValueError, TypeError):
        port = 587

    username = str(_cfg_val(config_override, settings_obj, "smtp_username", "") or "")
    password = str(_cfg_val(config_override, settings_obj, "smtp_password", "") or "")
    use_tls = _as_bool(_cfg_val(config_override, settings_obj, "smtp_use_tls", True), True)
    from_email = str(_cfg_val(config_override, settings_obj, "smtp_from_email", "") or "").strip() or username
    from_name = str(_cfg_val(config_override, settings_obj, "smtp_from_name", "Routario Telematics") or "").strip()

    if not host or not from_email:
        logger.warning("SMTP email dispatch failed — smtp_host or smtp_from_email missing.")
        return False

    msg = _build_mime_message(from_email, from_name, clean_to, subject, body_text, body_html)

    try:
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=15) as server:
                if username and password:
                    server.login(username, password)
                server.sendmail(from_email, clean_to, msg.as_string())
        else:
            with smtplib.SMTP(host, port, timeout=15) as server:
                if use_tls:
                    server.starttls()
                if username and password:
                    server.login(username, password)
                server.sendmail(from_email, clean_to, msg.as_string())

        logger.info(f"System email sent via SMTP to {clean_to}: '{subject}'")
        return True
    except Exception as err:
        logger.error(f"Failed to send system email via SMTP to {clean_to}: {err}")
        return False


def _send_via_gmail_oauth(
    clean_to: List[str],
    subject: str,
    body_text: str,
    body_html: Optional[str],
    settings_obj: Any,
    config_override: Optional[dict],
) -> bool:
    client_id = str(_cfg_val(config_override, settings_obj, "gmail_oauth_client_id", "") or "").strip()
    client_secret = str(_cfg_val(config_override, settings_obj, "gmail_oauth_client_secret", "") or "").strip()
    refresh_token = str(_cfg_val(config_override, settings_obj, "gmail_oauth_refresh_token", "") or "").strip()
    connected_email = str(_cfg_val(config_override, settings_obj, "gmail_oauth_email", "") or "").strip()
    from_email = str(_cfg_val(config_override, settings_obj, "smtp_from_email", "") or "").strip() or connected_email
    from_name = str(_cfg_val(config_override, settings_obj, "smtp_from_name", "Routario Telematics") or "").strip()

    if not client_id or not client_secret or not refresh_token:
        logger.warning("Gmail OAuth email dispatch failed — client credentials or refresh token missing.")
        return False

    try:
        with httpx.Client(timeout=15.0) as client:
            token_resp = client.post(
                "https://oauth2.googleapis.com/token",
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "refresh_token": refresh_token,
                    "grant_type": "refresh_token",
                },
            )
            if token_resp.status_code != 200:
                logger.error("Gmail OAuth token refresh failed (%s): %s", token_resp.status_code, token_resp.text)
                return False

            access_token = token_resp.json().get("access_token")
            if not access_token:
                logger.error("Gmail OAuth token response missing access_token.")
                return False

            msg = _build_mime_message(from_email, from_name, clean_to, subject, body_text, body_html)
            raw_b64 = base64.urlsafe_b64encode(msg.as_bytes()).decode("ascii")

            send_resp = client.post(
                "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
                headers={"Authorization": f"Bearer {access_token}"},
                json={"raw": raw_b64},
            )
            if send_resp.status_code not in (200, 202):
                logger.error("Gmail API send failed (%s): %s", send_resp.status_code, send_resp.text)
                return False

        logger.info(f"System email sent via Gmail OAuth to {clean_to}: '{subject}'")
        return True
    except Exception as err:
        logger.error(f"Failed to send system email via Gmail OAuth to {clean_to}: {err}")
        return False


_EMAIL_PROVIDERS: Dict[str, Callable[..., bool]] = {
    "smtp": _send_via_smtp,
    "gmail_oauth": _send_via_gmail_oauth,
}


def _send_email_sync(
    to_addresses: List[str],
    subject: str,
    body_text: str,
    body_html: Optional[str] = None,
    config_override: Optional[dict] = None,
) -> bool:
    """Synchronous email dispatcher called inside asyncio executor thread."""
    settings_obj = get_settings()

    enabled = _as_bool(_cfg_val(config_override, settings_obj, "smtp_enabled", False), False)
    if not enabled:
        logger.debug("Email dispatch skipped — smtp_enabled is False.")
        return False

    clean_to = [addr.strip() for addr in to_addresses if addr and addr.strip()]
    if not clean_to:
        logger.debug("Email dispatch skipped — no recipient email addresses provided.")
        return False

    provider = str(_cfg_val(config_override, settings_obj, "email_provider", "smtp") or "smtp").strip().lower()
    sender = _EMAIL_PROVIDERS.get(provider)
    if not sender:
        logger.warning(f"Unknown email_provider '{provider}', falling back to 'smtp'.")
        sender = _send_via_smtp

    return sender(clean_to, subject, body_text, body_html, settings_obj, config_override)


async def send_email_async(
    to_addresses: List[str],
    subject: str,
    body_text: str,
    body_html: Optional[str] = None,
    config_override: Optional[dict] = None,
) -> bool:
    """Asynchronously send a system email using background thread execution."""
    return await asyncio.to_thread(_send_email_sync, to_addresses, subject, body_text, body_html, config_override)
