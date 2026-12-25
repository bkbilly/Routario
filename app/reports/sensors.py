from datetime import datetime
from typing import Any, Optional

from reports.base import Report, ReportDefinition
from reports.common import filtered_device_map, normalize_utc, table_payload


class VehicleSensorsReport(Report):
    definition = ReportDefinition(
        key="sensors",
        label="Vehicle Sensors",
        description="Current sensor readings for all vehicles. Enable historical data to view sensor values over a date range.",
        renderer="sensors",
        needs_date_range=False,
        supports_historical_toggle=True,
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
        from sqlalchemy import select
        from sqlalchemy.orm import selectinload

        from models.models import DeviceState, Driver, PositionRecord

        start_date = normalize_utc(start_date)
        end_date = normalize_utc(end_date)

        device_map = await filtered_device_map(session, current_user, device_ids)
        devices = sorted(device_map.values(), key=lambda x: x.name)

        if not historical:
            states_r = await session.execute(
                select(DeviceState)
                .where(DeviceState.device_id.in_(device_map.keys()))
                .options(selectinload(DeviceState.current_driver))
            ) if device_map else None
            state_map = {s.device_id: s for s in states_r.scalars().all()} if states_r else {}
            rows = []
            for d in devices:
                s = state_map.get(d.id)
                row = {
                    "id": d.id,
                    "name": d.name,
                    "license_plate": d.license_plate,
                    "current_driver_name": s.current_driver.name if (s and s.current_driver) else None,
                    "last_update": s.last_update.isoformat() if (s and s.last_update) else None,
                    "is_online": s.is_online if s else None,
                    "is_moving": s.is_moving if s else None,
                    "ignition_on": s.ignition_on if s else None,
                    "last_latitude": s.last_latitude if s else None,
                    "last_longitude": s.last_longitude if s else None,
                    "last_address": s.last_address if s else None,
                    "last_speed": s.last_speed if s else None,
                    "last_altitude": s.last_altitude if s else None,
                    "last_course": s.last_course if s else None,
                    "total_odometer": s.total_odometer if s else None,
                    "trip_odometer": s.trip_odometer if s else None,
                    "last_ignition_on": s.last_ignition_on.isoformat() if (s and s.last_ignition_on) else None,
                    "last_ignition_off": s.last_ignition_off.isoformat() if (s and s.last_ignition_off) else None,
                }
                for key, value in (s.sensors if s else {}).items():
                    row[f"sensor__{key}"] = value
                rows.append(row)
            sensor_keys = sorted({k for row in rows for k in row if k.startswith("sensor__")})
            columns = [
                {"key": "name", "label": "Vehicle", "type": "text"},
                {"key": "license_plate", "label": "Plate", "type": "text"},
                {"key": "current_driver_name", "label": "Driver", "type": "text"},
                {"key": "last_update", "label": "Last Seen", "type": "datetime"},
                {"key": "is_online", "label": "Online", "type": "bool_on"},
                {"key": "is_moving", "label": "Moving", "type": "bool_on"},
                {"key": "ignition_on", "label": "Ignition", "type": "bool_on"},
                {"key": "last_latitude", "label": "Latitude", "type": "number", "decimals": 6},
                {"key": "last_longitude", "label": "Longitude", "type": "number", "decimals": 6},
                {"key": "last_address", "label": "Address", "type": "text"},
                {"key": "last_speed", "label": "Speed", "type": "number", "decimals": 1, "suffix": " km/h"},
                {"key": "last_altitude", "label": "Altitude", "type": "number", "decimals": 0, "suffix": " m"},
                {"key": "last_course", "label": "Course", "type": "number", "decimals": 0, "suffix": "°"},
                {"key": "total_odometer", "label": "Total Odometer", "type": "number", "decimals": 1, "suffix": " km"},
                {"key": "trip_odometer", "label": "Trip Odometer", "type": "number", "decimals": 1, "suffix": " km"},
                {"key": "last_ignition_on", "label": "Last Ignition On", "type": "datetime"},
                {"key": "last_ignition_off", "label": "Last Ignition Off", "type": "datetime"},
            ] + [{"key": key, "label": key.removeprefix("sensor__"), "type": "auto"} for key in sensor_keys]
            return table_payload(
                self.definition.key,
                rows,
                columns,
                [],
                default_sort={"key": "name", "dir": 1},
                csv_filename="vehicle_sensors.csv",
                historical=False,
            )

        rows = []
        driver_ids = set()
        for d in devices:
            pos_r = await session.execute(
                select(PositionRecord)
                .where(
                    PositionRecord.device_id == d.id,
                    PositionRecord.device_time >= start_date,
                    PositionRecord.device_time <= end_date,
                )
                .order_by(PositionRecord.device_time.desc())
                .limit(5000)
            )
            for p in pos_r.scalars().all():
                gps_time_iso = p.device_time.isoformat() if p.device_time else None
                server_time_iso = p.server_time.isoformat() if p.server_time else None
                time_diff_sec = round((p.server_time - p.device_time).total_seconds(), 1) if (p.server_time and p.device_time) else None
                row = {
                    "device_id": d.id,
                    "vehicle": d.name,
                    "time": gps_time_iso,
                    "gps_time": gps_time_iso,
                    "server_time": server_time_iso,
                    "time_diff": time_diff_sec,
                    "latitude": p.latitude,
                    "longitude": p.longitude,
                    "gps_valid": p.gps_valid,
                    "speed": p.speed,
                    "altitude": p.altitude,
                    "course": p.course,
                    "satellites": p.satellites,
                    "ignition": p.ignition,
                    "driver_id": p.driver_id,
                    "driver_name": None,
                    **{f"sensor__{key}": value for key, value in (p.sensors or {}).items()},
                }
                if p.driver_id:
                    driver_ids.add(p.driver_id)
                rows.append(row)

        driver_map = {}
        if driver_ids:
            driver_r = await session.execute(select(Driver).where(Driver.id.in_(driver_ids)))
            driver_map = {driver.id: driver.name for driver in driver_r.scalars().all()}
            for row in rows:
                row["driver_name"] = driver_map.get(row.get("driver_id"))

        sensor_keys = sorted({k for row in rows for k in row if k.startswith("sensor__")})
        return table_payload(
            self.definition.key,
            rows,
            [
                {"key": "vehicle", "label": "Vehicle", "type": "text"},
                {"key": "gps_time", "label": "GPS Time", "type": "datetime"},
                {"key": "server_time", "label": "Server Time", "type": "datetime"},
                {"key": "time_diff", "label": "Time Difference", "type": "time_diff"},
                {"key": "driver_name", "label": "Driver", "type": "text"},
                {"key": "ignition", "label": "Ignition", "type": "bool_on"},
                {"key": "gps_valid", "label": "GPS Valid", "type": "bool_on"},
                {"key": "latitude", "label": "Latitude", "type": "number", "decimals": 6},
                {"key": "longitude", "label": "Longitude", "type": "number", "decimals": 6},
                {"key": "speed", "label": "Speed", "type": "number", "decimals": 1, "suffix": " km/h"},
                {"key": "altitude", "label": "Altitude", "type": "number", "decimals": 0, "suffix": " m"},
                {"key": "course", "label": "Course", "type": "number", "decimals": 0, "suffix": "°"},
                {"key": "satellites", "label": "Satellites", "type": "integer"},
                *[{"key": key, "label": key.removeprefix("sensor__"), "type": "auto"} for key in sensor_keys],
            ],
            [],
            start_date,
            end_date,
            default_sort={"key": "gps_time", "dir": -1},
            csv_filename=(
                f"vehicle_sensors_history_{start_date.date()}_{end_date.date()}.csv"
                if start_date and end_date
                else "vehicle_sensors_history.csv"
            ),
            historical=True,
        )


report = VehicleSensorsReport()
