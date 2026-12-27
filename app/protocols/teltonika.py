import struct
import uuid
from datetime import datetime, timezone
from typing import Dict, Any, Optional, Tuple, List, Union
import logging

from models.schemas import NormalizedPosition
from . import BaseProtocolDecoder, ProtocolRegistry
from . import teltonika_params  # noqa: F401  (registers TeltonikaParameterProvider)

logger = logging.getLogger(__name__)


@ProtocolRegistry.register("teltonika")
class TeltonikaDecoder(BaseProtocolDecoder):
    PORT = 5027
    PROTOCOL_TYPES = ['tcp', 'udp']
    SUPPORTS_CAMERA = True
    SUPPORTS_PARAMETERS = True

    # ================================================================== #
    #  Command Registry (Mapping + Metadata merged)                      #
    # ================================================================== #
    COMMAND_REGISTRY = {
        'cpureset': {
            'cmd': 'cpureset',
            'description': 'Reset the device CPU',
            'example': 'cpureset',
            'requires_params': False
        },
        'getver': {
            'cmd': 'getver',
            'description': 'Get firmware version',
            'example': 'getver',
            'requires_params': False
        },
        'getgps': {
            'cmd': 'getgps',
            'description': 'Get current GPS position',
            'example': 'getgps',
            'requires_params': False
        },
        'on_demand_tracking': {
            'cmd': 'on_demand_tracking',
            'description': 'Control On Demand Tracking (0 = Stop, 1 = Start, 2 = Single high-priority record)',
            'example': 'on_demand_tracking1',
            'requires_params': True,
            'param_sep': '',
            'fields': [
                {
                    'key': 'mode',
                    'label': 'Tracking Mode',
                    'type': 'select',
                    'required': True,
                    'default': '1',
                    'options': [
                        {'value': '1', 'label': '1 — Start Tracking'},
                        {'value': '0', 'label': '0 — Stop Tracking'},
                        {'value': '2', 'label': '2 — Single High-Priority Record'},
                    ],
                }
            ],
        },
        'readio': {
            'cmd': 'readio',
            'description': 'Read I/O status',
            'example': 'readio',
            'requires_params': False
        },
        'getrecord': {
            'cmd': 'getrecord',
            'description': 'Get last record',
            'example': 'getrecord',
            'requires_params': False
        },
        'ggps': {
            'cmd': 'ggps',
            'description': 'Get GPS coordinates',
            'example': 'ggps',
            'requires_params': False
        },
        'getinfo': {
            'cmd': 'getinfo',
            'description': 'Get device information',
            'example': 'getinfo',
            'requires_params': False
        },
        'setparam': {
            'cmd': 'setparam',
            'description': 'Set a device parameter',
            'example': 'setparam 1000:60',
            'requires_params': True
        },
        'getparam': {
            'cmd': 'getparam',
            'description': 'Get parameter value',
            'example': 'getparam 1000',
            'requires_params': True
        },
        'flush': {
            'cmd': 'flush',
            'description': 'Flush stored records',
            'example': 'flush',
            'requires_params': False
        },
        'readstatus': {
            'cmd': 'readstatus',
            'description': 'Read device status',
            'example': 'readstatus',
            'requires_params': False
        },
        'getimei': {
            'cmd': 'getimei',
            'description': 'Get IMEI number',
            'example': 'getimei',
            'requires_params': False
        },
        'custom': {
            'cmd': None,  # Special handling in encode code
            'description': 'Send custom command (text/hex)',
            'example': 'Any text or hex',
            'requires_params': True
        },
    }

    NATIVE_EVENTS = [
        # Binary sensors
        {"key": "alarm",            "label": "🔔 Alarm",              "severity": "critical", "trigger_value": "1"},
        {"key": "towing",           "label": "🚗 Towing",             "severity": "critical", "trigger_value": "1"},
        {"key": "jamming",          "label": "📵 GPS Jamming",         "severity": "warning",  "trigger_value": "1"},
        {"key": "crash_detection",  "label": "💥 Crash Detected (Real)",   "severity": "critical", "trigger_values": [1, 6]},
        {"key": "crash_detection",  "label": "💥 Crash Trace (Limited)",   "severity": "warning",  "trigger_values": [2, 3]},
        {"key": "crash_detection",  "label": "💥 Crash Trace (Full)",      "severity": "critical", "trigger_values": [4, 5]},
        {"key": "unplug",           "label": "🔌 Unplug",              "severity": "warning",  "trigger_value": "1"},
        {"key": "idling",           "label": "🅿️ Device Idling",       "severity": "info",     "trigger_value": "1"},
        {"key": "movement",         "label": "📍 Movement Started",    "severity": "info",     "trigger_value": "1"},
        {"key": "immobilizer", "label": "🔒 Immobilizer Disconnected",  "severity": "warning", "trigger_value": "0"},
        {"key": "green_driving_type", "label": "🌿 Harsh Acceleration", "severity": "warning", "trigger_value": "1"},
        {"key": "green_driving_type", "label": "🌿 Harsh Braking",      "severity": "warning", "trigger_value": "2"},
        {"key": "green_driving_type", "label": "🌿 Harsh Cornering",    "severity": "warning", "trigger_value": "3"},
        {"key": "auto_geofence", "label": "📍 Auto-Geofence Exit",     "severity": "critical",  "trigger_value": "0"},
        {"key": "auto_geofence", "label": "📍 Auto-Geofence Enter",    "severity": "warning",  "trigger_value": "1"},
    ]

    # ================================================================== #
    #  IO Definitions (List of Dictionaries)                             #
    # ================================================================== #
    IO_DEFINITIONS = [
        # --- Digital / Analog inputs ---
        {'id': 1, 'name': 'din1', 'boolean': True},
        {'id': 2, 'name': 'din2', 'boolean': True},
        {'id': 3, 'name': 'din3', 'boolean': True},
        {'id': 4, 'name': 'pulse_counter_din1'},
        {'id': 5, 'name': 'pulse_counter_din2'},
        {'id': 6, 'name': 'analog_input2', 'multiplier': 0.001},  # mV -> V
        {'id': 9, 'name': 'analog_input1', 'multiplier': 0.001},  # mV -> V
        {'id': 11, 'name': 'iccid1'},
        {'id': 12, 'name': 'fuel_used', 'multiplier': 0.001},
        {'id': 13, 'name': 'fuel_rate', 'multiplier': 0.01},  # L/100km
        {'id': 14, 'name': 'iccid2'},
        {'id': 15, 'name': 'eco_score', 'multiplier': 0.01},
        {'id': 16, 'name': 'odometer', 'multiplier': 0.001},  # m -> km
        {'id': 17, 'name': 'axis_x', 'signed': True},
        {'id': 18, 'name': 'axis_y', 'signed': True},
        {'id': 19, 'name': 'axis_z', 'signed': True},
        {'id': 20, 'name': 'ble_battery2'},
        {'id': 21, 'name': 'gsm_signal'},
        {'id': 22, 'name': 'ble_battery3'},
        {'id': 23, 'name': 'ble_battery4'},
        {'id': 24, 'name': 'speed'},
        {'id': 25, 'name': 'ble_temp1', 'multiplier': 0.01, 'signed': True},
        {'id': 26, 'name': 'ble_temp2', 'multiplier': 0.01, 'signed': True},
        {'id': 27, 'name': 'ble_temp3', 'multiplier': 0.01, 'signed': True},
        {'id': 28, 'name': 'ble_temp4', 'multiplier': 0.01, 'signed': True},
        {'id': 29, 'name': 'ble_battery1'},
        {'id': 31, 'name': 'obd_engine_load'},
        {'id': 32, 'name': 'obd_coolant_temp'},
        {'id': 36, 'name': 'obd_rpm'},
        {'id': 66, 'name': 'external_voltage', 'multiplier': 0.001},
        {'id': 67, 'name': 'battery_voltage', 'multiplier': 0.001},
        {'id': 68, 'name': 'battery_current', 'multiplier': 0.001, 'signed': True},
        {'id': 69, 'name': 'gnss_status'},
        {'id': 72, 'name': 'dallas_temp1', 'multiplier': 0.1, 'signed': True},
        {'id': 73, 'name': 'dallas_temp2', 'multiplier': 0.1, 'signed': True},
        {'id': 74, 'name': 'dallas_temp3', 'multiplier': 0.1, 'signed': True},
        {'id': 75, 'name': 'dallas_temp4', 'multiplier': 0.1, 'signed': True},
        {'id': 80, 'name': 'data_mode'},
        {'id': 81, 'name': 'obd_speed'},
        {'id': 82, 'name': 'obd_throttle'},
        {'id': 83, 'name': 'obd_fuel_used', 'multiplier': 0.1},
        {'id': 84, 'name': 'obd_fuel_level', 'multiplier': 0.1},
        {'id': 85, 'name': 'obd_rpm'},
        {'id': 86, 'name': 'ble_humidity1', 'multiplier': 0.1},
        {'id': 87, 'name': 'obd_odometer', 'multiplier': 0.001},
        {'id': 89, 'name': 'fuel_level_percent'},
        {'id': 104, 'name': 'ble_humidity2', 'multiplier': 0.1},
        {'id': 106, 'name': 'ble_humidity3', 'multiplier': 0.1},
        {'id': 108, 'name': 'ble_humidity4', 'multiplier': 0.1},
        {'id': 113, 'name': 'battery_level_percent'},
        {'id': 115, 'name': 'engine_temp', 'multiplier': 0.1, 'signed': True},
        {'id': 175, 'name': 'auto_geofence'},
        {'id': 179, 'name': 'dout1', 'boolean': True},
        {'id': 180, 'name': 'dout2', 'boolean': True},
        {'id': 181, 'name': 'pdop', 'multiplier': 0.1},
        {'id': 182, 'name': 'hdop', 'multiplier': 0.1},
        {'id': 199, 'name': 'trip_odometer', 'multiplier': 0.001},  # m -> km
        {'id': 200, 'name': 'sleep_mode'},
        {'id': 205, 'name': 'cell_id_gsm'},
        {'id': 206, 'name': 'gsm_area_code'},
        {'id': 236, 'name': 'alarm', 'boolean': True},
        {'id': 237, 'name': 'network_type'},
        {'id': 238, 'name': 'user_id'},
        {'id': 239, 'name': 'ignition', 'boolean': True},
        {'id': 240, 'name': 'movement', 'boolean': True},
        {'id': 241, 'name': 'gsm_operator'},
        {'id': 246, 'name': 'towing', 'boolean': True},
        {'id': 247, 'name': 'crash_detection'},
        {'id': 248, 'name': 'immobilizer'},
        {'id': 249, 'name': 'jamming', 'boolean': True},
        {'id': 250, 'name': 'trip_event'},
        {'id': 251, 'name': 'idling', 'boolean': True},
        {'id': 252, 'name': 'unplug', 'boolean': True},
        {'id': 253, 'name': 'green_driving_type'},
        {'id': 254, 'name': 'green_driving_value'},
        {'id': 257, 'name': 'crash_trace_data'},
        {'id': 385, 'name': 'beacon_ids'},
        {'id': 636, 'name': 'cell_id_4g'},
        {'id': 13201, 'name': 'pcb_temp', 'multiplier': 0.1, 'signed': True},
    ]

    # Pre-calculated lookups for O(1) access during decode
    _io_name_map: Dict[int, str] = {}
    _io_mult_map: Dict[int, float] = {}
    _io_signed_set: set = set()
    _io_bool_set: set = set()
    _NETWORK_TYPE_MAP = {
        0: '3G',
        1: 'GSM',
        2: '4G',
        3: 'LTE CAT M1',
        4: 'LTE CAT NB1',
        99: 'Unknown',
    }

    def __init__(self):
        super().__init__()
        # Build lookup maps if not already built (safe for multiple instances)
        if not self._io_name_map:
            self._build_lookups()

    @classmethod
    def _build_lookups(cls):
        """Convert list of dicts to efficient lookup dicts."""
        for item in cls.IO_DEFINITIONS:
            io_id = item['id']
            cls._io_name_map[io_id] = item['name']
            if 'multiplier' in item:
                cls._io_mult_map[io_id] = item['multiplier']
            if item.get('signed'):
                cls._io_signed_set.add(io_id)
            if item.get('boolean'):
                cls._io_bool_set.add(io_id)

    # ================================================================== #
    #  Public interface                                                    #
    # ================================================================== #

    async def decode(
        self,
        data: bytes,
        client_info: Dict[str, Any],
        known_imei: Optional[str] = None,
    ) -> Tuple[Union[NormalizedPosition, Dict[str, Any], None], int]:
        try:
            if not data:
                return None, 0

            # 1-byte 0xFF keepalive packet (handled in both TCP and UDP per Traccar)
            if data[0] == 0xFF:
                return None, 1

            # Fast-reject non-telematics probes (TLS handshakes, HTTP scanners)
            if data.startswith((b'\x16\x03', b'GET ', b'POST ', b'HEAD ', b'PRI *', b'OPTIONS ')):
                logger.debug(
                    f"Teltonika: Discarding non-telematics probe ({data[:8]!r}) from {client_info.get('ip')}"
                )
                return None, len(data)

            transport = client_info.get('transport')
            if transport == 'udp':
                return self._decode_udp(data, client_info, known_imei)

            # ---- TCP data packet (4-byte 0x00000000 preamble) ------------
            if len(data) < 4 and data == b'\x00' * len(data):
                return None, 0  # partial zero preamble, wait for more bytes

            if data.startswith(b'\x00\x00\x00\x00'):
                if len(data) < 8:
                    return None, 0

                data_length = struct.unpack('>I', data[4:8])[0]
                if data_length <= 0 or data_length > 65535:
                    logger.warning(
                        f"Teltonika: Invalid TCP data length {data_length} from {client_info.get('ip')}. Resyncing."
                    )
                    return None, 4

                total_len = 8 + data_length + 4
                if len(data) < total_len:
                    return None, 0  # wait for more bytes

                packet_data = data[8:8 + data_length]
                result = self._decode_avl_payload(
                    packet_data, known_imei, connectionless=False
                )
                return result, total_len

            # ---- TCP IMEI login packet ----------------------------------
            if not known_imei and len(data) >= 2:
                imei_len = struct.unpack('>H', data[0:2])[0]
                if imei_len == 0:
                    return None, 1 if len(data) >= 4 else 0
                if 8 <= imei_len <= 20:
                    if len(data) < imei_len + 2:
                        return None, 0
                    try:
                        imei = data[2:2 + imei_len].decode('ascii').strip()
                    except UnicodeDecodeError:
                        imei = ""
                    if imei.isdigit() and 8 <= len(imei) <= 20:
                        logger.debug(f"Teltonika login: IMEI={imei}")
                        return {'event': 'login', 'imei': imei, 'response': b'\x01'}, imei_len + 2

            # Fallback for callers that omit client_info['transport'] on UDP datagrams
            if transport is None and len(data) >= 10:
                udp_res, udp_consumed = self._decode_udp(data, client_info, known_imei)
                if udp_consumed > 0 and udp_res is not None:
                    return udp_res, udp_consumed

            if len(data) < 2:
                return None, 0

            return None, 1

        except Exception as exc:
            logger.error(f"Teltonika decode error: {exc}", exc_info=True)
            return None, 1

    def _decode_udp(
        self,
        data: bytes,
        client_info: Dict[str, Any],
        known_imei: Optional[str] = None,
    ) -> Tuple[Optional[Dict[str, Any]], int]:
        """Decode Teltonika UDP (connectionless) datagrams following Traccar framing."""
        # Rare UDP packets with 4-byte 0x00000000 preamble
        if len(data) >= 8 and data.startswith(b'\x00\x00\x00\x00'):
            data_length = struct.unpack('>I', data[4:8])[0]
            if data_length <= 0 or data_length > 65535 or len(data) < 8 + data_length:
                return None, len(data)
            payload = data[8:8 + data_length]
            res = self._decode_avl_payload(
                payload, known_imei, connectionless=True, avl_packet_id=0, send_ack=True
            )
            return res, 8 + data_length

        # Standard UDP header:
        #   [0:2]   Packet length (excluding these 2 bytes)
        #   [2:4]   Packet ID
        #   [4]     Packet type (0x00 = ACK required, 0x01 = no ACK)
        #   [5]     AVL packet ID
        #   [6:8]   IMEI length (N)
        #   [8:8+N] IMEI (ASCII digits)
        #   [8+N:]  AVL payload (codec_id, record_count, records...) — no trailing CRC
        if len(data) < 10:
            return None, 0

        udp_packet_len = struct.unpack('>H', data[0:2])[0]
        packet_type = data[4]
        avl_packet_id = data[5]
        imei_len = struct.unpack('>H', data[6:8])[0]

        if not (8 <= imei_len <= 20) or len(data) < 8 + imei_len + 2:
            return None, len(data)

        try:
            imei = data[8:8 + imei_len].decode('ascii').strip()
        except UnicodeDecodeError:
            return None, len(data)

        if not (imei.isdigit() and 8 <= len(imei) <= 20):
            return None, len(data)

        total_udp_len = udp_packet_len + 2
        if total_udp_len < 8 + imei_len + 2 or len(data) < total_udp_len:
            return None, 0

        avl_payload = data[8 + imei_len:total_udp_len]
        res = self._decode_avl_payload(
            avl_payload,
            imei,
            connectionless=True,
            avl_packet_id=avl_packet_id,
            send_ack=(packet_type == 0),
        )
        if res is not None:
            res.setdefault('imei', imei)
        return res, total_udp_len

    def _decode_avl_payload(
        self,
        packet_data: bytes,
        known_imei: Optional[str],
        connectionless: bool = False,
        avl_packet_id: int = 0,
        send_ack: bool = True,
    ) -> Optional[Dict[str, Any]]:
        """Decode AVL payload (shared between TCP and UDP)."""
        if len(packet_data) < 2:
            return None

        codec_id = packet_data[0]
        record_count = packet_data[1]

        if codec_id in (0x08, 0x8E, 0x10, 0x1A):
            extended = codec_id in (0x8E, 0x1A)
            event_id_width = 2 if codec_id in (0x10, 0x1A) else 0
            positions = self._decode_all_records(
                packet_data[2:], known_imei, extended, event_id_width=event_id_width
            )

            result: Dict[str, Any] = {}
            if positions:
                result['position'] = positions[0]
                result['extra_positions'] = positions[1:]

            if send_ack:
                if connectionless:
                    # Traccar UDP ACK: length=5, packet_id=0, type=0x01, avl_packet_id, count
                    result['response'] = struct.pack('>HHBBB', 5, 0, 0x01, avl_packet_id, record_count)
                else:
                    result['response'] = struct.pack('>I', record_count)

            return result or None

        elif codec_id in (0x0C, 0x0D):
            # Codec 12 (0x0C) & Codec 13 (0x0D) — text command response (device → server)
            response_text = ""
            try:
                if len(packet_data) >= 7:
                    resp_len = struct.unpack('>I', packet_data[3:7])[0]
                    if len(packet_data) >= 7 + resp_len:
                        response_text = packet_data[7:7 + resp_len].decode(
                            'ascii', errors='replace'
                        ).strip()
            except Exception as e:
                logger.warning(f"Teltonika: Failed to parse codec 0x{codec_id:02X} response: {e}")
            logger.info(
                f"Teltonika: Text command response from {known_imei!r}: {response_text!r}"
            )
            return {'event': 'command_ack', 'response_text': response_text}

        elif codec_id == 0x0F:
            # Codec 15 — binary command response (device → server)
            response_hex = ""
            try:
                if len(packet_data) >= 7:
                    resp_len = struct.unpack('>I', packet_data[3:7])[0]
                    if len(packet_data) >= 7 + resp_len:
                        response_hex = packet_data[7:7 + resp_len].hex()
            except Exception as e:
                logger.warning(f"Teltonika: Failed to parse codec 0x0F response: {e}")
            logger.info(
                f"Teltonika: Binary command response from {known_imei!r}: {response_hex!r}"
            )
            return {'event': 'command_ack', 'response_text': response_hex}

        else:
            logger.warning(f"Teltonika: unsupported codec 0x{codec_id:02X}")
            return None

    def build_command_text(self, command_type: str, params: Optional[Dict[str, Any]] = None) -> str:
        """Build the plain-text Teltonika command string (without Codec 12 framing)."""
        import json

        if not params:
            params = {}

        if command_type == 'custom':
            return str(params.get('payload', '')).strip()

        cmd_info = self.COMMAND_REGISTRY.get(command_type.lower())
        if not cmd_info:
            return ''

        cmd_str = cmd_info.get('cmd')
        if not cmd_str:
            return ''

        if cmd_info.get('requires_params'):
            sep = cmd_info.get('param_sep', ' ')
            # Only append real params — exclude the generic 'payload' key
            # that the preview endpoint injects for all commands
            extra = {k: v for k, v in params.items() if k not in ('payload', 'imei') and v is not None and str(v) != ''}
            if extra:
                param_str = ' '.join(str(v) for v in extra.values())
                cmd_str = f'{cmd_str}{sep}{param_str}'
            elif params.get('payload'):
                raw_payload = str(params['payload']).strip()
                if raw_payload.startswith('{'):
                    try:
                        parsed = json.loads(raw_payload)
                        if isinstance(parsed, dict):
                            vals = [str(v) for v in parsed.values() if v is not None and str(v) != '']
                            if vals:
                                cmd_str = f"{cmd_str}{sep}{' '.join(vals)}"
                            return cmd_str
                    except Exception:
                        pass
                # Avoid duplicating the command name when the UI prefixes "<cmd> <args>"
                if raw_payload.lower().startswith(f'{cmd_str.lower()}{sep}'):
                    cmd_str = raw_payload
                else:
                    cmd_str = f'{cmd_str}{sep}{raw_payload}'

        return cmd_str

    async def encode_command(self, command_type: str, params: Dict[str, Any]) -> bytes:
        if not params:
            params = {}

        if command_type == 'custom':
            payload = str(params.get('payload', '')).strip()
            if not payload:
                return b''
            # If the string looks like hex, send binary; otherwise send as text.
            if len(payload) % 2 == 0 and all(c in '0123456789ABCDEFabcdef' for c in payload):
                try:
                    return bytes.fromhex(payload)
                except ValueError:
                    pass
            return self._encode_text_command(payload)

        cmd_str = self.build_command_text(command_type, params)
        if not cmd_str:
            return b''

        return self._encode_text_command(cmd_str)

    def get_available_commands(self) -> List[str]:
        return list(self.COMMAND_REGISTRY.keys())

    def get_command_info(self, command: str) -> Dict[str, Any]:
        info = self.COMMAND_REGISTRY.get(command)
        if info:
            # Return copy to prevent mutation, filter out internal 'cmd' key if preferred
            result = {
                'description': info['description'],
                'example': info['example'],
                'requires_params': info['requires_params']
            }
            if 'fields' in info:
                result['fields'] = info['fields']
            return result
        return {'description': 'Unknown command', 'example': '', 'requires_params': False}

    # ================================================================== #
    #  Internal: single-record decoder                                     #
    # ================================================================== #

    def _decode_beacon_list(self, data: bytes) -> List[Dict[str, Any]]:
        """Decode Teltonika Beacon List (IO 385)."""
        results = []
        if len(data) < 1:
            return results

        # Byte 0 is usually record count or part info.
        # We skip it and parse until data ends.
        offset = 1

        while offset < len(data):
            # Need at least 1 byte for flags
            if offset + 1 > len(data):
                break

            flags = data[offset]
            offset += 1

            # Parse flags
            has_rssi = bool(flags & 0x01)
            has_battery = bool(flags & 0x02)
            has_temp = bool(flags & 0x04)
            is_ibeacon = bool(flags & 0x20)

            beacon = {}

            # RSSI (1 byte signed)
            if has_rssi:
                if offset + 1 > len(data): break
                beacon['rssi'] = struct.unpack('b', data[offset:offset + 1])[0]
                offset += 1

            # Battery (2 bytes unsigned, mV)
            if has_battery:
                if offset + 2 > len(data): break
                beacon['battery'] = struct.unpack('>H', data[offset:offset + 2])[0]
                offset += 2

            # Temp (2 bytes signed, 0.01 C or similar)
            if has_temp:
                if offset + 2 > len(data): break
                beacon['temp'] = struct.unpack('>h', data[offset:offset + 2])[0]
                offset += 2

            # Beacon ID
            if is_ibeacon:
                # UUID (16) + Major (2) + Minor (2) = 20 bytes
                if offset + 20 > len(data): break
                uuid_bytes = data[offset:offset + 16]
                major = struct.unpack('>H', data[offset + 16:offset + 18])[0]
                minor = struct.unpack('>H', data[offset + 18:offset + 20])[0]
                offset += 20

                beacon['type'] = 'ibeacon'
                beacon['uuid'] = str(uuid.UUID(bytes=uuid_bytes))
                beacon['major'] = major
                beacon['minor'] = minor
                beacon['id'] = f"{beacon['uuid']}:{major}:{minor}"
            else:
                # Eddystone: Namespace (10) + Instance (6) = 16 bytes
                if offset + 16 > len(data): break
                namespace = data[offset:offset + 10].hex()
                instance = data[offset + 10:offset + 16].hex()
                offset += 16

                beacon['type'] = 'eddystone'
                beacon['namespace'] = namespace
                beacon['instance'] = instance
                beacon['id'] = f"{namespace}:{instance}"

            results.append(beacon)

        return results

    def _decode_single_record(
        self,
        data: bytes,
        offset: int,
        known_imei: str,
        extended: bool,
        event_id_width: int = 0,
    ) -> Tuple[Optional[NormalizedPosition], int]:

        start = offset

        # --- Timestamp (8 bytes, ms since epoch) -------------------------
        if offset + 8 > len(data):
            return None, 0
        timestamp_ms = struct.unpack('>Q', data[offset:offset + 8])[0]
        device_time  = datetime.fromtimestamp(timestamp_ms / 1000.0, tz=timezone.utc)
        offset += 8

        # --- Priority (1 byte) -------------------------------------------
        if offset + 1 > len(data):
            return None, 0
        priority = data[offset]
        offset  += 1

        # --- GPS element (15 bytes) --------------------------------------
        if offset + 15 > len(data):
            return None, 0
        lon   = struct.unpack('>i', data[offset:offset + 4])[0]     / 10_000_000.0
        lat   = struct.unpack('>i', data[offset + 4:offset + 8])[0] / 10_000_000.0
        alt   = struct.unpack('>h', data[offset + 8:offset + 10])[0]
        angle = struct.unpack('>H', data[offset + 10:offset + 12])[0]
        sats  = data[offset + 12]
        speed = struct.unpack('>H', data[offset + 13:offset + 15])[0]
        offset += 15

        valid_gps = not (lat == 0.0 and lon == 0.0)

        # --- IO element header -------------------------------------------
        # Codec 8:   1-byte event code  + 1-byte total-count  = 2
        # Codec 8E:  2-byte event code  + 2-byte total-count  = 4
        # Codec 16:  1-byte event code  + 2-byte event ID + 1-byte count = 4
        # Codec 26:  2-byte event code  + 2-byte event ID + 2-byte count = 6
        #
        # We read event code explicitly, skip event_id_width, then skip count.

        # Read event code
        if extended:
            if offset + 2 > len(data):
                return None, 0
            event_code = struct.unpack('>H', data[offset:offset + 2])[0]
            offset += 2
        else:
            if offset + 1 > len(data):
                return None, 0
            event_code = data[offset]
            offset += 1

        # Skip extra event-ID bytes (Codec 16 / 26 only)
        if event_id_width:
            if offset + event_id_width > len(data):
                return None, 0
            offset += event_id_width

        # Skip total-IO-element count (redundant — we use per-group counts)
        count_width = 2 if extended else 1
        if offset + count_width > len(data):
            return None, 0
        offset += count_width

        # --- IO elements -------------------------------------------------
        ignition: Optional[bool] = None
        sensors: Dict[str, Any] = {}

        if event_code:
            sensors['event_code'] = event_code

        id_width = 2 if extended else 1

        def read_count() -> int:
            nonlocal offset
            if offset + count_width > len(data):
                return 0
            if extended:
                val = struct.unpack('>H', data[offset:offset + 2])[0]
            else:
                val = data[offset]
            offset += count_width
            return val

        def read_id() -> int:
            nonlocal offset
            if extended:
                val = struct.unpack('>H', data[offset:offset + 2])[0]
            else:
                val = data[offset]
            offset += id_width
            return val

        def parse_io_group(byte_width: int, unpack_fn) -> None:
            nonlocal offset, ignition
            count = read_count()
            for _ in range(count):
                if offset + id_width + byte_width > len(data):
                    break
                io_id     = read_id()
                val_bytes = data[offset:offset + byte_width]
                raw       = int.from_bytes(val_bytes, 'big', signed=True) if io_id in self._io_signed_set else unpack_fn(val_bytes)
                offset   += byte_width

                # IO 239 = ignition (special top-level field)
                if io_id == 239:
                    ignition = bool(raw)

                if io_id in self._io_bool_set:
                    val = bool(raw)
                else:
                    multiplier = self._io_mult_map.get(io_id)
                    val = round(float(raw) * multiplier, 3) if multiplier is not None else raw
                    if io_id == 237:
                        val = self._NETWORK_TYPE_MAP.get(raw, val)

                key = self._io_name_map.get(io_id, f'io_{io_id}')
                sensors[key] = val

        parse_io_group(1, lambda b: b[0])
        parse_io_group(2, lambda b: struct.unpack('>H', b)[0])
        parse_io_group(4, lambda b: struct.unpack('>I', b)[0])
        parse_io_group(8, lambda b: struct.unpack('>Q', b)[0])

        # Combine Teltonika split ICCID1 (IO 11) + ICCID2 (IO 14) into a single iccid string
        if 'iccid1' in sensors and 'iccid2' in sensors:
            part1 = str(sensors.pop('iccid1'))
            part2 = str(sensors.pop('iccid2'))
            if len(part1) == 10 and len(part2) < 9:
                part2 = part2.zfill(9)
            sensors['iccid'] = f"{part1}{part2}"

        # NX group: variable-length elements — Codec 8E / 26 only
        if extended:
            nx_count = read_count()
            for _ in range(nx_count):
                if offset + id_width + 2 > len(data):
                    break
                io_id = read_id()
                if offset + 2 > len(data):
                    break
                val_len = struct.unpack('>H', data[offset:offset + 2])[0]
                offset += 2
                if offset + val_len > len(data):
                    break
                val_bytes = data[offset:offset + val_len]
                offset   += val_len
                key = self._io_name_map.get(io_id, f'io_{io_id}')
                if io_id == 385:
                    sensors[key] = self._decode_beacon_list(val_bytes)
                else:
                    sensors[key] = val_bytes.hex()

        consumed = offset - start

        if not valid_gps:
            logger.debug(
                f"Teltonika: record has no GPS fix (lat=0, lon=0) for {known_imei}, keeping telemetry"
            )

        codec_label = ('26' if extended else '16') if event_id_width else ('8E' if extended else '8')

        position = NormalizedPosition(
            imei=known_imei,
            protocol="teltonika",
            device_time=device_time,
            server_time=datetime.now(timezone.utc),
            latitude=lat,
            longitude=lon,
            gps_valid=valid_gps,
            altitude=float(alt),
            speed=float(speed),
            course=float(angle),
            satellites=sats,
            ignition=ignition,
            sensors=sensors,
            raw_data={'priority': priority, 'codec': codec_label},
        )

        return position, consumed



    # ================================================================== #
    #  Internal: multi-record decoder                                      #
    # ================================================================== #

    def _decode_all_records(
        self,
        data: bytes,
        known_imei: Optional[str],
        extended: bool,
        event_id_width: int = 0,
    ) -> List[NormalizedPosition]:
        if not known_imei:
            return []

        positions: List[NormalizedPosition] = []
        offset = 0

        while offset < len(data):
            try:
                pos, consumed = self._decode_single_record(
                    data, offset, known_imei, extended,
                    event_id_width=event_id_width,
                )
                if consumed == 0:
                    break
                offset += consumed
                if pos is not None:
                    positions.append(pos)
            except Exception as exc:
                logger.error(
                    f"Teltonika: record decode error at offset {offset}: {exc}",
                    exc_info=True,
                )
                break

        return positions

    # ================================================================== #
    #  Internal: command encoding                                          #
    # ================================================================== #

    def _encode_text_command(self, command_text: str) -> bytes:
        cmd_bytes = command_text.encode('ascii')
        cmd_length = len(cmd_bytes)

        codec_id = 0x0C
        cmd_quantity = 0x01
        cmd_type = 0x05

        data_part = (
            struct.pack('B', codec_id) +
            struct.pack('B', cmd_quantity) +
            struct.pack('B', cmd_type) +
            struct.pack('>I', cmd_length) +
            cmd_bytes +
            struct.pack('B', cmd_quantity)
        )

        crc = self._crc16(data_part)
        data_field_length = len(data_part)

        return (
            b'\x00\x00\x00\x00' +
            struct.pack('>I', data_field_length) +
            data_part +
            struct.pack('>I', crc)
        )

    @staticmethod
    def _crc16(data: bytes) -> int:
        crc = 0
        for byte in data:
            crc ^= byte
            for _ in range(8):
                crc = (crc >> 1) ^ 0xA001 if (crc & 1) else (crc >> 1)
        return crc & 0xFFFF
