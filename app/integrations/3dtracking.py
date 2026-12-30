"""
app/integrations/3dtracking/provider.py

3D Tracking integration.
API base: https://api.3dtracking.net/api/v1.0/

Auth:
  GET /Authentication/UserAuthenticate?UserName=<user>&Password=<pass>
  → { Status: {Result:"ok"}, Result: { UserIdGuid, SessionId } }

List units:
  GET /Units/Unit/List?UserIdGuid=<guid>&SessionId=<session>
  → { Status: {Result:"ok"}, Result: [ { Uid, Name, IMEI, Status, ... } ] }

Historical positions (used for polling):
  GET /Data/PositionsList?UserIdGuid=<guid>&SessionId=<session>&IncludeInputOutputs=True&StartId=<id>
  StartId=0      → start from 7 days ago
  StartId=<omit> → start from 24 hours ago
  StartId=<N>    → continue from last seen record
  → { Status: {Result:"ok"}, Result: { Position: [...], StartId: <next> } }
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone, timedelta
from typing import AsyncIterator

import httpx

from integrations.base import BaseIntegration, AuthContext, AuthExpiredError, IntegrationField, RemoteDevice
from integrations.registry import IntegrationRegistry
from models.schemas import NormalizedPosition

logger = logging.getLogger(__name__)

_BASE_URL = "https://api.3dtracking.net/api/v1.0"

_POSITIONS_PAGE_LIMIT = 500
_SENSORS_PAGE_LIMIT   = 2500
_MAX_PAGES_PER_CYCLE  = 10

# Per-device caches keyed by (user_guid, account_label, unit_uid).
# Used to deduplicate bulk endpoint records and merge sensor-only updates
# with the unit's last known coordinates and sensor state.
_last_seen:          dict[tuple, datetime]            = {}
_last_sensor_seen:   dict[tuple, datetime]            = {}
_last_coords:        dict[tuple, tuple[float, float]] = {}
_last_sensors:       dict[tuple, dict]                = {}
_last_sensor_values: dict[tuple, dict]                = {}


@IntegrationRegistry.register("3dtracking")
class ThreeDTrackingIntegration(BaseIntegration):

    PROVIDER_ID                  = "3dtracking"
    DISPLAY_NAME                 = "3D Tracking"
    POLL_INTERVAL_SECONDS        = 120
    POLL_INTERVAL_ACTIVE_SECONDS = 30

    FIELDS = [
        IntegrationField(
            key="username",
            label="Username",
            field_type="text",
            required=True,
            placeholder="your@email.com",
        ),
        IntegrationField(
            key="password",
            label="Password",
            field_type="password",
            required=True,
        ),
        IntegrationField(
            key="poll_sensors",
            label="Poll Sensor Readings",
            field_type="checkbox",
            required=False,
            default=False,
            help_text="Also poll /Data/SensorReadingsList for temperature, humidity, battery, and other sensor values.",
        ),
    ]

    # ── Auth ──────────────────────────────────────────────────────────────────

    async def authenticate(self, credentials: dict) -> AuthContext:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.get(
                f"{_BASE_URL}/Authentication/UserAuthenticate",
                params={
                    "UserName": credentials["username"],
                    "Password": credentials["password"],
                },
            )
            resp.raise_for_status()
            data = resp.json()

        status = data.get("Status", {})
        if status.get("Result", "").lower() != "ok":
            raise ValueError(
                f"3DTracking auth failed: {status.get('Message', 'Unknown error')}"
            )

        result     = data.get("Result", {})
        session_id = result.get("SessionId")
        user_guid  = result.get("UserIdGuid")

        if not session_id:
            raise ValueError("3DTracking: no SessionId in auth response")

        # Sessions typically last 24 hours — refresh with a 30 min safety buffer
        expires_at = datetime.now(timezone.utc) + timedelta(hours=23, minutes=30)

        logger.info(f"3DTracking: authenticated user {user_guid}, session {session_id[:8]}…")

        poll_sensors = bool(self._parse_bool(credentials.get("poll_sensors"), default=False))

        return AuthContext(
            data={
                "session_id":   session_id,
                "user_guid":    user_guid,
                "poll_sensors": poll_sensors,
            },
            token_expires_at=expires_at,
        )

    # ── List remote devices ───────────────────────────────────────────────────

    async def list_remote_devices(self, auth_ctx: AuthContext) -> list[RemoteDevice]:
        session_id = auth_ctx.data["session_id"]
        user_guid  = auth_ctx.data["user_guid"]

        try:
            async with httpx.AsyncClient(timeout=15) as client:
                resp = await client.get(
                    f"{_BASE_URL}/Units/Unit/List",
                    params={
                        "UserIdGuid": user_guid,
                        "SessionId":  session_id,
                    },
                )
                resp.raise_for_status()
                data = resp.json()

            if data.get("Status", {}).get("Result", "").lower() != "ok":
                logger.warning(f"3DTracking: Unit/List failed: {data.get('Status', {}).get('Message')}")
                return []

            units = data.get("Result", []) or []
            return [
                RemoteDevice(
                    remote_id=u["Uid"],
                    name=u.get("Name", u["Uid"]),
                    imei=u.get("IMEI") or u.get("Imei") or None,
                )
                for u in units
                if u.get("Uid")
            ]

        except Exception as e:
            logger.error(f"3DTracking: list_remote_devices error: {e}", exc_info=True)
            return []

    # ── Fetch positions ───────────────────────────────────────────────────────

    async def fetch_positions(
        self,
        auth_ctx: AuthContext,
        devices: list[dict],
    ) -> AsyncIterator[NormalizedPosition]:
        session_id    = auth_ctx.data["session_id"]
        user_guid     = auth_ctx.data["user_guid"]
        account_label = auth_ctx.data.get("account_label", "default")

        persisted = auth_ctx.data.setdefault("_persisted_state", {})
        device_by_uid: dict[str, dict] = {d["remote_id"]: d for d in devices}

        # Seed in-memory caches from DB state on first poll after restart
        for uid, device in device_by_uid.items():
            device_key = (user_guid, account_label, uid)
            if device_key not in _last_coords:
                lat = device.get("last_latitude")
                lng = device.get("last_longitude")
                if lat is not None and lng is not None:
                    _last_coords[device_key] = (float(lat), float(lng))
            if device_key not in _last_sensors:
                last_s = device.get("last_sensors")
                if isinstance(last_s, dict) and last_s:
                    _last_sensors[device_key] = dict(last_s)

        # ── 1. Poll PositionsList (with catch-up pagination) ──────────────────
        async with httpx.AsyncClient(timeout=30) as client:
            for _ in range(_MAX_PAGES_PER_CYCLE):
                prev_start_id = persisted.get("start_id")
                params: dict = {
                    "UserIdGuid":          user_guid,
                    "SessionId":           session_id,
                    "IncludeInputOutputs": "True",
                }
                if prev_start_id is not None:
                    params["StartId"] = prev_start_id
                else:
                    params["timestamp"] = int(datetime.now(timezone.utc).timestamp())
                    logger.debug("3DTracking: first poll — fetching positions from now (no StartId)")

                try:
                    resp = await client.get(
                        f"{_BASE_URL}/Data/PositionsList",
                        params=params,
                    )
                    resp.raise_for_status()
                    data = resp.json()
                except Exception as e:
                    logger.error(f"3DTracking: PositionsList request failed: {e}")
                    break

                if not self._check_status(data, "PositionsList", persisted):
                    break

                result = data.get("Result", {}) or {}
                new_start_id = result.get("StartId")
                if new_start_id is not None:
                    persisted["start_id"] = new_start_id

                positions = result.get("Position") or []
                if not positions:
                    logger.debug("3DTracking: no new positions in this poll cycle")
                    break

                for pos_data in positions:
                    uid = pos_data.get("Unit", {}).get("Uid", "")
                    if not uid:
                        continue

                    device = device_by_uid.get(uid)
                    if not device:
                        continue

                    pos = self._parse_position(device["imei"], pos_data)
                    if not pos:
                        continue

                    # Per-device deduplication using device_time.
                    # Seed from the DB floor (last_seen_floor) on the first poll after a
                    # restart so records already processed don't get replayed.
                    device_key = (user_guid, account_label, uid)
                    last_seen  = _last_seen.get(device_key)

                    if last_seen is None:
                        floor = device.get("last_seen_floor")
                        if floor is not None:
                            if floor.tzinfo is None:
                                floor = floor.replace(tzinfo=timezone.utc)
                            last_seen = floor

                    if last_seen is not None and pos.device_time <= last_seen:
                        logger.debug(f"3DTracking: skipping duplicate for {uid} at {pos.device_time}")
                        continue

                    _last_seen[device_key] = pos.device_time
                    _last_coords[device_key] = (pos.latitude, pos.longitude)

                    # Preserve any sensor readings from SensorReadingsList underneath
                    # the fresh position/IO fields without keeping stale position fields.
                    extra_sensors = _last_sensor_values.get(device_key)
                    if extra_sensors:
                        pos.sensors = {**extra_sensors, **pos.sensors}
                    _last_sensors[device_key] = dict(pos.sensors)

                    yield pos

                if (
                    len(positions) < _POSITIONS_PAGE_LIMIT
                    or new_start_id is None
                    or new_start_id == prev_start_id
                ):
                    break

        # ── 2. Optionally poll SensorReadingsList ─────────────────────────────
        if auth_ctx.data.get("poll_sensors"):
            async for sensor_pos in self._fetch_sensor_readings(
                user_guid, account_label, session_id, persisted, device_by_uid
            ):
                yield sensor_pos

    async def _fetch_sensor_readings(
        self,
        user_guid: str,
        account_label: str,
        session_id: str,
        persisted: dict,
        device_by_uid: dict[str, dict],
    ) -> AsyncIterator[NormalizedPosition]:
        """
        Poll /Data/SensorReadingsList (with catch-up pagination) and emit
        sensor-only NormalizedPosition updates (gps_valid=False) using each
        device's last known coordinates.
        """
        async with httpx.AsyncClient(timeout=30) as client:
            for _ in range(_MAX_PAGES_PER_CYCLE):
                prev_start_id = persisted.get("sensor_start_id")
                params: dict = {
                    "UserIdGuid": user_guid,
                    "SessionId":  session_id,
                }
                if prev_start_id is not None:
                    params["StartId"] = prev_start_id

                try:
                    resp = await client.get(
                        f"{_BASE_URL}/Data/SensorReadingsList",
                        params=params,
                    )
                    resp.raise_for_status()
                    data = resp.json()
                except Exception as e:
                    logger.error(f"3DTracking: SensorReadingsList request failed: {e}")
                    return

                if not self._check_status(data, "SensorReadingsList", persisted):
                    return

                result = data.get("Result", {}) or {}
                new_start_id = result.get("StartId")
                if new_start_id is not None:
                    persisted["sensor_start_id"] = new_start_id

                readings = result.get("SensorReadings") or []
                if not readings:
                    logger.debug("3DTracking: no new sensor readings in this poll cycle")
                    return

                # Group readings by (uid, reading_time) so all sensors reported together
                # at the same timestamp are emitted as a single merged update.
                grouped: dict[tuple[str, datetime], list[dict]] = {}
                for r in readings:
                    uid = str(r.get("UnitUid") or "").strip()
                    if not uid or uid not in device_by_uid:
                        continue
                    rt = (
                        self._parse_dt(r.get("ReadingTimeUtc"))
                        or self._parse_dt(r.get("ServerTimeUtc"))
                        or datetime.now(timezone.utc)
                    )
                    grouped.setdefault((uid, rt), []).append(r)

                now_utc = datetime.now(timezone.utc)
                for (uid, reading_time), batch in sorted(grouped.items(), key=lambda item: item[0][1]):
                    device = device_by_uid[uid]
                    device_key = (user_guid, account_label, uid)

                    last_sensor_seen = _last_sensor_seen.get(device_key)
                    if last_sensor_seen is not None and reading_time <= last_sensor_seen:
                        continue

                    merged_sensors = dict(_last_sensors.get(device_key, {}))
                    sensor_values = dict(_last_sensor_values.get(device_key, {}))
                    satellites: int | None = None

                    for r in batch:
                        name = str(r.get("Name") or "").strip()
                        if not name:
                            continue
                        key = self._normalize_sensor_key(name)
                        val = self._parse_sensor_value(r.get("Value"))
                        merged_sensors[key] = val
                        sensor_values[key] = val

                        sensor_type = str(r.get("SensorType") or "").strip().lower()
                        if (key == "satellite_count" or sensor_type == "satellite count") and isinstance(val, int) and val >= 0:
                            satellites = val

                    _last_sensor_seen[device_key] = reading_time
                    _last_sensors[device_key] = merged_sensors
                    _last_sensor_values[device_key] = sensor_values

                    lat, lng = _last_coords.get(device_key, (0.0, 0.0))

                    yield NormalizedPosition(
                        imei=device["imei"],
                        protocol="3dtracking",
                        device_time=reading_time,
                        server_time=now_utc,
                        latitude=lat,
                        longitude=lng,
                        gps_valid=False,
                        satellites=satellites,
                        sensors=merged_sensors,
                        raw_data={"source": "3dtracking", "type": "sensor_readings"},
                    )

                if (
                    len(readings) < _SENSORS_PAGE_LIMIT
                    or new_start_id is None
                    or new_start_id == prev_start_id
                ):
                    break

    def _check_status(self, data: dict, endpoint_name: str, persisted: dict) -> bool:
        """Validate 3DTracking API Status block; raise AuthExpiredError on invalid session."""
        status = data.get("Status", {})
        if status.get("Result", "").lower() == "ok":
            return True

        error_code = str(status.get("ErrorCode", ""))
        message    = status.get("Message", "")
        if error_code == "429":
            logger.warning(f"3DTracking: {endpoint_name} rate limited (429), will retry next cycle")
        elif error_code in ("401", "403") or "session" in message.lower() or "auth" in message.lower():
            persisted.pop("start_id", None)
            persisted.pop("sensor_start_id", None)
            logger.warning(
                f"3DTracking: session rejected [{error_code}]: {message} — evicting auth cache"
            )
            raise AuthExpiredError(f"3DTracking session invalid: {message}")
        else:
            logger.warning(f"3DTracking: {endpoint_name} failed [{error_code}]: {message}")
        return False

    # ── Helpers ───────────────────────────────────────────────────────────────

    def _parse_position(self, imei: str, p: dict) -> NormalizedPosition | None:
        """
        Parse a 3DTracking PositionsList record into a NormalizedPosition.

        Top-level fields of interest (PascalCase):
          Latitude, Longitude, Speed, SpeedMeasure, Heading, Ignition,
          Odometer, EngineTime, EngineStatus, Address,
          ServerTimeUTC, GPSTimeUtc, GPSTimeLocal,
          Driver  { Uid, FirstName, LastName, Code }
          InputOutputs  [ { SystemName, Description, UserDescription, Active } ]
        """
        try:
            lat = p.get("Latitude")
            lng = p.get("Longitude")
            if lat is None or lng is None:
                return None
            lat = float(lat)
            lng = float(lng)
            if lat == 0.0 and lng == 0.0:
                return None

            # ── Timestamps ────────────────────────────────────────────────────
            device_time = (
                self._parse_dt(p.get("GPSTimeUtc"))
                or self._parse_dt(p.get("GPSTimeLocal"))
                or datetime.now(timezone.utc)
            )
            # server_time = when we received and saved the record, not the
            # timestamp reported by the 3DTracking API.
            server_time = datetime.now(timezone.utc)

            # ── Motion fields ─────────────────────────────────────────────────

            speed_raw    = p.get("Speed")
            speed_kph    = float(speed_raw) if speed_raw is not None else None
            # API returns SpeedMeasure; if it ever comes back as "mph" convert it
            if speed_kph is not None:
                measure = str(p.get("SpeedMeasure") or "kph").lower()
                if measure == "mph":
                    speed_kph = round(speed_kph * 1.60934, 2)

            course   = float(p.get("Heading") or 0)
            altitude = float(p.get("Altitude") or 0)

            # ── Ignition ──────────────────────────────────────────────────────
            # The API sends "on" / "off" as a string (or bool/0/1)
            ignition = self._parse_bool(p.get("Ignition"), default=None)

            # ── Sensors dict ──────────────────────────────────────────────────
            sensors: dict = {}

            # Odometer (km)
            odometer = p.get("Odometer")
            if odometer is not None:
                sensors["odometer"] = float(odometer)

            # Engine running time in seconds
            engine_time = p.get("EngineTime")
            if engine_time is not None:
                sensors["engine_time"] = int(engine_time)

            # Engine status string: "idling", "running", "off", …
            engine_status = p.get("EngineStatus")
            if engine_status:
                sensors["engine_status"] = str(engine_status)

            # Human-readable address from reverse-geocoding (if present)
            address = p.get("Address")
            if address:
                sensors["address"] = str(address)

            # Driver info — only populate if at least a UID is present
            driver = p.get("Driver") or {}
            driver_uid = driver.get("Uid") or ""
            if driver_uid:
                sensors["driver_uid"]        = driver_uid
                sensors["driver_first_name"] = driver.get("FirstName") or ""
                sensors["driver_last_name"]  = driver.get("LastName") or ""
                sensors["driver_code"]       = driver.get("Code") or ""

            # InputOutputs — these are the various digital/analog inputs and outputs
            io_list = p.get("InputOutputs") or []
            io_key_counts: dict[str, int] = {}  # track duplicates to avoid collisions
            for io in io_list:
                sys_name = str(io.get("SystemName") or "").strip()
                if not sys_name:
                    continue
                active = self._parse_bool(io.get("Active"), default=False)

                # Resolve label: UserDescription → Description → SystemName
                label = (
                    str(io.get("UserDescription") or "").strip()
                    or str(io.get("Description") or "").strip()
                    or sys_name
                )

                # Normalise to a safe sensor key
                key = self._normalize_sensor_key(label)

                # Deduplicate: if this key was already used, append a counter
                if key in io_key_counts:
                    io_key_counts[key] += 1
                    key = f"{key}_{io_key_counts[key]}"
                else:
                    io_key_counts[key] = 0

                sensors[key] = active

            return NormalizedPosition(
                imei=imei,
                protocol="3dtracking",
                device_time=device_time,
                server_time=server_time,
                latitude=lat,
                longitude=lng,
                altitude=altitude,
                speed=speed_kph,
                course=course,
                satellites=None,   # 3DTracking API does not expose satellite count
                ignition=ignition,
                sensors=sensors,
                raw_data={"source": "3dtracking"},
            )
        except Exception as e:
            logger.error(f"3DTracking: parse error for {imei}: {e}", exc_info=True)
            return None

    @staticmethod
    def _parse_dt(raw) -> datetime | None:
        """Parse an ISO-8601 timestamp string into a UTC-aware datetime."""
        if not raw:
            return None
        try:
            dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
            return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
        except ValueError:
            return None

    @staticmethod
    def _normalize_sensor_key(label: str) -> str:
        """Normalise a human-readable sensor/IO label to a safe snake_case key."""
        return label.strip().lower().replace(" ", "_").replace("/", "_").replace("-", "_")

    @staticmethod
    def _parse_sensor_value(raw) -> int | float | str | None:
        """Parse a SensorReadingsList string value into int, float, or str."""
        if raw is None:
            return None
        s = str(raw).strip()
        if not s:
            return ""
        try:
            if s.lstrip("-").isdigit():
                return int(s)
            return float(s)
        except ValueError:
            return s

    @staticmethod
    def _parse_bool(val, default: bool | None = None) -> bool | None:
        """Safely parse boolean values from native bool, int, or string representations."""
        if isinstance(val, bool):
            return val
        if isinstance(val, (int, float)):
            return bool(val)
        if val is None:
            return default
        s = str(val).strip().lower()
        if s in ("on", "true", "1", "yes"):
            return True
        if s in ("off", "false", "0", "no"):
            return False
        return default
