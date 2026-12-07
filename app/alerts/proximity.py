import math
from datetime import datetime
from typing import Optional

from .base import BaseAlert, AlertDefinition, AlertField
from models.schemas import AlertType, Severity
from core.database import get_db
from core.spatial import calculate_distance_km


def _get_accuracy_radius_m(sensors) -> float:
    """Return a non-negative accuracy circle radius in meters from a sensors dict."""
    if not isinstance(sensors, dict):
        return 0.0
    raw = sensors.get("accuracy")
    if raw is None or isinstance(raw, bool):
        return 0.0
    try:
        radius = float(raw)
    except (TypeError, ValueError):
        return 0.0
    if radius <= 0 or not math.isfinite(radius):
        return 0.0
    return radius


class ProximityAlert(BaseAlert):
    """
    Vehicle-to-vehicle proximity alert.

    Fires when this vehicle comes within `distance_meters` of another vehicle
    ("enter") or moves farther than `distance_meters` away from it ("exit").
    When either device reports an accuracy circle (`sensors["accuracy"]` in meters,
    e.g., Google Find Hub), the minimum distance between the two areas is used.
    State is tracked per target device in `state.alert_states` so multiple
    proximity rules targeting different vehicles work independently.
    """

    @classmethod
    def definition(cls) -> AlertDefinition:
        return AlertDefinition(
            key="proximity_alert",
            alert_type=AlertType.PROXIMITY_ENTER,  # actual type set at runtime
            label="Vehicle Proximity",
            description="Fires when this vehicle comes close to or moves away from another vehicle.",
            icon="🚗",
            severity=Severity.WARNING,
            state_keys=[],  # state is keyed dynamically per target device id
            fields=[
                AlertField(
                    key="target_device_id",
                    label="Target Vehicle",
                    field_type="device_select",
                    default="",
                    required=True,
                    help_text="The other vehicle to measure distance against.",
                ),
                AlertField(
                    key="event_type",
                    label="Trigger On",
                    field_type="select",
                    default="both",
                    required=True,
                    options=[
                        {"value": "enter", "label": "Comes Close (Enter)"},
                        {"value": "exit", "label": "Moves Away (Exit)"},
                        {"value": "both", "label": "Both (Close & Away)"},
                    ],
                    help_text="Trigger when approaching, moving away, or both.",
                ),
                AlertField(
                    key="distance_meters",
                    label="Distance Threshold",
                    field_type="number",
                    default=500,
                    unit="m",
                    min_value=10,
                    max_value=100000,
                    required=True,
                    help_text="Distance threshold in meters between the two vehicles.",
                ),
                AlertField(
                    key="duration_seconds",
                    label="Activation Duration",
                    field_type="number",
                    default=0,
                    unit="seconds",
                    min_value=0,
                    max_value=86400,
                    required=False,
                    help_text="How long the vehicle must stay close or away before triggering the alert. Use 0 to alert immediately.",
                ),
                AlertField(
                    key="engine_status",
                    label="Engine Status",
                    field_type="select",
                    default="any",
                    required=False,
                    options=[
                        {"value": "any", "label": "Any (Ignore Engine Status)"},
                        {"value": "on", "label": "Engine On (Ignition On)"},
                        {"value": "off", "label": "Engine Off (Ignition Off)"},
                    ],
                    help_text="Optionally require this vehicle's engine/ignition to be on or off before triggering.",
                ),
            ],
        )

    async def check(self, position, device, state, params: dict) -> Optional[dict]:
        # Handled entirely by check_many so multiple proximity rows can coexist.
        return None

    async def check_many(self, position, device, state, params: dict) -> list:
        raw_target = params.get("target_device_id")
        if raw_target is None or str(raw_target).strip() == "":
            return []

        try:
            target_id = int(raw_target)
        except (TypeError, ValueError):
            return []

        if target_id == device.id:
            return []

        try:
            threshold_m = float(params.get("distance_meters", 500) or 500)
        except (TypeError, ValueError):
            threshold_m = 500.0
        threshold_m = max(10.0, threshold_m)

        event_type = str(params.get("event_type", "both") or "both").lower()
        if event_type not in ("enter", "exit", "both"):
            event_type = "both"

        try:
            duration_seconds = max(0, int(float(params.get("duration_seconds") or 0)))
        except (TypeError, ValueError):
            duration_seconds = 0

        engine_status = str(params.get("engine_status", "any") or "any").lower()
        if engine_status not in ("any", "on", "off"):
            engine_status = "any"

        state_key = f"proximity_{target_id}_in_range"
        pending_key = f"proximity_{target_id}_pending"

        if engine_status != "any":
            ignition = getattr(position, "ignition", None)
            if ignition is None:
                ignition = getattr(state, "ignition_on", None)
            if (engine_status == "on" and ignition is not True) or (engine_status == "off" and ignition is not False):
                state.alert_states[pending_key] = None
                return []

        db = get_db()
        target_device = await db.get_device_by_id(target_id)
        if not target_device or not target_device.is_active:
            return []

        target_state = await db.get_device_state(target_id)
        if (
            not target_state
            or target_state.last_latitude is None
            or target_state.last_longitude is None
        ):
            return []

        center_distance_m = (
            calculate_distance_km(
                position.latitude,
                position.longitude,
                target_state.last_latitude,
                target_state.last_longitude,
            )
            * 1000.0
        )
        device_accuracy_m = _get_accuracy_radius_m(
            position.sensors if getattr(position, "sensors", None) else getattr(state, "sensors", None)
        )
        target_accuracy_m = _get_accuracy_radius_m(getattr(target_state, "sensors", None))
        distance_m = max(0.0, center_distance_m - device_accuracy_m - target_accuracy_m)

        is_in_range = distance_m <= threshold_m
        was_in_range = state.alert_states.get(state_key)

        # On first evaluation, avoid firing a spurious "exit" if the vehicles
        # have never been in range; still allow "enter" if already within range.
        if was_in_range is None:
            was_in_range = False
            state.alert_states[state_key] = False

        desired_event = None
        if not was_in_range and is_in_range:
            desired_event = "enter"
        elif was_in_range and not is_in_range:
            desired_event = "exit"

        if desired_event is None:
            state.alert_states[pending_key] = None
            return []

        if duration_seconds > 0:
            now = (
                position.device_time.replace(tzinfo=None)
                if getattr(position, "device_time", None)
                else datetime.utcnow()
            )
            pending = state.alert_states.get(pending_key)
            if not isinstance(pending, dict) or pending.get("state") != desired_event:
                state.alert_states[pending_key] = {
                    "state": desired_event,
                    "since": now.isoformat(),
                }
                return []
            try:
                since_dt = datetime.fromisoformat(pending["since"]).replace(tzinfo=None)
            except Exception:
                state.alert_states[pending_key] = {
                    "state": desired_event,
                    "since": now.isoformat(),
                }
                return []
            if (now - since_dt).total_seconds() < duration_seconds:
                return []

        state.alert_states[state_key] = is_in_range
        state.alert_states[pending_key] = None

        distance_int = round(distance_m)
        threshold_int = round(threshold_m)

        if desired_event == "enter" and event_type in ("enter", "both"):
            return [
                {
                    "type": AlertType.PROXIMITY_ENTER,
                    "severity": Severity.WARNING,
                    "message": f"Proximity Alert: {device.name} came within {threshold_int}m of {target_device.name} ({distance_int}m).",
                    "message_key": "backend.alerts.messages.proximity_enter",
                    "message_params": {
                        "device_name": device.name,
                        "target_name": target_device.name,
                        "distance": distance_int,
                        "threshold": threshold_int,
                    },
                    "alert_metadata": {
                        "target_device_id": target_id,
                        "target_device_name": target_device.name,
                        "distance_m": distance_int,
                        "center_distance_m": round(center_distance_m),
                        "device_accuracy_m": round(device_accuracy_m),
                        "target_accuracy_m": round(target_accuracy_m),
                        "threshold_m": threshold_int,
                        "duration_seconds": duration_seconds,
                        "engine_status": engine_status,
                        "event": "enter",
                    },
                }
            ]

        if desired_event == "exit" and event_type in ("exit", "both"):
            return [
                {
                    "type": AlertType.PROXIMITY_EXIT,
                    "severity": Severity.WARNING,
                    "message": f"Proximity Alert: {device.name} moved away from {target_device.name} ({distance_int}m > {threshold_int}m).",
                    "message_key": "backend.alerts.messages.proximity_exit",
                    "message_params": {
                        "device_name": device.name,
                        "target_name": target_device.name,
                        "distance": distance_int,
                        "threshold": threshold_int,
                    },
                    "alert_metadata": {
                        "target_device_id": target_id,
                        "target_device_name": target_device.name,
                        "distance_m": distance_int,
                        "center_distance_m": round(center_distance_m),
                        "device_accuracy_m": round(device_accuracy_m),
                        "target_accuracy_m": round(target_accuracy_m),
                        "threshold_m": threshold_int,
                        "duration_seconds": duration_seconds,
                        "engine_status": engine_status,
                        "event": "exit",
                    },
                }
            ]

        return []
