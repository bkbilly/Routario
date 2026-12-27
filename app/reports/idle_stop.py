from datetime import datetime
from typing import Any, Optional

from sqlalchemy import select

from reports.base import Report, ReportDefinition
from reports.common import filtered_device_map, normalize_utc, round_value, table_payload


class IdleStopReport(Report):
    definition = ReportDefinition(
        key="idle_stop",
        label="Idle & Stops",
        description="Stationary intervals split into engine-on idling and parked stops for the selected vehicles.",
        controls=(
            {
                "key": "event_filter",
                "label": "Event Type",
                "type": "select",
                "default": "all",
                "options": [
                    {"value": "all", "label": "Idle & Stops"},
                    {"value": "idle", "label": "Idle Only (Ignition On)"},
                    {"value": "stop", "label": "Stops Only (Parked)"},
                ],
            },
            {
                "key": "min_minutes",
                "label": "Min Duration (min)",
                "type": "number",
                "default": 5,
                "min": 1,
                "max": 1440,
            },
        ),
    )

    async def run(
        self,
        session,
        current_user: Any,
        start_date: Optional[datetime] = None,
        end_date: Optional[datetime] = None,
        device_ids: Optional[list[int]] = None,
        user_ids: Optional[list[int]] = None,
        driver_ids: Optional[list[int]] = None,
        options: Optional[dict[str, Any]] = None,
        historical: bool = False,
    ) -> dict:
        from models import PositionRecord

        start_date = normalize_utc(start_date)
        end_date = normalize_utc(end_date)
        opts = options or {}
        event_filter = opts.get("event_filter") or "all"
        if event_filter not in {"all", "idle", "stop"}:
            event_filter = "all"
        try:
            min_minutes = max(1.0, float(opts.get("min_minutes") or 5))
        except (TypeError, ValueError):
            min_minutes = 5.0

        device_map = await filtered_device_map(session, current_user, device_ids)
        if not device_map:
            return table_payload(self.definition.key, [], [], [], start_date, end_date)

        result = await session.execute(
            select(PositionRecord)
            .where(
                PositionRecord.device_id.in_(device_map.keys()),
                PositionRecord.device_time >= start_date,
                PositionRecord.device_time <= end_date,
            )
            .order_by(PositionRecord.device_id.asc(), PositionRecord.device_time.asc())
            .limit(50000)
        )
        positions = result.scalars().all()

        rows: list[dict] = []
        seg_device_id: Optional[int] = None
        seg_kind: Optional[str] = None
        seg_start: Optional[datetime] = None
        seg_end: Optional[datetime] = None
        seg_lat: Optional[float] = None
        seg_lon: Optional[float] = None

        def _flush_segment() -> None:
            if seg_device_id is None or seg_kind is None or seg_start is None or seg_end is None:
                return
            dur_min = (seg_end - seg_start).total_seconds() / 60.0
            if dur_min < min_minutes:
                return
            if event_filter != "all" and seg_kind.lower() != event_filter:
                return
            dev = device_map.get(seg_device_id)
            rows.append({
                "vehicle": dev.name if dev else f"Vehicle {seg_device_id}",
                "license_plate": dev.license_plate if dev else None,
                "event_type": seg_kind,
                "start_time": seg_start.isoformat(),
                "end_time": seg_end.isoformat(),
                "duration_min": round_value(dur_min, 1),
                "coordinates": f"{seg_lat:.5f}, {seg_lon:.5f}" if seg_lat is not None and seg_lon is not None else "-",
            })

        for pos in positions:
            is_stationary = (pos.speed or 0.0) < 2.0
            if not is_stationary:
                _flush_segment()
                seg_device_id = seg_kind = seg_start = seg_end = seg_lat = seg_lon = None
                continue

            kind = "Idle" if pos.ignition is True else "Stop"
            if seg_device_id == pos.device_id and seg_kind == kind:
                seg_end = pos.device_time
            else:
                _flush_segment()
                seg_device_id = pos.device_id
                seg_kind = kind
                seg_start = pos.device_time
                seg_end = pos.device_time
                seg_lat = pos.latitude
                seg_lon = pos.longitude

        _flush_segment()

        idle_rows = [r for r in rows if r["event_type"] == "Idle"]
        stop_rows = [r for r in rows if r["event_type"] == "Stop"]
        total_idle_min = sum(r["duration_min"] for r in idle_rows)
        total_stop_min = sum(r["duration_min"] for r in stop_rows)

        summary = [
            {"label": "Total Events", "value": len(rows)},
            {"label": "Idle Events", "value": len(idle_rows), "tone": "warning" if idle_rows else "success"},
            {"label": "Total Idle", "value": f"{round_value(total_idle_min, 0)} min"},
            {"label": "Stop Events", "value": len(stop_rows)},
            {"label": "Total Stopped", "value": f"{round_value(total_stop_min, 0)} min"},
        ]

        columns = [
            {"key": "vehicle", "label": "Vehicle", "type": "text", "detail_key": "license_plate"},
            {"key": "event_type", "label": "Type", "type": "text"},
            {"key": "start_time", "label": "Start", "type": "datetime"},
            {"key": "end_time", "label": "End", "type": "datetime"},
            {"key": "duration_min", "label": "Duration", "type": "number", "decimals": 1, "suffix": " min"},
            {"key": "coordinates", "label": "Location", "type": "text"},
        ]

        return table_payload(
            self.definition.key,
            rows,
            columns,
            summary,
            start_date,
            end_date,
            default_sort={"key": "start_time", "dir": -1},
            csv_filename=f"idle_stop_{start_date.date()}_{end_date.date()}.csv",
        )


report = IdleStopReport()
