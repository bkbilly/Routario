"""
Alert Routes
Alert history and type definitions.

Access rules:
  GET  /api/alerts/types    → any authenticated user
  GET  /api/alerts          → returns only the caller's alerts (token-derived)
  POST /api/alerts/{id}/read → caller must own the alert
  DELETE /api/alerts/{id}   → caller must own the alert
"""
import logging
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query, Depends
from pydantic import BaseModel

from core.database import get_db
from core.auth import get_current_user
from models import AlertHistory, User
from routes.trash import create_trash_item
from models.schemas import AlertResponse
from alerts import ALERT_DEFINITIONS_PUBLIC
from sqlalchemy import select

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/alerts", tags=["alerts"])


@router.get("/types")
async def get_alert_types(current_user: User = Depends(get_current_user)):
    """Return all registered alert type definitions. Any authenticated user."""
    result = {}
    for key, d in ALERT_DEFINITIONS_PUBLIC.items():
        result[key] = {
            "label":    d.label,
            "desc":     d.description,
            "icon":     d.icon,
            "severity": d.severity.value if hasattr(d.severity, "value") else d.severity,
            "fields": [
                {
                    "key":          f.key,
                    "label":        f.label,
                    "field_type":   f.field_type,
                    "default":      f.default,
                    "unit":         f.unit,
                    "min_value":    f.min_value,
                    "max_value":    f.max_value,
                    "options":      f.options,
                    "required":     f.required,
                    "help_text":    f.help_text,
                    "updates_field": f.updates_field,
                    "show_if":       f.show_if,
                }
                for f in d.fields
            ],
        }
    return result


@router.get("/report")
async def get_alerts_report(
    user_ids: List[int]        = Query(default=[]),
    device_ids: List[int]      = Query(default=[]),
    start_date: Optional[datetime] = Query(None),
    end_date: Optional[datetime]   = Query(None),
    alert_type: Optional[str]  = Query(None),
    limit: int                 = Query(500, ge=1, le=2000),
    offset: int                = Query(0, ge=0),
    current_user: User         = Depends(get_current_user),
):
    """
    Alert report with cross-user scoping.
    - Super admin  : all users by default; filter with user_ids.
    - Company admin: scoped to their company; filter with user_ids.
    - Regular user : always own alerts only; user_ids ignored.
    """
    db = get_db()

    if current_user.is_admin:
        effective_user_ids = user_ids  # empty = all users
    elif current_user.is_company_admin:
        async with db.get_session() as session:
            result = await session.execute(
                select(User.id).where(User.company_id == current_user.company_id)
            )
            company_ids = {r[0] for r in result.all()}
        effective_user_ids = (
            [uid for uid in user_ids if uid in company_ids] if user_ids
            else list(company_ids)
        )
        if not effective_user_ids:
            return []
    else:
        effective_user_ids = [current_user.id]

    return await db.get_alerts_report(
        user_ids=effective_user_ids,
        device_ids=device_ids,
        start_date=start_date,
        end_date=end_date,
        alert_type=alert_type,
        limit=limit,
        offset=offset,
    )


async def _resolve_managed_user_ids(db, current_user: User) -> Optional[List[int]]:
    """Return user IDs managed by current_user, or None for super-admin (all users)."""
    if current_user.is_admin:
        return None
    if current_user.is_company_admin and current_user.company_id is not None:
        async with db.get_session() as session:
            result = await session.execute(
                select(User.id).where(User.company_id == current_user.company_id)
            )
            return [r[0] for r in result.all()]
    return [current_user.id]


@router.get("/has-managed-users")
async def has_managed_users(
    current_user: User = Depends(get_current_user),
):
    if not (current_user.is_admin or (current_user.is_company_admin and current_user.company_id is not None)):
        return {"has_managed_users": False}
    db = get_db()
    async with db.get_session() as session:
        query = select(User.id).where(User.id != current_user.id)
        if not current_user.is_admin:
            query = query.where(User.company_id == current_user.company_id)
        result = await session.execute(query.limit(1))
        return {"has_managed_users": result.first() is not None}


@router.get("", response_model=List[AlertResponse])
async def get_alerts(
    unread_only: bool = Query(False),
    read_only: bool = Query(False),
    include_users: bool = Query(False),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    current_user: User = Depends(get_current_user),
):
    db = get_db()
    include_all_users = False
    user_ids: Optional[List[int]] = None
    if include_users and (current_user.is_admin or current_user.is_company_admin):
        managed = await _resolve_managed_user_ids(db, current_user)
        if managed is None:
            include_all_users = True
        else:
            user_ids = managed

    return await db.get_user_alerts(
        current_user.id,
        unread_only=unread_only,
        read_only=read_only,
        limit=limit,
        offset=offset,
        user_ids=user_ids,
        include_all_users=include_all_users,
    )


async def _get_alert_owned(alert_id: int, current_user: User):
    """Fetch alert and verify ownership. Raises 404/403 as appropriate."""
    db = get_db()
    async with db.get_session() as session:
        result = await session.execute(
            select(AlertHistory).where(AlertHistory.id == alert_id)
        )
        alert = result.scalar_one_or_none()
        if not alert:
            raise HTTPException(status_code=404, detail="Alert not found")
        if current_user.is_admin or alert.user_id == current_user.id:
            return alert
        if current_user.is_company_admin and current_user.company_id is not None:
            owner_res = await session.execute(
                select(User.company_id).where(User.id == alert.user_id)
            )
            owner_company_id = owner_res.scalar_one_or_none()
            if owner_company_id == current_user.company_id:
                return alert
    raise HTTPException(status_code=403, detail="Forbidden")


@router.post("/read-all")
async def mark_all_alerts_read(
    current_user: User = Depends(get_current_user),
):
    db = get_db()
    count = await db.mark_all_alerts_read(current_user.id)
    try:
        from main import ws_manager
        await ws_manager.broadcast_alerts_cleared(user_id=current_user.id)
    except Exception as exc:
        logger.debug("Failed broadcasting alerts_cleared: %s", exc)
    return {"status": "success", "count": count}


@router.post("/{alert_id}/read")
async def mark_alert_read(
    alert_id: int,
    current_user: User = Depends(get_current_user),
):
    alert = await _get_alert_owned(alert_id, current_user)
    db = get_db()
    success = await db.mark_alert_read(alert_id)
    if not success:
        raise HTTPException(status_code=404, detail="Alert not found")
    try:
        from main import ws_manager
        await ws_manager.broadcast_alert_dismissed(
            alert_id=alert_id, user_id=alert.user_id, device_id=alert.device_id
        )
    except Exception as exc:
        logger.debug("Failed broadcasting alert_dismissed: %s", exc)
    return {"status": "success"}


@router.delete("/{alert_id}")
async def delete_alert(
    alert_id: int,
    current_user: User = Depends(get_current_user),
):
    alert = await _get_alert_owned(alert_id, current_user)
    db = get_db()
    async with db.get_session() as session:
        row = await session.get(AlertHistory, alert_id)
        if not row:
            raise HTTPException(status_code=404, detail="Alert not found")
        await create_trash_item(
            session,
            entity_type="alert",
            entity_id=row.id,
            name=f"{row.alert_type}: {(row.message or '')[:60]}",
            company_id=None,
            deleted_by=current_user,
            snapshot={
                "user_id": row.user_id,
                "device_id": row.device_id,
                "alert_type": row.alert_type,
                "severity": row.severity,
                "message": row.message,
                "latitude": row.latitude,
                "longitude": row.longitude,
                "address": row.address,
                "alert_metadata": row.alert_metadata or {},
                "is_read": row.is_read,
                "read_at": row.read_at.isoformat() if row.read_at else None,
                "is_acknowledged": row.is_acknowledged,
                "created_at": row.created_at.isoformat() if row.created_at else None,
            },
        )
        await session.delete(row)
    try:
        from main import ws_manager
        await ws_manager.broadcast_alert_dismissed(
            alert_id=alert_id, user_id=alert.user_id, device_id=alert.device_id
        )
    except Exception as exc:
        logger.debug("Failed broadcasting alert_dismissed: %s", exc)
    return {"status": "deleted"}


class AlertTestTriggerRequest(BaseModel):
    device_id: int
    alert_type: str = "custom"
    rule_name: Optional[str] = None
    severity: Optional[str] = "warning"
    message: Optional[str] = None
    params: Optional[Dict[str, Any]] = None
    channels: Optional[List[str]] = None
    notify_user_ids: Optional[List[int]] = None
    send_push: Optional[bool] = True
    send_email: Optional[bool] = False
    send_voip: Optional[bool] = False


@router.post("/test-trigger")
async def trigger_test_alert(
    req: AlertTestTriggerRequest,
    current_user: User = Depends(get_current_user),
):
    """
    Manually trigger a test alert for a device and alert rule,
    dispatching notifications to all configured channels and saving history.
    """
    db = get_db()
    # 1. Fetch device and verify user access
    device = await db.get_device_by_id(req.device_id)
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")

    if not current_user.is_admin:
        if current_user.is_company_admin:
            if device.company_id != current_user.company_id:
                raise HTTPException(status_code=403, detail="Forbidden")
        else:
            user_devices = await db.get_user_devices(current_user.id)
            if not any(d.id == req.device_id for d in user_devices):
                raise HTTPException(status_code=403, detail="Forbidden")

    # 2. Determine target users
    notify_users = []
    if req.notify_user_ids:
        try:
            target_uids = [int(uid) for uid in req.notify_user_ids if str(uid).isdigit()]
            if target_uids:
                notify_users = await db.get_users_by_ids(target_uids)
        except Exception:
            pass
    if not notify_users and getattr(device, 'users', None):
        notify_users = list(device.users)
    if not notify_users:
        notify_users = [current_user]

    # 3. Format realistic alert message matching real alerts
    alert_label = req.rule_name or req.alert_type.replace("_", " ").title()
    if req.message:
        msg = req.message
    else:
        k = (req.alert_type or "").lower()
        p = req.params or {}
        if k in ("speed", "speeding"):
            lim = p.get("speed_limit") or p.get("limit") or p.get("speed_tolerance") or 90
            try:
                lim_f = float(lim)
                msg = f"Speeding: {lim_f + 12:.1f} km/h — road limit {lim_f:.0f} km/h."
            except Exception:
                msg = f"Speed limit exceeded (> {lim} km/h)."
        elif k in ("idle", "idling"):
            t = p.get("idle_timeout_minutes") or p.get("duration") or 10
            msg = f"Idle Alert: Vehicle idling for {int(t)} min."
        elif k in ("low_battery", "battery"):
            if str(p.get("battery_type") or "").lower() == "ev_soc":
                soc_thr = float(p.get("soc_threshold") or 20)
                msg = f"Low EV Battery: {max(1, int(soc_thr - 5))}% (threshold {int(soc_thr)}%)"
            else:
                v = p.get("voltage_threshold") or p.get("voltage") or 11.8
                try:
                    v_f = float(v)
                    msg = f"Low Battery: {v_f - 0.4:.2f}V (threshold {v_f:.1f}V)"
                except Exception:
                    msg = f"Low Battery detected for vehicle {device.name}."
        elif k in ("offline", "disconnect"):
            h = p.get("offline_timeout_hours") or 2
            msg = f"Device offline for over {h}h."
        elif k in ("towing", "movement"):
            m = p.get("towing_threshold_meters") or 50
            msg = f"Towing Alert: Vehicle moved {int(m)}m while parked."
        elif k in ("geofence", "geofencing", "geofence_alert"):
            gf_id = p.get("geofence_id")
            gf_name = p.get("geofence_name") or p.get("zone_name")
            if not gf_name and gf_id:
                try:
                    all_gf = await db.get_geofences(device_id=device.id)
                    found_gf = next((g for g in all_gf if str(g.id) == str(gf_id)), None)
                    if not found_gf and current_user.company_id:
                        all_gf_comp = await db.get_geofences(company_id=current_user.company_id)
                        found_gf = next((g for g in all_gf_comp if str(g.id) == str(gf_id)), None)
                    if found_gf:
                        gf_name = found_gf.name
                except Exception:
                    pass
            if not gf_name:
                gf_name = f"Geofence #{gf_id}" if gf_id else "Main Yard"

            p["geofence_name"] = gf_name
            ev_type = str(p.get("event_type") or "enter").lower()
            ev_verb = "Entered" if ev_type in ("enter", "both") else "Exited"
            msg = f"Geofence {ev_verb}: {gf_name}"
        elif k in ("proximity", "proximity_alert"):
            target_id = p.get("target_device_id")
            target_name = p.get("target_device_name")
            if not target_name and target_id:
                try:
                    t_dev = await db.get_device_by_id(int(target_id))
                    if t_dev:
                        target_name = t_dev.name
                except Exception:
                    pass
            if not target_name:
                target_name = f"Vehicle #{target_id}" if target_id else "Target Vehicle"
            p["target_device_name"] = target_name
            dist_m = int(float(p.get("distance_meters") or 500))
            ev_type = str(p.get("event_type") or "enter").lower()
            if ev_type == "exit":
                msg = f"Proximity Alert: {device.name} moved away from {target_name} ({dist_m + 120}m > {dist_m}m)."
            else:
                msg = f"Proximity Alert: {device.name} came within {dist_m}m of {target_name} ({max(10, dist_m // 2)}m)."
        elif k == "device_event":
            raw_label = p.get("event_label") or p.get("sensor_key") or "Device Event"
            label = raw_label.replace("_", " ").title()
            alert_label = label
            msg = f"{label}: reported by device."
        elif k in ("no_driver", "driver"):
            msg = "Unauthorized movement without driver identified (speed 45 km/h)."
        elif k.startswith("maint"):
            m_type = p.get("maintenance_type") or "service"
            custom_lbl = p.get("custom_label")
            if m_type == "custom" and custom_lbl:
                lbl = custom_lbl
            else:
                m_map = {
                    "service": "Service",
                    "oil_change": "Oil Change",
                    "tire_change": "Tire Change",
                    "brake_service": "Brake Service",
                    "air_filter": "Air Filter",
                }
                lbl = m_map.get(m_type, m_type.replace("_", " ").title())
            msg = f"Maintenance Due: {lbl} is due now!"
        elif req.rule_name:
            msg = f"{req.rule_name} triggered."
        else:
            msg = f"{alert_label} alert triggered."

    # 4. Resolve channels
    channels = list(req.channels) if req.channels is not None else []
    if not channels and device.config:
        cfg_channels = device.config.get("alert_channels", {})
        if req.alert_type in cfg_channels:
            channels = cfg_channels[req.alert_type]

    # 5. Create AlertHistory record
    from models.schemas import AlertCreate, AlertType, Severity

    try:
        if k in ("proximity", "proximity_alert"):
            ev_type = str((req.params or {}).get("event_type") or "enter").lower()
            type_enum = AlertType.PROXIMITY_EXIT if ev_type == "exit" else AlertType.PROXIMITY_ENTER
        else:
            type_enum = AlertType(req.alert_type)
    except Exception:
        type_enum = AlertType.CUSTOM

    try:
        sev_enum = Severity(req.severity)
    except Exception:
        sev_enum = Severity.WARNING

    effective_rule_name = req.rule_name
    if not effective_rule_name or effective_rule_name.strip().lower() in ("device_event", "device event"):
        effective_rule_name = alert_label

    alert_meta = {
        "rule_name": effective_rule_name,
        "event_label": (req.params or {}).get("event_label") or alert_label,
        "sensor_key": (req.params or {}).get("sensor_key", ""),
        "config_key": "device_event" if k == "device_event" else req.alert_type,
        "is_test": True,
        "triggered_by": current_user.username,
        "selected_channels": channels,
        "channel_status": [],
        "params": req.params or {},
    }
    if req.params:
        if "geofence_name" in req.params:
            alert_meta["geofence_name"] = req.params["geofence_name"]
        if "geofence_id" in req.params:
            alert_meta["geofence_id"] = req.params["geofence_id"]
        if "target_device_name" in req.params:
            alert_meta["target_device_name"] = req.params["target_device_name"]
        if "target_device_id" in req.params:
            alert_meta["target_device_id"] = req.params["target_device_id"]

    dev_state = await db.get_device_state(device.id)
    lat = dev_state.last_latitude if dev_state else None
    lon = dev_state.last_longitude if dev_state else None
    addr = dev_state.last_address if dev_state else None

    # 5. Create AlertHistory records for target users and dispatch notifications
    from core.alert_engine import get_alert_engine

    alert_data = {
        "type": type_enum,
        "severity": sev_enum,
        "message": msg,
        "latitude": lat,
        "longitude": lon,
        "channels": channels,
        "send_push": req.send_push if req.send_push is not None else True,
        "send_email": req.send_email if req.send_email is not None else False,
        "alert_metadata": alert_meta,
    }

    engine = get_alert_engine()
    created_alerts = []
    for target_user in notify_users:
        user_alert = await db.create_alert(
            AlertCreate(
                user_id=target_user.id,
                device_id=device.id,
                alert_type=req.alert_type,
                severity=sev_enum.value,
                message=msg,
                latitude=lat,
                longitude=lon,
                address=addr,
                alert_metadata=dict(alert_meta),
            )
        )
        created_alerts.append(user_alert)
        try:
            await engine._send_notification(
                user=target_user,
                device=device,
                alert_data=alert_data,
                alert_id=user_alert.id,
            )
        except Exception as e:
            logger.error("Test alert notification dispatch failed for user %s: %s", getattr(target_user, 'id', None), e, exc_info=True)

    # 6. Broadcast via WebSocket to notify_users and current_user
    try:
        from main import handle_new_alert
        if created_alerts:
            target_ids = [int(u.id) for u in notify_users if getattr(u, 'id', None) is not None]
            if current_user and current_user.id not in target_ids:
                target_ids.append(int(current_user.id))
            await handle_new_alert(created_alerts[0], notify_user_ids=target_ids)
    except Exception as exc:
        logger.error("Failed to broadcast alert via WebSocket: %s", exc, exc_info=True)

    # 7. Fetch updated alert with channel_status
    primary_alert = created_alerts[0] if created_alerts else None
    if primary_alert:
        async with db.get_session() as session:
            refreshed = await session.get(AlertHistory, primary_alert.id)
            final_meta = refreshed.alert_metadata or {} if refreshed else alert_meta
    else:
        final_meta = alert_meta

    return {
        "id": primary_alert.id if primary_alert else None,
        "device_id": device.id,
        "device_name": device.name,
        "alert_type": req.alert_type,
        "severity": sev_enum.value,
        "message": msg,
        "is_read": False,
        "created_at": primary_alert.created_at.isoformat() if primary_alert and primary_alert.created_at else None,
        "alert_metadata": final_meta,
        "channel_status": final_meta.get("channel_status", []),
    }