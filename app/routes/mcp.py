"""
Model Context Protocol (MCP) Streamable HTTP Endpoint.

Exposes Routario fleet data and reports over JSON-RPC 2.0 at `/mcp` so external
AI assistants (Claude Desktop, Cursor, ChatGPT, etc.) can connect using any
Routario API key (`Authorization: Bearer rt_...`) or JWT token.
"""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta
from typing import Any, Optional

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from core.auth import get_current_user
from core.database import get_db
from core.permissions import user_has_permission
from core.system_update import get_app_version
from models import AlertHistory, Device, DeviceState, Driver, FuelLog, Geofence, Trip, User
from reports import REPORT_REGISTRY, get_report
from reports.common import filtered_device_map, normalize_utc

router = APIRouter(tags=["mcp"])

MCP_PROTOCOL_VERSION = "2025-03-26"


# ── Tool Definitions ──────────────────────────────────────────────────────────

MCP_TOOLS: list[dict[str, Any]] = [
    {
        "name": "list_vehicles",
        "description": (
            "List accessible vehicles with live GPS status, speed, ignition, "
            "odometer, powertrain type (fuel/ev/hybrid), and latest sensors."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "search": {"type": "string", "description": "Filter by name, plate, or IMEI"},
                "online_only": {"type": "boolean", "description": "Only return online vehicles", "default": False},
                "fuel_type": {"type": "string", "enum": ["fuel", "ev", "hybrid", "none"], "description": "Filter by powertrain type"},
            },
        },
    },
    {
        "name": "get_vehicle_details",
        "description": "Get detailed live state, assigned driver, and telemetry sensors for a single vehicle.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "device_id": {"type": "integer", "description": "Vehicle/device ID"},
            },
            "required": ["device_id"],
        },
    },
    {
        "name": "get_vehicle_trips",
        "description": "Get recent trips for a vehicle (or all accessible vehicles) in a date range.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "device_id": {"type": "integer", "description": "Optional vehicle ID"},
                "start_date": {"type": "string", "description": "ISO start datetime (defaults to 7 days ago)"},
                "end_date": {"type": "string", "description": "ISO end datetime (defaults to now)"},
                "limit": {"type": "integer", "description": "Max trips to return (default 50, max 200)", "default": 50},
            },
        },
    },
    {
        "name": "get_alerts",
        "description": "Get recent fleet alerts (speeding, geofence, proximity, low battery, etc.).",
        "inputSchema": {
            "type": "object",
            "properties": {
                "device_id": {"type": "integer", "description": "Optional vehicle ID filter"},
                "alert_type": {"type": "string", "description": "Optional alert type filter (e.g. speeding, proximity_enter)"},
                "unread_only": {"type": "boolean", "default": False},
                "limit": {"type": "integer", "default": 50},
            },
        },
    },
    {
        "name": "get_geofences",
        "description": "List geofences accessible to the current user.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "device_id": {"type": "integer", "description": "Optional vehicle ID filter"},
            },
        },
    },
    {
        "name": "get_fuel_and_charging_logs",
        "description": "Get fuel fill-up and EV charging logs for accessible vehicles.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "device_id": {"type": "integer", "description": "Optional vehicle ID filter"},
                "energy_type": {"type": "string", "enum": ["fuel", "ev"], "description": "Filter by fuel or EV charge"},
                "limit": {"type": "integer", "default": 50},
            },
        },
    },
    {
        "name": "get_drivers",
        "description": "List drivers accessible to the current user.",
        "inputSchema": {
            "type": "object",
            "properties": {},
        },
    },
    {
        "name": "run_report",
        "description": (
            "Run a Routario fleet report (e.g. summary, trips, daily, alerts, geofences, "
            "logbook, eco_driving, sensors) and return its summary and rows."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "report_key": {
                    "type": "string",
                    "description": f"Available reports: {', '.join(sorted(REPORT_REGISTRY.keys()))}",
                },
                "start_date": {"type": "string", "description": "ISO start datetime (defaults to 7 days ago)"},
                "end_date": {"type": "string", "description": "ISO end datetime (defaults to now)"},
                "device_ids": {"type": "array", "items": {"type": "integer"}, "description": "Optional vehicle IDs"},
                "options": {"type": "object", "description": "Optional report-specific options (e.g. logbook_type: 'charging')"},
                "max_rows": {"type": "integer", "default": 100},
            },
            "required": ["report_key"],
        },
    },
]


# ── Helpers ───────────────────────────────────────────────────────────────────

def _parse_iso(value: Optional[str], default: datetime) -> datetime:
    if not value:
        return default
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return normalize_utc(dt) or default
    except Exception:
        return default


def _jsonrpc_result(req_id: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def _jsonrpc_error(req_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


async def _exec_tool(name: str, args: dict[str, Any], user: User) -> Any:
    db = get_db()
    now = datetime.utcnow()
    default_start = now - timedelta(days=7)

    async with db.get_session() as session:
        if name == "list_vehicles":
            device_map = await filtered_device_map(session, user)
            if not device_map:
                return []
            states_res = await session.execute(
                select(DeviceState)
                .where(DeviceState.device_id.in_(device_map.keys()))
                .options(selectinload(DeviceState.current_driver))
            )
            state_map = {s.device_id: s for s in states_res.scalars().all()}
            search = str(args.get("search") or "").strip().lower()
            online_only = bool(args.get("online_only", False))
            fuel_type = args.get("fuel_type")

            out = []
            for dev in device_map.values():
                if fuel_type and getattr(dev, "fuel_type", "fuel") != fuel_type:
                    continue
                if search and not (
                    search in (dev.name or "").lower()
                    or search in (dev.license_plate or "").lower()
                    or search in (dev.imei or "").lower()
                ):
                    continue
                st = state_map.get(dev.id)
                if online_only and not (st and st.is_online):
                    continue
                out.append({
                    "id": dev.id,
                    "name": dev.name,
                    "imei": dev.imei,
                    "license_plate": dev.license_plate,
                    "vehicle_type": dev.vehicle_type,
                    "fuel_type": getattr(dev, "fuel_type", "fuel"),
                    "is_online": bool(st.is_online) if st else False,
                    "ignition": st.ignition if st else None,
                    "speed_kph": round(float(st.speed or 0), 1) if st else 0.0,
                    "latitude": st.last_latitude if st else None,
                    "longitude": st.last_longitude if st else None,
                    "last_address": st.last_address if st else None,
                    "total_odometer_km": round(float(st.total_odometer or 0), 1) if st else None,
                    "driver": st.current_driver.name if (st and st.current_driver) else None,
                    "sensors": st.sensors if st else {},
                    "last_update": st.last_update.isoformat() if (st and st.last_update) else None,
                })
            return out

        if name == "get_vehicle_details":
            device_id = int(args["device_id"])
            device_map = await filtered_device_map(session, user, [device_id])
            dev = device_map.get(device_id)
            if not dev:
                raise ValueError(f"Vehicle {device_id} not found or not accessible")
            st_res = await session.execute(
                select(DeviceState)
                .where(DeviceState.device_id == device_id)
                .options(selectinload(DeviceState.current_driver))
            )
            st = st_res.scalar_one_or_none()
            return {
                "id": dev.id,
                "name": dev.name,
                "imei": dev.imei,
                "protocol": dev.protocol,
                "license_plate": dev.license_plate,
                "vehicle_type": dev.vehicle_type,
                "fuel_type": getattr(dev, "fuel_type", "fuel"),
                "custom_attributes": dev.custom_attributes or {},
                "state": {
                    "is_online": bool(st.is_online) if st else False,
                    "ignition": st.ignition if st else None,
                    "speed_kph": st.speed if st else None,
                    "latitude": st.last_latitude if st else None,
                    "longitude": st.last_longitude if st else None,
                    "last_address": st.last_address if st else None,
                    "total_odometer_km": st.total_odometer if st else None,
                    "driver": st.current_driver.name if (st and st.current_driver) else None,
                    "sensors": st.sensors if st else {},
                    "last_update": st.last_update.isoformat() if (st and st.last_update) else None,
                },
            }

        if name == "get_vehicle_trips":
            if not user_has_permission(user, "view_history"):
                raise PermissionError("Missing 'view_history' permission")
            req_ids = [int(args["device_id"])] if args.get("device_id") is not None else None
            device_map = await filtered_device_map(session, user, req_ids)
            if not device_map:
                return []
            start_dt = _parse_iso(args.get("start_date"), default_start)
            end_dt = _parse_iso(args.get("end_date"), now)
            limit = max(1, min(int(args.get("limit") or 50), 200))
            res = await session.execute(
                select(Trip)
                .where(
                    Trip.device_id.in_(device_map.keys()),
                    Trip.start_time >= start_dt,
                    Trip.start_time <= end_dt,
                )
                .order_by(Trip.start_time.desc())
                .limit(limit)
            )
            trips = res.scalars().all()
            return [
                {
                    "id": t.id,
                    "device_id": t.device_id,
                    "vehicle": device_map[t.device_id].name if t.device_id in device_map else None,
                    "start_time": t.start_time.isoformat() if t.start_time else None,
                    "end_time": t.end_time.isoformat() if t.end_time else None,
                    "distance_km": round(float(t.distance_km or 0), 2),
                    "duration_minutes": round(float(t.duration_minutes or 0), 1),
                    "max_speed_kph": round(float(t.max_speed or 0), 1),
                    "avg_speed_kph": round(float(t.avg_speed or 0), 1),
                    "start_address": t.start_address,
                    "end_address": t.end_address,
                    "driver_name": t.driver_name,
                    "eco_score": t.eco_score,
                }
                for t in trips
            ]

        if name == "get_alerts":
            req_ids = [int(args["device_id"])] if args.get("device_id") is not None else None
            device_map = await filtered_device_map(session, user, req_ids)
            if not device_map:
                return []
            limit = max(1, min(int(args.get("limit") or 50), 200))
            q = (
                select(AlertHistory)
                .where(AlertHistory.device_id.in_(device_map.keys()))
                .order_by(AlertHistory.triggered_at.desc())
                .limit(limit)
            )
            if not user.is_admin:
                q = q.where(AlertHistory.user_id == user.id)
            if args.get("alert_type"):
                q = q.where(AlertHistory.alert_type == str(args["alert_type"]))
            if args.get("unread_only"):
                q = q.where(AlertHistory.is_read == False)
            res = await session.execute(q)
            return [
                {
                    "id": a.id,
                    "device_id": a.device_id,
                    "vehicle": device_map[a.device_id].name if a.device_id in device_map else None,
                    "alert_type": a.alert_type,
                    "severity": a.severity,
                    "message": a.message,
                    "is_read": a.is_read,
                    "triggered_at": a.triggered_at.isoformat() if a.triggered_at else None,
                    "metadata": a.alert_metadata or {},
                }
                for a in res.scalars().all()
            ]

        if name == "get_geofences":
            req_ids = [int(args["device_id"])] if args.get("device_id") is not None else None
            device_map = await filtered_device_map(session, user, req_ids)
            q = select(Geofence)
            if req_ids:
                q = q.where(Geofence.device_id.in_(device_map.keys()))
            elif not user.is_admin:
                q = q.where((Geofence.device_id.in_(device_map.keys())) | (Geofence.user_id == user.id))
            res = await session.execute(q.order_by(Geofence.id.desc()).limit(200))
            return [
                {
                    "id": g.id,
                    "name": g.name,
                    "device_id": g.device_id,
                    "geometry_type": g.geometry_type,
                    "buffer_meters": g.buffer_meters,
                    "is_active": g.is_active,
                }
                for g in res.scalars().all()
            ]

        if name == "get_fuel_and_charging_logs":
            req_ids = [int(args["device_id"])] if args.get("device_id") is not None else None
            device_map = await filtered_device_map(session, user, req_ids)
            if not device_map:
                return []
            limit = max(1, min(int(args.get("limit") or 50), 200))
            q = (
                select(FuelLog)
                .where(FuelLog.device_id.in_(device_map.keys()))
                .order_by(FuelLog.date.desc())
                .limit(limit)
            )
            if args.get("energy_type") in ("fuel", "ev"):
                q = q.where(FuelLog.energy_type == args["energy_type"])
            res = await session.execute(q)
            return [
                {
                    "id": l.id,
                    "device_id": l.device_id,
                    "vehicle": device_map[l.device_id].name if l.device_id in device_map else None,
                    "date": l.date.isoformat() if l.date else None,
                    "energy_type": getattr(l, "energy_type", "fuel"),
                    "amount": l.liters,
                    "unit": "kWh" if getattr(l, "energy_type", "fuel") == "ev" else "L",
                    "trip_distance_km": l.trip_distance_km,
                    "unit_price": l.price_per_liter,
                    "currency": l.currency,
                    "notes": l.notes,
                }
                for l in res.scalars().all()
            ]

        if name == "get_drivers":
            if not user_has_permission(user, "manage_drivers") and not user.is_admin:
                raise PermissionError("Missing 'manage_drivers' permission")
            q = select(Driver)
            if not user.is_admin and user.company_id is not None:
                q = q.where(Driver.company_id == user.company_id)
            res = await session.execute(q.order_by(Driver.name.asc()))
            return [
                {
                    "id": d.id,
                    "name": d.name,
                    "license_number": d.license_number,
                    "phone": d.phone,
                    "email": d.email,
                }
                for d in res.scalars().all()
            ]

        if name == "run_report":
            if not user_has_permission(user, "view_reports"):
                raise PermissionError("Missing 'view_reports' permission")
            report_key = str(args.get("report_key") or "")
            report = get_report(report_key)
            if not report:
                raise ValueError(f"Unknown report '{report_key}'. Available: {', '.join(sorted(REPORT_REGISTRY.keys()))}")
            start_dt = _parse_iso(args.get("start_date"), default_start)
            end_dt = _parse_iso(args.get("end_date"), now)
            device_ids = [int(x) for x in args["device_ids"]] if args.get("device_ids") else None
            options = args.get("options") if isinstance(args.get("options"), dict) else {}
            max_rows = max(1, min(int(args.get("max_rows") or 100), 500))
            result = await report.run(
                session=session,
                current_user=user,
                start_date=start_dt,
                end_date=end_dt,
                device_ids=device_ids,
                options=options,
            )
            if isinstance(result, dict) and isinstance(result.get("rows"), list) and len(result["rows"]) > max_rows:
                result["rows_truncated"] = len(result["rows"]) - max_rows
                result["rows"] = result["rows"][:max_rows]
            return result

    raise ValueError(f"Unknown tool: {name}")


# ── HTTP Endpoints ────────────────────────────────────────────────────────────

@router.get("/mcp")
async def mcp_info(current_user: User = Depends(get_current_user)):
    """Discovery endpoint returning MCP server metadata and available tools."""
    return {
        "name": "routario-mcp",
        "version": get_app_version(),
        "protocolVersion": MCP_PROTOCOL_VERSION,
        "transport": "streamable-http",
        "tools": [t["name"] for t in MCP_TOOLS],
    }


@router.delete("/mcp")
async def mcp_close_session(current_user: User = Depends(get_current_user)):
    """Close an MCP session (stateless server acknowledgement)."""
    return Response(status_code=204)


@router.post("/mcp")
async def mcp_rpc(
    request: Request,
    current_user: User = Depends(get_current_user),
):
    """MCP Streamable HTTP JSON-RPC 2.0 handler."""
    try:
        payload = await request.json()
    except Exception:
        return JSONResponse(_jsonrpc_error(None, -32700, "Parse error"), status_code=400)

    if not isinstance(payload, dict) or payload.get("jsonrpc") != "2.0":
        return JSONResponse(_jsonrpc_error(None, -32600, "Invalid Request"), status_code=400)

    req_id = payload.get("id")
    method = payload.get("method")
    params = payload.get("params") or {}

    # JSON-RPC notifications (no id) -> 202 Accepted
    if req_id is None:
        return Response(status_code=202)

    headers: dict[str, str] = {}
    session_id = request.headers.get("mcp-session-id")

    if method == "initialize":
        session_id = session_id or str(uuid.uuid4())
        headers["Mcp-Session-Id"] = session_id
        return JSONResponse(
            _jsonrpc_result(req_id, {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {
                    "name": "routario-mcp",
                    "version": get_app_version(),
                },
            }),
            headers=headers,
        )

    if method == "ping":
        return JSONResponse(_jsonrpc_result(req_id, {}), headers=headers)

    if method == "tools/list":
        return JSONResponse(_jsonrpc_result(req_id, {"tools": MCP_TOOLS}), headers=headers)

    if method == "tools/call":
        tool_name = params.get("name")
        tool_args = params.get("arguments") or {}
        if not tool_name or not isinstance(tool_args, dict):
            return JSONResponse(_jsonrpc_error(req_id, -32602, "Invalid tool call params"))
        try:
            data = await _exec_tool(tool_name, tool_args, current_user)
            return JSONResponse(
                _jsonrpc_result(req_id, {
                    "content": [{"type": "text", "text": json.dumps(data, indent=2, default=str)}],
                    "isError": False,
                }),
                headers=headers,
            )
        except Exception as exc:
            return JSONResponse(
                _jsonrpc_result(req_id, {
                    "content": [{"type": "text", "text": f"Error: {exc}"}],
                    "isError": True,
                }),
                headers=headers,
            )

    return JSONResponse(_jsonrpc_error(req_id, -32601, f"Method not found: {method}"), headers=headers)
