from datetime import datetime
from typing import Any, Optional

from sqlalchemy import select

from reports.base import Report, ReportDefinition
from reports.common import filtered_device_map, normalize_utc, round_value, table_payload


class SpeedingReport(Report):
    definition = ReportDefinition(
        key="speeding",
        label="Speeding",
        description="Speeding alert events and road-limit violations for the selected vehicles and period.",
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
        from models import User
        from models.models import AlertHistory

        start_date = normalize_utc(start_date)
        end_date = normalize_utc(end_date)

        device_map = await filtered_device_map(session, current_user, device_ids)
        if not device_map:
            return table_payload(self.definition.key, [], [], [], start_date, end_date)

        query = (
            select(AlertHistory, User.username)
            .join(User, AlertHistory.user_id == User.id)
            .where(
                AlertHistory.device_id.in_(device_map.keys()),
                AlertHistory.alert_type == "speeding",
                AlertHistory.created_at >= start_date,
                AlertHistory.created_at <= end_date,
            )
            .order_by(AlertHistory.created_at.desc())
            .limit(2000)
        )
        if not current_user.is_admin and not current_user.is_company_admin:
            query = query.where(AlertHistory.user_id == current_user.id)

        result = await session.execute(query)
        rows: list[dict] = []
        max_speed = 0.0

        for alert, username in result.all():
            dev = device_map.get(alert.device_id)
            meta = alert.alert_metadata or {}
            params = meta.get("message_params") if isinstance(meta.get("message_params"), dict) else {}
            speed_val = params.get("speed")
            limit_val = params.get("limit")
            threshold_val = params.get("threshold")
            try:
                spd_f = float(speed_val) if speed_val is not None else None
            except (TypeError, ValueError):
                spd_f = None
            try:
                lim_f = float(limit_val) if limit_val is not None else None
            except (TypeError, ValueError):
                lim_f = None
            if spd_f is not None and spd_f > max_speed:
                max_speed = spd_f
            excess = round_value(spd_f - lim_f, 1) if (spd_f is not None and lim_f is not None) else None

            rows.append({
                "created_at": alert.created_at.isoformat(),
                "vehicle": dev.name if dev else f"Vehicle {alert.device_id}",
                "license_plate": dev.license_plate if dev else None,
                "speed_kmh": spd_f,
                "limit_kmh": lim_f,
                "excess_kmh": excess,
                "threshold_kmh": float(threshold_val) if threshold_val is not None else None,
                "severity": alert.severity,
                "message": alert.message,
                "username": username,
            })

        vehicles_affected = len({r["vehicle"] for r in rows})
        summary = [
            {"label": "Speeding Events", "value": len(rows), "tone": "warning" if rows else "success"},
            {"label": "Vehicles", "value": vehicles_affected},
            {"label": "Peak Speed", "value": f"{round_value(max_speed, 1)} km/h" if max_speed else "-"},
        ]

        columns = [
            {"key": "created_at", "label": "Date / Time", "type": "datetime"},
            {"key": "vehicle", "label": "Vehicle", "type": "text", "detail_key": "license_plate"},
            {"key": "speed_kmh", "label": "Speed", "type": "number", "decimals": 1, "suffix": " km/h"},
            {"key": "limit_kmh", "label": "Limit", "type": "number", "decimals": 0, "suffix": " km/h"},
            {"key": "excess_kmh", "label": "Over Limit", "type": "number", "decimals": 1, "suffix": " km/h"},
            {"key": "severity", "label": "Severity", "type": "severity"},
            {"key": "message", "label": "Details", "type": "text", "max_width": 280},
        ]

        return table_payload(
            self.definition.key,
            rows,
            columns,
            summary,
            start_date,
            end_date,
            default_sort={"key": "created_at", "dir": -1},
            csv_filename=f"speeding_{start_date.date()}_{end_date.date()}.csv",
        )


report = SpeedingReport()
