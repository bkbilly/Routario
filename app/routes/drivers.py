"""
Driver Management Routes
CRUD for drivers and device driver assignment.

Regular users and company admins are also surfaced as drivers (shadow Driver
records keyed by user_id).  These shadow drivers cannot be deleted or have
their company changed through this interface — they are managed via Users.
"""
from datetime import datetime
from pathlib import Path
import time
from typing import List, Optional
import json

from fastapi import APIRouter, HTTPException, Depends, UploadFile, File
from pydantic import BaseModel
from sqlalchemy import select, update
from sqlalchemy.orm import selectinload

from core.auth import get_current_user, require_permission, require_admin
from core.permissions import user_has_permission
from core.config import get_settings, apply_setting_to_runtime
from core.database import get_db
from models import Driver, Device, DeviceState, User, SystemSetting
from models.models import Trip
from models.schemas import DriverCreate, DriverUpdate, DriverResponse

router = APIRouter(prefix="/api/drivers", tags=["drivers"])

DRIVER_AVATARS_DIR = Path("web/uploads/avatars/drivers")
ALLOWED_DRIVER_ICON_TYPES = {
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/svg+xml": ".svg",
}
MAX_DRIVER_ICON_BYTES = 5 * 1024 * 1024


def _resolve_driver_avatar(driver: Driver, user: Optional[User] = None) -> str:
    if user:
        return user.avatar_url
    if driver.icon_filename:
        return f"/uploads/avatars/drivers/{driver.icon_filename}"
    return getattr(get_settings(), "default_driver_icon", "/icons/default-driver.svg") or "/icons/default-driver.svg"


def _require_admin_access(user: User):
    if not (user.is_admin or user.is_company_admin):
        raise HTTPException(status_code=403, detail="Admin access required")

def _check_driver_access(driver: Driver, user: User):
    if user.is_admin:
        return
    if driver.company_id != user.company_id:
        raise HTTPException(status_code=403, detail="Access denied")


@router.get("", response_model=List[DriverResponse])
async def list_drivers(current_user: User = Depends(require_permission("manage_drivers"))):
    db = get_db()
    async with db.get_session() as session:
        # ── Pre-sync all user-linked drivers with their user records ────
        all_user_drivers = list((await session.execute(
            select(Driver).where(Driver.user_id.isnot(None), Driver.deleted_at.is_(None))
        )).scalars().all())
        all_users = list((await session.execute(
            select(User).where(User.deleted_at.is_(None))
        )).scalars().all())
        user_by_id = {u.id: u for u in all_users}
        for d in all_user_drivers:
            u = user_by_id.get(d.user_id)
            if not u or not getattr(u, 'is_driver', True):
                await session.delete(d)
            else:
                if d.company_id != u.company_id:
                    d.company_id = u.company_id
                if d.name != u.username:
                    d.name = u.username
        await session.flush()

        # ── Regular drivers ───────────────────────────────────────────
        dq = select(Driver).where(Driver.deleted_at.is_(None))
        if not current_user.is_admin:
            dq = dq.where(Driver.company_id == current_user.company_id)
        drivers = list((await session.execute(dq)).scalars().all())

        # ── Users that should also appear as drivers ──────────────────
        uq = select(User).where(User.is_driver == True, User.deleted_at.is_(None))
        if not current_user.is_admin:
            uq = uq.where(User.company_id == current_user.company_id)
        users = list((await session.execute(uq)).scalars().all())

        # ── Create missing shadow drivers ─────────────────────────────
        existing_user_ids = {d.user_id for d in drivers if d.user_id is not None}
        for user in users:
            if user.id not in existing_user_ids:
                shadow = Driver(
                    company_id=user.company_id,
                    name=user.username,
                    user_id=user.id,
                )
                try:
                    async with session.begin_nested():
                        session.add(shadow)
                        await session.flush()
                        await session.refresh(shadow)
                    drivers.append(shadow)
                except Exception:
                    pass  # already created by a concurrent request

        for d in drivers:
            u = user_by_id.get(d.user_id) if d.user_id else None
            d.avatar_url = _resolve_driver_avatar(d, u)

        return sorted(drivers, key=lambda d: d.name.lower())


@router.post("", response_model=DriverResponse)
async def create_driver(
    data: DriverCreate,
    current_user: User = Depends(require_permission("manage_drivers")),
):
    _require_admin_access(current_user)
    db = get_db()
    async with db.get_session() as session:
        company_id = data.company_id if current_user.is_admin else current_user.company_id
        driver = Driver(
            company_id=company_id,
            name=data.name,
            phone=data.phone,
            license_number=data.license_number,
            icon_filename=data.icon_filename,
            notes=data.notes,
            assignment_rule=data.assignment_rule,
            assignment_vehicles=data.assignment_vehicles,
            assignment_mode=data.assignment_mode,
            assignment_grace_period=data.assignment_grace_period,
            assignment_clear=data.assignment_clear,
        )
        session.add(driver)
        await session.flush()
        await session.refresh(driver)
        driver.avatar_url = _resolve_driver_avatar(driver)
        return driver


@router.put("/{driver_id}", response_model=DriverResponse)
async def update_driver(
    driver_id: int,
    data: DriverUpdate,
    current_user: User = Depends(require_permission("manage_drivers")),
):
    _require_admin_access(current_user)
    db = get_db()
    async with db.get_session() as session:
        driver = await session.get(Driver, driver_id)
        if not driver:
            raise HTTPException(status_code=404, detail="Driver not found")
        _check_driver_access(driver, current_user)
        if driver.user_id:
            # User-linked drivers: name and company are managed via Users
            if data.phone is not None:
                driver.phone = data.phone
            if data.license_number is not None:
                driver.license_number = data.license_number
            if data.notes is not None:
                driver.notes = data.notes
            u = await session.get(User, driver.user_id)
            driver.avatar_url = _resolve_driver_avatar(driver, u)
        else:
            if data.name is not None:
                driver.name = data.name
            if data.phone is not None:
                driver.phone = data.phone
            if data.license_number is not None:
                driver.license_number = data.license_number
            if data.icon_filename is not None:
                driver.icon_filename = data.icon_filename
            if data.notes is not None:
                driver.notes = data.notes
            if data.company_id is not None and current_user.is_admin:
                driver.company_id = data.company_id
            driver.avatar_url = _resolve_driver_avatar(driver)
        # Assignment fields always updated (allows clearing by sending null)
        driver.assignment_rule          = data.assignment_rule
        driver.assignment_vehicles      = data.assignment_vehicles
        driver.assignment_mode          = data.assignment_mode
        driver.assignment_grace_period  = data.assignment_grace_period
        driver.assignment_clear         = data.assignment_clear
        await session.flush()
        await session.refresh(driver)
        return driver


@router.delete("/{driver_id}")
async def delete_driver(
    driver_id: int,
    current_user: User = Depends(require_permission("manage_drivers")),
):
    from routes.trash import create_trash_item

    _require_admin_access(current_user)
    db = get_db()
    async with db.get_session() as session:
        driver = await session.get(Driver, driver_id)
        if not driver or driver.deleted_at is not None:
            raise HTTPException(status_code=404, detail="Driver not found")
        if driver.user_id:
            raise HTTPException(status_code=400, detail="User-linked drivers cannot be deleted here. Manage the user account instead.")
        _check_driver_access(driver, current_user)

        from datetime import datetime
        driver.deleted_at = datetime.utcnow()
        await create_trash_item(
            session,
            entity_type="driver",
            entity_id=driver.id,
            name=driver.name,
            company_id=driver.company_id,
            deleted_by=current_user,
            snapshot={
                "name": driver.name,
                "phone": driver.phone,
                "license_number": driver.license_number,
                "icon_filename": driver.icon_filename,
                "company_id": driver.company_id,
                "user_id": driver.user_id,
                "notes": driver.notes,
                "assignment_rule": driver.assignment_rule,
                "assignment_vehicles": driver.assignment_vehicles,
                "assignment_mode": driver.assignment_mode,
                "assignment_grace_period": driver.assignment_grace_period,
                "assignment_clear": driver.assignment_clear,
            },
        )
    return {"status": "deleted"}


@router.post("/assign")
async def assign_driver(
    device_id: int,
    driver_id: Optional[int] = None,
    current_user: User = Depends(require_permission("manage_drivers")),
):
    """Assign (or unassign) a driver to a device's active state."""
    db = get_db()
    async with db.get_session() as session:
        device = await session.get(Device, device_id)
        if not device:
            raise HTTPException(status_code=404, detail="Device not found")

        driver = None
        if driver_id is not None:
            driver = await session.get(Driver, driver_id)
            if not driver:
                raise HTTPException(status_code=404, detail="Driver not found")
            if not current_user.is_admin and driver.company_id != current_user.company_id:
                raise HTTPException(status_code=403, detail="Access denied")

        state = await session.get(DeviceState, device_id)
        if state:
            state.current_driver_id = driver_id
            if state.active_trip_id and driver_id is not None:
                trip = await session.get(Trip, state.active_trip_id)
                if trip:
                    trip.driver_id = driver_id
                    trip.driver_name = driver.name if driver else None
                    trip.driver_avatar_url = driver.avatar_url if driver else None
        else:
            state = DeviceState(device_id=device_id, current_driver_id=driver_id)
            session.add(state)
        await session.flush()

        driver_name = driver.name if driver else None

    try:
        from main import get_ws_manager, redis_pubsub
        from models.schemas import WSMessageType
        from datetime import datetime, timezone
        driver_avatar_url = driver.avatar_url if driver else None
        ws = get_ws_manager()
        message = {
            "type":      WSMessageType.POSITION_UPDATE.value,
            "device_id": device_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": {
                "current_driver_id":         driver_id,
                "current_driver_name":       driver_name,
                "current_driver_avatar_url": driver_avatar_url,
            },
        }
        if redis_pubsub.available:
            await redis_pubsub.publish(f"device:{device_id}", message)
        else:
            await ws._broadcast_direct(device_id, message)
        # Admins/company-admins are not in device.users so _broadcast_direct skips
        # them; send directly so their own GPS dashboard updates immediately.
        await ws._send_to_user(current_user.id, json.dumps(message))
    except Exception:
        pass

    return {"status": "ok", "driver_id": driver_id}


class DriverCheckinRequest(BaseModel):
    token: str
    driver_id: Optional[int] = None
    action: str = "toggle"  # "checkin" | "checkout" | "toggle"


def _extract_checkin_params(raw: str) -> tuple[str, Optional[int]]:
    val = (raw or "").strip()
    driver_id: Optional[int] = None
    if "://" in val:
        from urllib.parse import urlparse, parse_qs
        parsed = urlparse(val)
        qs = parse_qs(parsed.query)
        raw_did = qs.get("driver_id", [None])[0]
        if raw_did is not None and str(raw_did).strip().isdigit():
            driver_id = int(str(raw_did).strip())
        if val.lower().startswith("web+routario://checkin/"):
            val = parsed.path.lstrip("/") or val[len("web+routario://checkin/"):].split("?", 1)[0]
        else:
            checkin_vals = qs.get("checkin")
            if checkin_vals:
                val = checkin_vals[0]
    return val.strip("/").strip(), driver_id


def _extract_checkin_token(raw: str) -> str:
    token, _ = _extract_checkin_params(raw)
    return token


@router.post("/checkin")
async def driver_checkin_by_token(
    req: DriverCheckinRequest,
    current_user: User = Depends(get_current_user),
):
    """Check in / check out of a vehicle using its QR/NFC `web+routario://checkin/<token>` token."""
    token, url_driver_id = _extract_checkin_params(req.token)
    if not token:
        raise HTTPException(status_code=400, detail="Missing check-in token")

    db = get_db()
    async with db.get_session() as session:
        res = await session.execute(
            select(Device)
            .where(Device.checkin_token == token)
            .options(selectinload(Device.users))
        )
        device = res.scalar_one_or_none()
        if not device:
            raise HTTPException(status_code=404, detail="Invalid or revoked check-in token")
        if not device.is_active:
            raise HTTPException(status_code=400, detail="Device is disabled")

        # Verify user access to this device
        has_access = (
            current_user.is_admin
            or (current_user.is_company_admin and current_user.company_id is not None and device.company_id == current_user.company_id)
            or any(u.id == current_user.id for u in (device.users or []))
        )
        if not has_access:
            raise HTTPException(status_code=403, detail="You do not have access to this vehicle")

        state = await session.get(DeviceState, device.id)
        can_pick_driver = current_user.is_admin or current_user.is_company_admin or user_has_permission(current_user, "manage_drivers")

        driver = None
        effective_driver_id = req.driver_id if req.driver_id is not None else url_driver_id
        if effective_driver_id is not None:
            driver = await session.get(Driver, effective_driver_id)
            if not driver:
                raise HTTPException(status_code=404, detail="Driver not found")
            if not can_pick_driver and driver.user_id != current_user.id:
                raise HTTPException(status_code=403, detail="Not allowed to select another driver")
            if not current_user.is_admin and driver.company_id != current_user.company_id:
                raise HTTPException(status_code=403, detail="Access denied")
        else:
            d_res = await session.execute(select(Driver).where(Driver.user_id == current_user.id))
            driver = d_res.scalars().first()

        if not driver:
            if can_pick_driver:
                q = select(Driver).order_by(Driver.name.asc())
                if not current_user.is_admin and current_user.company_id is not None:
                    q = q.where(Driver.company_id == current_user.company_id)
                all_drivers = (await session.execute(q)).scalars().all()
                return {
                    "status": "needs_driver",
                    "device_id": device.id,
                    "device_name": device.name,
                    "current_driver_id": state.current_driver_id if state else None,
                    "drivers": [{"id": d.id, "name": d.name} for d in all_drivers],
                }
            raise HTTPException(status_code=404, detail="No driver profile linked to your account")

        action = (req.action or "toggle").lower()
        current_id = state.current_driver_id if state else None
        if action == "checkout" or (action == "toggle" and current_id == driver.id):
            new_driver_id = None
            result_action = "checked_out"
        else:
            new_driver_id = driver.id
            result_action = "checked_in"

        if state:
            state.current_driver_id = new_driver_id
            if state.active_trip_id and new_driver_id is not None:
                trip = await session.get(Trip, state.active_trip_id)
                if trip:
                    trip.driver_id = new_driver_id
                    trip.driver_name = driver.name
                    trip.driver_avatar_url = driver.avatar_url
        else:
            state = DeviceState(device_id=device.id, current_driver_id=new_driver_id)
            session.add(state)
        await session.flush()

        device_id = device.id
        device_name = device.name
        driver_name = driver.name if new_driver_id is not None else None
        driver_avatar_url = driver.avatar_url if new_driver_id is not None else None

    try:
        from main import get_ws_manager, redis_pubsub
        from models.schemas import WSMessageType
        from datetime import timezone
        ws = get_ws_manager()
        message = {
            "type": WSMessageType.POSITION_UPDATE.value,
            "device_id": device_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": {
                "current_driver_id": new_driver_id,
                "current_driver_name": driver_name,
                "current_driver_avatar_url": driver_avatar_url,
            },
        }
        if redis_pubsub.available:
            await redis_pubsub.publish(f"device:{device_id}", message)
        else:
            await ws._broadcast_direct(device_id, message)
        await ws._send_to_user(current_user.id, json.dumps(message))
    except Exception:
        pass

    return {
        "status": result_action,
        "device_id": device_id,
        "device_name": device_name,
        "driver_id": new_driver_id,
        "driver_name": driver_name or driver.name,
    }


@router.post("/{driver_id}/avatar")
async def upload_driver_avatar(
    driver_id: int,
    file: UploadFile = File(...),
    current_user: User = Depends(require_permission("manage_drivers")),
):
    _require_admin_access(current_user)
    db = get_db()
    async with db.get_session() as session:
        driver = await session.get(Driver, driver_id)
        if not driver:
            raise HTTPException(status_code=404, detail="Driver not found")
        _check_driver_access(driver, current_user)
        if driver.user_id:
            raise HTTPException(
                status_code=400,
                detail="Driver is linked to a user account. Avatar is managed on the user profile.",
            )

        content_type = file.content_type or ""
        suffix = ALLOWED_DRIVER_ICON_TYPES.get(content_type.lower())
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
        if len(data) > MAX_DRIVER_ICON_BYTES:
            raise HTTPException(status_code=400, detail="Icon must be 5MB or smaller")

        DRIVER_AVATARS_DIR.mkdir(parents=True, exist_ok=True)
        if driver.icon_filename:
            old_path = DRIVER_AVATARS_DIR / driver.icon_filename
            try:
                if old_path.exists():
                    old_path.unlink()
            except OSError:
                pass

        filename = f"driver_{driver.id}_{int(time.time())}{suffix}"
        (DRIVER_AVATARS_DIR / filename).write_bytes(data)
        driver.icon_filename = filename
        await session.flush()
        await session.refresh(driver)
        driver.avatar_url = _resolve_driver_avatar(driver)

        return {
            "status": "ok",
            "avatar_url": driver.avatar_url,
            "icon_filename": driver.icon_filename,
        }


@router.delete("/{driver_id}/avatar")
async def delete_driver_avatar(
    driver_id: int,
    current_user: User = Depends(require_permission("manage_drivers")),
):
    _require_admin_access(current_user)
    db = get_db()
    async with db.get_session() as session:
        driver = await session.get(Driver, driver_id)
        if not driver:
            raise HTTPException(status_code=404, detail="Driver not found")
        _check_driver_access(driver, current_user)
        if driver.user_id:
            raise HTTPException(
                status_code=400,
                detail="Driver is linked to a user account. Avatar is managed on the user profile.",
            )

        if driver.icon_filename:
            path = DRIVER_AVATARS_DIR / driver.icon_filename
            try:
                if path.exists():
                    path.unlink()
            except OSError:
                pass
            driver.icon_filename = None
            await session.flush()
            await session.refresh(driver)

        driver.avatar_url = _resolve_driver_avatar(driver)
        return {
            "status": "ok",
            "avatar_url": driver.avatar_url,
            "icon_filename": None,
        }


@router.post("/default-icon")
async def upload_default_driver_icon(
    file: UploadFile = File(...),
    admin: User = Depends(require_admin),
):
    content_type = file.content_type or ""
    suffix = ALLOWED_DRIVER_ICON_TYPES.get(content_type.lower())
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
    if len(data) > MAX_DRIVER_ICON_BYTES:
        raise HTTPException(status_code=400, detail="Icon must be 5MB or smaller")

    defaults_dir = Path("web/uploads/avatars")
    defaults_dir.mkdir(parents=True, exist_ok=True)
    filename = f"default-driver_{int(time.time())}{suffix}"
    (defaults_dir / filename).write_bytes(data)

    icon_url = f"/uploads/avatars/{filename}"
    db = get_db()
    async with db.get_session() as session:
        setting = await session.get(SystemSetting, "default_driver_icon")
        if setting:
            setting.value = icon_url
            setting.updated_at = datetime.utcnow()
        else:
            session.add(SystemSetting(key="default_driver_icon", value=icon_url, updated_at=datetime.utcnow()))
        await session.commit()

    apply_setting_to_runtime("default_driver_icon", icon_url)
    return {"status": "ok", "default_driver_icon": icon_url}


@router.delete("/default-icon")
async def reset_default_driver_icon(
    admin: User = Depends(require_admin),
):
    fallback = "/icons/default-driver.svg"
    db = get_db()
    async with db.get_session() as session:
        setting = await session.get(SystemSetting, "default_driver_icon")
        if setting:
            setting.value = fallback
            setting.updated_at = datetime.utcnow()
            await session.commit()
    apply_setting_to_runtime("default_driver_icon", fallback)
    return {"status": "ok", "default_driver_icon": fallback}
