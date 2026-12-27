"""
Teltonika device parameter schemas, command chunking, and response parsing.

Supports:
- Single scalar parameters: bool, int, enum, string
- List parameters: sequential parameter ID slots (e.g. Authorized Numbers, Beacon List)
- Chunking getparam / setparam commands to fit Codec 12 / SMS length limits
- Parsing CommandQueue pending/sent setparam commands and Codec 12 ACK responses
"""

import re
from typing import Dict, List, Any, Optional, Tuple

# ---------------------------------------------------------------------------
# Supported Teltonika Models
# ---------------------------------------------------------------------------

TELTONIKA_MODELS: List[Dict[str, str]] = [
    {
        "id": "fmc920",
        "label": "Teltonika FMC920",
        "description": "Compact 4G LTE Cat 1 / 2G tracker with Bluetooth & internal antennas",
    },
]

# ---------------------------------------------------------------------------
# Parameter Schema Catalog (FMC920)
# ---------------------------------------------------------------------------

_PRIORITY_OPTIONS = [
    {"value": "0", "label": "0 - None"},
    {"value": "1", "label": "1 - Low"},
    {"value": "2", "label": "2 - High"},
    {"value": "3", "label": "3 - Panic"},
]

_OPERAND_OPTIONS = [
    {"value": "0", "label": "0 - On Exit"},
    {"value": "1", "label": "1 - On Entrance"},
    {"value": "2", "label": "2 - On Both"},
    {"value": "3", "label": "3 - Monitoring"},
    {"value": "4", "label": "4 - Hysteresis"},
    {"value": "5", "label": "5 - On Change"},
    {"value": "6", "label": "6 - On Delta Change"},
]

FMC920_PARAMETERS: List[Dict[str, Any]] = [
    # ── System ──────────────────────────────────────────────────────────
    {
        "id": "101",
        "category": "System",
        "label": "Ignition Settings (Source)",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - DIN1"},
            {"value": "1", "label": "1 - DIN1 or Accelerometer"},
            {"value": "2", "label": "2 - Accelerometer"},
            {"value": "4", "label": "4 - Power Voltage"},
            {"value": "8", "label": "8 - Engine RPM"},
            {"value": "14", "label": "14 - DIN1 or Power Voltage"},
        ],
        "description": "Source used to determine ignition state.",
    },
    {
        "id": "102",
        "category": "System",
        "label": "Sleep Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Disable"},
            {"value": "1", "label": "1 - GPS Sleep"},
            {"value": "2", "label": "2 - Deep Sleep"},
            {"value": "3", "label": "3 - Online Deep Sleep"},
            {"value": "4", "label": "4 - Ultra Deep Sleep"},
        ],
        "description": "Power-saving sleep mode when ignition is off.",
    },
    {
        "id": "103",
        "category": "System",
        "label": "Sleep Timeout",
        "type": "int",
        "min": 1,
        "max": 3000,
        "unit": "min",
        "depends_on": {"id": "102", "neq": "0", "reason": "Requires Sleep Mode (#102) ≠ Disable"},
        "description": "Delay before entering sleep mode after ignition off.",
    },
    {
        "id": "104",
        "category": "System",
        "label": "Ignition High Voltage",
        "type": "int",
        "min": 0,
        "max": 35000,
        "unit": "mV",
        "description": "High voltage threshold when Power Voltage is used for ignition.",
    },
    {
        "id": "105",
        "category": "System",
        "label": "Ignition Low Voltage",
        "type": "int",
        "min": 0,
        "max": 35000,
        "unit": "mV",
        "description": "Low voltage threshold when Power Voltage is used for ignition.",
    },
    {
        "id": "281",
        "category": "System",
        "label": "Sleep Stay Awake",
        "type": "int",
        "min": 0,
        "max": 65535,
        "unit": "s",
        "depends_on": {"id": "102", "neq": "0", "reason": "Requires Sleep Mode (#102) ≠ Disable"},
        "description": "Time device stays awake before entering sleep mode.",
    },
    {
        "id": "129",
        "category": "System",
        "label": "Movement Stop Delay",
        "type": "int",
        "min": 1,
        "max": 65535,
        "unit": "s",
        "description": "Accelerometer movement stop delay.",
    },
    {
        "id": "133",
        "category": "System",
        "label": "Speed Source",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - GNSS"},
            {"value": "1", "label": "1 - OBD / CAN"},
        ],
        "description": "Source used to calculate vehicle speed.",
    },
    {
        "id": "106",
        "category": "System",
        "label": "Static Navigation",
        "type": "bool",
        "description": "Filter GPS drift while vehicle is stationary.",
    },
    {
        "id": "107",
        "category": "System",
        "label": "Static Navigation Source",
        "type": "enum",
        "options": [
            {"value": "1", "label": "1 - Movement"},
            {"value": "2", "label": "2 - Ignition"},
            {"value": "3", "label": "3 - Movement & Ignition"},
        ],
        "description": "Condition used to activate static navigation.",
    },
    {
        "id": "108",
        "category": "System",
        "label": "LED Indication",
        "type": "bool",
        "description": "Enable or disable physical status/GNSS LED blinking.",
    },
    {
        "id": "109",
        "category": "System",
        "label": "GNSS Source",
        "type": "enum",
        "options": [
            {"value": "8", "label": "8 - GPS only"},
            {"value": "10", "label": "10 - GPS + GLONASS"},
            {"value": "12", "label": "12 - GPS + Galileo"},
            {"value": "14", "label": "14 - GPS + Galileo + GLONASS"},
            {"value": "15", "label": "15 - All (GPS + GLONASS + Galileo + BeiDou)"},
        ],
        "description": "Satellite constellations used for GNSS fix.",
    },
    {
        "id": "110",
        "category": "System",
        "label": "Battery Charge Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - On Need"},
            {"value": "1", "label": "1 - After Ignition On"},
            {"value": "2", "label": "2 - Always"},
        ],
        "description": "Internal backup battery charging logic.",
    },
    {
        "id": "111",
        "category": "System",
        "label": "Analog Input Value Range",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - 0–10 V"},
            {"value": "1", "label": "1 - 0–30 V"},
        ],
        "description": "Voltage range for Analog Input (AIN1).",
    },
    {
        "id": "112",
        "category": "System",
        "label": "Static Navigation Settings",
        "type": "enum",
        "options": [
            {"value": "1", "label": "1 - Movement (Accelerometer)"},
            {"value": "2", "label": "2 - Ignition"},
            {"value": "3", "label": "3 - Movement & Ignition"},
        ],
        "depends_on": {"id": "106", "eq": "1", "reason": "Requires Static Navigation (#106) = ON"},
        "description": "Exit detection source when Static Navigation (106) is enabled.",
    },

    # ── GPRS & Server ───────────────────────────────────────────────────
    {
        "id": "2000",
        "category": "GPRS & Server",
        "label": "GPRS Context",
        "type": "bool",
        "critical": True,
        "description": "Enable or disable mobile data (GPRS context).",
    },
    {
        "id": "2025",
        "category": "GPRS & Server",
        "label": "Auto APN Search",
        "type": "bool",
        "critical": True,
        "description": "Automatically detect APN from SIM MCC/MNC.",
    },
    {
        "id": "2001",
        "category": "GPRS & Server",
        "label": "APN",
        "type": "string",
        "critical": True,
        "description": "Cellular Access Point Name.",
    },
    {
        "id": "2002",
        "category": "GPRS & Server",
        "label": "APN Username",
        "type": "string",
        "critical": True,
        "description": "Optional APN username.",
    },
    {
        "id": "2003",
        "category": "GPRS & Server",
        "label": "APN Password",
        "type": "string",
        "critical": True,
        "description": "Optional APN password.",
    },
    {
        "id": "2004",
        "category": "GPRS & Server",
        "label": "Server Domain / IP",
        "type": "string",
        "critical": True,
        "description": "Primary server hostname or IP address.",
    },
    {
        "id": "2005",
        "category": "GPRS & Server",
        "label": "Server Port",
        "type": "int",
        "min": 1,
        "max": 65535,
        "critical": True,
        "description": "Primary server port (Routario Teltonika default: 5027).",
    },
    {
        "id": "2006",
        "category": "GPRS & Server",
        "label": "Server Protocol",
        "type": "enum",
        "critical": True,
        "options": [
            {"value": "0", "label": "0 - TCP"},
            {"value": "1", "label": "1 - UDP"},
        ],
        "description": "Transport protocol used to send AVL records.",
    },
    {
        "id": "2020",
        "category": "GPRS & Server",
        "label": "TLS Encryption",
        "type": "enum",
        "critical": True,
        "options": [
            {"value": "0", "label": "0 - None"},
            {"value": "1", "label": "1 - TLS / DTLS"},
        ],
        "description": "Transport encryption for primary server.",
    },
    {
        "id": "2010",
        "category": "GPRS & Server",
        "label": "Secondary Server Mode",
        "type": "enum",
        "critical": True,
        "options": [
            {"value": "0", "label": "0 - Disable"},
            {"value": "1", "label": "1 - Backup"},
            {"value": "2", "label": "2 - Duplicate"},
            {"value": "3", "label": "3 - EGTS"},
        ],
        "description": "Backup or duplicate data sending to a secondary server.",
    },
    {
        "id": "2007",
        "category": "GPRS & Server",
        "label": "Secondary Server Domain / IP",
        "type": "string",
        "critical": True,
        "depends_on": {"id": "2010", "neq": "0", "reason": "Requires Secondary Server Mode (#2010) ≠ Disable"},
        "description": "Secondary/backup server hostname or IP address.",
    },
    {
        "id": "2008",
        "category": "GPRS & Server",
        "label": "Secondary Server Port",
        "type": "int",
        "min": 0,
        "max": 65535,
        "critical": True,
        "depends_on": {"id": "2010", "neq": "0", "reason": "Requires Secondary Server Mode (#2010) ≠ Disable"},
        "description": "Secondary/backup server port.",
    },
    {
        "id": "2009",
        "category": "GPRS & Server",
        "label": "Secondary Server Protocol",
        "type": "enum",
        "critical": True,
        "options": [
            {"value": "0", "label": "0 - TCP"},
            {"value": "1", "label": "1 - UDP"},
            {"value": "3", "label": "3 - MQTT"},
        ],
        "depends_on": {"id": "2010", "neq": "0", "reason": "Requires Secondary Server Mode (#2010) ≠ Disable"},
        "description": "Transport protocol for secondary/backup server.",
    },
    {
        "id": "2021",
        "category": "GPRS & Server",
        "label": "Secondary Server TLS Encryption",
        "type": "enum",
        "critical": True,
        "options": [
            {"value": "0", "label": "0 - None"},
            {"value": "1", "label": "1 - TLS / DTLS"},
        ],
        "depends_on": {"id": "2010", "neq": "0", "reason": "Requires Secondary Server Mode (#2010) ≠ Disable"},
        "description": "Transport encryption for secondary/backup server.",
    },
    {
        "id": "1000",
        "category": "GPRS & Server",
        "label": "Open Link Timeout",
        "type": "int",
        "min": 30,
        "max": 259200,
        "unit": "s",
        "description": "How long to keep GPRS/TCP link open without new data.",
    },
    {
        "id": "1001",
        "category": "GPRS & Server",
        "label": "Response Timeout",
        "type": "int",
        "min": 5,
        "max": 300,
        "unit": "s",
        "description": "Timeout waiting for server ACK.",
    },
    {
        "id": "113",
        "category": "GPRS & Server",
        "label": "Data Protocol Codec",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Codec 8"},
            {"value": "1", "label": "1 - Codec 8 Extended"},
        ],
        "description": "AVL record encoding format (Codec 8E required for extended IOs).",
    },
    {
        "id": "13003",
        "category": "GPRS & Server",
        "label": "FOTA WEB Status",
        "type": "bool",
        "description": "Enable or disable periodic connection to Teltonika FOTA WEB.",
    },
    {
        "id": "13000",
        "category": "GPRS & Server",
        "label": "FOTA WEB Domain",
        "type": "string",
        "depends_on": {"id": "13003", "eq": "1", "reason": "Requires FOTA WEB Status (#13003) = ON"},
        "description": "FOTA WEB server hostname (default: fm.teltonika.lt).",
    },
    {
        "id": "13001",
        "category": "GPRS & Server",
        "label": "FOTA WEB Port",
        "type": "int",
        "min": 0,
        "max": 65535,
        "depends_on": {"id": "13003", "eq": "1", "reason": "Requires FOTA WEB Status (#13003) = ON"},
        "description": "FOTA WEB server port (default: 5000).",
    },
    {
        "id": "13002",
        "category": "GPRS & Server",
        "label": "FOTA WEB Period",
        "type": "int",
        "min": 30,
        "max": 65535,
        "unit": "min",
        "depends_on": {"id": "13003", "eq": "1", "reason": "Requires FOTA WEB Status (#13003) = ON"},
        "description": "Interval between FOTA WEB check-ins.",
    },

    # ── Data Acquisition ────────────────────────────────────────────────
    {
        "id": "10000",
        "category": "Data Acquisition",
        "label": "Home On Stop: Min Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Record acquisition interval while stopped (Home network).",
    },
    {
        "id": "10004",
        "category": "Data Acquisition",
        "label": "Home On Stop: Min Saved Records",
        "type": "int",
        "min": 1,
        "max": 255,
        "description": "Minimum saved records before sending while stopped (Home network).",
    },
    {
        "id": "10005",
        "category": "Data Acquisition",
        "label": "Home On Stop: Send Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Data sending interval while stopped (Home network).",
    },
    {
        "id": "10050",
        "category": "Data Acquisition",
        "label": "Home Moving: Min Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Record acquisition interval while moving (Home network).",
    },
    {
        "id": "10051",
        "category": "Data Acquisition",
        "label": "Home Moving: Min Distance",
        "type": "int",
        "min": 0,
        "max": 65535,
        "unit": "m",
        "description": "Minimum distance delta to generate a record while moving (Home).",
    },
    {
        "id": "10052",
        "category": "Data Acquisition",
        "label": "Home Moving: Min Angle",
        "type": "int",
        "min": 0,
        "max": 180,
        "unit": "°",
        "description": "Minimum heading change to generate a record while moving (Home).",
    },
    {
        "id": "10053",
        "category": "Data Acquisition",
        "label": "Home Moving: Min Speed Delta",
        "type": "int",
        "min": 0,
        "max": 255,
        "unit": "km/h",
        "description": "Minimum speed change to generate a record while moving (Home).",
    },
    {
        "id": "10054",
        "category": "Data Acquisition",
        "label": "Home Moving: Min Saved Records",
        "type": "int",
        "min": 1,
        "max": 255,
        "description": "Minimum saved records before sending while moving (Home).",
    },
    {
        "id": "10055",
        "category": "Data Acquisition",
        "label": "Home Moving: Send Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Data sending interval while moving (Home network).",
    },
    {
        "id": "10100",
        "category": "Data Acquisition",
        "label": "Roaming On Stop: Min Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Record acquisition interval while stopped (Roaming network).",
    },
    {
        "id": "10104",
        "category": "Data Acquisition",
        "label": "Roaming On Stop: Min Saved Records",
        "type": "int",
        "min": 1,
        "max": 255,
        "description": "Minimum saved records before sending while stopped (Roaming).",
    },
    {
        "id": "10105",
        "category": "Data Acquisition",
        "label": "Roaming On Stop: Send Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Data sending interval while stopped (Roaming network).",
    },
    {
        "id": "10150",
        "category": "Data Acquisition",
        "label": "Roaming Moving: Min Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Record acquisition interval while moving (Roaming network).",
    },
    {
        "id": "10151",
        "category": "Data Acquisition",
        "label": "Roaming Moving: Min Distance",
        "type": "int",
        "min": 0,
        "max": 65535,
        "unit": "m",
        "description": "Minimum distance delta while moving (Roaming).",
    },
    {
        "id": "10152",
        "category": "Data Acquisition",
        "label": "Roaming Moving: Min Angle",
        "type": "int",
        "min": 0,
        "max": 180,
        "unit": "°",
        "description": "Minimum heading change while moving (Roaming).",
    },
    {
        "id": "10153",
        "category": "Data Acquisition",
        "label": "Roaming Moving: Min Speed Delta",
        "type": "int",
        "min": 0,
        "max": 255,
        "unit": "km/h",
        "description": "Minimum speed change while moving (Roaming).",
    },
    {
        "id": "10154",
        "category": "Data Acquisition",
        "label": "Roaming Moving: Min Saved Records",
        "type": "int",
        "min": 1,
        "max": 255,
        "description": "Minimum saved records before sending while moving (Roaming).",
    },
    {
        "id": "10155",
        "category": "Data Acquisition",
        "label": "Roaming Moving: Send Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Data sending interval while moving (Roaming network).",
    },
    {
        "id": "10200",
        "category": "Data Acquisition",
        "label": "Unknown On Stop: Min Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Record acquisition interval while stopped (Unknown network).",
    },
    {
        "id": "10204",
        "category": "Data Acquisition",
        "label": "Unknown On Stop: Min Saved Records",
        "type": "int",
        "min": 1,
        "max": 255,
        "description": "Minimum saved records before sending while stopped (Unknown).",
    },
    {
        "id": "10205",
        "category": "Data Acquisition",
        "label": "Unknown On Stop: Send Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Data sending interval while stopped (Unknown network).",
    },
    {
        "id": "10250",
        "category": "Data Acquisition",
        "label": "Unknown Moving: Min Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Record acquisition interval while moving (Unknown network).",
    },
    {
        "id": "10251",
        "category": "Data Acquisition",
        "label": "Unknown Moving: Min Distance",
        "type": "int",
        "min": 0,
        "max": 65535,
        "unit": "m",
        "description": "Minimum distance delta while moving (Unknown).",
    },
    {
        "id": "10252",
        "category": "Data Acquisition",
        "label": "Unknown Moving: Min Angle",
        "type": "int",
        "min": 0,
        "max": 180,
        "unit": "°",
        "description": "Minimum heading change while moving (Unknown).",
    },
    {
        "id": "10253",
        "category": "Data Acquisition",
        "label": "Unknown Moving: Min Speed Delta",
        "type": "int",
        "min": 0,
        "max": 255,
        "unit": "km/h",
        "description": "Minimum speed change while moving (Unknown).",
    },
    {
        "id": "10254",
        "category": "Data Acquisition",
        "label": "Unknown Moving: Min Saved Records",
        "type": "int",
        "min": 1,
        "max": 255,
        "description": "Minimum saved records before sending while moving (Unknown).",
    },
    {
        "id": "10255",
        "category": "Data Acquisition",
        "label": "Unknown Moving: Send Period",
        "type": "int",
        "min": 0,
        "max": 2592000,
        "unit": "s",
        "description": "Data sending interval while moving (Unknown network).",
    },

    # ── Trips & Odometer ────────────────────────────────────────────────
    {
        "id": "11800",
        "category": "Trips & Odometer",
        "label": "Trip Scenario",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Disable"},
            {"value": "1", "label": "1 - Low Priority"},
            {"value": "2", "label": "2 - High Priority"},
            {"value": "3", "label": "3 - Panic Priority"},
        ],
        "description": "Enable trip start/stop event generation.",
    },
    {
        "id": "11801",
        "category": "Trips & Odometer",
        "label": "Trip Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Between Ignition On/Off"},
            {"value": "1", "label": "1 - Continuous Distance"},
        ],
        "depends_on": {"id": "11800", "neq": "0", "reason": "Requires Trip Scenario (#11800) ≠ Disable"},
        "description": "How trip distance and events are tracked.",
    },
    {
        "id": "11803",
        "category": "Trips & Odometer",
        "label": "Odometer Source",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - GNSS"},
            {"value": "1", "label": "1 - OBD / CAN"},
            {"value": "2", "label": "2 - LVCAN"},
        ],
        "description": "Source for odometer calculation.",
    },
    {
        "id": "11804",
        "category": "Trips & Odometer",
        "label": "Total Odometer",
        "type": "int",
        "min": 0,
        "max": 4294967,
        "unit": "km",
        "description": "Current total odometer value stored on the device.",
    },
    {
        "id": "11806",
        "category": "Trips & Odometer",
        "label": "Trip Start Speed",
        "type": "int",
        "min": 0,
        "max": 255,
        "unit": "km/h",
        "depends_on": {"id": "11800", "neq": "0", "reason": "Requires Trip Scenario (#11800) ≠ Disable"},
        "description": "Speed threshold to start a trip.",
    },
    {
        "id": "11807",
        "category": "Trips & Odometer",
        "label": "Ignition Off Timeout",
        "type": "int",
        "min": 0,
        "max": 65535,
        "unit": "s",
        "depends_on": {"id": "11800", "neq": "0", "reason": "Requires Trip Scenario (#11800) ≠ Disable"},
        "description": "Grace period after ignition off before closing a trip.",
    },

    # ── Features & Alerts ───────────────────────────────────────────────
    {
        "id": "11000",
        "category": "Features",
        "label": "Green Driving Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Harsh acceleration, braking, and cornering detection.",
    },
    {
        "id": "11100",
        "category": "Features",
        "label": "Overspeeding Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Device-side overspeeding event priority.",
    },
    {
        "id": "11101",
        "category": "Features",
        "label": "Overspeeding Max Speed",
        "type": "int",
        "min": 1,
        "max": 300,
        "unit": "km/h",
        "depends_on": {"id": "11100", "neq": "0", "reason": "Requires Overspeeding Priority (#11100) ≠ None"},
        "description": "Speed threshold for device-side overspeeding.",
    },
    {
        "id": "11200",
        "category": "Features",
        "label": "Excessive Idling Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Idling detection event priority.",
    },
    {
        "id": "11203",
        "category": "Features",
        "label": "Idling Time to Stopped",
        "type": "int",
        "min": 1,
        "max": 3600,
        "unit": "s",
        "depends_on": {"id": "11200", "neq": "0", "reason": "Requires Excessive Idling Priority (#11200) ≠ None"},
        "description": "Stationary time with ignition on before idling triggers.",
    },
    {
        "id": "11300",
        "category": "Features",
        "label": "Jamming Detection Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "GSM/GNSS jamming detection priority.",
    },
    {
        "id": "11400",
        "category": "Features",
        "label": "Crash Detection Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Accelerometer crash detection priority.",
    },
    {
        "id": "11500",
        "category": "Features",
        "label": "Unplug Detection Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "External power unplug detection priority.",
    },
    {
        "id": "11501",
        "category": "Features",
        "label": "Unplug Eventual Records",
        "type": "bool",
        "depends_on": {"id": "11500", "neq": "0", "reason": "Requires Unplug Detection Priority (#11500) ≠ None"},
        "description": "Send unplug status immediately as eventual records.",
    },
    {
        "id": "11502",
        "category": "Features",
        "label": "Unplug Detection Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Simple"},
            {"value": "1", "label": "1 - Advanced"},
        ],
        "depends_on": {"id": "11500", "neq": "0", "reason": "Requires Unplug Detection Priority (#11500) ≠ None"},
        "description": "Unplug detection algorithm mode.",
    },
    {
        "id": "11600",
        "category": "Features",
        "label": "Towing Detection Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Towing detection priority.",
    },
    {
        "id": "11601",
        "category": "Features",
        "label": "Towing Eventual Records",
        "type": "bool",
        "depends_on": {"id": "11600", "neq": "0", "reason": "Requires Towing Detection Priority (#11600) ≠ None"},
        "description": "Send towing status immediately as eventual records.",
    },
    {
        "id": "11602",
        "category": "Features",
        "label": "Towing Activation Timeout",
        "type": "int",
        "min": 0,
        "max": 65535,
        "unit": "min",
        "depends_on": {"id": "11600", "neq": "0", "reason": "Requires Towing Detection Priority (#11600) ≠ None"},
        "description": "Arming delay after parking before towing activates.",
    },
    {
        "id": "11603",
        "category": "Features",
        "label": "Towing Event Timeout",
        "type": "int",
        "min": 0,
        "max": 60,
        "unit": "s",
        "depends_on": {"id": "11600", "neq": "0", "reason": "Requires Towing Detection Priority (#11600) ≠ None"},
        "description": "Duration/timeout filter for towing events.",
    },
    {
        "id": "11605",
        "category": "Features",
        "label": "Towing Threshold",
        "type": "float",
        "min": 0,
        "max": 5,
        "unit": "g",
        "depends_on": {"id": "11600", "neq": "0", "reason": "Requires Towing Detection Priority (#11600) ≠ None"},
        "description": "Acceleration threshold for towing detection.",
    },
    {
        "id": "11606",
        "category": "Features",
        "label": "Towing Angle",
        "type": "float",
        "min": 0,
        "max": 180,
        "unit": "°",
        "depends_on": {"id": "11600", "neq": "0", "reason": "Requires Towing Detection Priority (#11600) ≠ None"},
        "description": "Tilt/angle threshold in degrees to detect towing/lifting.",
    },
    {
        "id": "11607",
        "category": "Features",
        "label": "Towing Duration",
        "type": "int",
        "min": 0,
        "max": 60000,
        "unit": "ms",
        "depends_on": {"id": "11600", "neq": "0", "reason": "Requires Towing Detection Priority (#11600) ≠ None"},
        "description": "Duration threshold must be exceeded for towing.",
    },
    {
        "id": "11611",
        "category": "Features",
        "label": "Towing Data Acquisition Change",
        "type": "bool",
        "depends_on": {"id": "11600", "neq": "0", "reason": "Requires Towing Detection Priority (#11600) ≠ None"},
        "description": "Switch to Moving Data Acquisition intervals if towed.",
    },
    {
        "id": "11700",
        "category": "Features",
        "label": "Immobilizer Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Immobilizer scenario priority (AVL ID 248).",
    },
    {
        "id": "11701",
        "category": "Features",
        "label": "Immobilizer Eventual Records",
        "type": "bool",
        "depends_on": {"id": "11700", "neq": "0", "reason": "Requires Immobilizer Priority (#11700) ≠ None"},
        "description": "Send AVL ID 248 immediately on state change.",
    },
    {
        "id": "11702",
        "category": "Features",
        "label": "Immobilizer Output Control",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - None"},
            {"value": "1", "label": "1 - DOUT 1"},
        ],
        "depends_on": {"id": "11700", "neq": "0", "reason": "Requires Immobilizer Priority (#11700) ≠ None"},
        "description": "Digital output controlled by the immobilizer.",
    },
    {
        "id": "11703",
        "category": "Features",
        "label": "Immobilizer Authorization Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Disable"},
            {"value": "1", "label": "1 - iButton"},
            {"value": "2", "label": "2 - Beacon"},
        ],
        "depends_on": {"id": "11700", "neq": "0", "reason": "Requires Immobilizer Priority (#11700) ≠ None"},
        "description": "Authorization list checking source.",
    },
    {
        "id": "11029",
        "category": "Features",
        "label": "Immobilizer No Auth Timeout",
        "type": "int",
        "min": 0,
        "max": 65535,
        "unit": "s",
        "depends_on": {"id": "11700", "neq": "0", "reason": "Requires Immobilizer Priority (#11700) ≠ None"},
        "description": "Window to detect authorization (iButton/Beacon) before triggering.",
    },
    {
        "id": "20000",
        "category": "Features",
        "label": "Auto Geofence Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Auto Geofence scenario priority.",
    },
    {
        "id": "20001",
        "category": "Features",
        "label": "Auto Geofence Generate Event",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - On Exit"},
            {"value": "1", "label": "1 - On Entrance"},
            {"value": "2", "label": "2 - On Both"},
        ],
        "depends_on": {"id": "20000", "neq": "0", "reason": "Requires Auto Geofence Priority (#20000) ≠ None"},
        "description": "Event trigger condition for Auto Geofence.",
    },
    {
        "id": "20002",
        "category": "Features",
        "label": "Auto Geofence Eventual Records",
        "type": "bool",
        "depends_on": {"id": "20000", "neq": "0", "reason": "Requires Auto Geofence Priority (#20000) ≠ None"},
        "description": "Send Auto Geofence events immediately.",
    },
    {
        "id": "20003",
        "category": "Features",
        "label": "Auto Geofence Activation Timeout",
        "type": "int",
        "min": 0,
        "max": 65535,
        "unit": "s",
        "depends_on": {"id": "20000", "neq": "0", "reason": "Requires Auto Geofence Priority (#20000) ≠ None"},
        "description": "Delay after ignition off before activating Auto Geofence.",
    },
    {
        "id": "20004",
        "category": "Features",
        "label": "Auto Geofence Radius",
        "type": "int",
        "min": 0,
        "max": 1000000,
        "unit": "m",
        "depends_on": {"id": "20000", "neq": "0", "reason": "Requires Auto Geofence Priority (#20000) ≠ None"},
        "description": "Radius of the automatic geofence circle.",
    },
    {
        "id": "20005",
        "category": "Features",
        "label": "Auto Geofence Deactivate By",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Power Voltage"},
            {"value": "1", "label": "1 - Digital Input 1"},
            {"value": "2", "label": "2 - Engine RPM"},
        ],
        "depends_on": {"id": "20000", "neq": "0", "reason": "Requires Auto Geofence Priority (#20000) ≠ None"},
        "description": "Source used to deactivate the Auto Geofence.",
    },

    # ── Bluetooth & Beacons ─────────────────────────────────────────────
    {
        "id": "800",
        "category": "Bluetooth & Beacons",
        "label": "BT Radio Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Disable"},
            {"value": "1", "label": "1 - Enable (Hidden)"},
            {"value": "2", "label": "2 - Enable (Visible)"},
        ],
        "description": "Bluetooth radio visibility and state.",
    },
    {
        "id": "801",
        "category": "Bluetooth & Beacons",
        "label": "BT Local Name",
        "type": "string",
        "description": "Advertised Bluetooth device name.",
    },
    {
        "id": "802",
        "category": "Bluetooth & Beacons",
        "label": "BT Local PIN",
        "type": "string",
        "description": "Bluetooth pairing PIN code (default: 5555).",
    },
    {
        "id": "803",
        "category": "Bluetooth & Beacons",
        "label": "BT Security Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - PIN Only"},
            {"value": "1", "label": "1 - PIN + MAC"},
            {"value": "2", "label": "2 - MAC Only"},
            {"value": "3", "label": "3 - None"},
        ],
        "description": "Bluetooth pairing/connection security mode.",
    },
    {
        "id": "807",
        "category": "Bluetooth & Beacons",
        "label": "BT Connection Working Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - None"},
            {"value": "1", "label": "1 - Hands Free"},
            {"value": "2", "label": "2 - OBDII"},
            {"value": "3", "label": "3 - Data Link"},
        ],
        "description": "External Bluetooth connection mode.",
    },
    {
        "id": "134",
        "category": "Bluetooth & Beacons",
        "label": "Beacon Detection Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Disable"},
            {"value": "1", "label": "1 - All Beacons"},
            {"value": "2", "label": "2 - Configured Beacons"},
        ],
        "description": "BLE beacon scanning mode.",
    },
    {
        "id": "136",
        "category": "Bluetooth & Beacons",
        "label": "Beacon Record Mode",
        "type": "enum",
        "options": [
            {"value": "0", "label": "0 - Eventual"},
            {"value": "1", "label": "1 - Periodic"},
        ],
        "depends_on": {"id": "134", "neq": "0", "reason": "Requires Beacon Detection Mode (#134) ≠ Disable"},
        "description": "How detected beacons are attached to AVL records.",
    },
    {
        "id": "137",
        "category": "Bluetooth & Beacons",
        "label": "Beacon Record Period (On Move)",
        "type": "int",
        "min": 1,
        "max": 65535,
        "unit": "s",
        "depends_on": {"id": "134", "neq": "0", "reason": "Requires Beacon Detection Mode (#134) ≠ Disable"},
        "description": "Interval for saving periodic beacon records while moving.",
    },
    {
        "id": "139",
        "category": "Bluetooth & Beacons",
        "label": "Beacon Record Period (On Stop)",
        "type": "int",
        "min": 1,
        "max": 65535,
        "unit": "s",
        "depends_on": {"id": "134", "neq": "0", "reason": "Requires Beacon Detection Mode (#134) ≠ Disable"},
        "description": "Interval for saving periodic beacon records while stopped.",
    },
    {
        "id": "beacon_list",
        "category": "Bluetooth & Beacons",
        "label": "Configured Beacon List",
        "type": "list",
        "start_id": 1600,
        "count": 100,
        "item_type": "string",
        "placeholder": "UUID-Major-Minor or Namespace-Instance",
        "depends_on": {"id": "134", "eq": "2", "reason": "Requires Beacon Detection Mode (#134) = 2 (Configured Beacons)"},
        "description": "Configured BLE beacons (Parameter IDs 1600–1699).",
    },

    # ── SMS & Authorized Numbers ────────────────────────────────────────
    {
        "id": "3000",
        "category": "SMS & Security",
        "label": "Allow SMS Data Sending",
        "type": "bool",
        "description": "Allow receiving and replying to SMS commands.",
    },
    {
        "id": "3001",
        "category": "SMS & Security",
        "label": "SMS Login",
        "type": "string",
        "description": "Username required in SMS commands (leave empty for none).",
    },
    {
        "id": "3002",
        "category": "SMS & Security",
        "label": "SMS Password",
        "type": "string",
        "description": "Password required in SMS commands (leave empty for none).",
    },
    {
        "id": "authorized_numbers",
        "category": "SMS & Security",
        "label": "Authorized Phone Numbers",
        "type": "list",
        "start_id": 4000,
        "count": 20,
        "item_type": "string",
        "placeholder": "+306900000000",
        "description": "Phone numbers authorized to send SMS commands (IDs 4000–4019).",
    },

    # ── I/O Priorities & Operands ───────────────────────────────────────
    {
        "id": "50000",
        "category": "I/O Priorities",
        "label": "Ignition Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Ignition (IO 239) reporting priority.",
    },
    {
        "id": "50001",
        "category": "I/O Priorities",
        "label": "Ignition Operand",
        "type": "enum",
        "options": _OPERAND_OPTIONS,
        "depends_on": {"id": "50000", "neq": "0", "reason": "Requires Ignition Priority (#50000) ≠ None"},
        "description": "Trigger operand for Ignition I/O events.",
    },
    {
        "id": "50010",
        "category": "I/O Priorities",
        "label": "Movement Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Movement (IO 240) reporting priority.",
    },
    {
        "id": "50011",
        "category": "I/O Priorities",
        "label": "Movement Operand",
        "type": "enum",
        "options": _OPERAND_OPTIONS,
        "depends_on": {"id": "50010", "neq": "0", "reason": "Requires Movement Priority (#50010) ≠ None"},
        "description": "Trigger operand for Movement I/O events.",
    },
    {
        "id": "50080",
        "category": "I/O Priorities",
        "label": "External Voltage Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "External Voltage (IO 66) reporting priority.",
    },
    {
        "id": "50081",
        "category": "I/O Priorities",
        "label": "External Voltage Operand",
        "type": "enum",
        "options": _OPERAND_OPTIONS,
        "depends_on": {"id": "50080", "neq": "0", "reason": "Requires External Voltage Priority (#50080) ≠ None"},
        "description": "Trigger operand for External Voltage I/O events.",
    },
    {
        "id": "50120",
        "category": "I/O Priorities",
        "label": "Battery Voltage Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Battery Voltage (IO 67) reporting priority.",
    },
    {
        "id": "50121",
        "category": "I/O Priorities",
        "label": "Battery Voltage Operand",
        "type": "enum",
        "options": _OPERAND_OPTIONS,
        "depends_on": {"id": "50120", "neq": "0", "reason": "Requires Battery Voltage Priority (#50120) ≠ None"},
        "description": "Trigger operand for Battery Voltage I/O events.",
    },
    {
        "id": "50140",
        "category": "I/O Priorities",
        "label": "Battery Level Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Battery Level % (IO 113) reporting priority.",
    },
    {
        "id": "50141",
        "category": "I/O Priorities",
        "label": "Battery Level Operand",
        "type": "enum",
        "options": _OPERAND_OPTIONS,
        "depends_on": {"id": "50140", "neq": "0", "reason": "Requires Battery Level Priority (#50140) ≠ None"},
        "description": "Trigger operand for Battery Level I/O events.",
    },
    {
        "id": "50160",
        "category": "I/O Priorities",
        "label": "Sleep Mode Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Sleep Mode (IO 200) reporting priority.",
    },
    {
        "id": "50161",
        "category": "I/O Priorities",
        "label": "Sleep Mode Operand",
        "type": "enum",
        "options": _OPERAND_OPTIONS,
        "depends_on": {"id": "50160", "neq": "0", "reason": "Requires Sleep Mode Priority (#50160) ≠ None"},
        "description": "Trigger operand for Sleep Mode I/O events.",
    },
    {
        "id": "50170",
        "category": "I/O Priorities",
        "label": "Total Odometer Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Total Odometer (IO 16) reporting priority.",
    },
    {
        "id": "50171",
        "category": "I/O Priorities",
        "label": "Total Odometer Operand",
        "type": "enum",
        "options": _OPERAND_OPTIONS,
        "depends_on": {"id": "50170", "neq": "0", "reason": "Requires Total Odometer Priority (#50170) ≠ None"},
        "description": "Trigger operand for Total Odometer I/O events.",
    },
    {
        "id": "50180",
        "category": "I/O Priorities",
        "label": "DIN1 Priority",
        "type": "enum",
        "options": _PRIORITY_OPTIONS,
        "description": "Digital Input 1 (IO 1) reporting priority.",
    },
    {
        "id": "50181",
        "category": "I/O Priorities",
        "label": "DIN1 Operand",
        "type": "enum",
        "options": _OPERAND_OPTIONS,
        "depends_on": {"id": "50180", "neq": "0", "reason": "Requires DIN1 Priority (#50180) ≠ None"},
        "description": "Trigger operand for DIN1 I/O events.",
    },
]

_MODEL_SCHEMAS: Dict[str, List[Dict[str, Any]]] = {
    "fmc920": FMC920_PARAMETERS,
}


def get_model_schema(model_id: Optional[str]) -> List[Dict[str, Any]]:
    """Return the parameter schema list for a given Teltonika model ID."""
    if not model_id:
        return []
    return _MODEL_SCHEMAS.get(model_id.lower().strip(), [])


def get_scalar_param_map(model_id: Optional[str]) -> Dict[str, Dict[str, Any]]:
    """Return a dict mapping individual parameter IDs (including expanded list slots) to metadata."""
    out: Dict[str, Dict[str, Any]] = {}
    for p in get_model_schema(model_id):
        if p.get("type") == "list":
            start_id = int(p["start_id"])
            count = int(p["count"])
            for idx in range(count):
                pid = str(start_id + idx)
                out[pid] = {
                    "id": pid,
                    "type": p.get("item_type", "string"),
                    "label": f"{p['label']} #{idx + 1}",
                    "list_id": p["id"],
                    "slot": idx,
                }
        else:
            out[str(p["id"])] = p
    return out


def extract_getparam_ids(command_type: str, payload: Optional[str]) -> List[str]:
    """Extract parameter IDs from a queued/sent `getparam` or `custom` command."""
    if not payload:
        return []
    text = payload.strip()
    ctype = (command_type or "").lower()
    if ctype == "custom":
        if not text.lower().startswith("getparam "):
            return []
        text = text[9:].strip()
    elif ctype == "getparam":
        if text.lower().startswith("getparam "):
            text = text[9:].strip()
    else:
        return []

    return [p.strip() for p in text.split(";") if p.strip().isdigit()]


# ---------------------------------------------------------------------------
# Command Chunking (Codec 12 / SMS safe length)
# ---------------------------------------------------------------------------

def chunk_getparam_commands(param_ids: List[str], max_len: int = 140) -> List[str]:
    """Group parameter IDs into semicolon-separated `getparam` commands under max_len."""
    clean_ids = [str(pid).strip() for pid in param_ids if str(pid).strip().isdigit()]
    if not clean_ids:
        return []

    cmds: List[str] = []
    prefix = "getparam "
    current: List[str] = []
    cur_len = len(prefix)

    for pid in clean_ids:
        add_len = len(pid) + (1 if current else 0)
        if current and cur_len + add_len > max_len:
            cmds.append(prefix + ";".join(current))
            current = [pid]
            cur_len = len(prefix) + len(pid)
        else:
            current.append(pid)
            cur_len += add_len

    if current:
        cmds.append(prefix + ";".join(current))
    return cmds


def chunk_setparam_commands(changes: Dict[str, str], max_len: int = 140) -> List[str]:
    """Group {param_id: value} pairs into semicolon-separated `setparam` commands under max_len."""
    pairs: List[str] = []
    for pid, val in changes.items():
        pid_s = str(pid).strip()
        if not pid_s.isdigit():
            continue
        val_s = "" if val is None else str(val)
        # Sanitize semicolons to avoid breaking command framing
        val_s = val_s.replace(";", ",")
        pairs.append(f"{pid_s}:{val_s}")

    if not pairs:
        return []

    cmds: List[str] = []
    prefix = "setparam "
    current: List[str] = []
    cur_len = len(prefix)

    for pair in pairs:
        add_len = len(pair) + (1 if current else 0)
        if current and cur_len + add_len > max_len:
            cmds.append(prefix + ";".join(current))
            current = [pair]
            cur_len = len(prefix) + len(pair)
        else:
            current.append(pair)
            cur_len += add_len

    if current:
        cmds.append(prefix + ";".join(current))
    return cmds


# ---------------------------------------------------------------------------
# Response & Pending Command Parsing
# ---------------------------------------------------------------------------

_GETPARAM_PAIR_RE = re.compile(
    r"(?:Param\s+)?ID\s*:\s*(\d+)\s+Value\s*:\s*(.*?)(?=\s*(?:;|(?:Param\s+)?ID\s*:|$))",
    re.IGNORECASE | re.DOTALL,
)
_SETPARAM_PAIR_RE = re.compile(r"(\d+)\s*:\s*([^;\r\n]*)")


def _normalize_param_value(val: str) -> str:
    """Normalize Teltonika decimal strings like '0.400000' -> '0.4' and '9.000000' -> '9'."""
    s = val.strip()
    if re.fullmatch(r"-?\d+\.\d+", s):
        s = re.sub(r"(\.\d*?[1-9])0+$", r"\1", s)
        s = re.sub(r"\.0+$", "", s)
    return s


def parse_teltonika_param_response(
    response_text: str,
    sent_command_type: Optional[str] = None,
    sent_payload: Optional[str] = None,
) -> Dict[str, str]:
    """
    Parse Teltonika Codec 12 `getparam` / `setparam` ACK text into {param_id: value}.

    Examples:
      - "Param ID:1000 Value:60"
      - "Param ID:1000 Value:60;Param ID:1001 Value:30;"
      - "New value 1000:60;1001:30;"
    """
    if not response_text:
        return {}

    text = response_text.strip()
    lower = text.lower()
    if any(err in lower for err in ("error", "invalid", "failed", "unknown command")):
        # Some responses partially succeed or fail; only bail if no valid pairs found
        pass

    parsed: Dict[str, str] = {}

    # 1. Split on `;` when followed by another `Param ID:` / `ID:` or `<digits>:` pair
    segments = re.split(r";(?=(?:\s*(?:Param\s+)?ID\s*:|\s*\d+\s*:|$))", text)
    saw_param_id = False
    for seg in segments:
        seg = seg.strip()
        if not seg:
            continue
        id_val_matches = _GETPARAM_PAIR_RE.findall(seg)
        if id_val_matches:
            saw_param_id = True
            for pid, val in id_val_matches:
                parsed[pid.strip()] = _normalize_param_value(val)
        elif saw_param_id:
            m = re.match(r"^(\d+)\s*:\s*(.*)$", seg, re.DOTALL)
            if m:
                parsed[m.group(1).strip()] = _normalize_param_value(m.group(2))

    if parsed:
        return parsed

    # 2. `setparam` response: "New value 1000:60;1001:30;" or "1000:60;1001:30"
    if "new value" in lower or (sent_command_type == "setparam") or (
        sent_payload and sent_payload.strip().lower().startswith("setparam ")
    ):
        body = re.sub(r"^new\s+value\s*", "", text, flags=re.IGNORECASE).strip()
        for pid, val in _SETPARAM_PAIR_RE.findall(body):
            parsed[pid.strip()] = _normalize_param_value(val)
        if parsed:
            return parsed

        # If device replied "OK" without echoing values, fall back to sent_payload
        if lower in ("ok", "ack") and sent_payload:
            raw_pairs = re.sub(r"^setparam\s+", "", sent_payload.strip(), flags=re.IGNORECASE)
            for pid, val in _SETPARAM_PAIR_RE.findall(raw_pairs):
                parsed[pid.strip()] = _normalize_param_value(val)

    return parsed


def extract_setparam_pairs(command_type: str, payload: Optional[str]) -> Dict[str, str]:
    """Extract {param_id: value} from a queued/sent `setparam` or `custom` command."""
    if not payload:
        return {}
    text = payload.strip()
    ctype = (command_type or "").lower()
    if ctype == "custom":
        if not text.lower().startswith("setparam "):
            return {}
        text = text[9:].strip()
    elif ctype == "setparam":
        if text.lower().startswith("setparam "):
            text = text[9:].strip()
    else:
        return {}

    out: Dict[str, str] = {}
    for part in text.split(";"):
        part = part.strip()
        if ":" not in part:
            continue
        pid, val = part.split(":", 1)
        pid = pid.strip()
        if pid.isdigit():
            out[pid] = val
    return out


def extract_getparam_ids(command_type: str, payload: Optional[str]) -> List[str]:
    """Extract parameter IDs from a queued/sent `getparam` or `custom` command."""
    if not payload:
        return []
    text = payload.strip()
    ctype = (command_type or "").lower()
    if ctype == "custom":
        if not text.lower().startswith("getparam "):
            return []
        text = text[9:].strip()
    elif ctype == "getparam":
        if text.lower().startswith("getparam "):
            text = text[9:].strip()
    else:
        return []

    return [p.strip() for p in text.split(";") if p.strip().isdigit()]


def detect_model_from_getver(response_text: str) -> Optional[str]:
    """Best-effort model detection from a Teltonika `getver` / `getinfo` response."""
    if not response_text:
        return None
    upper = response_text.upper()
    for m in TELTONIKA_MODELS:
        if m["id"].upper() in upper:
            return m["id"]
    return None


TELTONIKA_SMS_AUTH_FIELDS: List[Dict[str, str]] = [
    {"key": "sms_login", "label": "SMS Login", "type": "text", "placeholder": "SMS Login"},
    {"key": "sms_password", "label": "SMS Password", "type": "password", "placeholder": "SMS Password"},
]


def format_teltonika_sms_prefix(sms_login: str = "", sms_password: str = "") -> str:
    """Build Teltonika SMS auth prefix: '<login> <password> ' (two spaces if both empty)."""
    login = (sms_login or "").strip()
    pw = (sms_password or "").strip()
    if login and pw:
        return f"{login} {pw} "
    if pw:
        return f" {pw} "
    if login:
        return f"{login}  "
    return "  "


def format_teltonika_sms_command(cmd: str, sms_login: str = "", sms_password: str = "") -> str:
    """Prepend Teltonika SMS auth prefix to a command."""
    return f"{format_teltonika_sms_prefix(sms_login, sms_password)}{cmd}"


def parse_teltonika_cfg_bytes(raw_bytes: bytes) -> Dict[str, Any]:
    """
    Parse a Teltonika `.cfg` file (gzip-compressed or plain text `key:value;...`).

    Returns:
      {
        "metadata": {"FmType": ..., "HwVersion": ..., ...},
        "model": "fmc920" | None,
        "params": {"101": "1", ...},
      }
    """
    import gzip

    if not raw_bytes:
        raise ValueError("Empty configuration file")

    if raw_bytes.startswith(b"\x1f\x8b"):
        text = gzip.decompress(raw_bytes).decode("utf-8", errors="replace")
    else:
        text = raw_bytes.decode("utf-8", errors="replace")

    metadata: Dict[str, str] = {}
    params: Dict[str, str] = {}

    for token in text.split(";"):
        token = token.strip()
        if not token or ":" not in token:
            continue
        key, val = token.split(":", 1)
        key = key.strip()
        if key.isdigit():
            params[key] = val
        elif key:
            metadata[key] = val.strip()

    if not params:
        raise ValueError("No Teltonika parameters found in file")

    detected_model = detect_model_from_getver(metadata.get("FmType", ""))
    return {
        "metadata": metadata,
        "model": detected_model,
        "params": params,
    }


from protocols.parameters import BaseParameterProvider, ParameterRegistry  # noqa: E402


class TeltonikaParameterProvider(BaseParameterProvider):
    PROTOCOL = "teltonika"
    CONFIG_VALUES_KEY = "teltonika_params"
    CONFIG_FIRMWARE_KEY = "teltonika_firmware"
    SMS_AUTH_FIELDS = TELTONIKA_SMS_AUTH_FIELDS
    SUPPORTS_CFG_IMPORT = True
    SUPPORTS_DETECT = True

    READ_COMMAND_TYPE = "getparam"
    WRITE_COMMAND_TYPE = "setparam"
    DETECT_COMMAND_TYPE = "getver"
    DETECT_COMMAND_PAYLOAD = "getver"

    def get_models(self) -> List[Dict[str, Any]]:
        return list(TELTONIKA_MODELS)

    def get_schema(self, model_id: Optional[str]) -> List[Dict[str, Any]]:
        return get_model_schema(model_id)

    def chunk_read_commands(self, param_ids: List[str], max_len: int = 140) -> List[str]:
        return chunk_getparam_commands(param_ids, max_len=max_len)

    def chunk_write_commands(self, changes: Dict[str, Any], max_len: int = 140) -> List[str]:
        return chunk_setparam_commands(changes, max_len=max_len)

    def extract_read_ids(self, command_type: str, payload: Optional[str]) -> List[str]:
        return extract_getparam_ids(command_type, payload)

    def extract_write_pairs(self, command_type: str, payload: Optional[str]) -> Dict[str, str]:
        return extract_setparam_pairs(command_type, payload)

    def parse_response(
        self,
        response_text: str,
        sent_command_type: Optional[str] = None,
        sent_payload: Optional[str] = None,
    ) -> Dict[str, str]:
        return parse_teltonika_param_response(
            response_text,
            sent_command_type=sent_command_type,
            sent_payload=sent_payload,
        )

    def detect_model_from_response(self, response_text: str) -> Optional[str]:
        return detect_model_from_getver(response_text)

    def format_sms_prefix(self, sms_auth: Optional[Dict[str, str]] = None) -> str:
        auth = sms_auth if isinstance(sms_auth, dict) else {}
        return format_teltonika_sms_prefix(
            auth.get("sms_login", ""),
            auth.get("sms_password", ""),
        )

    def format_sms_command(self, cmd: str, sms_auth: Optional[Dict[str, str]] = None) -> str:
        auth = sms_auth if isinstance(sms_auth, dict) else {}
        return format_teltonika_sms_command(
            cmd,
            auth.get("sms_login", ""),
            auth.get("sms_password", ""),
        )

    def parse_cfg_bytes(self, raw_bytes: bytes) -> Dict[str, Any]:
        return parse_teltonika_cfg_bytes(raw_bytes)


ParameterRegistry.register_provider(TeltonikaParameterProvider())
