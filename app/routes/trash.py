"""
Super-Admin Trash / Recycle Bin Routes
Stores soft-deleted vehicles, geofences, and drivers for recovery before auto-purge.
"""
from datetime import datetime, timedelta
from typing import Any, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import select, update
from sqlalchemy.orm.attributes import flag_modified

from core.audit import write_audit_log
from core.auth import require_admin
from core.config import get_settings
from core.database import get_db
from core.gateway import sync_active_protocol_servers
from integrations.engine import wake_engine
from models import (
    AlertHistory,
    BillingPlan,
    Company,
    Device,
    Driver,
    Geofence,
    SimCard,
    TrashItem,
    Trip,
    User,
)

router = APIRouter(prefix="/api/trash", tags=["trash"])


async def hard_delete_trashed_entity(session, entity_type: str, entity_id: int) -> None:
    """Permanently delete a soft-deleted entity row when purging from Trash."""
    if entity_type == "geofence":
        gf = await session.get(Geofence, entity_id)
        if gf and gf.deleted_at is not None:
            await session.delete(gf)
    elif entity_type == "driver":
        drv = await session.get(Driver, entity_id)
        if drv and drv.deleted_at is not None:
            await session.execute(
                update(Trip)
                .where(Trip.driver_id == entity_id)
                .values(_driver_name=drv.name, _driver_avatar_url=drv.avatar_url)
            )
            await session.delete(drv)
    elif entity_type == "company":
        comp = await session.get(Company, entity_id)
        if comp and comp.deleted_at is not None:
            await session.delete(comp)
    elif entity_type == "user":
        u = await session.get(User, entity_id)
        if u and u.deleted_at is not None:
            await session.execute(update(Driver).where(Driver.user_id == entity_id).values(user_id=None))
            await session.delete(u)
    elif entity_type == "sim_card":
        sim = await session.get(SimCard, entity_id)
        if sim and sim.deleted_at is not None:
            await session.delete(sim)
    elif entity_type == "billing_plan":
        plan = await session.get(BillingPlan, entity_id)
        if plan and plan.deleted_at is not None:
            await session.execute(
                update(Company).where(Company.billing_plan_id == entity_id).values(billing_plan_id=None)
            )
            await session.delete(plan)


async def create_trash_item(
    session,
    *,
    entity_type: str,
    entity_id: int,
    name: str,
    company_id: Optional[int],
    deleted_by: Optional[User],
    snapshot: Optional[Dict[str, Any]] = None,
) -> TrashItem:
    settings_obj = get_settings()
    retention_days = max(1, int(getattr(settings_obj, "trash_retention_days", 7) or 7))
    now = datetime.utcnow()
    item = TrashItem(
        entity_type=entity_type,
        entity_id=entity_id,
        name=name,
        company_id=company_id,
        deleted_by_id=getattr(deleted_by, "id", None),
        deleted_by_name=getattr(deleted_by, "username", None),
        deleted_at=now,
        expires_at=now + timedelta(days=retention_days),
        snapshot=snapshot or {},
    )
    session.add(item)
    await session.flush()
    return item


@router.get("")
async def list_trash_items(current_user: User = Depends(require_admin)):
    """List all items in the Trash (Super Admin only)."""
    db = get_db()
    now = datetime.utcnow()
    async with db.get_session() as session:
        res = await session.execute(select(TrashItem).order_by(TrashItem.deleted_at.desc()))
        items = res.scalars().all()
        return [
            {
                "id": item.id,
                "entity_type": item.entity_type,
                "entity_id": item.entity_id,
                "name": item.name,
                "company_id": item.company_id,
                "deleted_by_name": item.deleted_by_name,
                "deleted_at": item.deleted_at.isoformat() if item.deleted_at else None,
                "expires_at": item.expires_at.isoformat() if item.expires_at else None,
                "days_remaining": max(0, (item.expires_at - now).days) if item.expires_at else 0,
                "snapshot": item.snapshot or {},
            }
            for item in items
        ]


@router.post("/{trash_id}/restore")
async def restore_trash_item(
    trash_id: int,
    request: Request,
    current_user: User = Depends(require_admin),
):
    """Restore a trashed vehicle, geofence, or driver (Super Admin only)."""
    db = get_db()
    entity_type = ""
    restored_id = None
    item_name = ""
    company_id = None

    async with db.get_session() as session:
        item = await session.get(TrashItem, trash_id)
        if not item:
            raise HTTPException(status_code=404, detail="Trash item not found")

        entity_type = item.entity_type
        item_name = item.name
        company_id = item.company_id
        snap = dict(item.snapshot or {})

        if entity_type == "device":
            dev = await session.get(Device, item.entity_id)
            if not dev:
                await session.delete(item)
                raise HTTPException(status_code=404, detail="Underlying vehicle record no longer exists")
            dev.deleted_at = None
            dev.is_active = bool(snap.get("was_active", True))
            restored_id = dev.id
        elif entity_type == "geofence":
            gf = await session.get(Geofence, item.entity_id)
            if gf:
                gf.deleted_at = None
                gf.is_active = bool(snap.get("is_active", True))
                restored_id = gf.id
            else:
                gf = Geofence(
                    name=snap.get("name") or item.name,
                    description=snap.get("description"),
                    polygon_wkt=snap.get("polygon_wkt") or "",
                    alert_on_enter=bool(snap.get("alert_on_enter", False)),
                    alert_on_exit=bool(snap.get("alert_on_exit", False)),
                    is_active=bool(snap.get("is_active", True)),
                    color=snap.get("color") or "#3388ff",
                    geometry_type=snap.get("geometry_type") or "polygon",
                    buffer_meters=int(snap.get("buffer_meters") or 50),
                    device_id=snap.get("device_id"),
                    user_id=snap.get("user_id"),
                )
                session.add(gf)
                await session.flush()
                restored_id = gf.id
        elif entity_type == "driver":
            drv = await session.get(Driver, item.entity_id)
            if drv:
                drv.deleted_at = None
                restored_id = drv.id
            else:
                drv = Driver(
                    name=snap.get("name") or item.name,
                    phone=snap.get("phone"),
                    license_number=snap.get("license_number"),
                    icon_filename=snap.get("icon_filename"),
                    company_id=snap.get("company_id"),
                    user_id=snap.get("user_id"),
                    notes=snap.get("notes"),
                    assignment_rule=snap.get("assignment_rule"),
                    assignment_vehicles=snap.get("assignment_vehicles"),
                    assignment_mode=snap.get("assignment_mode"),
                    assignment_grace_period=snap.get("assignment_grace_period"),
                    assignment_clear=snap.get("assignment_clear"),
                )
                session.add(drv)
                await session.flush()
                restored_id = drv.id
        elif entity_type == "company":
            comp = await session.get(Company, item.entity_id)
            if comp:
                comp.deleted_at = None
                restored_id = comp.id
            else:
                comp = Company(
                    name=snap.get("name") or item.name,
                    app_name=snap.get("app_name"),
                    login_slug=snap.get("login_slug"),
                    icon_filename=snap.get("icon_filename"),
                    badge_filename=snap.get("badge_filename"),
                    branding_version=int(snap.get("branding_version") or 1),
                    billing_plan_id=snap.get("billing_plan_id"),
                    billing_email=snap.get("billing_email"),
                    billing_status=snap.get("billing_status") or "active",
                )
                session.add(comp)
                await session.flush()
                restored_id = comp.id
        elif entity_type == "user":
            u = await session.get(User, item.entity_id)
            if u:
                u.deleted_at = None
                restored_id = u.id
            else:
                u = User(
                    username=snap.get("username") or item.name,
                    email=snap.get("email") or f"{item.name}@restored.local",
                    phone_number=snap.get("phone_number"),
                    password_hash=snap.get("password_hash") or "",
                    is_admin=bool(snap.get("is_admin", False)),
                    company_id=snap.get("company_id"),
                    is_company_admin=bool(snap.get("is_company_admin", False)),
                    is_driver=bool(snap.get("is_driver", True)),
                    permissions=snap.get("permissions"),
                    notification_channels=snap.get("notification_channels") if snap.get("notification_channels") is not None else {},
                    webhook_urls=snap.get("webhook_urls") or [],
                    timezone=snap.get("timezone") or "UTC",
                    language=snap.get("language") or "en",
                    units=snap.get("units") or "metric",
                    currency=snap.get("currency") or "EUR",
                    theme=snap.get("theme") or "dark",
                    sidebar_compact=bool(snap.get("sidebar_compact", False)),
                    time_format=snap.get("time_format") or "auto",
                    date_format=snap.get("date_format") or "auto",
                    avatar_filename=snap.get("avatar_filename"),
                )
                session.add(u)
                await session.flush()
                restored_id = u.id
        elif entity_type == "sim_card":
            sim = await session.get(SimCard, item.entity_id)
            if sim:
                sim.deleted_at = None
                restored_id = sim.id
            else:
                dev_id = snap.get("device_id")
                if dev_id is not None:
                    dev_row = await session.get(Device, dev_id)
                    existing_sim = (
                        await session.execute(select(SimCard.id).where(SimCard.device_id == dev_id))
                    ).scalar_one_or_none()
                    if not dev_row or dev_row.deleted_at is not None or existing_sim is not None:
                        dev_id = None
                sim = SimCard(
                    company_id=snap.get("company_id"),
                    device_id=dev_id,
                    provider_id=snap.get("provider_id"),
                    account_label=snap.get("account_label"),
                    credentials=snap.get("credentials") or {},
                    phone_number=snap.get("phone_number") or item.name,
                    iccid=snap.get("iccid"),
                    plan_name=snap.get("plan_name"),
                    balance=snap.get("balance"),
                    remaining_data_mb=snap.get("remaining_data_mb"),
                    currency=snap.get("currency") or "EUR",
                    expiry_date=snap.get("expiry_date"),
                )
                session.add(sim)
                await session.flush()
                restored_id = sim.id
        elif entity_type == "billing_plan":
            plan = await session.get(BillingPlan, item.entity_id)
            if plan:
                plan.deleted_at = None
                plan.is_active = bool(snap.get("is_active", True))
                restored_id = plan.id
            else:
                plan = BillingPlan(
                    name=snap.get("name") or item.name,
                    currency=snap.get("currency") or "EUR",
                    base_price_cents=int(snap.get("base_price_cents") or 0),
                    included_devices=int(snap.get("included_devices") or 0),
                    included_positions=int(snap.get("included_positions") or 0),
                    included_api_calls=int(snap.get("included_api_calls") or 0),
                    included_voip_calls=int(snap.get("included_voip_calls") or 0),
                    price_per_device_cents=int(snap.get("price_per_device_cents") or 0),
                    price_per_1000_positions_cents=int(snap.get("price_per_1000_positions_cents") or 0),
                    price_per_1000_api_calls_cents=int(snap.get("price_per_1000_api_calls_cents") or 0),
                    price_per_voip_call_cents=int(snap.get("price_per_voip_call_cents") or 0),
                    is_active=bool(snap.get("is_active", True)),
                )
                session.add(plan)
                await session.flush()
                restored_id = plan.id
        elif entity_type == "alert":
            target_uid = snap.get("user_id")
            if not target_uid or not await session.get(User, target_uid):
                raise HTTPException(status_code=400, detail="Alert owner user no longer exists")
            dev_id = snap.get("device_id")
            if dev_id is not None and not await session.get(Device, dev_id):
                dev_id = None
            alert_row = AlertHistory(
                user_id=target_uid,
                device_id=dev_id,
                alert_type=snap.get("alert_type") or "custom",
                severity=snap.get("severity") or "info",
                message=snap.get("message") or item.name,
                latitude=snap.get("latitude"),
                longitude=snap.get("longitude"),
                address=snap.get("address"),
                alert_metadata=snap.get("alert_metadata") or {},
                is_read=bool(snap.get("is_read", False)),
                read_at=datetime.fromisoformat(snap["read_at"]) if snap.get("read_at") else None,
                is_acknowledged=bool(snap.get("is_acknowledged", False)),
                created_at=datetime.fromisoformat(snap["created_at"]) if snap.get("created_at") else datetime.utcnow(),
            )
            session.add(alert_row)
            await session.flush()
            restored_id = alert_row.id
        elif entity_type == "notification":
            target_uid = snap.get("user_id")
            target_user = await session.get(User, target_uid) if target_uid else None
            if not target_user:
                raise HTTPException(status_code=400, detail="Notification owner user no longer exists")
            channel = snap.get("channel")
            if not isinstance(channel, dict):
                raise HTTPException(status_code=400, detail="Invalid notification channel snapshot")
            existing = list(target_user.notification_channels) if isinstance(target_user.notification_channels, list) else []
            ch_id = channel.get("id")
            already = any(
                isinstance(c, dict) and ((ch_id and c.get("id") == ch_id) or (c.get("name") == channel.get("name") and c.get("url") == channel.get("url")))
                for c in existing
            )
            if not already:
                existing.append(channel)
            target_user.notification_channels = existing
            await session.flush()
            restored_id = target_user.id
        elif entity_type == "alert_rule":
            target_dev_id = snap.get("device_id")
            dev = await session.get(Device, target_dev_id) if target_dev_id else None
            if not dev or dev.deleted_at is not None:
                raise HTTPException(status_code=400, detail="Target vehicle no longer exists or is in Trash")
            row = snap.get("row")
            if not isinstance(row, dict):
                raise HTTPException(status_code=400, detail="Invalid alert rule snapshot")
            cfg = dict(dev.config) if isinstance(dev.config, dict) else {}
            rows = list(cfg.get("alert_rows") or [])
            rows.append(row)
            cfg["alert_rows"] = rows
            dev.config = cfg
            flag_modified(dev, "config")
            await session.flush()
            restored_id = dev.id
        else:
            raise HTTPException(status_code=400, detail=f"Unsupported trash type: {entity_type}")

        await session.delete(item)
        await session.flush()

    if entity_type == "device":
        await sync_active_protocol_servers()
        wake_engine()

    await write_audit_log(
        "trash.restored",
        actor=current_user,
        company_id=company_id,
        target_type=entity_type,
        target_id=restored_id,
        request=request,
        metadata={"name": item_name, "trash_id": trash_id},
    )
    return {"ok": True, "entity_type": entity_type, "restored_id": restored_id}


@router.delete("/{trash_id}")
async def purge_trash_item(
    trash_id: int,
    request: Request,
    current_user: User = Depends(require_admin),
):
    """Permanently delete a single item from Trash (Super Admin only)."""
    db = get_db()
    device_id_to_delete: Optional[int] = None
    entity_type = ""
    item_name = ""

    async with db.get_session() as session:
        item = await session.get(TrashItem, trash_id)
        if not item:
            raise HTTPException(status_code=404, detail="Trash item not found")
        entity_type = item.entity_type
        item_name = item.name
        if entity_type == "device":
            device_id_to_delete = item.entity_id
        else:
            await hard_delete_trashed_entity(session, entity_type, item.entity_id)
        await session.delete(item)
        await session.flush()

    if device_id_to_delete is not None:
        await db.delete_device(device_id_to_delete)

    await write_audit_log(
        "trash.purged",
        actor=current_user,
        target_type=entity_type,
        target_id=trash_id,
        request=request,
        metadata={"name": item_name},
    )
    return {"ok": True}


@router.delete("")
async def empty_trash(
    request: Request,
    current_user: User = Depends(require_admin),
):
    """Permanently delete all items in Trash (Super Admin only)."""
    db = get_db()
    device_ids: list[int] = []
    purged_count = 0

    async with db.get_session() as session:
        res = await session.execute(select(TrashItem))
        items = res.scalars().all()
        for item in items:
            if item.entity_type == "device":
                device_ids.append(item.entity_id)
            else:
                await hard_delete_trashed_entity(session, item.entity_type, item.entity_id)
            await session.delete(item)
            purged_count += 1
        await session.flush()

    for dev_id in device_ids:
        await db.delete_device(dev_id)

    await write_audit_log(
        "trash.emptied",
        actor=current_user,
        target_type="trash",
        target_id="all",
        request=request,
        metadata={"purged_count": purged_count},
    )
    return {"ok": True, "purged_count": purged_count}
