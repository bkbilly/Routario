"""
User Routes
CRUD operations for user accounts.

Access rules:
  GET  /api/users          → company admin + manage_users
  POST /api/users          → company admin + manage_users
  GET  /api/users/{id}     → self or admin
  PUT  /api/users/{id}     → self or admin (manage_users required when editing others)
  DELETE /api/users/{id}   → company admin + manage_users
  POST /api/users/{id}/devices     → company admin + manage_users
  POST /api/users/{id}/impersonate → company admin + manage_users
"""
import time
from pathlib import Path
from typing import List

import jwt
from fastapi import APIRouter, HTTPException, Query, Depends, UploadFile, File
from pydantic import BaseModel
from sqlalchemy import select, delete, update, func
from sqlalchemy.exc import IntegrityError

from core.database import get_db
from core.config import get_settings
from core.auth import get_current_user, require_admin, require_company_admin, require_self_or_admin, require_permission
from core.permissions import cap_permissions, ALL_PERMISSIONS, valid_permissions
from notifications import get_channel
from models import User, Driver, user_device_association
from models.schemas import UserCreate, UserUpdate, UserResponse, DeviceResponse, gravatar_url_for_email
from sqlalchemy import and_

router = APIRouter(prefix="/api/users", tags=["users"])

REGULAR_USER_FORBIDDEN_PERMISSIONS = {
    "manage_users",
    "manage_mfa",
    "manage_sim_cards",
    "manage_device_parameters",
    "view_health",
    "manage_backups",
    "manage_integrations",
    "manage_routes",
}


def _check_manage_users(caller: User):
    """Raise 403 if caller lacks manage_users permission (super admin bypasses)."""
    if not caller.is_admin and "manage_users" not in (caller.permissions or []):
        raise HTTPException(status_code=403, detail="Permission required: manage_users")


def _user_integrity_detail(exc: IntegrityError) -> str:
    msg = str(exc.orig).lower() if getattr(exc, "orig", None) else str(exc).lower()
    if "users.email" in msg or "email" in msg:
        return "Email already exists"
    if "users.username" in msg or "username" in msg:
        return "Username already exists"
    return "User already exists"


def _strip_regular_user_admin_permissions(
    permissions: List[str] | None,
    *,
    is_admin: bool,
    is_company_admin: bool,
) -> List[str] | None:
    if permissions is None:
        return None
    if not is_admin:
        permissions = [p for p in permissions if p != "view_audit"]
    if is_admin or is_company_admin:
        return permissions
    return [p for p in permissions if p not in REGULAR_USER_FORBIDDEN_PERMISSIONS]


PERMISSION_DEPENDENCIES = {
    # Device Management
    "view_devices": ["view_management"],
    "edit_devices": ["view_devices"],
    "send_commands": ["view_devices"],
    "manage_device_parameters": ["view_devices", "send_commands"],
    "manage_alerts": ["view_devices"],
    "manage_integrations": ["view_devices"],
    # Dashboard
    "view_history": ["view_dashboard"],
    "manage_geofences": ["view_dashboard"],
    "manage_routes": ["view_dashboard"],
    "manage_logbook": ["view_dashboard"],
    "manage_fuel": ["view_dashboard"],
    "manage_maintenance": ["view_dashboard"],
    "voice_ptt": ["view_dashboard"],
    "live_share": ["view_dashboard"],
    # Management
    "manage_users": ["view_management"],
    "manage_drivers": ["view_management"],
    "manage_sim_cards": ["view_management"],
    "manage_mfa": ["view_management", "manage_users"],
    # Fleet Reports
    "llm": ["view_reports"],
    "view_health": ["view_reports"],
    "view_audit": ["view_reports"],
}


def _enforce_permission_dependencies(permissions: List[str] | None) -> List[str] | None:
    if not permissions:
        return permissions
    perm_set = set(permissions)
    changed = True
    while changed:
        changed = False
        to_remove = set()
        for p in perm_set:
            deps = PERMISSION_DEPENDENCIES.get(p, [])
            if any(d not in perm_set for d in deps):
                to_remove.add(p)
        if to_remove:
            perm_set -= to_remove
            changed = True
    return [p for p in permissions if p in perm_set]


class NotificationTestRequest(BaseModel):
    name: str
    url: str


async def _ensure_unique_user_identity(username: str | None = None, email: str | None = None, exclude_user_id: int | None = None):
    db = get_db()
    async with db.get_session() as session:
        if username:
            q = select(User).where(func.lower(User.username) == username.strip().lower())
            if exclude_user_id is not None:
                q = q.where(User.id != exclude_user_id)
            if (await session.execute(q)).scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Username already exists")

        if email:
            q = select(User).where(func.lower(User.email) == email.strip().lower())
            if exclude_user_id is not None:
                q = q.where(User.id != exclude_user_id)
            if (await session.execute(q)).scalar_one_or_none():
                raise HTTPException(status_code=400, detail="Email already exists")


@router.get("", response_model=List[UserResponse])
async def get_all_users(caller: User = Depends(require_company_admin)):
    """Return all users. Super admin sees all; company admin sees own company."""
    _check_manage_users(caller)
    db = get_db()
    async with db.get_session() as session:
        if caller.is_admin:
            result = await session.execute(select(User).where(User.deleted_at.is_(None)))
        else:
            result = await session.execute(select(User).where(User.company_id == caller.company_id, User.deleted_at.is_(None)))
        return result.scalars().all()


@router.post("", response_model=UserResponse)
async def create_user(user_data: UserCreate, caller: User = Depends(require_company_admin)):
    """Create a new user. Permissions are capped to the creator's own permissions."""
    _check_manage_users(caller)
    if not caller.is_admin:
        user_data.company_id = caller.company_id
        user_data.is_admin = False

    # Inherit caller's permissions if none specified; cap to what caller can grant
    if user_data.permissions is None:
        user_data.permissions = list(caller.permissions or []) if not caller.is_admin else []
    else:
        user_data.permissions = cap_permissions(user_data.permissions, caller)
    user_data.permissions = _strip_regular_user_admin_permissions(
        user_data.permissions,
        is_admin=user_data.is_admin,
        is_company_admin=user_data.is_company_admin,
    )
    user_data.permissions = _enforce_permission_dependencies(user_data.permissions)

    db = get_db()
    await _ensure_unique_user_identity(username=user_data.username, email=user_data.email)
    try:
        return await db.create_user(user_data)
    except IntegrityError as exc:
        raise HTTPException(status_code=400, detail=_user_integrity_detail(exc)) from exc


@router.get("/{user_id}/devices", response_model=List[DeviceResponse])
async def get_user_devices(user_id: int, caller: User = Depends(require_company_admin)):
    """Get devices assigned to a specific user. Admin or company admin."""
    _check_manage_users(caller)
    db = get_db()
    return await db.get_user_devices(user_id)


@router.post("/{user_id}/notifications/test")
async def test_user_notification_channel(
    user_id: int,
    payload: NotificationTestRequest,
    caller: User = Depends(require_self_or_admin),
):
    """Send a test message through one of the user's saved notification channels."""
    if caller.id != user_id:
        _check_manage_users(caller)

    db = get_db()
    user = await db.get_user(user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    channels = user.notification_channels or []
    payload_id = getattr(payload, "id", None)
    saved = next(
        (
            channel for channel in channels
            if (payload_id and channel.get("id") == payload_id)
            or (channel.get("name") == payload.name and channel.get("url") == payload.url)
        ),
        None,
    )
    if not saved:
        raise HTTPException(status_code=404, detail="Notification channel not found")

    sender = get_channel(saved["url"])
    if sender is None:
        raise HTTPException(status_code=400, detail="Unsupported notification channel")

    ok = await sender.send(
        saved["url"],
        "Routario test notification",
        "This is a test notification from Routario.",
    )
    if not ok:
        raise HTTPException(status_code=502, detail="Failed to send test notification")
    return {"status": "sent"}


@router.get("/{user_id}", response_model=UserResponse)
async def get_user(user_id: int, caller: User = Depends(require_self_or_admin)):
    db = get_db()
    user = await db.get_user(user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return user


@router.put("/{user_id}", response_model=UserResponse)
async def update_user(
    user_id: int,
    user_data: UserUpdate,
    caller: User = Depends(require_self_or_admin),
):
    """Update user details. Permissions are capped to the editor's own permissions."""
    if not caller.is_admin and user_data.is_admin:
        raise HTTPException(status_code=403, detail="Only admins can grant super admin status")

    # Editing another user requires manage_users
    if caller.id != user_id:
        _check_manage_users(caller)

    db = get_db()
    target = await db.get_user(user_id)
    if not target:
        raise HTTPException(status_code=404, detail="User not found")

    # Cap permissions to what caller can grant; preserve permissions caller can't see
    if user_data.permissions is not None and not caller.is_admin:
        caller_perms = set(valid_permissions(caller.permissions or []))
        existing_perms = set(valid_permissions(target.permissions or []))
        # Permissions the caller can't manage are preserved unchanged
        unmanageable = existing_perms - caller_perms
        granted = {p for p in user_data.permissions if p in caller_perms}
        user_data.permissions = list(unmanageable | granted)

    if user_data.permissions is not None:
        effective_is_admin = user_data.is_admin if user_data.is_admin is not None else target.is_admin
        effective_is_company_admin = (
            user_data.is_company_admin
            if user_data.is_company_admin is not None
            else target.is_company_admin
        )
        user_data.permissions = _strip_regular_user_admin_permissions(
            user_data.permissions,
            is_admin=effective_is_admin,
            is_company_admin=effective_is_company_admin,
        )
        user_data.permissions = _enforce_permission_dependencies(user_data.permissions)

    old_channels = list(target.notification_channels) if isinstance(target.notification_channels, list) else []

    await _ensure_unique_user_identity(email=user_data.email, exclude_user_id=user_id)
    try:
        user = await db.update_user(user_id, user_data)
    except IntegrityError as exc:
        raise HTTPException(status_code=400, detail=_user_integrity_detail(exc)) from exc
    if not user:
        raise HTTPException(status_code=404, detail="User not found")

    if isinstance(user_data.notification_channels, list) and old_channels:
        new_ids = {c.get("id") for c in user_data.notification_channels if isinstance(c, dict) and c.get("id")}
        new_pairs = {(c.get("name"), c.get("url")) for c in user_data.notification_channels if isinstance(c, dict)}
        removed = [
            c for c in old_channels
            if isinstance(c, dict)
            and (c.get("id") not in new_ids if c.get("id") else (c.get("name"), c.get("url")) not in new_pairs)
        ]
        if removed:
            from routes.trash import create_trash_item
            async with db.get_session() as session:
                for ch in removed:
                    await create_trash_item(
                        session,
                        entity_type="notification",
                        entity_id=user_id,
                        name=ch.get("name") or ch.get("type") or "Notification Channel",
                        company_id=target.company_id,
                        deleted_by=caller,
                        snapshot={"user_id": user_id, "username": target.username, "channel": ch},
                    )
    return user


@router.delete("/{user_id}")
async def delete_user(user_id: int, caller: User = Depends(require_company_admin)):
    """Delete a user. Company admin can delete users in their company."""
    _check_manage_users(caller)
    if caller.id == user_id:
        raise HTTPException(status_code=400, detail="You cannot delete your own account")
    if not caller.is_admin:
        db = get_db()
        target = await db.get_user(user_id)
        if not target or target.company_id != caller.company_id:
            raise HTTPException(status_code=403, detail="Cannot delete a user outside your company")
    db = get_db()
    from routes.trash import create_trash_item
    async with db.get_session() as session:
        target_user = await session.get(User, user_id)
        if not target_user or target_user.deleted_at is not None:
            raise HTTPException(status_code=404, detail="User not found")
        from datetime import datetime
        target_user.deleted_at = datetime.utcnow()
        await create_trash_item(
            session,
            entity_type="user",
            entity_id=target_user.id,
            name=target_user.username,
            company_id=target_user.company_id,
            deleted_by=caller,
            snapshot={
                "username": target_user.username,
                "email": target_user.email,
                "phone_number": target_user.phone_number,
                "password_hash": target_user.password_hash,
                "is_admin": target_user.is_admin,
                "company_id": target_user.company_id,
                "is_company_admin": target_user.is_company_admin,
                "is_driver": target_user.is_driver,
                "permissions": target_user.permissions,
                "notification_channels": target_user.notification_channels,
                "webhook_urls": target_user.webhook_urls,
                "timezone": target_user.timezone,
                "language": target_user.language,
                "units": target_user.units,
                "currency": target_user.currency,
                "theme": target_user.theme,
                "sidebar_compact": target_user.sidebar_compact,
                "time_format": target_user.time_format,
                "date_format": target_user.date_format,
                "avatar_filename": target_user.avatar_filename,
            },
        )
    return {"status": "deleted"}


@router.post("/{user_id}/impersonate")
async def impersonate_user(user_id: int, admin: User = Depends(require_company_admin)):
    """Issue a token for another user. Super admin can impersonate anyone; company admin can impersonate regular users in their company."""
    _check_manage_users(admin)
    if admin.id == user_id:
        raise HTTPException(status_code=400, detail="Cannot impersonate yourself")
    db = get_db()
    target = await db.get_user(user_id)
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if not admin.is_admin:
        if target.company_id != admin.company_id:
            raise HTTPException(status_code=403, detail="Cannot impersonate a user outside your company")
        if target.is_admin:
            raise HTTPException(status_code=403, detail="Cannot impersonate a super admin")

    settings = get_settings()
    token = jwt.encode(
        {"sub": str(target.id), "name": target.username, "is_admin": target.is_admin},
        settings.secret_key,
        algorithm=settings.algorithm,
    )
    from core.permissions import ALL_PERMISSIONS
    import json as _json
    raw_perms = target.permissions or []
    if isinstance(raw_perms, str):
        try:
            raw_perms = _json.loads(raw_perms)
        except Exception:
            raw_perms = []
    raw_perms = valid_permissions(raw_perms)
    return {
        "access_token":     token,
        "token_type":       "bearer",
        "user_id":          target.id,
        "username":         target.username,
        "email":            target.email,
        "avatar_url":       target.avatar_url,
        "is_admin":         target.is_admin,
        "is_company_admin": getattr(target, "is_company_admin", False) or False,
        "company_id":       getattr(target, "company_id", None),
        "permissions":      ALL_PERMISSIONS if target.is_admin else raw_perms,
    }


@router.post("/{user_id}/devices")
async def assign_device(
    user_id: int,
    device_id: int = Query(...),
    action: str = Query("add"),
    admin: User = Depends(require_company_admin),
):
    """Assign or remove a device from a user. Admin or company admin."""
    _check_manage_users(admin)
    db = get_db()
    async with db.get_session() as session:
        if action == "add":
            exists = await session.execute(
                user_device_association.select().where(
                    and_(
                        user_device_association.c.user_id == user_id,
                        user_device_association.c.device_id == device_id,
                    )
                )
            )
            if not exists.scalar_one_or_none():
                await session.execute(
                    user_device_association.insert().values(
                        user_id=user_id, device_id=device_id, access_level="user"
                    )
                )
        elif action == "remove":
            await session.execute(
                user_device_association.delete().where(
                    and_(
                        user_device_association.c.user_id == user_id,
                        user_device_association.c.device_id == device_id,
                    )
                )
            )
    return {"status": "success"}


USER_AVATARS_DIR = Path("web/uploads/avatars/users")
ALLOWED_AVATAR_TYPES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/svg+xml": ".svg",
}
MAX_AVATAR_BYTES = 5 * 1024 * 1024


@router.post("/{user_id}/avatar")
async def upload_user_avatar(
    user_id: int,
    file: UploadFile = File(...),
    caller: User = Depends(require_self_or_admin),
):
    if caller.id != user_id:
        _check_manage_users(caller)

    db = get_db()
    async with db.get_session() as session:
        user = await session.get(User, user_id)
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        if not caller.is_admin and user.company_id != caller.company_id:
            raise HTTPException(status_code=403, detail="Access denied")

        content_type = file.content_type or ""
        suffix = ALLOWED_AVATAR_TYPES.get(content_type.lower())
        if not suffix:
            filename_lower = (file.filename or "").lower()
            if filename_lower.endswith(".png"):
                suffix = ".png"
            elif filename_lower.endswith((".jpg", ".jpeg")):
                suffix = ".jpg"
            elif filename_lower.endswith(".webp"):
                suffix = ".webp"
            elif filename_lower.endswith(".gif"):
                suffix = ".gif"
            elif filename_lower.endswith(".svg"):
                suffix = ".svg"
            else:
                raise HTTPException(status_code=400, detail="Unsupported image format. Allowed: PNG, JPEG, WEBP, GIF, SVG")

        data = await file.read()
        if not data:
            raise HTTPException(status_code=400, detail="Uploaded file is empty")
        if len(data) > MAX_AVATAR_BYTES:
            raise HTTPException(status_code=400, detail="Avatar must be 5MB or smaller")

        USER_AVATARS_DIR.mkdir(parents=True, exist_ok=True)
        if user.avatar_filename:
            old_path = USER_AVATARS_DIR / user.avatar_filename
            try:
                if old_path.exists():
                    old_path.unlink()
            except OSError:
                pass

        filename = f"user_{user.id}_{int(time.time())}{suffix}"
        (USER_AVATARS_DIR / filename).write_bytes(data)
        user.avatar_filename = filename
        await session.flush()
        await session.refresh(user)

        return {
            "status": "ok",
            "avatar_url": user.avatar_url,
            "avatar_filename": user.avatar_filename,
        }


@router.delete("/{user_id}/avatar")
async def delete_user_avatar(
    user_id: int,
    caller: User = Depends(require_self_or_admin),
):
    if caller.id != user_id:
        _check_manage_users(caller)

    db = get_db()
    async with db.get_session() as session:
        user = await session.get(User, user_id)
        if not user:
            raise HTTPException(status_code=404, detail="User not found")
        if not caller.is_admin and user.company_id != caller.company_id:
            raise HTTPException(status_code=403, detail="Access denied")

        if user.avatar_filename:
            path = USER_AVATARS_DIR / user.avatar_filename
            try:
                if path.exists():
                    path.unlink()
            except OSError:
                pass
            user.avatar_filename = None
            await session.flush()
            await session.refresh(user)

        return {
            "status": "ok",
            "avatar_url": user.avatar_url,
            "avatar_filename": None,
        }
