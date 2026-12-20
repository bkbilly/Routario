"""
H02 Protocol Decoder
Supports H02 and compatible Chinese GPS tracker protocol.
Used by devices branded as H02, H08, H12, and many OEM clones.

Protocol reference:
  *HQ,<IMEI>,V1,<time>,<valid>,<lat>,<N/S>,<lon>,<E/W>,<speed>,<course>,<date>,<flags>,<io>,<volt>,<signal>#
  *HQ,<IMEI>,NBR,<time>,<mcc>,<mnc>,(<lac>,<cid>,<signal>,...),<volt>,<signal>,<date>#  (LBS/cell)
  *HQ,<IMEI>,HTBT,<volt>#   (heartbeat)
  *HQ,<IMEI>,LINK,<time>,<sat>,<rssi>,<bat%>,<steps>,<rolls>,<date>#  (link/status)
"""
import logging
import math
import re
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple, Union

from models.schemas import NormalizedPosition
from . import BaseProtocolDecoder, ProtocolRegistry

logger = logging.getLogger(__name__)


def _bcd_int(buf: bytes, offset: int, digits: int) -> Tuple[int, int]:
    """Decode ``digits`` packed BCD nibbles starting at ``offset``. Returns (value, next_offset)."""
    nbytes = (digits + 1) // 2
    val = 0
    count = 0
    for byte in buf[offset:offset + nbytes]:
        for nib in ((byte >> 4) & 0x0F, byte & 0x0F):
            if count < digits:
                val = val * 10 + nib
                count += 1
    return val, offset + nbytes


def _decode_binary_coord(buf: bytes, offset: int, lon: bool) -> Tuple[float, int]:
    """Decode packed BCD coordinate from binary H02 frame."""
    degrees, pos = _bcd_int(buf, offset, 2)
    mins_int = 0
    if lon:
        lon_byte = buf[pos]
        pos += 1
        degrees = degrees * 10 + ((lon_byte >> 4) & 0x0F)
        mins_int = lon_byte & 0x0F
    frac, pos = _bcd_int(buf, pos, 5 if lon else 6)
    mins = mins_int * 10.0 + frac / 10000.0
    return degrees + mins / 60.0, pos


def _decode_battery(value: int) -> Optional[int]:
    """Normalize H02 binary/status battery byte to percentage or level."""
    if value == 0:
        return None
    if value <= 3:
        return (value - 1) * 10
    if value <= 6:
        return (value - 1) * 20
    if value <= 100:
        return value
    if 0xF1 <= value <= 0xF6:
        return value - 0xF0
    return None


def _parse_coord(value: str, hemi: str) -> Optional[float]:
    """
    Convert H02 coordinate formats + hemisphere to decimal degrees:
      - DDMM.MMMM / DDDMM.MMMM (including unpadded degrees like 9.9068)
      - -DD-MM.MMMM (dash-separated degrees and minutes)
      - DDMMSSSS / DDDMMSSSS (8-9 digit integer without decimal point)
    Returns None if empty, malformed, or out of range.
    """
    value = value.strip()
    hemi_u = hemi.strip().upper()
    if not value or hemi_u not in ('N', 'S', 'E', 'W'):
        return None
    try:
        dash_match = re.fullmatch(r'-(\d+)-(\d+\.\d+)', value)
        if dash_match:
            deg = float(dash_match.group(1))
            mins = float(dash_match.group(2))
        elif re.fullmatch(r'\d+\.\d+', value):
            deg, mins = divmod(float(value), 100.0)
        elif re.fullmatch(r'\d{8,9}', value):
            deg = float(value[:-6])
            mins = float(value[-6:]) / 10000.0
        else:
            logger.warning(f"H02: Could not parse coordinate '{value}' '{hemi}'")
            return None

        if mins >= 60.0:
            logger.warning(f"H02: Minutes out of range in coordinate '{value}' '{hemi}'")
            return None
        result = deg + mins / 60.0
        max_deg = 90.0 if hemi_u in ('N', 'S') else 180.0
        if not math.isfinite(result) or result > max_deg:
            logger.warning(f"H02: Coordinate out of range '{value}' '{hemi}'")
            return None
        if hemi_u in ('S', 'W'):
            result = -result
        return result
    except ValueError:
        logger.warning(f"H02: Could not parse coordinate '{value}' '{hemi}'")
        return None


def _parse_time(time_str: str, date_str: str) -> Optional[datetime]:
    """Parse H02 time (HHMMSS) and date (DDMMYY) into a UTC datetime."""
    time_clean = time_str.strip()
    date_clean = date_str.strip()
    if len(time_clean) != 6 or len(date_clean) != 6 or not (time_clean.isdigit() and date_clean.isdigit()):
        logger.warning(f"H02: Could not parse time '{time_str}' date '{date_str}'")
        return None
    try:
        hh = int(time_clean[0:2])
        mm = int(time_clean[2:4])
        ss = int(time_clean[4:6])
        dd = int(date_clean[0:2])
        mo = int(date_clean[2:4])
        yy = int(date_clean[4:6])
        return datetime(2000 + yy, mo, dd, hh, mm, ss, tzinfo=timezone.utc)
    except ValueError:
        logger.warning(f"H02: Could not parse time '{time_str}' date '{date_str}'")
        return None


def _parse_bounded_int(parts: list, index: int, max_val: int) -> Optional[int]:
    """Parse a non-negative integer field at ``index`` if <= ``max_val``."""
    if len(parts) <= index:
        return None
    raw = parts[index].strip()
    if not raw or not raw.isdigit():
        return None
    val = int(raw)
    return val if val <= max_val else None


def _is_sinotrack_v1(parts: list) -> bool:
    """Detect SinoTrack V1 reports that append MCC, MNC, LAC, cell_id."""
    if len(parts) < 16:
        return False
    mcc = parts[12].strip()
    mnc = parts[13].strip()
    if not (len(mcc) == 3 and mcc.isdigit()):
        return False
    if not (1 <= len(mnc) <= 3 and mnc.isdigit()):
        return False
    return (
        _parse_bounded_int(parts, 14, 0xFFFFFFFF) is not None
        and _parse_bounded_int(parts, 15, 0xFFFFFFFF) is not None
    )


def _parse_sinotrack_flags(flags_hex: str) -> Tuple[Optional[bool], Dict[str, Any]]:
    """
    Parse SinoTrack / H02 32-bit hex status word.
    Bit 10 is ACC/ignition (1 = on). Bits 0, 1, 2, 18, 19 are active-low alarms.
    """
    sensors: Dict[str, Any] = {'flags_raw': flags_hex}
    if not re.fullmatch(r'[0-9A-Fa-f]{8}', flags_hex):
        return None, sensors
    flags = int(flags_hex, 16)
    ignition = bool(flags & (1 << 10))
    alarm_type = None
    if (flags & (1 << 0)) == 0:
        alarm_type = 'vibration'
    elif (flags & (1 << 1)) == 0 or (flags & (1 << 18)) == 0:
        alarm_type = 'sos'
    elif (flags & (1 << 2)) == 0:
        alarm_type = 'overspeed'
    elif (flags & (1 << 19)) == 0:
        alarm_type = 'power_cut'
    sensors['alarm_active'] = alarm_type is not None
    if alarm_type is not None:
        sensors['alarm_type'] = alarm_type
    return ignition, sensors


def _parse_flags(flags_hex: str) -> Dict[str, Any]:
    """
    Parse the H02 status/flags field (hex string).
    Bit 0 = ACC/ignition, bit 1 = charging, bit 2 = alarm, bit 3 = GPS signal OK.
    """
    sensors: Dict[str, Any] = {}
    try:
        flags = int(flags_hex, 16)
        sensors['ignition']      = bool(flags & 0x01)
        sensors['charging']      = bool(flags & 0x02)
        sensors['alarm_active']  = bool(flags & 0x04)
        sensors['gps_signal_ok'] = bool(flags & 0x08)
        sensors['flags_raw']     = flags_hex
    except (ValueError, TypeError):
        pass
    return sensors


@ProtocolRegistry.register("h02")
class H02Decoder(BaseProtocolDecoder):
    """
    H02 Protocol Decoder

    H02 is a widely-used ASCII protocol from Chinese GPS tracker manufacturers.
    Messages are framed as:  *HQ,<fields...>#

    Supported message types:
      V1   — standard GPS position report (legacy H02 and SinoTrack cell-tail variant)
      V4   — alternative position report (same layout as V1)
      V8   — SinoTrack extended GPS position report
      NBR  — cell-tower / LBS position (no GPS)
      HTBT — heartbeat / keepalive
      LINK — device status / link report
    """

    PORT = 5013
    PROTOCOL_TYPES = ['tcp']
    NATIVE_EVENTS = [
        {"key": "alarm_type", "label": "SOS",       "severity": "critical", "trigger_value": "sos"},
        {"key": "alarm_type", "label": "Power Cut", "severity": "critical", "trigger_value": "power_cut"},
        {"key": "alarm_type", "label": "Vibration", "severity": "warning",  "trigger_value": "vibration"},
        {"key": "alarm_type", "label": "Overspeed", "severity": "warning",  "trigger_value": "overspeed"},
    ]

    # Regex to find a complete ASCII H02 message: *<2-char vendor>,<payload>#
    _MSG_RE = re.compile(r'\*[A-Za-z]{2},([^#]+)#', re.ASCII)

    # ================================================================== #
    #  Command Registry                                                   #
    # ================================================================== #
    COMMAND_REGISTRY = {
        'reboot': {
            'description': 'Reboot the device',
            'example': 'reboot',
            'requires_params': False,
            '_cmd': 'D1',
        },
        'request_position': {
            'description': 'Request an immediate position update',
            'example': 'request_position',
            'requires_params': False,
            '_cmd': 'R0',
        },
        'set_interval': {
            'description': 'Set GPS reporting interval (seconds)',
            'example': 'set_interval 30',
            'requires_params': True,
            '_cmd': None,   # built dynamically
        },
        'set_apn': {
            'description': 'Set the GPRS APN',
            'example': 'set_apn internet',
            'requires_params': True,
            '_cmd': None,
        },
        'arm': {
            'description': 'Arm the device / enable alarm',
            'example': 'arm',
            'requires_params': False,
            '_cmd': 'SCF,0,1',
        },
        'disarm': {
            'description': 'Disarm the device / disable alarm',
            'example': 'disarm',
            'requires_params': False,
            '_cmd': 'SCF,0,0',
        },
        'set_output': {
            'description': 'Set digital output / relay. params: state=0|1',
            'example': 'set_output 1',
            'requires_params': True,
            '_cmd': None,
        },
        'custom': {
            'description': 'Send a raw H02 command string, e.g. "R1" or "S20,0030"',
            'example': 'R1',
            'requires_params': True,
            '_cmd': None,
        },
    }

    # ================================================================== #
    #  Decode                                                             #
    # ================================================================== #

    async def decode(
        self,
        data: bytes,
        client_info: Dict[str, Any],
        known_imei: Optional[str] = None,
    ) -> Tuple[Union[NormalizedPosition, Dict[str, Any], None], int]:

        if not data:
            return None, 0

        # ── Binary H02 frame ($-prefixed, 32 or 42 bytes) ─────────
        if data[0] == 0x24:
            return self._parse_binary(data)

        try:
            text = data.decode('ascii', errors='ignore')
        except Exception:
            return None, len(data)

        match = self._MSG_RE.search(text)
        if not match:
            if len(data) > 2048:
                logger.warning("H02: Buffer overflow, resetting")
                return None, len(data)
            return None, 0

        consumed = match.end()
        payload  = match.group(1)
        parts    = payload.split(',')

        if len(parts) < 2:
            logger.warning(f"H02: Too few fields: {payload[:60]}")
            return None, consumed

        imei     = parts[0].strip()
        msg_type = parts[1].strip().upper()

        # ── Heartbeat ─────────────────────────────────────────────
        if msg_type == 'HTBT':
            sensors: Dict[str, Any] = {}
            if len(parts) > 2:
                try:
                    sensors['battery_voltage'] = float(parts[2])
                except ValueError:
                    pass
            response = f"*HQ,{imei},R12#\r\n".encode('ascii')
            return {'imei': imei, 'response': response, 'sensors': sensors}, consumed

        # ── V3 cell-tower report ──────────────────────────────────
        if msg_type == 'V3':
            return self._parse_v3(parts, imei, consumed)

        # ── Standard / SinoTrack GPS position: V1 / V4 / V8 / VP1 ─
        if msg_type.startswith('V'):
            return self._parse_v1(parts, imei, consumed, msg_type)

        # ── Cell-tower (LBS) position: NBR ────────────────────────
        if msg_type == 'NBR':
            return self._parse_nbr(parts, imei, consumed)

        # ── Link / status report ───────────────────────────────────
        if msg_type == 'LINK':
            return self._parse_link(parts, imei, consumed)

        # ── SMS forward report ─────────────────────────────────────
        if msg_type == 'SMS':
            return {
                'imei': imei,
                'sensors': {'message_type': 'SMS', 'sms_text': ','.join(parts[2:]).strip()},
                'raw_data': {'message_type': 'SMS'},
            }, consumed

        logger.debug(f"H02: Unhandled message type '{msg_type}' from {imei}")
        return None, consumed

    def _parse_binary(self, data: bytes) -> Tuple[Optional[NormalizedPosition], int]:
        """Decode 32-byte or 42-byte binary ($-prefixed) BCD H02 frames."""
        long_id = len(data) >= 42 and (len(data) == 42 or data[32:33] not in (b'$', b'*'))
        frame_len = 42 if long_id else 32
        if len(data) < frame_len:
            return None, 0

        pos = 1  # skip '$'
        if long_id:
            imei = data[pos:pos + 8].hex()[:15]
            pos += 8
        else:
            imei = data[pos:pos + 5].hex()
            pos += 5

        hh, pos = _bcd_int(data, pos, 2)
        mm, pos = _bcd_int(data, pos, 2)
        ss, pos = _bcd_int(data, pos, 2)
        dd, pos = _bcd_int(data, pos, 2)
        mo, pos = _bcd_int(data, pos, 2)
        yy, pos = _bcd_int(data, pos, 2)
        try:
            device_time = datetime(2000 + yy, mo, dd, hh, mm, ss, tzinfo=timezone.utc)
        except ValueError:
            device_time = datetime.now(timezone.utc)

        latitude, pos = _decode_binary_coord(data, pos, lon=False)
        batt_raw = data[pos]
        pos += 1
        longitude, pos = _decode_binary_coord(data, pos, lon=True)

        flags = data[pos] & 0x0F
        pos += 1
        gps_valid = (flags & 0x02) != 0
        if (flags & 0x04) == 0:
            latitude = -latitude
        if (flags & 0x08) == 0:
            longitude = -longitude

        if not (-90.0 <= latitude <= 90.0 and -180.0 <= longitude <= 180.0):
            logger.warning(f"H02 binary: Out-of-range coordinates for {imei}")
            return None, frame_len

        speed_kn, pos = _bcd_int(data, pos, 3)
        course_hi = (data[pos] & 0x0F) * 100.0
        pos += 1
        course_lo, pos = _bcd_int(data, pos, 2)
        course = course_hi + course_lo
        if not (0.0 <= course <= 360.0):
            course = 0.0

        status_val = int.from_bytes(data[pos:pos + 4], 'big')
        ignition, sensors = _parse_sinotrack_flags(f'{status_val:08X}')
        batt_pct = _decode_battery(batt_raw)
        if batt_pct is not None:
            sensors['battery_level'] = batt_pct

        return NormalizedPosition(
            imei=imei,
            protocol="h02",
            device_time=device_time,
            server_time=datetime.now(timezone.utc),
            latitude=latitude,
            longitude=longitude,
            speed=speed_kn * 1.852,
            course=course,
            gps_valid=gps_valid and not (latitude == 0.0 and longitude == 0.0),
            ignition=ignition,
            sensors=sensors,
            raw_data={'message_type': 'BINARY'},
        ), frame_len

    def _parse_v3(
        self,
        parts: list,
        imei: str,
        consumed: int,
    ) -> Tuple[Optional[Dict[str, Any]], int]:
        """Parse V3 cell-tower + hex battery status report."""
        sensors: Dict[str, Any] = {'message_type': 'V3'}
        if len(parts) > 3 and len(parts[3].strip()) >= 4:
            mcc_mnc = parts[3].strip()
            sensors['mcc'] = mcc_mnc[:3]
            sensors['mnc'] = mcc_mnc[3:]
        if len(parts) > 5:
            sensors['cell_info'] = parts[5].strip()
        if len(parts) > 6 and re.fullmatch(r'[0-9A-Fa-f]{4}', parts[6].strip()):
            sensors['battery_voltage'] = int(parts[6].strip(), 16) / 100.0
        return {'imei': imei, 'sensors': sensors, 'raw_data': {'message_type': 'V3'}}, consumed

    # ================================================================== #
    #  Message-type parsers                                               #
    # ================================================================== #

    def _parse_v1(
        self,
        parts: list,
        imei: str,
        consumed: int,
        msg_type: str = 'V1',
    ) -> Tuple[Optional[NormalizedPosition], int]:
        """
        V1 / V4 GPS position report.

        Field layout (0-indexed after splitting on comma):
          0  IMEI
          1  V1
          2  HHMMSS        time
          3  A/V            GPS validity
          4  DDMM.MMMM     latitude
          5  N/S
          6  DDDMM.MMMM    longitude
          7  E/W
          8  speed (knots)
          9  course (degrees)
          10 DDMMYY         date
          11 flags (hex)
          12 IO status (hex, optional)
          13 battery voltage (optional)
          14 GSM signal (optional)
          15 altitude in metres (optional, some firmware variants)
        """
        if len(parts) < 11:
            logger.warning(f"H02 V1: Too few fields ({len(parts)}) for {imei}")
            return None, consumed

        time_str  = parts[2].strip()
        valid_chr = parts[3].strip().upper()
        lat_str   = parts[4].strip()
        lat_hemi  = parts[5].strip()
        lon_str   = parts[6].strip()
        lon_hemi  = parts[7].strip()
        date_str  = parts[10].strip()

        parsed_time = _parse_time(time_str, date_str)
        if parsed_time is None and msg_type == 'V8':
            logger.warning(f"H02 V8: Invalid timestamp for {imei}")
            return None, consumed
        device_time = parsed_time or datetime.now(timezone.utc)
        latitude    = _parse_coord(lat_str,  lat_hemi)
        longitude   = _parse_coord(lon_str,  lon_hemi)

        if latitude is None or longitude is None:
            logger.warning(f"H02 {msg_type}: Bad coordinates for {imei}")
            return None, consumed

        try:
            speed_kmh = float(parts[8]) * 1.852   # knots → km/h
        except (ValueError, IndexError):
            speed_kmh = 0.0

        try:
            course = float(parts[9])
        except (ValueError, IndexError):
            course = 0.0

        if not math.isfinite(speed_kmh) or speed_kmh < 0.0:
            if msg_type == 'V8':
                return None, consumed
            speed_kmh = 0.0
        if not math.isfinite(course) or not (0.0 <= course <= 360.0):
            if msg_type == 'V8':
                return None, consumed
            course = 0.0

        sensors:    Dict[str, Any] = {}
        ignition:   Optional[bool] = None
        satellites: Optional[int]  = None
        altitude:   float          = 0.0

        sinotrack_v1 = (msg_type == 'V1') and _is_sinotrack_v1(parts)
        is_sinotrack = (msg_type == 'V8') or sinotrack_v1

        # Flags / status (field 11)
        if len(parts) > 11 and parts[11].strip():
            flags_raw = parts[11].strip()
            if is_sinotrack:
                ignition, sensors = _parse_sinotrack_flags(flags_raw)
            else:
                sensors  = _parse_flags(flags_raw)
                ignition = sensors.pop('ignition', None)

        if is_sinotrack:
            # SinoTrack network tail: MCC, MNC, LAC, cell_id
            for idx, key, limit, keep_str in (
                (12, 'mcc', 999, True),
                (13, 'mnc', 999, True),
                (14, 'lac', 0xFFFFFFFF, False),
                (15, 'cell_id', 0xFFFFFFFF, False),
            ):
                val = _parse_bounded_int(parts, idx, limit)
                if val is not None:
                    sensors[key] = parts[idx].strip() if keep_str else val

            if msg_type == 'V8':
                satellites = _parse_bounded_int(parts, 16, 255)
                gsm_val = _parse_bounded_int(parts, 17, 31)
                volt_tenths = _parse_bounded_int(parts, 18, 255)
                batt_val = _parse_bounded_int(parts, 19, 100)
                if gsm_val is not None:
                    sensors['gsm_signal'] = gsm_val
                if volt_tenths is not None:
                    sensors['battery_voltage'] = volt_tenths / 10.0
                if batt_val is not None:
                    sensors['battery_level'] = batt_val
            elif len(parts) == 17:
                batt_val = _parse_bounded_int(parts, 16, 100)
                if batt_val is not None:
                    sensors['battery_level'] = batt_val

            sensors['gps_signal_ok'] = (valid_chr == 'A')
        else:
            # Legacy H02 optional tail fields
            if len(parts) > 12 and parts[12].strip():
                try:
                    sensors['io_status'] = int(parts[12].strip(), 16)
                except ValueError:
                    pass

            if len(parts) > 13 and parts[13].strip():
                try:
                    sensors['battery_voltage'] = float(parts[13].strip())
                except ValueError:
                    pass

            if len(parts) > 14 and parts[14].strip():
                try:
                    sensors['gsm_signal'] = int(parts[14].strip())
                except ValueError:
                    pass

            if len(parts) > 15 and parts[15].strip():
                try:
                    altitude = float(parts[15].strip())
                except ValueError:
                    pass

        valid = (valid_chr == 'A')
        if not valid:
            logger.debug(f"H02 {msg_type}: Invalid GPS fix (V) for {imei}, storing anyway")

        return NormalizedPosition(
            imei=imei,
            protocol="h02",
            device_time=device_time,
            server_time=datetime.now(timezone.utc),
            latitude=latitude,
            longitude=longitude,
            altitude=altitude,
            speed=speed_kmh,
            course=course,
            satellites=satellites,
            gps_valid=valid and not (latitude == 0.0 and longitude == 0.0),
            ignition=ignition,
            sensors=sensors,
            raw_data={'message_type': msg_type},
        ), consumed

    def _parse_nbr(
        self,
        parts: list,
        imei: str,
        consumed: int,
    ) -> Tuple[Optional[Dict[str, Any]], int]:
        """
        NBR — network-based (cell tower / LBS) location report.
        No GPS coordinates; stores cell info in sensors only.
        """
        sensors: Dict[str, Any] = {'message_type': 'NBR'}

        if len(parts) > 3:
            sensors['mcc'] = parts[3].strip()
        if len(parts) > 4:
            sensors['mnc'] = parts[4].strip()
        if len(parts) > 5:
            sensors['cell_info'] = ','.join(parts[5:]).strip().strip('()')

        logger.debug(f"H02 NBR: Cell location from {imei}")
        return {'imei': imei, 'sensors': sensors, 'raw_data': {'message_type': 'NBR'}}, consumed

    def _parse_link(
        self,
        parts: list,
        imei: str,
        consumed: int,
    ) -> Tuple[Optional[Dict[str, Any]], int]:
        """
        LINK — device status / link report.

        Layout:
          0  IMEI
          1  LINK
          2  HHMMSS
          3  satellites
          4  GSM signal
          5  battery %
          6  steps (pedometer, optional)
          7  rolls (optional)
          8  DDMMYY
        """
        sensors: Dict[str, Any] = {'message_type': 'LINK'}

        try:
            if len(parts) > 3:
                sensors['satellites']  = int(parts[3].strip())
            if len(parts) > 4:
                sensors['gsm_signal']  = int(parts[4].strip())
            if len(parts) > 5:
                sensors['battery_pct'] = int(parts[5].strip())
            if len(parts) > 6 and parts[6].strip():
                sensors['steps']       = int(parts[6].strip())
            if len(parts) > 7 and parts[7].strip():
                sensors['rolls']       = int(parts[7].strip())
        except (ValueError, IndexError):
            pass

        logger.debug(f"H02 LINK: Status from {imei}")
        return {'imei': imei, 'sensors': sensors, 'raw_data': {'message_type': 'LINK'}}, consumed

    # ================================================================== #
    #  Command encoding                                                   #
    # ================================================================== #

    async def encode_command(self, command_type: str, params: Dict[str, Any]) -> bytes:
        if not params:
            params = {}

        # H02 embeds the IMEI in the command frame itself, so it must be
        # passed in params by the caller (pulled from the device session).
        imei = params.get('imei', '').strip()
        if not imei:
            logger.warning("H02: encode_command called without 'imei' in params")
            return b''

        cmd_key = command_type.lower()

        # ── Custom raw command string ──────────────────────────────
        if cmd_key == 'custom':
            raw = params.get('payload', '').strip()
            if not raw:
                return b''
            return self._frame(imei, raw)

        # ── set_interval ───────────────────────────────────────────
        if cmd_key == 'set_interval':
            try:
                interval = int(params.get('interval', params.get('payload', 30)))
            except (ValueError, TypeError):
                interval = 30
            return self._frame(imei, f'S20,{interval:04d}')

        # ── set_apn ────────────────────────────────────────────────
        if cmd_key == 'set_apn':
            apn = str(params.get('apn', params.get('payload', 'internet'))).strip()
            return self._frame(imei, f'S1,{apn}')

        # ── set_output (relay control) ─────────────────────────────
        if cmd_key == 'set_output':
            try:
                state = int(params.get('state', params.get('payload', 0)))
            except (ValueError, TypeError):
                state = 0
            # S36 = cut engine/output ON, S37 = restore/output OFF
            return self._frame(imei, 'S36' if state else 'S37')

        # ── Registry-based static commands ─────────────────────────
        cmd_info = self.COMMAND_REGISTRY.get(cmd_key)
        if cmd_info and cmd_info.get('_cmd'):
            return self._frame(imei, cmd_info['_cmd'])

        logger.warning(f"H02: Unknown or unimplemented command: {command_type!r}")
        return b''

    def _frame(self, imei: str, cmd: str) -> bytes:
        """Build a complete *HQ,<imei>,<cmd># message."""
        if not cmd.isascii() or any(ord(ch) < 32 or ord(ch) > 126 or ch in '*#' for ch in cmd):
            raise ValueError("H02 command body must be printable ASCII without '*' or '#' framing")
        return f'*HQ,{imei},{cmd}#\r\n'.encode('ascii')

    # ================================================================== #
    #  Command metadata                                                   #
    # ================================================================== #

    def get_available_commands(self) -> List[str]:
        return list(self.COMMAND_REGISTRY.keys())

    def get_command_info(self, command_type: str) -> Dict[str, Any]:
        info = self.COMMAND_REGISTRY.get(command_type.lower(), {})
        return {
            'description':     info.get('description', 'Unknown command'),
            'example':         info.get('example', ''),
            'requires_params': info.get('requires_params', False),
        }
