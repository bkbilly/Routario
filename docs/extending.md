# Extending Routario

Routario is designed to be extended without touching core files. Protocols, integrations, alert types, reports, and notification channels are all auto-discovered at startup — add a file, implement the interface, and it appears in the UI on the next restart.

---

## Adding a Protocol Decoder

Protocol decoders live in `app/protocols/`. Each decoder handles one device protocol on its own TCP/UDP port.

1. Create a new file in `app/protocols/`.
2. Subclass `BaseProtocolDecoder` and implement `decode()` and optionally `encode_command()`.
3. Decorate the class with `@ProtocolRegistry.register("your_protocol")`.

Routario registers the decoder automatically. The TCP/UDP listener on the port defined by `PORT` starts when at least one active device is configured with that protocol, and stops again when no active devices use it. No changes to `main.py` are required.

```python
from . import BaseProtocolDecoder, ProtocolRegistry

@ProtocolRegistry.register("myprotocol")
class MyProtocolDecoder(BaseProtocolDecoder):
    PORT = 5200
    PROTOCOL_TYPES = ['tcp']

    async def decode(self, data, client_info, known_imei=None):
        # Parse the raw bytes and return a NormalizedPosition (or None to discard)
        ...

    async def encode_command(self, command_type, params):
        # Return raw bytes to send to the device, or None if unsupported
        ...
```

---

## Adding a Cloud Integration

Cloud integrations live in `app/integrations/`. Each integration polls a remote API and feeds positions into the same pipeline as native devices.

1. Create a new file in `app/integrations/`.
2. Subclass `BaseIntegration` and implement `authenticate()`, `fetch_positions()`, and optionally `list_remote_devices()`.
3. Decorate with `@IntegrationRegistry.register("provider_id")`.
4. Define `DISPLAY_NAME`, `POLL_INTERVAL_SECONDS`, and the `FIELDS` list — this describes the credential form shown in the UI.

```python
from integrations.base import BaseIntegration, AuthContext, IntegrationField
from integrations.registry import IntegrationRegistry

@IntegrationRegistry.register("myprovider")
class MyProviderIntegration(BaseIntegration):
    PROVIDER_ID              = "myprovider"
    DISPLAY_NAME             = "My Provider"
    POLL_INTERVAL_SECONDS    = 30
    SUPPORTS_BROWSE          = True   # set False to hide the Browse button in the UI

    FIELDS = [
        IntegrationField(key="token", label="API Token",
                         field_type="password", required=True),
        # field_type options: "text" | "password" | "number" | "url"
    ]

    async def authenticate(self, credentials: dict) -> AuthContext:
        ...

    async def fetch_positions(self, auth_ctx, devices):
        ...
```

!!! tip
    Raise `AuthExpiredError` inside `fetch_positions()` when the remote API rejects your session. Routario evicts the cached `AuthContext` and re-authenticates on the next poll cycle automatically.

!!! info "`SUPPORTS_BROWSE = False`"
    Set this on integrations that have no remote device list to query (e.g. the built-in GPS Simulator). It hides the **Browse** button from the credential form so users are not presented with a button that does nothing.

---

## Adding a Report

Reports live in `app/reports/`. Each report module defines both the backend query and the frontend presentation schema.

1. Create a new file in `app/reports/`.
2. Subclass `Report`.
3. Define a `ReportDefinition`.
4. Implement `run()` and return a `table_payload()`.
5. Expose a module-level `report` object.

The report registry discovers modules automatically. The Reports UI reads report metadata from `/api/reports/types`, renders backend-defined controls, and displays the payload returned by `/api/reports/{report_key}`.

```python
from datetime import datetime
from typing import Any, Optional

from reports.base import Report, ReportDefinition
from reports.common import table_payload


class MyReport(Report):
    definition = ReportDefinition(
        key="my_report",
        label="My Report",
        description="Shows useful information.",
        needs_date_range=True,
        supports_vehicle_filter=True,
        controls=(
            {
                "key": "group_by",
                "label": "Group By",
                "type": "select",
                "default": "vehicle",
                "options": [
                    {"value": "vehicle", "label": "Vehicle"},
                    {"value": "driver", "label": "Driver"},
                ],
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
        rows = [{"name": "Example", "count": 1}]
        return table_payload(
            self.definition.key,
            rows,
            [
                {"key": "name", "label": "Name", "type": "text"},
                {"key": "count", "label": "Count", "type": "integer"},
            ],
            summary=[{"label": "Rows", "value": len(rows)}],
            start_date=start_date,
            end_date=end_date,
            default_sort={"key": "name", "dir": 1},
            csv_filename="my_report.csv",
        )


report = MyReport()
```

### Report column types

The generic frontend renderer supports these common column types:

| Type | Output |
|---|---|
| `text` | Escaped text, arrays joined with commas. |
| `integer` | Whole number. |
| `number` | Decimal number with optional `decimals` and `suffix`. |
| `datetime` | Localized date/time. |
| `datetime_split` | Date and time on separate lines. |
| `duration_minutes` | Minutes formatted as `1h 20m`. |
| `bool_on` | `On` / `Off` display. |
| `bool_active` | `Active` / `Missing` display. |
| `read_status` | `Read` / `Unread` display. |
| `severity` | Colored severity label. |
| `auto` | Generic value rendering, useful for dynamic sensor keys. |

Columns may also define:

- `detail_key` — secondary text shown below the main value.
- `title_key` — tooltip text.
- `max_width` — truncates long text cells.
- `empty` and `empty_tone` — custom empty-state display.
- `tone_if_positive` — color a positive numeric value.
- `csv: false` — omit the column from CSV export.

### Report row actions

Reports may define a generic `row_action`. The built-in supported action is `trip_map`, which makes each row clickable and opens the trip route map using the row's trip fields.

For user-facing report behavior, scheduled reports, and CSV behavior, see [Reports](reports.md).

---

## Adding an Alert Type

Alert types live in `app/alerts/`. Each alert is evaluated against every incoming position for devices that have the alert rule configured.

1. Create a new file in `app/alerts/`.
2. Subclass `BaseAlert` and implement `definition()` and `check()` (or `check_many()` to return multiple alerts per position).

```python
from typing import Optional
from .base import BaseAlert, AlertDefinition, AlertField
from models.schemas import AlertType, Severity

class MyAlert(BaseAlert):

    @classmethod
    def definition(cls) -> AlertDefinition:
        return AlertDefinition(
            key        = "my_alert",
            alert_type = AlertType.CUSTOM,
            label      = "My Alert",
            description= "Fires when something interesting happens.",
            icon       = "⚠️",
            severity   = Severity.WARNING,
            state_keys = ["my_state_key"],   # persistent state fields this alert uses
            fields     = [
                AlertField(
                    key       = "threshold",
                    label     = "Threshold",
                    default   = 100,
                    min_value = 0,
                    max_value = 10000,
                    required  = True,
                    help_text = "Fire the alert when value exceeds this.",
                ),
            ],
        )

    async def check(self, position, device, state, params: dict) -> Optional[dict]:
        threshold = float(params.get("threshold", 100))
        value = position.sensors.get("my_sensor", 0)

        if value > threshold:
            return {
                "type":     AlertType.CUSTOM,
                "severity": Severity.WARNING,
                "message":  f"Value {value} exceeded threshold {threshold}.",
            }
        return None
```

The `state` object provides persistent per-device storage via `state.alert_states` (a dict) — use it to implement debounce, cooldown, or edge-detection logic between position updates.

No registration step is needed — the alert type is discovered automatically and appears in the *Add Alert Rule* dropdown on the next restart.

---

## Adding a Notification Channel

Custom notification channels live in `app/notifications/`. A channel claims URL schemes via `matches()` and delivers the notification in `send()`.

1. Create a new `.py` file in `app/notifications/`.
2. Subclass `BaseNotificationChannel`.
3. Implement `matches(url)` — return `True` if this class should handle the URL.
4. Implement `async send(url, title, message)` — deliver the notification and return `True` on success.

```python
from notifications.base import BaseNotificationChannel

class MyChannel(BaseNotificationChannel):

    @classmethod
    def matches(cls, url: str) -> bool:
        return url.startswith("myscheme://")

    async def send(self, url: str, title: str, message: str) -> bool:
        # Implement delivery logic here
        return True
```

No registration step is needed — the channel is discovered automatically on the next restart.

!!! info
    The built-in `AppriseChannel` is named with a `z_` prefix so it sorts last and only handles URLs that no other channel claimed first. Your custom channel will take priority over Apprise for any scheme it matches.

---

## Adding Device Parameters via Plugins

Routario's `ParameterRegistry` allows plugins to add device configuration parameters in two ways without modifying core files:

1. **`ParameterModelPack`** — adds new hardware models and parameter schemas to an **existing** protocol (such as `teltonika`) without replacing its protocol decoder.
2. **`BaseParameterProvider`** — adds full parameter read/write/response-parsing/SMS support for a protocol that does not have built-in parameter support yet.

`PluginManager` automatically discovers subclasses and instances of both `ParameterModelPack` and `BaseParameterProvider` in your plugin's `.py` files and unregisters them cleanly when the plugin is disabled or uninstalled.

### Option 1: Adding a Model Schema (`ParameterModelPack`)

Create a plugin directory (see `plugins/examples/teltonika_fmb130_params/`) with `plugin.json`:

```json
{
  "id": "teltonika_fmb130_params",
  "name": "Teltonika FMB130 Parameters",
  "version": "1.0.0",
  "description": "Adds Teltonika FMB130 parameter schema to the Device Parameters tab.",
  "categories": ["parameters"],
  "icon": "mdi-tune"
}
```

And `parameters.py`:

```python
from protocols.parameters import ParameterModelPack


class TeltonikaFMB130Pack(ParameterModelPack):
    PROTOCOL = "teltonika"
    MODELS = [
        {
            "id": "fmb130",
            "label": "Teltonika FMB130",
            "description": "Advanced GSM/GNSS tracker with DOUT/DIN & 1-Wire",
        }
    ]
    SCHEMAS = {
        "fmb130": [
            {
                "id": "2001",
                "category": "GPRS & Server",
                "label": "APN Name",
                "type": "string",
                "critical": True,
                "description": "Cellular APN name.",
            },
            {
                "id": "1000",
                "category": "Data Acquisition",
                "label": "Min Period (On Stop)",
                "type": "int",
                "min": 0,
                "max": 2592000,
                "unit": "s",
            },
        ]
    }
```

### Option 2: Adding Full Protocol Parameter Support (`BaseParameterProvider`)

Subclass `BaseParameterProvider` from `protocols.parameters` to implement parameter support for another protocol:

```python
from protocols.parameters import BaseParameterProvider


class MyProtocolParameterProvider(BaseParameterProvider):
    PROTOCOL = "my_protocol"
    CONFIG_VALUES_KEY = "my_protocol_params"
    CONFIG_FIRMWARE_KEY = "my_protocol_firmware"

    def get_models(self):
        return [{"id": "model_a", "label": "Model A"}]

    def get_schema(self, model_id):
        return [{"id": "1", "category": "System", "label": "Interval", "type": "int"}]

    def chunk_read_commands(self, param_ids, max_len=140):
        return [f"getparam {';'.join(param_ids)}"]

    def chunk_write_commands(self, changes, max_len=140):
        pairs = [f"{k}:{v}" for k, v in changes.items()]
        return [f"setparam {';'.join(pairs)}"]

    def parse_response(self, response_text, sent_command_type=None, sent_payload=None):
        # Return {param_id: value_str}
        return {}
```

---

## Adding a SIM Provider via Plugins

Plugins can register custom M2M/IoT SIM card providers by subclassing `BaseSimIntegration` from `sim_integrations.base` (see `plugins/examples/custom_sim_provider/`). `PluginManager` automatically discovers subclasses with a `PROVIDER_ID` and registers/unregisters them in `SimProviderRegistry`:

```json
{
  "id": "custom_sim_provider",
  "name": "Custom SIM Provider",
  "version": "1.0.0",
  "categories": ["sim_providers"],
  "icon": "mdi-sim"
}
```

```python
from sim_integrations.base import BaseSimIntegration
from sim_integrations.models import SimProviderField


class CustomSimProvider(BaseSimIntegration):
    PROVIDER_ID = "custom_sim"
    DISPLAY_NAME = "Custom SIM Carrier"
    SUPPORTS_SMS = True
    FIELDS = [
        SimProviderField(key="api_key", label="API Key", field_type="password", required=True),
    ]

    async def test_credentials(self, credentials):
        return True, "Connected"

    async def fetch_remote_sims(self, credentials):
        return []

    async def get_data_sessions(self, credentials, date_from=None, date_till=None, msisdn=None):
        return []
```
