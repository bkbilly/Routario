from typing import Optional

from .base import BaseAlert, AlertDefinition, AlertField
from models.schemas import AlertType, Severity


class LowBatteryAlert(BaseAlert):

    @classmethod
    def definition(cls) -> AlertDefinition:
        return AlertDefinition(
            key         = "low_battery",
            alert_type  = AlertType.LOW_BATTERY,
            label       = "Low Battery Alert",
            description = "Fires when vehicle battery voltage or EV state of charge drops below the configured threshold.",
            icon        = "🪫",
            severity    = Severity.WARNING,
            state_keys  = ["low_battery_alerted"],
            fields      = [
                AlertField(
                    key          = "battery_type",
                    label        = "Battery Type",
                    field_type   = "select",
                    default      = "lead_acid",
                    updates_field= "voltage_threshold",
                    options      = [
                        {"value": "lead_acid", "label": "Lead Acid",         "threshold": 12.2},
                        {"value": "agm",       "label": "AGM",               "threshold": 12.3},
                        {"value": "lithium",   "label": "Lithium (LiFePO4)", "threshold": 13.1},
                        {"value": "ev_soc",    "label": "EV Battery (%)",    "threshold": 20},
                    ],
                    help_text    = "Selects voltage monitoring (12V/24V) or EV State of Charge (%) monitoring.",
                ),
                AlertField(
                    key       = "voltage_threshold",
                    label     = "Voltage Threshold",
                    unit      = "V",
                    default   = 12.2,
                    min_value = 5.0,
                    max_value = 32.0,
                    show_if   = {"key": "battery_type", "values": ["lead_acid", "agm", "lithium"]},
                    help_text = "Alert fires when battery voltage drops below this value.",
                ),
                AlertField(
                    key        = "voltage_sensor",
                    label      = "Voltage Sensor",
                    field_type = "text",
                    default    = "external_voltage",
                    show_if    = {"key": "battery_type", "values": ["lead_acid", "agm", "lithium"]},
                    help_text  = "Sensor key to read from position data (e.g. external_voltage, battery_voltage).",
                ),
                AlertField(
                    key       = "soc_threshold",
                    label     = "State of Charge Threshold",
                    unit      = "%",
                    default   = 20,
                    min_value = 1,
                    max_value = 95,
                    required  = False,
                    show_if   = {"key": "battery_type", "value": "ev_soc"},
                    help_text = "Alert fires when EV battery percentage drops below this value.",
                ),
                AlertField(
                    key        = "soc_sensor",
                    label      = "SoC Sensor",
                    field_type = "text",
                    default    = "soc",
                    required   = False,
                    show_if    = {"key": "battery_type", "value": "ev_soc"},
                    help_text  = "Sensor key for EV state of charge (e.g. soc, state_of_charge, battery_level_percent).",
                ),
            ],
        )

    async def check(self, position, device, state, params: dict) -> Optional[dict]:
        battery_type = str(params.get("battery_type") or "lead_acid").lower()
        sensors = position.sensors or {}

        if battery_type == "ev_soc":
            threshold = float(params.get("soc_threshold", 20) or 20)
            sensor_key = params.get("soc_sensor") or "soc"
            soc = sensors.get(sensor_key)
            if soc is None and sensor_key == "soc":
                for fallback_key in ("state_of_charge", "battery_level_percent", "battery_level"):
                    if sensors.get(fallback_key) is not None:
                        soc = sensors[fallback_key]
                        sensor_key = fallback_key
                        break
            if soc is None:
                return None

            soc = float(soc)
            if soc >= threshold:
                state.alert_states["low_battery_alerted"] = False
                return None

            if state.alert_states.get("low_battery_alerted"):
                return None

            state.alert_states["low_battery_alerted"] = True
            return {
                "type":           AlertType.LOW_BATTERY,
                "severity":       Severity.WARNING,
                "message":        f"Low EV Battery: {soc:.0f}% (threshold {threshold:.0f}%)",
                "message_key":    "backend.alerts.messages.low_battery_ev",
                "message_params": {"soc": f"{soc:.0f}", "threshold": f"{threshold:.0f}"},
                "alert_metadata": {
                    "config_key": "low_battery",
                    "battery_type": "ev_soc",
                    "sensor_key": sensor_key,
                    "soc": soc,
                    "threshold": threshold,
                },
            }

        threshold  = float(params.get("voltage_threshold", 11.8))
        sensor_key = params.get("voltage_sensor") or "external_voltage"

        voltage = sensors.get(sensor_key)

        if voltage is None:
            return None

        voltage = float(voltage)
        if voltage > 50:   # reported in mV — normalise to V
            voltage /= 1000.0

        if voltage >= threshold:
            state.alert_states["low_battery_alerted"] = False
            return None

        if state.alert_states.get("low_battery_alerted"):
            return None  # already fired for this low-battery episode

        state.alert_states["low_battery_alerted"] = True
        return {
            "type":           AlertType.LOW_BATTERY,
            "severity":       Severity.WARNING,
            "message":        f"Low Battery: {voltage:.2f}V (threshold {threshold:.1f}V)",
            "message_key":    "backend.alerts.messages.low_battery",
            "message_params": {"voltage": f"{voltage:.2f}", "threshold": f"{threshold:.1f}"},
            "alert_metadata": {"config_key": "low_battery", "voltage": voltage, "threshold": threshold},
        }
