"""
Device Routes
CRUD and state operations for GPS devices.

Access rules:
  GET  /api/devices/all      → admin only
  GET  /api/devices          → returns caller's own devices (token-derived, not query param)
  POST /api/devices          → admin only
  GET  /api/devices/{id}     → must have device access
  PUT  /api/devices/{id}     → must have device access
  DELETE /api/devices/{id}   → admin only
  GET  /api/devices/{id}/state      → must have device access
  GET  /api/devices/{id}/statistics → must have device access
  GET  /api/devices/{id}/trips      → must have device access
"""
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, HTTPException, Query, Depends, Request
from sqlalchemy import select, update, and_
from sqlalchemy.orm import selectinload

from core.database import get_db
from core.gateway import sync_active_protocol_servers
from core.auth import get_current_user, require_admin, require_company_admin, verify_device_access, require_permission
from core.audit import write_audit_log
from integrations.engine import clear_device_state, evict_auth_cache, wake_engine
from integrations.integration_model import IntegrationAccount
from models import User, Device, DeviceState, user_device_association, SimCard, PositionRecord, Trip
from models.models import Driver
from models.schemas import DeviceCreate, DeviceResponse, DeviceStateResponse, TripResponse, UserResponse

router = APIRouter(prefix="/api/devices", tags=["devices"])


@router.get("/all", response_model=List[DeviceResponse])
async def get_all_devices(
    is_active: Optional[bool] = Query(None),
    caller: User = Depends(require_company_admin),
    _: User = Depends(require_permission("view_devices")),
):
    """Return devices. Super admin sees all; company admin sees their company's."""
    db = get_db()
    async with db.get_session() as session:
        q = select(Device).where(Device.deleted_at.is_(None)).options(
            selectinload(Device.state).selectinload(DeviceState.current_driver),
            selectinload(Device.sim_card),
            selectinload(Device.company),
        )
        if not caller.is_admin:
            q = q.where(Device.company_id == caller.company_id)
        if is_active is not None:
            q = q.where(Device.is_active == is_active)
        result = await session.execute(q)
        return result.scalars().all()


@router.get("", response_model=List[DeviceResponse])
async def get_devices(
    is_active: Optional[bool] = Query(None),
    current_user: User = Depends(get_current_user),
):
    """Return devices for the caller. Company admins see all company devices."""
    db = get_db()
    if current_user.is_admin:
        async with db.get_session() as session:
            q = select(Device).where(Device.deleted_at.is_(None)).options(
                selectinload(Device.state).selectinload(DeviceState.current_driver),
                selectinload(Device.sim_card),
                selectinload(Device.company),
            )
            if is_active is not None:
                q = q.where(Device.is_active == is_active)
            result = await session.execute(q)
            return result.scalars().all()
    if current_user.is_company_admin and current_user.company_id is not None:
        async with db.get_session() as session:
            q = select(Device).where(
                Device.company_id == current_user.company_id,
                Device.deleted_at.is_(None),
            ).options(
                selectinload(Device.state).selectinload(DeviceState.current_driver),
                selectinload(Device.sim_card),
                selectinload(Device.company),
            )
            if is_active is not None:
                q = q.where(Device.is_active == is_active)
            result = await session.execute(q)
            return result.scalars().all()
    return await db.get_user_devices(current_user.id, is_active=is_active)


@router.post("", response_model=DeviceResponse)
async def create_device(
    device_data: DeviceCreate,
    request: Request,
    assign_to: Optional[int] = Query(None, description="User ID to assign device to"),
    caller: User = Depends(require_permission("edit_devices")),
):
    """Create a new device."""
    if not (caller.is_admin or caller.is_company_admin):
        raise HTTPException(status_code=403, detail="Regular users cannot create devices")
    if not caller.is_admin:
        device_data.company_id = caller.company_id  # force company for non-super admins

    db = get_db()
    existing = await db.get_device_by_imei(device_data.imei)
    if existing:
        raise HTTPException(status_code=400, detail="IMEI already exists")
    async with db.get_session() as session:
        trashed = (await session.execute(
            select(Device.id).where(Device.imei == device_data.imei, Device.deleted_at.is_not(None))
        )).scalar_one_or_none()
        if trashed is not None:
            raise HTTPException(
                status_code=400,
                detail="A device with this IMEI is in Trash. Restore or permanently delete it first.",
            )

    device = await db.create_device(device_data)
    if device_data.sim_card_id:
        async with db.get_session() as session:
            # Detach any other sim assigned to this device
            await session.execute(
                update(SimCard).where(SimCard.device_id == device.id).values(device_id=None)
            )
            # Assign requested sim
            await session.execute(
                update(SimCard).where(SimCard.id == device_data.sim_card_id).values(device_id=device.id)
            )
    target_user = assign_to if assign_to else caller.id
    await db.add_device_to_user(target_user, device.id)
    await sync_active_protocol_servers()
    wake_engine()
    await write_audit_log("device.created", actor=caller, company_id=device.company_id, target_type="device", target_id=device.id, request=request, metadata={"imei": device.imei, "protocol": device.protocol})
    created_device = await db.get_device_by_id(device.id)
    return created_device if created_device else device


@router.get("/{device_id}", response_model=DeviceResponse)
async def get_device(
    device_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("view_devices")),
):
    db = get_db()
    device = await db.get_device_by_id(device_id)
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    return device


@router.put("/{device_id}", response_model=DeviceResponse)
async def update_device(
    device_id: int,
    device_data: DeviceCreate,
    request: Request,
    new_odometer: Optional[float] = Query(None),
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("edit_devices")),
):
    db = get_db()
    old_device = await db.get_device_by_id(device_id)
    if not (caller.is_admin or caller.is_company_admin):
        if old_device:
            device_data.imei       = old_device.imei
            device_data.protocol   = old_device.protocol
            device_data.company_id = old_device.company_id
    elif not caller.is_admin:
        # Company admins can change IMEI and protocol but not company assignment
        if old_device:
            device_data.company_id = old_device.company_id

    # If protocol is changed to a native protocol (non-integration), remove integration config
    from integrations.registry import IntegrationRegistry
    if device_data.protocol and not IntegrationRegistry.is_integration(device_data.protocol):
        if isinstance(device_data.config, dict) and "integration" in device_data.config:
            device_data.config.pop("integration", None)

    old_alert_rows = (
        list((old_device.config or {}).get("alert_rows") or [])
        if old_device and isinstance(old_device.config, dict)
        else []
    )

    device = await db.update_device(device_id, device_data)
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")

    if old_alert_rows:
        new_cfg = (
            device_data.config.model_dump()
            if hasattr(device_data.config, "model_dump")
            else (device_data.config if isinstance(device_data.config, dict) else {})
        )
        new_alert_rows = list(new_cfg.get("alert_rows") or [])

        def _alert_sig(r):
            if not isinstance(r, dict):
                return None
            return (
                r.get("alertKey"),
                r.get("name"),
                r.get("rule"),
                str(r.get("value")) if r.get("value") is not None else None,
            )

        remaining_sigs = [_alert_sig(r) for r in new_alert_rows if isinstance(r, dict)]
        removed_alerts = []
        for row in old_alert_rows:
            sig = _alert_sig(row)
            if sig is None:
                continue
            if sig in remaining_sigs:
                remaining_sigs.remove(sig)
            else:
                removed_alerts.append(row)

        if removed_alerts:
            from routes.trash import create_trash_item
            async with db.get_session() as session:
                for row in removed_alerts:
                    label = row.get("name") or row.get("alertKey") or "Alert"
                    await create_trash_item(
                        session,
                        entity_type="alert_rule",
                        entity_id=device_id,
                        name=f"{device.name}: {label}",
                        company_id=device.company_id,
                        deleted_by=caller,
                        snapshot={"device_id": device_id, "device_name": device.name, "row": row},
                    )

    can_manage_sim = caller.is_admin or (
        caller.is_company_admin and "manage_sim_cards" in (caller.permissions or [])
    )
    if can_manage_sim and "sim_card_id" in device_data.model_fields_set:
        async with db.get_session() as session:
            # Detach any existing sim card from this device
            await session.execute(
                update(SimCard).where(SimCard.device_id == device_id).values(device_id=None)
            )
            if device_data.sim_card_id:
                # Assign new sim card
                await session.execute(
                    update(SimCard).where(SimCard.id == device_data.sim_card_id).values(device_id=device_id)
                )

    if old_device and old_device.imei:
        clear_device_state(old_device.imei)

    if not device_data.is_active:
        from core.gateway import disconnect_device
        if old_device and old_device.imei:
            disconnect_device(old_device.imei)
        async with db.get_session() as session:
            await session.execute(
                update(DeviceState)
                .where(DeviceState.device_id == device_id)
                .values(is_online=False)
            )

    if new_odometer is not None:
        async with db.get_session() as session:
            await session.execute(
                update(DeviceState)
                .where(DeviceState.device_id == device_id)
                .values(total_odometer=new_odometer)
            )
    await sync_active_protocol_servers()
    wake_engine()
    await write_audit_log("device.updated", actor=caller, company_id=device.company_id, target_type="device", target_id=device.id, request=request)
    updated_device = await db.get_device_by_id(device_id)
    return updated_device if updated_device else device


@router.delete("/{device_id}")
async def delete_device(device_id: int, request: Request, caller: User = Depends(verify_device_access), _: User = Depends(require_permission("edit_devices"))):
    """Move a device to the Super Admin Trash (soft-delete until retention expiry)."""
    from routes.trash import create_trash_item

    db = get_db()
    device = await db.get_device_by_id(device_id)
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")

    imei          = device.imei
    intg          = (device.config or {}).get("integration") or {}
    provider_id   = intg.get("provider")
    account_label = intg.get("account_label", "")
    owner_ids     = [u.id for u in (device.users or [])]
    was_active    = bool(device.is_active)

    async with db.get_session() as session:
        dev_row = await session.get(Device, device_id)
        if not dev_row or dev_row.deleted_at is not None:
            raise HTTPException(status_code=404, detail="Device not found")
        dev_row.deleted_at = datetime.utcnow()
        dev_row.is_active = False
        await create_trash_item(
            session,
            entity_type="device",
            entity_id=dev_row.id,
            name=dev_row.name,
            company_id=dev_row.company_id,
            deleted_by=caller,
            snapshot={
                "imei": dev_row.imei,
                "protocol": dev_row.protocol,
                "license_plate": dev_row.license_plate,
                "was_active": was_active,
            },
        )
        await session.flush()

    await write_audit_log("device.deleted", actor=caller, company_id=device.company_id, target_type="device", target_id=device_id, request=request, metadata={"imei": imei, "trashed": True})

    # Clear in-memory polling state for this IMEI
    clear_device_state(imei)
    await sync_active_protocol_servers()
    wake_engine()

    # If this was an integration device, clean up the IntegrationAccount when
    # no other device belonging to the same user still references it.
    if provider_id:
        for user_id in owner_ids:
            remaining = await db.get_user_devices(user_id)
            still_used = any(
                ((d.config or {}).get("integration") or {}).get("provider") == provider_id
                and ((d.config or {}).get("integration") or {}).get("account_label", "") == account_label
                for d in remaining
            )
            if not still_used:
                async with db.get_session() as session:
                    await session.execute(
                        update(IntegrationAccount)
                        .where(
                            IntegrationAccount.user_id       == user_id,
                            IntegrationAccount.provider_id   == provider_id,
                            IntegrationAccount.account_label == account_label,
                        )
                        .values(state={})
                    )
                evict_auth_cache(user_id, provider_id, account_label)

    return {"status": "deleted"}


@router.get("/{device_id}/state", response_model=DeviceStateResponse)
async def get_device_state(
    device_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("view_devices")),
):
    db = get_db()
    device = await db.get_device_by_id(device_id)
    if not device or not device.state:
        raise HTTPException(status_code=404, detail="Device state not found")
    return device.state


@router.get("/{device_id}/statistics")
async def get_device_statistics(
    device_id: int,
    start_date: Optional[datetime] = Query(None),
    end_date: Optional[datetime] = Query(None),
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("view_devices")),
):
    db = get_db()
    if not start_date:
        start_date = datetime.utcnow() - timedelta(days=30)
    if not end_date:
        end_date = datetime.utcnow()
    return await db.get_device_statistics(device_id, start_date, end_date)


@router.get("/{device_id}/trips", response_model=List[TripResponse])
async def get_device_trips(
    device_id: int,
    start_date: Optional[datetime] = Query(None),
    end_date: Optional[datetime] = Query(None),
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("view_history")),
):
    db = get_db()
    if not start_date:
        start_date = datetime.utcnow() - timedelta(days=7)
    if not end_date:
        end_date = datetime.utcnow()
    return await db.get_device_trips(device_id, start_date, end_date)


def _to_naive_utc(dt: Optional[datetime]) -> Optional[datetime]:
    if dt is None:
        return None
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


@router.get("/{device_id}/eco-events")
async def get_device_history_eco_events(
    device_id: int,
    start_date: Optional[datetime] = Query(None),
    end_date: Optional[datetime] = Query(None),
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("view_history")),
):
    """Return all eco-driving telematics events for all trips of a device in a time range."""
    db = get_db()
    if not start_date:
        start_date = datetime.utcnow() - timedelta(days=7)
    if not end_date:
        end_date = datetime.utcnow()

    start_date_naive = _to_naive_utc(start_date)
    end_date_naive = _to_naive_utc(end_date)

    async with db.get_session() as session:
        dev_res = await session.execute(select(Device).where(Device.id == device_id))
        device = dev_res.scalar_one_or_none()
        if not device:
            raise HTTPException(status_code=404, detail="Device not found")

        speed_limit = 120.0
        if device.config and isinstance(device.config, dict):
            try:
                speed_limit = float(device.config.get("speed_limit") or 120.0)
            except (ValueError, TypeError):
                speed_limit = 120.0

        from sqlalchemy import or_
        trips_res = await session.execute(
            select(Trip)
            .where(
                Trip.device_id == device_id,
                Trip.start_time <= end_date_naive,
                or_(Trip.end_time.is_(None), Trip.end_time >= start_date_naive),
            )
            .order_by(Trip.start_time.asc())
        )
        trips = trips_res.scalars().all()

        from core.eco_driving import calculate_trip_eco_score_async

        all_events = []
        trip_scorecards = {}

        if trips:
            for trip in trips:
                t_start = _to_naive_utc(trip.start_time)
                t_end = _to_naive_utc(trip.end_time) or datetime.utcnow()
                pos_q = select(PositionRecord).where(
                    PositionRecord.device_id == device_id,
                    PositionRecord.device_time >= t_start,
                    PositionRecord.device_time <= t_end,
                ).order_by(PositionRecord.device_time.asc())
                pos_res = await session.execute(pos_q)
                pos_list = pos_res.scalars().all()

                eco_calc = await calculate_trip_eco_score_async(
                    pos_list,
                    distance_km=trip.distance_km or 0.0,
                    duration_minutes=trip.duration_minutes or 0.0,
                    speed_limit_kmh=speed_limit,
                )

                trip_events = eco_calc.get("events", [])
                for ev in trip_events:
                    ev["trip_id"] = trip.id
                    all_events.append(ev)

                trip_scorecards[str(trip.id)] = {
                    "trip_id": trip.id,
                    "eco_score": round(trip.eco_score if trip.eco_score is not None else eco_calc["eco_score"], 1),
                    "events": trip_events,
                }
        else:
            pos_q = select(PositionRecord).where(
                PositionRecord.device_id == device_id,
                PositionRecord.device_time >= start_date_naive,
                PositionRecord.device_time <= end_date_naive,
            ).order_by(PositionRecord.device_time.asc())
            pos_res = await session.execute(pos_q)
            pos_list = pos_res.scalars().all()
            if pos_list:
                eco_calc = await calculate_trip_eco_score_async(
                    pos_list,
                    distance_km=0.0,
                    duration_minutes=0.0,
                    speed_limit_kmh=speed_limit,
                )
                all_events = eco_calc.get("events", [])

        return {
            "device_id": device_id,
            "start_date": start_date.isoformat(),
            "end_date": end_date.isoformat(),
            "events": all_events,
            "trips": trip_scorecards,
        }


@router.get("/{device_id}/trips/{trip_id}/eco")
async def get_trip_eco_scorecard(
    device_id: int,
    trip_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("view_history")),
):
    """Return detailed eco scorecard and telemetry event breakdown for a trip."""
    db = get_db()
    async with db.get_session() as session:
        result = await session.execute(
            select(Trip)
            .options(selectinload(Trip.driver), selectinload(Trip.device))
            .where(Trip.id == trip_id, Trip.device_id == device_id)
        )
        trip = result.scalar_one_or_none()
        if not trip:
            raise HTTPException(status_code=404, detail="Trip not found")

        # Load device configuration
        device = trip.device
        speed_limit = 120.0
        if device and device.config and isinstance(device.config, dict):
            try:
                speed_limit = float(device.config.get("speed_limit") or 120.0)
            except (ValueError, TypeError):
                speed_limit = 120.0

        # Query positions for this trip
        t_start = _to_naive_utc(trip.start_time)
        t_end = _to_naive_utc(trip.end_time) or datetime.utcnow()
        pos_q = select(PositionRecord).where(
            PositionRecord.device_id == device_id,
            PositionRecord.device_time >= t_start,
            PositionRecord.device_time <= t_end,
        ).order_by(PositionRecord.device_time.asc())
        pos_res = await session.execute(pos_q)
        pos_list = pos_res.scalars().all()

        from core.eco_driving import calculate_trip_eco_score_async, get_eco_grade
        eco_calc = await calculate_trip_eco_score_async(
            pos_list,
            distance_km=trip.distance_km or 0.0,
            duration_minutes=trip.duration_minutes or 0.0,
            speed_limit_kmh=speed_limit,
        )

        score = trip.eco_score if trip.eco_score is not None else eco_calc["eco_score"]
        grade = get_eco_grade(score)

        # Generate coaching advice
        accels = eco_calc["harsh_accel_count"]
        brakes = eco_calc["harsh_brake_count"]
        corners = eco_calc["harsh_corner_count"]
        speeding = eco_calc["speeding_duration_minutes"]
        severe_speeding_mins = eco_calc.get("speeding_severe_minutes", 0.0)
        idling = eco_calc["idling_duration_minutes"]
        fatigue_risk = eco_calc.get("fatigue_risk", "none")

        coaching_advice = "Driver demonstrates balanced, safe driving habits across all monitored criteria."
        coach_icon = "mdi-check-decagram"
        coach_color = "#22c55e"

        if fatigue_risk == "high" or eco_calc.get("fatigue_events_count", 0) > 0:
            coach_color = "#ef4444"
            coach_icon = "mdi-sleep"
            coaching_advice = "Fatigue Risk Alert: Driver exceeded 4.5 hours of continuous driving without required rest pauses. Enforce mandatory 45-minute breaks to maintain safety and compliance."
        elif severe_speeding_mins > 2:
            coach_color = "#ef4444"
            coach_icon = "mdi-speedometer-slow"
            coaching_advice = f"Severe Speeding Detected: Driver accumulated {severe_speeding_mins:.0f} min of severe speeding (>20 km/h over limit). Immediate speed awareness coaching advised."
        elif score < 85:
            coach_color = "#f97316"
            coach_icon = "mdi-lightbulb-on"
            if brakes >= accels and brakes >= corners and brakes > 0:
                coaching_advice = "High Harsh Braking Rate: Advise the driver to increase following distance and anticipate upcoming traffic stops earlier."
            elif accels >= brakes and accels >= corners and accels > 0:
                coaching_advice = "Frequent Rapid Acceleration: Encourage smoother throttle application when starting from stops to reduce fuel consumption and wear."
            elif corners > 0 and corners >= accels:
                coaching_advice = "Sharp Cornering Detected: Recommend reducing speed prior to turns and roundabouts to minimize rollover risk and tire strain."
            elif speeding > 5:
                coaching_advice = "Sustained Speeding: Ensure the driver observes posted road speed limits to prevent safety violations and citations."
            elif idling > 10:
                coaching_advice = "Excessive Idling: Remind driver to shut off engine during stationary waits exceeding 2-3 minutes to conserve fuel."

        return {
            "trip_id": trip.id,
            "device_id": trip.device_id,
            "device_name": device.name if device else f"Device {device_id}",
            "license_plate": device.license_plate if device else None,
            "driver_name": trip.driver_name,
            "driver_avatar_url": trip.driver_avatar_url,
            "start_time": trip.start_time.isoformat() if trip.start_time else None,
            "end_time": trip.end_time.isoformat() if trip.end_time else None,
            "distance_km": round(trip.distance_km or 0.0, 2),
            "duration_minutes": round(trip.duration_minutes or 0.0, 1),
            "avg_speed": round(trip.avg_speed or 0.0, 1),
            "max_speed": round(trip.max_speed or 0.0, 1),
            "start_address": trip.start_address,
            "end_address": trip.end_address,
            "eco_score": round(score, 1),
            "grade": grade,
            "harsh_accel_count": accels,
            "accel_minor_count": eco_calc.get("accel_minor_count", 0),
            "accel_moderate_count": eco_calc.get("accel_moderate_count", 0),
            "accel_severe_count": eco_calc.get("accel_severe_count", 0),
            "harsh_brake_count": brakes,
            "brake_minor_count": eco_calc.get("brake_minor_count", 0),
            "brake_moderate_count": eco_calc.get("brake_moderate_count", 0),
            "brake_severe_count": eco_calc.get("brake_severe_count", 0),
            "harsh_corner_count": corners,
            "corner_minor_count": eco_calc.get("corner_minor_count", 0),
            "corner_moderate_count": eco_calc.get("corner_moderate_count", 0),
            "corner_severe_count": eco_calc.get("corner_severe_count", 0),
            "speeding_duration_minutes": round(speeding, 1),
            "speeding_minor_minutes": round(eco_calc.get("speeding_minor_minutes", 0.0), 1),
            "speeding_moderate_minutes": round(eco_calc.get("speeding_moderate_minutes", 0.0), 1),
            "speeding_severe_minutes": round(eco_calc.get("speeding_severe_minutes", 0.0), 1),
            "idling_duration_minutes": round(idling, 1),
            "continuous_driving_minutes": round(eco_calc.get("continuous_driving_minutes", trip.duration_minutes or 0.0), 1),
            "fatigue_risk": fatigue_risk,
            "fatigue_events_count": eco_calc.get("fatigue_events_count", 0),
            "events": eco_calc.get("events", []),
            "coaching": {
                "advice": coaching_advice,
                "icon": coach_icon,
                "color": coach_color,
            },
        }



@router.get("/{device_id}/sensors/{sensor_key}/history")
async def get_device_sensor_history(
    device_id: int,
    sensor_key: str,
    start_time: Optional[datetime] = Query(None),
    end_time: Optional[datetime] = Query(None),
    limit: int = Query(1000, ge=1, le=5000),
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("view_history")),
):
    """Return historical readings, summary statistics, and deltas for a specific sensor of a device."""
    db = get_db()
    if not end_time:
        end_time = datetime.utcnow()
    if not start_time:
        start_time = end_time - timedelta(hours=24)

    start_utc = _to_naive_utc(start_time)
    end_utc = _to_naive_utc(end_time)

    from reports.sensor_graphs import get_sensor_meta
    meta = get_sensor_meta(sensor_key)

    async with db.get_session() as session:
        dev_res = await session.execute(select(Device).where(Device.id == device_id))
        device = dev_res.scalar_one_or_none()
        if not device:
            raise HTTPException(status_code=404, detail="Device not found")

        query = (
            select(
                PositionRecord.device_time,
                PositionRecord.latitude,
                PositionRecord.longitude,
                PositionRecord.speed,
                PositionRecord.altitude,
                PositionRecord.satellites,
                PositionRecord.ignition,
                PositionRecord.sensors,
            )
            .where(
                PositionRecord.device_id == device_id,
                PositionRecord.device_time >= start_utc,
                PositionRecord.device_time <= end_utc,
            )
            .order_by(PositionRecord.device_time.asc())
        )
        result = await session.execute(query)
        rows = result.all()

        readings = []
        is_numeric = False
        sum_val = 0.0
        min_val = None
        max_val = None
        numeric_count = 0
        on_count = 0
        off_count = 0
        changes_count = 0
        prev_val = None

        for r in rows:
            time_val, lat, lon, spd, alt, sats, ign, sensors_dict = r
            sensors_dict = sensors_dict or {}

            val = None
            if sensor_key == "speed":
                val = spd
            elif sensor_key == "altitude":
                val = alt
            elif sensor_key == "satellites":
                val = sats
            elif sensor_key == "ignition":
                val = ign
            elif sensor_key in ("odometer", "total_odometer"):
                val = sensors_dict.get("total_odometer") if "total_odometer" in sensors_dict else sensors_dict.get("odometer")
            else:
                val = sensors_dict.get(sensor_key)

            if val is None:
                continue

            delta = None
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                is_numeric = True
                fval = float(val)
                sum_val += fval
                numeric_count += 1
                min_val = fval if min_val is None else min(min_val, fval)
                max_val = fval if max_val is None else max(max_val, fval)
                if prev_val is not None and isinstance(prev_val, (int, float)) and not isinstance(prev_val, bool):
                    delta = round(fval - float(prev_val), meta.get("decimals", 2))
            elif isinstance(val, bool):
                if val:
                    on_count += 1
                else:
                    off_count += 1
                if prev_val is not None and prev_val != val:
                    changes_count += 1
                    delta = "ON" if val else "OFF"
            else:
                if prev_val is not None and prev_val != val:
                    changes_count += 1
                    delta = "changed"

            prev_val = val
            time_iso = time_val.isoformat() + "Z" if time_val.tzinfo is None else time_val.isoformat()

            readings.append({
                "time": time_iso,
                "value": val,
                "delta": delta,
                "latitude": round(lat, 6) if lat is not None else None,
                "longitude": round(lon, 6) if lon is not None else None,
            })

        total_readings = len(readings)
        latest_val = readings[-1]["value"] if readings else None

        # Reverse readings so newest are first
        readings.reverse()
        truncated = False
        if len(readings) > limit:
            readings = readings[:limit]
            truncated = True

        summary = {
            "count": total_readings,
            "latest": latest_val,
            "min": round(min_val, meta.get("decimals", 1)) if min_val is not None else None,
            "max": round(max_val, meta.get("decimals", 1)) if max_val is not None else None,
            "avg": round(sum_val / numeric_count, meta.get("decimals", 1)) if numeric_count > 0 else None,
            "is_numeric": is_numeric,
            "on_count": on_count,
            "off_count": off_count,
            "changes_count": changes_count,
        }

        return {
            "device_id": device_id,
            "device_name": device.name,
            "sensor_key": sensor_key,
            "label": meta["label"],
            "unit": meta.get("unit", ""),
            "type": meta.get("type", "auto"),
            "start_time": start_time.isoformat(),
            "end_time": end_time.isoformat(),
            "summary": summary,
            "truncated": truncated,
            "readings": readings,
        }


@router.get("/{device_id}/users", response_model=List[UserResponse])
async def get_device_users(device_id: int, admin: User = Depends(require_company_admin)):
    """Get users assigned to this device. Admin or company admin."""
    db = get_db()
    device = await db.get_device_by_id(device_id)
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")
    return device.users or []


@router.post("/{device_id}/users")
async def assign_user_to_device(
    device_id: int,
    user_id: int = Query(...),
    action: str = Query("add"),
    admin: User = Depends(require_company_admin),
):
    """Assign or remove a user from a device. Admin or company admin."""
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


@router.get("/{device_id}/command-support")
async def check_command_support(
    device_id: int,
    caller: User = Depends(verify_device_access),
):
    from protocols import ProtocolRegistry
    from integrations.registry import IntegrationRegistry
    from integrations.integration_model import IntegrationAccount
    from integrations.engine import _get_auth
    from sqlalchemy import select

    db = get_db()
    device = await db.get_device_by_id(device_id)
    if not device:
        raise HTTPException(status_code=404, detail="Device not found")

    if IntegrationRegistry.is_integration(device.protocol):
        provider_id = device.protocol
        provider = IntegrationRegistry.get(provider_id)
        intg = (device.config or {}).get("integration") or {}
        if provider and getattr(provider, "SUPPORTS_COMMANDS", False):
            account_label = intg.get("account_label", "")
            remote_id = intg.get("remote_id") or device.imei

            async with db.get_session() as session:
                query = select(IntegrationAccount).where(
                    IntegrationAccount.provider_id == provider_id,
                    IntegrationAccount.is_active == True,
                )
                if not (caller.is_admin or caller.is_company_admin):
                    query = query.where(IntegrationAccount.user_id == caller.id)
                if account_label:
                    query = query.where(IntegrationAccount.account_label == account_label)
                result = await session.execute(query)
                account = result.scalar_one_or_none()

            user_cmds = (device.config or {}).get("user_commands", [])
            if account:
                credentials = account.get_decrypted_credentials()
                auth_ctx = await _get_auth(account.user_id, provider_id, account.account_label, credentials)
                if auth_ctx:
                    support_info = await provider.get_command_support(auth_ctx, remote_id)
                    support_info["protocol"] = device.protocol
                    support_info["user_commands"] = user_cmds
                    return support_info

        return {
            "supports_commands": getattr(provider, "SUPPORTS_COMMANDS", False) if provider else False,
            "available_commands": ["custom"] if (provider and getattr(provider, "SUPPORTS_COMMANDS", False)) else [],
            "protocol": device.protocol,
            "command_info": {},
            "saved_commands": [],
            "user_commands": (device.config or {}).get("user_commands", []),
        }

    decoder = ProtocolRegistry.get_decoder(device.protocol)
    if not decoder:
        return {
            "supports_commands": False,
            "available_commands": [],
            "protocol": device.protocol,
            "command_info": {},
            "user_commands": (device.config or {}).get("user_commands", []),
        }

    available_commands = []
    command_info = {}
    if hasattr(decoder, "get_available_commands"):
        try:
            available_commands = decoder.get_available_commands()
            if hasattr(decoder, "get_command_info"):
                for cmd in available_commands:
                    command_info[cmd] = decoder.get_command_info(cmd)
        except Exception as e:
            pass
    else:
        for cmd_type in ["reset", "interval", "reboot", "custom"]:
            try:
                result = await decoder.encode_command(cmd_type, {})
                if result and len(result) > 0:
                    available_commands.append(cmd_type)
            except Exception:
                pass

    from routes.commands import _check_device_sms_available
    from protocols.parameters import ParameterRegistry

    sms_available, sim, _ = _check_device_sms_available(device)
    cfg = device.config or {}
    provider = ParameterRegistry.get_provider(device.protocol)
    sms_auth_fields = provider.SMS_AUTH_FIELDS if provider else []

    return {
        "supports_commands": len(available_commands) > 0,
        "available_commands": available_commands,
        "protocol": device.protocol,
        "command_info": command_info,
        "user_commands": cfg.get("user_commands", []),
        "sms_available": sms_available,
        "sim_phone_number": sim.phone_number if sim else None,
        "sms_auth_fields": sms_auth_fields,
        "sms_auth": {
            f["key"]: cfg.get(f["key"], "")
            for f in sms_auth_fields
        },
    }


@router.post("/{device_id}/user-commands")
async def add_user_command(
    device_id: int,
    cmd_data: dict,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    import time
    from sqlalchemy.orm.attributes import flag_modified

    db = get_db()
    name = (cmd_data.get("name") or "").strip()
    payload = (cmd_data.get("payload") or "").strip()
    if not payload:
        raise HTTPException(status_code=400, detail="Payload cannot be empty")
    if not name:
        name = payload

    cmd_id = f"cmd_{int(time.time() * 1000)}"
    new_cmd = {"id": cmd_id, "name": name, "payload": payload}

    async with db.get_session() as session:
        result = await session.execute(select(Device).where(Device.id == device_id))
        device = result.scalar_one_or_none()
        if not device:
            raise HTTPException(status_code=404, detail="Device not found")

        current_config = dict(device.config or {})
        user_cmds = list(current_config.get("user_commands") or [])
        user_cmds.append(new_cmd)
        current_config["user_commands"] = user_cmds

        device.config = current_config
        flag_modified(device, "config")
        await session.flush()

    return {"user_commands": user_cmds, "added": new_cmd}


@router.delete("/{device_id}/user-commands/{cmd_id}")
async def delete_user_command(
    device_id: int,
    cmd_id: str,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("send_commands")),
):
    from sqlalchemy.orm.attributes import flag_modified

    db = get_db()
    async with db.get_session() as session:
        result = await session.execute(select(Device).where(Device.id == device_id))
        device = result.scalar_one_or_none()
        if not device:
            raise HTTPException(status_code=404, detail="Device not found")

        current_config = dict(device.config or {})
        user_cmds = list(current_config.get("user_commands") or [])
        new_user_cmds = [c for c in user_cmds if str(c.get("id")) != str(cmd_id)]
        current_config["user_commands"] = new_user_cmds

        device.config = current_config
        flag_modified(device, "config")
        await session.flush()

    return {"user_commands": new_user_cmds, "deleted_id": cmd_id}


def _command_support_for_protocol(protocol: str) -> dict:
    from protocols import ProtocolRegistry
    from integrations.registry import IntegrationRegistry

    if IntegrationRegistry.is_integration(protocol):
        provider = IntegrationRegistry.get(protocol)
        supports = getattr(provider, "SUPPORTS_COMMANDS", False) if provider else False
        return {
            "supports_commands": supports,
            "available_commands": ["custom"] if supports else [],
            "protocol": protocol,
            "command_info": {
                "custom": {
                    "description": "Send custom command via integration",
                    "example": "YOUR_COMMAND_DATA",
                    "requires_params": True,
                }
            } if supports else {},
            "saved_commands": [],
        }

    decoder = ProtocolRegistry.get_decoder(protocol)
    if not decoder:
        return {"supports_commands": False, "available_commands": [], "protocol": protocol, "command_info": {}}
    available_commands = []
    command_info = {}
    if hasattr(decoder, "get_available_commands"):
        try:
            available_commands = decoder.get_available_commands()
            if hasattr(decoder, "get_command_info"):
                for cmd in available_commands:
                    command_info[cmd] = decoder.get_command_info(cmd)
        except Exception:
            pass
    return {
        "supports_commands": len(available_commands) > 0,
        "available_commands": available_commands,
        "protocol": protocol,
        "command_info": command_info,
    }


@router.get("/protocol/{protocol}/command-support")
async def check_protocol_command_support(
    protocol: str,
    caller: User = Depends(require_permission("send_commands")),
):
    return _command_support_for_protocol(protocol)


@router.post("/{device_id}/checkin-token")
async def create_or_rotate_checkin_token(
    device_id: int,
    rotate: bool = False,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("edit_devices")),
):
    """Return or generate a per-device check-in token for QR / NFC (`web+routario://checkin/<token>`)."""
    import secrets
    db = get_db()
    async with db.get_session() as session:
        device = await session.get(Device, device_id)
        if not device:
            raise HTTPException(status_code=404, detail="Device not found")
        if rotate or not device.checkin_token:
            device.checkin_token = "rtchk_" + secrets.token_urlsafe(18)
            await session.flush()
        token = device.checkin_token
    return {
        "device_id": device_id,
        "token": token,
        "uri": f"web+routario://checkin/{token}",
    }


@router.delete("/{device_id}/checkin-token")
async def revoke_checkin_token(
    device_id: int,
    caller: User = Depends(verify_device_access),
    _: User = Depends(require_permission("edit_devices")),
):
    """Revoke the device's check-in token."""
    db = get_db()
    async with db.get_session() as session:
        device = await session.get(Device, device_id)
        if not device:
            raise HTTPException(status_code=404, detail="Device not found")
        device.checkin_token = None
        await session.flush()
    return {"status": "ok", "device_id": device_id}
