"""
app/integrations/engine.py

Background polling engine for all external integrations.

One asyncio task runs forever. Each cycle it:
  1. Loads all Devices where config["integration"]["provider"] is set
  2. Groups them by (user_id, provider, account_label)
  3. Authenticates once per group (caches + refreshes tokens)
  4. Calls provider.fetch_positions() for each group
  5. Feeds every NormalizedPosition into the same process_position_callback
     used by native TCP devices — same alerts, trips, WebSocket, everything

Adaptive polling
----------------
Each device is polled on its own schedule:

  • POLL_INTERVAL_ACTIVE_SECONDS  (default 30 s) — used when the device's last
    known ignition state is ON.
  • POLL_INTERVAL_SECONDS         (default 120 s) — used when ignition is OFF or
    unknown (e.g. first poll, or the provider does not report ignition).

The engine maintains a per-device "next poll" timestamp in _next_poll_at and
a per-device ignition state in _device_ignition.  After every successful
position update the ignition state is refreshed and the next-poll timestamp
is recalculated accordingly.
"""
from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timezone, timedelta
from typing import Callable, Coroutine, Any
from core.database import get_db
from core.runtime_health import mark_task_error, mark_task_success
from sqlalchemy import select, update
from models.models import Device, DeviceState, PositionRecord
from integrations.integration_model import IntegrationAccount

from integrations.registry import IntegrationRegistry
from integrations.base import AuthContext, AuthExpiredError

logger = logging.getLogger(__name__)

# (user_id, provider_id, account_label) → AuthContext
_auth_cache: dict[tuple, AuthContext] = {}

# (device_imei,) → datetime  — wall-clock time when this device should next be polled
_next_poll_at: dict[str, datetime] = {}

# (device_imei,) → bool | None  — last known ignition state (None = unknown)
_device_ignition: dict[str, bool | None] = {}

# Wall-clock last-seen per imei — persisted across the process lifetime.
# Seeded from DB on startup so restarts don't reprocess old positions.
_last_seen_db: dict[str, datetime] = {}


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _schedule_next(imei: str, provider, ignition: bool | None) -> None:
    """
    Set _next_poll_at[imei] based on the current ignition state and the
    provider's configured intervals.
    """
    if ignition:
        interval = provider.POLL_INTERVAL_ACTIVE_SECONDS
    else:
        interval = provider.POLL_INTERVAL_SECONDS
    _next_poll_at[imei] = _now() + timedelta(seconds=interval)


def _is_due(imei: str) -> bool:
    """Return True if this device is due (or overdue) for a poll."""
    due = _next_poll_at.get(imei)
    if due is None:
        return True          # never polled → poll immediately
    return _now() >= due


async def _get_auth(
    user_id: int,
    provider_id: str,
    account_label: str,
    credentials: dict,
) -> AuthContext | None:
    """Return a valid AuthContext, refreshing if expired."""
    cache_key = (user_id, provider_id, account_label)
    ctx = _auth_cache.get(cache_key)

    if ctx:
        exp = ctx.token_expires_at
        if exp is None or exp > _now():
            return ctx
        # Token expired — fall through to re-auth

    provider = IntegrationRegistry.get(provider_id)
    if not provider:
        logger.warning(f"Integration engine: unknown provider '{provider_id}'")
        return None

    try:
        ctx = await provider.authenticate(credentials)
        # Inject account_label into auth_ctx.data so providers can use it
        # for scoping any in-memory state (e.g. StartId cursors).
        ctx.data["account_label"] = account_label
        _auth_cache[cache_key] = ctx
        logger.info(f"Integration auth OK: {provider_id} / {account_label}")
        return ctx
    except Exception as e:
        logger.error(f"Integration auth failed: {provider_id} / {account_label}: {e}")
        return None

async def _init_last_seen(db) -> None:
    """
    On startup, populate _last_seen and _device_ignition from the DB so that
    the first poll cycle after a restart doesn't reprocess already-stored positions.
    """
    async with db.get_session() as session:
        result = await session.execute(
            select(Device).where(Device.is_active == True)
        )
        all_devices = result.scalars().all()

        for device in all_devices:
            intg = (device.config or {}).get("integration") or {}
            provider_id = intg.get("provider", "") or device.protocol
            remote_id   = intg.get("remote_id", "")

            if not remote_id:
                provider_cls = IntegrationRegistry.get(provider_id)
                if provider_cls and not getattr(provider_cls, "SUPPORTS_BROWSE", True):
                    remote_id = device.imei

            if not provider_id or not remote_id:
                continue

            # Find the most recent position record for this device
            pos_result = await session.execute(
                select(PositionRecord)
                .where(PositionRecord.device_id == device.id)
                .order_by(PositionRecord.device_time.desc())
                .limit(1)
            )
            last_pos = pos_result.scalar_one_or_none()

            if last_pos:
                # Seed _last_seen so providers skip anything up to this timestamp
                _last_seen_db[device.imei] = last_pos.device_time.replace(tzinfo=timezone.utc)

                # Seed ignition state so adaptive polling starts correctly
                _device_ignition[device.imei] = last_pos.ignition

                logger.debug(
                    f"Integration init: {device.imei} last seen at "
                    f"{last_pos.device_time.isoformat()}, "
                    f"ignition={last_pos.ignition}"
                )

IDLE_SLEEP_SECONDS = 30.0
MIN_POLL_INTERVAL_SECONDS = 3.0
MAX_POLL_INTERVAL_SECONDS = 30.0

_engine_wake_event: Optional[asyncio.Event] = None
_position_callback: Optional[Callable[..., Coroutine[Any, Any, None]]] = None


def get_wake_event() -> asyncio.Event:
    global _engine_wake_event
    if _engine_wake_event is None:
        _engine_wake_event = asyncio.Event()
    return _engine_wake_event


async def push_position(position) -> None:
    """Push a real-time position from a persistent listener (e.g. WebSocket) into the pipeline."""
    cb = _position_callback
    if cb is None:
        return
    last_db = _last_seen_db.get(position.imei)
    if last_db is not None and position.device_time <= last_db:
        return
    _last_seen_db[position.imei] = position.device_time
    if position.ignition is not None:
        _device_ignition[position.imei] = position.ignition
    await cb(position)


def wake_engine() -> None:
    """
    Signal the integration engine loop to wake up immediately.
    Call this when integration accounts or devices are created, updated, or deleted.
    """
    try:
        evt = get_wake_event()
        evt.set()
    except Exception as e:
        logger.debug(f"Integration engine wake signal failed: {e}")


async def integration_poll_task(
    position_callback: Callable[..., Coroutine[Any, Any, None]],
):
    global _position_callback
    _position_callback = position_callback
    await asyncio.sleep(2)

    # ── Seed last-seen from DB before first poll ──────────────────────────────
    try:
        await _init_last_seen(get_db())
        logger.info(f"Integration engine: seeded last-seen for {len(_last_seen_db)} devices")
    except Exception as e:
        mark_task_error("integration_polling", e)
        logger.error(f"Integration engine: failed to seed last-seen: {e}", exc_info=True)

    wake_evt = get_wake_event()

    while True:
        wake_evt.clear()
        try:
            next_sleep = await _run_poll_cycle(position_callback)
            mark_task_success("integration_polling")
        except asyncio.CancelledError:
            break
        except Exception as e:
            mark_task_error("integration_polling", e)
            logger.error(f"Integration poll cycle error: {e}", exc_info=True)
            next_sleep = 10.0

        try:
            await asyncio.wait_for(wake_evt.wait(), timeout=next_sleep)
        except (asyncio.TimeoutError, TimeoutError):
            pass


async def _run_poll_cycle(
    position_callback: Callable[..., Coroutine[Any, Any, None]],
) -> float:
    db = get_db()

    # ── Build groups of devices that are due for a poll ───────────────────────
    # We only query the DB once per tick; the per-device schedule check is cheap.
    groups: dict[tuple, list[dict]] = {}
    integration_devices: list[Device] = []

    async with db.get_session() as session:
        acc_result = await session.execute(
            select(IntegrationAccount).where(IntegrationAccount.is_active == True)
        )
        active_accounts = acc_result.scalars().all()

        # If there are NO active integration accounts in the system, enter deep idle
        if not active_accounts:
            return IDLE_SLEEP_SECONDS

        dev_result = await session.execute(
            select(Device).where(Device.is_active == True)
        )
        all_devices = dev_result.scalars().all()

        state_by_device_id: dict[int, DeviceState] = {}
        device_ids = [d.id for d in all_devices]
        if device_ids:
            state_result = await session.execute(
                select(DeviceState).where(DeviceState.device_id.in_(device_ids))
            )
            state_by_device_id = {s.device_id: s for s in state_result.scalars().all()}

        accounts_by_key: dict[tuple[str, str], list[IntegrationAccount]] = {}
        accounts_by_provider: dict[str, list[IntegrationAccount]] = {}
        for acc in active_accounts:
            accounts_by_key.setdefault((acc.provider_id, acc.account_label), []).append(acc)
            accounts_by_provider.setdefault(acc.provider_id, []).append(acc)

        for device in all_devices:
            intg = (device.config or {}).get("integration") or {}
            provider_id   = intg.get("provider", "") or device.protocol
            account_label = intg.get("account_label", "")
            remote_id     = intg.get("remote_id", "")

            if not provider_id or not IntegrationRegistry.is_integration(device.protocol):
                continue
            # Providers that don't browse remote devices (e.g. GPS simulator)
            # identify devices by IMEI rather than a remote ID.
            if not remote_id:
                provider_cls = IntegrationRegistry.get(provider_id)
                if provider_cls and not getattr(provider_cls, "SUPPORTS_BROWSE", True):
                    remote_id = device.imei
                else:
                    continue

            integration_devices.append(device)

            # Skip devices that are not yet due for a poll
            if not _is_due(device.imei):
                continue

            candidate_accounts = (
                accounts_by_key.get((provider_id, account_label))
                if account_label
                else accounts_by_provider.get(provider_id)
            ) or []

            matched_account = candidate_accounts[0] if candidate_accounts else None
            if not matched_account:
                logger.warning(
                    f"Integration engine: device {device.id} ({device.imei}) has no active IntegrationAccount for {provider_id}/{account_label}, skipping"
                )
                _reschedule_group([{"imei": device.imei}], provider_id, ignition=None)
                continue

            state = state_by_device_id.get(device.id)
            key = (matched_account.id, matched_account.user_id, provider_id, matched_account.account_label)
            groups.setdefault(key, []).append({
                "remote_id":       remote_id,
                "imei":            device.imei,
                "device_id":       device.id,
                "last_seen_floor": _last_seen_db.get(device.imei),
                "last_latitude":   state.last_latitude if state else None,
                "last_longitude":  state.last_longitude if state else None,
                "last_sensors":    dict(state.sensors or {}) if state else {},
            })

    if not integration_devices:
        return IDLE_SLEEP_SECONDS

    # ── Authenticate and fetch for each group ─────────────────────────────────
    # Each DB operation uses its own short-lived session so the connection is
    # never held across network I/O (authenticate / fetch_positions).
    for (account_id, user_id, provider_id, account_label), devices in groups.items():

        # ── Load account (short session, released before any network call) ─────
        credentials     = None
        account_state   = {}
        async with db.get_session() as session:
            result = await session.execute(
                select(IntegrationAccount).where(
                    IntegrationAccount.id        == account_id,
                    IntegrationAccount.is_active == True,
                )
            )
            account = result.scalar_one_or_none()
            if not account:
                logger.warning(
                    f"No IntegrationAccount for {user_id}/{provider_id}/{account_label}"
                )
                _reschedule_group(devices, provider_id, ignition=None)
                continue
            credentials   = account.get_decrypted_credentials()
            raw_state = account.state or {}
            if isinstance(raw_state, str):
                try:
                    raw_state = json.loads(raw_state)
                except (ValueError, TypeError):
                    raw_state = {}
            account_state = dict(raw_state) if isinstance(raw_state, dict) else {}
        # DB connection released here — authenticate() may do network I/O

        # ── Authenticate (network I/O; no DB connection held) ─────────────────
        auth_ctx = await _get_auth(user_id, provider_id, account_label, credentials)
        if not auth_ctx:
            async with db.get_session() as session:
                await session.execute(
                    update(IntegrationAccount)
                    .where(IntegrationAccount.id == account_id)
                    .values(last_error=f"Auth failed at {datetime.utcnow().isoformat()}")
                )
            _reschedule_group(devices, provider_id, ignition=None)
            continue

        async with db.get_session() as session:
            await session.execute(
                update(IntegrationAccount)
                .where(IntegrationAccount.id == account_id)
                .values(last_auth_at=datetime.utcnow(), last_error=None)
            )
        # DB connection released here — fetch_positions() may do network I/O

        # Seed persisted state from DB when the auth context has no live state yet.
        # Use falsy check so providers that pre-populate an empty dict (like
        # GPSSimulatorIntegration) still get their saved state loaded.
        if not auth_ctx.data.get("_persisted_state"):
            auth_ctx.data["_persisted_state"] = account_state

        provider = IntegrationRegistry.get(provider_id)
        if not provider:
            _reschedule_group(devices, provider_id, ignition=None)
            continue

        fetched   = 0
        errors    = 0
        cache_key = (user_id, provider_id, account_label)

        try:
            # Network I/O — no DB connection held during the fetch
            async for position in provider.fetch_positions(auth_ctx, devices):
                try:
                    if not position.protocol:
                        position.protocol = provider_id
                    await position_callback(position)  # opens its own short session
                    fetched += 1

                    imei         = position.imei
                    new_ignition = position.ignition
                    old_ignition = _device_ignition.get(imei)

                    _device_ignition[imei] = new_ignition
                    _schedule_next(imei, provider, new_ignition)

                    pos_time = position.device_time
                    if pos_time.tzinfo is None:
                        pos_time = pos_time.replace(tzinfo=timezone.utc)
                    existing_floor = _last_seen_db.get(imei)
                    if existing_floor is None or pos_time > existing_floor:
                        _last_seen_db[imei] = pos_time

                    if old_ignition != new_ignition:
                        state_str = (
                            "ON"  if new_ignition is True  else
                            "OFF" if new_ignition is False else
                            "unknown"
                        )
                        logger.info(
                            f"Integration [{provider_id}] {imei}: ignition → {state_str}, "
                            f"next poll in "
                            f"{provider.POLL_INTERVAL_ACTIVE_SECONDS if new_ignition else provider.POLL_INTERVAL_SECONDS}s"
                        )

                except Exception as e:
                    logger.error(f"Integration: position callback error: {e}")
                    errors += 1

        except AuthExpiredError as e:
            _auth_cache.pop(cache_key, None)
            logger.warning(
                f"Integration: session expired mid-cycle for "
                f"{provider_id}/{account_label} — will re-authenticate next poll. ({e})"
            )
            async with db.get_session() as session:
                await session.execute(
                    update(IntegrationAccount)
                    .where(IntegrationAccount.id == account_id)
                    .values(last_error=f"Session expired at {datetime.utcnow().isoformat()}, re-authenticating")
                )
            _reschedule_group(devices, provider_id, ignition=True)
            continue

        except Exception as e:
            logger.error(f"Integration fetch error {provider_id}/{account_label}: {e}")
            errors += 1

        # ── Persist any state the provider updated (e.g. StartId) ─────────────
        new_state = auth_ctx.data.get("_persisted_state")
        if new_state:
            async with db.get_session() as session:
                await session.execute(
                    update(IntegrationAccount)
                    .where(IntegrationAccount.id == account_id)
                    .values(state=new_state)
                )

        for dev in devices:
            imei = dev["imei"]
            if _next_poll_at.get(imei) is None or _next_poll_at[imei] <= _now():
                _schedule_next(imei, provider, _device_ignition.get(imei))

        if fetched or errors:
            logger.debug(
                f"Integration poll {provider_id}/{account_label}: "
                f"{fetched} positions, {errors} errors"
            )

    # ── Compute the smart delay until the next due device ─────────────────────
    now = _now()
    due_deltas = []
    for dev in integration_devices:
        due_at = _next_poll_at.get(dev.imei)
        if due_at is None:
            due_deltas.append(0.0)
        else:
            delta = (due_at - now).total_seconds()
            due_deltas.append(delta)

    if due_deltas:
        earliest = min(due_deltas)
        if earliest <= 0:
            return MIN_POLL_INTERVAL_SECONDS
        return max(MIN_POLL_INTERVAL_SECONDS, min(earliest, MAX_POLL_INTERVAL_SECONDS))

    return IDLE_SLEEP_SECONDS


def clear_device_state(imei: str) -> None:
    """Remove all in-memory engine state for a device (call after DB deletion)."""
    _last_seen_db.pop(imei, None)
    _device_ignition.pop(imei, None)
    _next_poll_at.pop(imei, None)
    try:
        from integrations.home_assistant import remove_device_from_ha_ws
        remove_device_from_ha_ws(imei)
    except Exception:
        pass


def evict_auth_cache(user_id: int, provider_id: str, account_label: str) -> None:
    """Evict cached auth context for an integration account."""
    _auth_cache.pop((user_id, provider_id, account_label), None)
    if provider_id == "home_assistant":
        try:
            from integrations.home_assistant import reset_ha_ws_clients
            reset_ha_ws_clients()
            for imei in list(_next_poll_at):
                if imei.startswith("EXT-home_assistant-"):
                    _next_poll_at.pop(imei, None)
        except Exception:
            pass


def _reschedule_group(devices: list[dict], provider_id: str, ignition: bool | None) -> None:
    """
    Reschedule all devices in a group using the provider's idle interval.
    Called when authentication fails or no account is found, so we don't
    re-attempt every 5 s.
    """
    provider = IntegrationRegistry.get(provider_id)
    if not provider:
        # Fallback: retry in 60 s
        for dev in devices:
            _next_poll_at[dev["imei"]] = _now() + timedelta(seconds=60)
        return
    for dev in devices:
        _schedule_next(dev["imei"], provider, ignition)
