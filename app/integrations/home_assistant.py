"""
app/integrations/home_assistant.py

Home Assistant external integration.
Subscribes to Home Assistant's WebSocket API (ws(s)://<host>/api/websocket) for
real-time `state_changed` events on GPS-enabled entities (device_tracker.* and
person.* with latitude/longitude attributes), falling back to a one-time /
disconnected HTTP `/api/states` sync only when the WebSocket is not active.

Auth:   Long-Lived Access Token (Bearer token) + Server URL.
"""
from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, AsyncIterator

import httpx
import websockets

from integrations.base import (
    AuthContext,
    AuthExpiredError,
    BaseIntegration,
    IntegrationField,
    RemoteDevice,
)
from integrations.registry import IntegrationRegistry
from models.schemas import NormalizedPosition

logger = logging.getLogger(__name__)

# In-memory cursor of last_updated per (base_url, entity_id) to avoid
# re-processing unchanged entity states.
_last_seen: dict[tuple[str, str], datetime] = {}


@dataclass
class _WsClientState:
    base_url: str
    token: str
    device_map: dict[str, str] = field(default_factory=dict)  # entity_id -> imei
    connected: bool = False
    initial_synced: bool = False
    task: asyncio.Task | None = None


_ws_clients: dict[tuple[str, str], _WsClientState] = {}


def _normalize_url(url: str) -> str:
    u = (url or "").strip()
    if u and not u.startswith(("http://", "https://")):
        u = f"http://{u}"
    return u.rstrip("/")


def _to_ws_url(base_url: str) -> str:
    if base_url.startswith("https://"):
        return "wss://" + base_url[len("https://"):] + "/api/websocket"
    return "ws://" + base_url[len("http://"):] + "/api/websocket"


def _parse_dt(raw: Any) -> datetime | None:
    if not raw:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except (ValueError, TypeError):
        return None


def _to_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        return float(val)
    except (TypeError, ValueError):
        return None


def _is_gps_entity(state_obj: dict) -> bool:
    entity_id = state_obj.get("entity_id", "")
    if not entity_id.startswith(("device_tracker.", "person.")):
        return False
    attrs = state_obj.get("attributes") or {}
    lat = _to_float(attrs.get("latitude"))
    lon = _to_float(attrs.get("longitude"))
    return lat is not None and lon is not None


def _parse_state(imei: str, state_obj: dict) -> NormalizedPosition | None:
    attrs = state_obj.get("attributes") or {}
    lat = _to_float(attrs.get("latitude"))
    lon = _to_float(attrs.get("longitude"))
    if lat is None or lon is None or (lat == 0 and lon == 0):
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return None

    device_time = (
        _parse_dt(state_obj.get("last_updated"))
        or _parse_dt(state_obj.get("last_changed"))
        or datetime.now(timezone.utc)
    )

    altitude = _to_float(attrs.get("altitude"))
    speed = _to_float(attrs.get("speed"))
    if speed is not None and speed < 0:
        speed = None

    course = _to_float(attrs.get("course"))
    if course is None:
        course = _to_float(attrs.get("bearing"))
    if course is not None and not (0 <= course <= 360):
        course = None

    sensors: dict[str, Any] = {}
    battery = _to_float(attrs.get("battery_level"))
    if battery is not None:
        sensors["battery_pct"] = battery
    accuracy = _to_float(attrs.get("gps_accuracy"))
    if accuracy is None:
        accuracy = _to_float(attrs.get("accuracy"))
    if accuracy is not None:
        sensors["accuracy"] = accuracy
    if state_obj.get("state"):
        sensors["ha_state"] = state_obj["state"]
    if attrs.get("source_type"):
        sensors["source_type"] = attrs["source_type"]

    return NormalizedPosition(
        imei=imei,
        protocol="home_assistant",
        device_time=device_time,
        server_time=datetime.now(timezone.utc),
        latitude=lat,
        longitude=lon,
        altitude=altitude,
        speed=speed,
        course=course,
        sensors=sensors,
        raw_data={
            "source": "home_assistant",
            "entity_id": state_obj.get("entity_id"),
        },
    )


async def _ws_listener_loop(state: _WsClientState) -> None:
    ws_url = _to_ws_url(state.base_url)
    backoff = 5

    while True:
        try:
            async with websockets.connect(
                ws_url,
                ping_interval=30,
                ping_timeout=10,
                max_size=4 * 1024 * 1024,
            ) as ws:
                hello = json.loads(await ws.recv())
                if hello.get("type") != "auth_required":
                    raise RuntimeError(f"Unexpected HA WS greeting: {hello}")

                await ws.send(json.dumps({"type": "auth", "access_token": state.token}))
                auth_resp = json.loads(await ws.recv())
                if auth_resp.get("type") != "auth_ok":
                    logger.error(
                        "Home Assistant WS auth failed for %s: %s",
                        state.base_url,
                        auth_resp.get("message", auth_resp),
                    )
                    state.connected = False
                    return

                await ws.send(
                    json.dumps(
                        {
                            "id": 1,
                            "type": "subscribe_events",
                            "event_type": "state_changed",
                        }
                    )
                )
                state.connected = True
                backoff = 5
                logger.info("Home Assistant WS connected: %s", state.base_url)

                async for raw_msg in ws:
                    msg = json.loads(raw_msg)
                    if msg.get("type") != "event":
                        continue
                    event = msg.get("event") or {}
                    if event.get("event_type") != "state_changed":
                        continue
                    data = event.get("data") or {}
                    entity_id = data.get("entity_id")
                    new_state = data.get("new_state")
                    if not entity_id or not isinstance(new_state, dict):
                        continue

                    imei = state.device_map.get(entity_id)
                    if not imei:
                        continue

                    pos = _parse_state(imei, new_state)
                    if not pos:
                        continue

                    cache_key = (state.base_url, entity_id)
                    last = _last_seen.get(cache_key)
                    if last is not None and pos.device_time <= last:
                        continue
                    _last_seen[cache_key] = pos.device_time

                    try:
                        from integrations.engine import push_position
                        await push_position(pos)
                    except Exception as exc:
                        logger.error("Home Assistant WS push error for %s: %s", entity_id, exc)

        except asyncio.CancelledError:
            state.connected = False
            raise
        except Exception as exc:
            state.connected = False
            logger.warning(
                "Home Assistant WS disconnected (%s): %s — reconnecting in %ss",
                state.base_url,
                exc,
                backoff,
            )
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 60)


def _ensure_ws_listener(base_url: str, token: str, devices: list[dict]) -> _WsClientState:
    key = (base_url, token)
    state = _ws_clients.get(key)
    if state is None:
        state = _WsClientState(base_url=base_url, token=token)
        _ws_clients[key] = state

    state.device_map = {
        str(d["remote_id"]): d["imei"]
        for d in devices
        if d.get("remote_id") and d.get("imei")
    }

    if state.task is None or state.task.done():
        state.task = asyncio.create_task(_ws_listener_loop(state))

    return state


async def stop_all_ha_ws_clients() -> None:
    """Stop every active Home Assistant WebSocket listener. Call on server shutdown."""
    tasks = []
    for state in list(_ws_clients.values()):
        if state.task and not state.task.done():
            state.task.cancel()
            tasks.append(state.task)
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)
    _ws_clients.clear()


def remove_device_from_ha_ws(imei: str) -> None:
    """Immediately drop an IMEI from all active Home Assistant WS device maps."""
    for state in _ws_clients.values():
        keys = [eid for eid, dev_imei in state.device_map.items() if dev_imei == imei]
        for eid in keys:
            state.device_map.pop(eid, None)


def reset_ha_ws_clients() -> None:
    """Cancel active Home Assistant WS listeners so updated credentials reconnect."""
    for state in list(_ws_clients.values()):
        if state.task and not state.task.done():
            state.task.cancel()
    _ws_clients.clear()


@IntegrationRegistry.register("home_assistant")
class HomeAssistantIntegration(BaseIntegration):

    PROVIDER_ID                  = "home_assistant"
    DISPLAY_NAME                 = "Home Assistant"
    POLL_INTERVAL_SECONDS        = 300
    POLL_INTERVAL_ACTIVE_SECONDS = 300
    SUPPORTS_BROWSE              = True
    SUPPORTS_COMMANDS            = False

    FIELDS = [
        IntegrationField(
            key="server_url",
            label="Home Assistant URL",
            field_type="url",
            required=True,
            placeholder="http://192.168.1.100:8123",
            help_text="Base URL of your Home Assistant instance.",
        ),
        IntegrationField(
            key="access_token",
            label="Long-Lived Access Token",
            field_type="password",
            required=True,
            help_text="Create one in Home Assistant under Profile → Security → Long-lived access tokens.",
        ),
    ]

    # ── Auth ──────────────────────────────────────────────────────────────────

    async def authenticate(self, credentials: dict) -> AuthContext:
        base = _normalize_url(credentials.get("server_url", ""))
        token = (credentials.get("access_token") or "").strip()
        if not base or not token:
            raise ValueError("Home Assistant URL and Long-Lived Access Token are required.")

        headers = {"Authorization": f"Bearer {token}"}
        try:
            async with httpx.AsyncClient(timeout=15) as client:
                resp = await client.get(f"{base}/api/", headers=headers)
                resp.raise_for_status()
        except httpx.ConnectError as e:
            logger.error("Home Assistant connection error to '%s': %s", base, e)
            raise Exception(
                f"Cannot connect to Home Assistant at '{base}'. Please verify the URL."
            ) from e
        except httpx.HTTPStatusError as e:
            if e.response.status_code in (401, 403):
                raise Exception(
                    "Home Assistant authentication failed: Invalid Long-Lived Access Token."
                ) from e
            raise Exception(
                f"Home Assistant HTTP error ({e.response.status_code}): {e.response.text}"
            ) from e

        return AuthContext(
            data={"base_url": base, "token": token},
            token_expires_at=None,
        )

    # ── Helpers ───────────────────────────────────────────────────────────────

    async def _fetch_states(self, auth_ctx: AuthContext) -> list[dict]:
        base = auth_ctx.data["base_url"]
        headers = {"Authorization": f"Bearer {auth_ctx.data['token']}"}
        try:
            async with httpx.AsyncClient(timeout=20) as client:
                resp = await client.get(f"{base}/api/states", headers=headers)
                if resp.status_code in (401, 403):
                    raise AuthExpiredError("Home Assistant access token rejected")
                resp.raise_for_status()
                data = resp.json()
                return data if isinstance(data, list) else []
        except AuthExpiredError:
            raise
        except Exception as e:
            logger.error("Home Assistant: failed to fetch states from %s: %s", base, e)
            return []

    # ── Browse / Import ───────────────────────────────────────────────────────

    async def list_remote_devices(self, auth_ctx: AuthContext) -> list[RemoteDevice]:
        states = await self._fetch_states(auth_ctx)
        devices: list[RemoteDevice] = []
        for state_obj in states:
            if not isinstance(state_obj, dict) or not _is_gps_entity(state_obj):
                continue
            entity_id = state_obj["entity_id"]
            attrs = state_obj.get("attributes") or {}
            devices.append(
                RemoteDevice(
                    remote_id=entity_id,
                    name=attrs.get("friendly_name") or entity_id,
                    vehicle_type="person" if entity_id.startswith("person.") else None,
                    extra={
                        "entity_id": entity_id,
                        "source_type": attrs.get("source_type"),
                    },
                )
            )
        return devices

    # ── Fetch positions (WS registration + fallback initial sync) ─────────────

    async def fetch_positions(
        self,
        auth_ctx: AuthContext,
        devices: list[dict],
    ) -> AsyncIterator[NormalizedPosition]:
        if not devices:
            return

        base = auth_ctx.data["base_url"]
        token = auth_ctx.data["token"]
        ws_state = _ensure_ws_listener(base, token, devices)

        # Once the WebSocket is connected and initial sync has run, skip HTTP polling.
        if ws_state.connected and ws_state.initial_synced:
            return

        states = await self._fetch_states(auth_ctx)
        if not states:
            return

        ws_state.initial_synced = True
        states_by_id = {
            s["entity_id"]: s
            for s in states
            if isinstance(s, dict) and s.get("entity_id")
        }

        for dev in devices:
            remote_id = str(dev.get("remote_id", ""))
            imei = dev.get("imei")
            if not remote_id or not imei:
                continue

            state_obj = states_by_id.get(remote_id)
            if not state_obj:
                continue

            pos = _parse_state(imei, state_obj)
            if not pos:
                continue

            cache_key = (base, remote_id)
            last = _last_seen.get(cache_key)
            if last is not None and pos.device_time <= last:
                continue

            _last_seen[cache_key] = pos.device_time
            yield pos
