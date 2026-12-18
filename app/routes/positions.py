"""
Position Routes
GPS position history endpoint.
"""
import asyncio
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select

from core.database import get_db
from core.config import get_settings
from core.auth import get_current_user, verify_device_access, require_permission
from core.spatial import calculate_distance_km
from models import User, Driver
from models.schemas import PositionHistoryRequest, PositionHistoryResponse, PositionGeoJSON

router = APIRouter(prefix="/api/positions", tags=["positions"])


def _is_position_gps_valid(pos) -> bool:
    if not getattr(pos, "gps_valid", True):
        return False
    if pos.latitude == 0.0 and pos.longitude == 0.0:
        return False
    sensors = pos.sensors or {}
    if sensors.get("gnss.status") is False or sensors.get("gnss.state.enum") in (2, 3, "2", "3"):
        return False
    return True


def _filter_teleport_outliers(positions):
    """Keep all records (marking invalid GNSS separately) and drop impossible short-window speed spikes (>300 km/h within 5 min) per device."""
    filtered = []
    last_by_dev = {}
    for pos in positions:
        if not _is_position_gps_valid(pos):
            filtered.append(pos)
            continue
        dev_id = getattr(pos, "device_id", None)
        prev = last_by_dev.get(dev_id)
        if prev is not None:
            dist_km = calculate_distance_km(prev.latitude, prev.longitude, pos.latitude, pos.longitude)
            if dist_km > 0.2:
                dt_sec = abs((pos.device_time - prev.device_time).total_seconds())
                if dt_sec <= 300:
                    implied_kmh = dist_km / max(dt_sec, 1.0) * 3600.0
                    if implied_kmh > 300.0:
                        continue
        last_by_dev[dev_id] = pos
        filtered.append(pos)
    return filtered


@router.post("/history", response_model=PositionHistoryResponse)
async def get_position_history(
    request: PositionHistoryRequest,
    current_user: User = Depends(require_permission("view_history")),
):
    target_ids = (
        list(dict.fromkeys(request.device_ids))
        if request.device_ids
        else ([request.device_id] if request.device_id is not None else [])
    )
    if not target_ids:
        raise HTTPException(status_code=400, detail="device_id or device_ids is required")

    db = get_db()
    for did in target_ids:
        await verify_device_access(did, current_user)

    settings_obj = get_settings()
    requested_points = min(request.max_points, settings_obj.history_max_api_limit)

    positions = await db.get_position_history(
        target_ids if len(target_ids) > 1 else target_ids[0],
        request.start_time, request.end_time,
        requested_points, request.offset, request.order
    )
    truncated = len(positions) > requested_points
    if truncated:
        positions = positions[:requested_points]
    positions = _filter_teleport_outliers(positions)

    trip_lists = await asyncio.gather(*(
        db.get_device_trips(did, request.start_time, request.end_time)
        for did in target_ids
    ))
    trips = [t for sub in trip_lists for t in sub]

    driver_ids = {pos.driver_id for pos in positions if pos.driver_id}
    driver_map = {}
    if driver_ids:
        async with db.get_session() as session:
            result = await session.execute(select(Driver).where(Driver.id.in_(driver_ids)))
            driver_map = {driver.id: (driver.name, driver.avatar_url) for driver in result.scalars().all()}

    # Build a sorted list of (start, end, trip_id) per device for fast lookups
    trip_ranges_by_dev: dict[int, list] = {}
    trip_driver_info = {}
    for t in trips:
        start = t.start_time.replace(tzinfo=None) if t.start_time else None
        end   = (t.end_time.replace(tzinfo=None) if t.end_time else datetime.max)
        if start is not None:
            trip_ranges_by_dev.setdefault(t.device_id, []).append((start, end, t.id))
        if t.driver_name:
            trip_driver_info[t.id] = (t.driver_name, t.driver_avatar_url)
    for ranges in trip_ranges_by_dev.values():
        ranges.sort(key=lambda x: x[0])

    def find_trip_id(dev_id: int, pos_time: datetime):
        t = pos_time.replace(tzinfo=None)
        for start, end, tid in trip_ranges_by_dev.get(dev_id, ()):
            if start <= t <= end:
                return tid
        return None

    features = []
    total_distance = 0.0
    max_speed = 0.0
    prev_by_dev = {}

    for pos in positions:
        pos_gps_valid = _is_position_gps_valid(pos)
        if pos_gps_valid:
            prev = prev_by_dev.get(pos.device_id)
            if prev is not None:
                total_distance += calculate_distance_km(
                    prev.latitude, prev.longitude, pos.latitude, pos.longitude
                )
            prev_by_dev[pos.device_id] = pos

            if pos.speed:
                max_speed = max(max_speed, pos.speed)

        tid = find_trip_id(pos.device_id, pos.device_time)
        driver_info = driver_map.get(pos.driver_id) if pos.driver_id else None
        if not driver_info and tid:
            driver_info = trip_driver_info.get(tid)
        features.append(PositionGeoJSON(
            type="Feature",
            geometry={"type": "Point", "coordinates": [pos.longitude, pos.latitude]},
            properties={
                "device_id": pos.device_id,
                "gps_valid": pos_gps_valid,
                "speed":     pos.speed,
                "course":    pos.course,
                "ignition":  pos.ignition,
                "time":      pos.device_time.isoformat(),
                "server_time": pos.server_time.isoformat() if pos.server_time else None,
                "altitude":  pos.altitude,
                "satellites": pos.satellites,
                "sensors":   pos.sensors,
                "trip_id":   tid,
                "driver_id": pos.driver_id,
                "driver_name": driver_info[0] if driver_info else None,
                "driver_avatar_url": driver_info[1] if driver_info else None,
            },
        ))

    duration_minutes = 0
    if positions:
        t1 = positions[0].device_time
        t2 = positions[-1].device_time
        duration_minutes = int(abs((t2 - t1).total_seconds()) / 60)

    return PositionHistoryResponse(
        type="FeatureCollection",
        features=features,
        truncated=truncated,
        summary={
            "total_distance_km": round(total_distance, 2),
            "duration_minutes":  duration_minutes,
            "max_speed":         round(max_speed, 1),
        },
    )
