"""
Cell-tower (LBS) fallback geolocation for devices without a GNSS fix.

Supports UnwiredLabs and Google Geolocation API with in-memory TTL caching.
"""
import logging
import time
from typing import Any, Dict, Optional, Tuple

import httpx

logger = logging.getLogger(__name__)

# Cache key: (provider, radio, mcc, mnc, lac, cell_id)
# Cache value: (expires_at_monotonic, result_dict_or_None)
_CELL_CACHE: Dict[Tuple[str, str, int, int, int, int], Tuple[float, Optional[Dict[str, float]]]] = {}
_NEGATIVE_CACHE_TTL_SECONDS = 300


def _to_int(val: Any) -> Optional[int]:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, int):
        return val
    if isinstance(val, float):
        return int(val) if val.is_integer() else None
    s = str(val).strip()
    if not s:
        return None
    try:
        return int(s, 10)
    except ValueError:
        return None


def _pick_first(sensors: Dict[str, Any], *keys: str) -> Any:
    for k in keys:
        if k in sensors and sensors[k] is not None and sensors[k] != "":
            return sensors[k]
    return None


def _normalize_radio(sensors: Dict[str, Any], has_4g_cell: bool) -> str:
    raw = _pick_first(sensors, "network_type", "gsm.network.mode.enum")
    if raw is not None:
        s = str(raw).strip().lower()
        if any(tok in s for tok in ("4g", "lte", "cat m1", "nb")):
            return "lte"
        if "3g" in s or "umts" in s or "wcdma" in s:
            return "umts"
        if "2g" in s or "gsm" in s:
            return "gsm"
    return "lte" if has_4g_cell else "gsm"


def extract_cell_info(sensors: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """
    Extract (mcc, mnc, lac, cell_id, radio) from normalized sensor dict.
    Returns None unless all four required numeric fields are present and valid.
    """
    if not sensors:
        return None

    mcc = _to_int(_pick_first(sensors, "mcc", "gsm_mcc", "gsm.mcc"))
    mnc = _to_int(_pick_first(sensors, "mnc", "gsm_mnc", "gsm.mnc"))

    # Teltonika IO 241 (gsm_operator) encodes MCC+MNC as a 5- or 6-digit PLMN (e.g. 20201 -> 202 / 01)
    if mcc is None or mnc is None:
        op_raw = _pick_first(sensors, "gsm_operator", "gsm.operator.code")
        if op_raw is not None:
            op_digits = str(op_raw).strip()
            if op_digits.isdigit() and len(op_digits) in (5, 6):
                if mcc is None:
                    mcc = int(op_digits[:3])
                if mnc is None:
                    mnc = int(op_digits[3:])

    lac = _to_int(_pick_first(sensors, "gsm_area_code", "lac", "gsm.lac"))
    cell_4g = _to_int(sensors.get("cell_id_4g"))
    cell_id = cell_4g if cell_4g is not None else _to_int(
        _pick_first(sensors, "cell_id_gsm", "cell_id", "cid")
    )

    if mcc is None or mnc is None or lac is None or cell_id is None:
        return None
    if mcc <= 0 or mnc < 0 or lac <= 0 or cell_id <= 0:
        return None

    radio = _normalize_radio(sensors, has_4g_cell=(cell_4g is not None))
    return {
        "mcc": mcc,
        "mnc": mnc,
        "lac": lac,
        "cell_id": cell_id,
        "radio": radio,
    }


async def _query_unwiredlabs(cell: Dict[str, Any], api_key: str) -> Optional[Dict[str, float]]:
    payload = {
        "token": api_key,
        "radio": cell["radio"],
        "mcc": cell["mcc"],
        "mnc": cell["mnc"],
        "cells": [{"lac": cell["lac"], "cid": cell["cell_id"]}],
        "address": 0,
    }
    async with httpx.AsyncClient(timeout=5.0) as client:
        resp = await client.post("https://us1.unwiredlabs.com/v2/process.php", json=payload)
        resp.raise_for_status()
        data = resp.json()

    if data.get("status") != "ok":
        logger.debug("LBS UnwiredLabs returned non-ok status: %s", data.get("message") or data.get("status"))
        return None

    lat = data.get("lat")
    lon = data.get("lon")
    if lat is None or lon is None:
        return None

    res: Dict[str, float] = {"latitude": float(lat), "longitude": float(lon)}
    if data.get("accuracy") is not None:
        res["accuracy"] = round(float(data["accuracy"]), 1)
    return res


async def _query_google(cell: Dict[str, Any], api_key: str) -> Optional[Dict[str, float]]:
    google_radio = "wcdma" if cell["radio"] == "umts" else cell["radio"]
    payload = {
        "radioType": google_radio,
        "considerIp": False,
        "cellTowers": [
            {
                "cellId": cell["cell_id"],
                "locationAreaCode": cell["lac"],
                "mobileCountryCode": cell["mcc"],
                "mobileNetworkCode": cell["mnc"],
            }
        ],
    }
    url = f"https://www.googleapis.com/geolocation/v1/geolocate?key={api_key}"
    async with httpx.AsyncClient(timeout=5.0) as client:
        resp = await client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()

    loc = data.get("location") or {}
    lat = loc.get("lat")
    lon = loc.get("lng")
    if lat is None or lon is None:
        return None

    res: Dict[str, float] = {"latitude": float(lat), "longitude": float(lon)}
    if data.get("accuracy") is not None:
        res["accuracy"] = round(float(data["accuracy"]), 1)
    return res


async def resolve_cell_location(
    sensors: Optional[Dict[str, Any]],
    settings: Any,
) -> Optional[Dict[str, float]]:
    """
    Resolve approximate (latitude, longitude, accuracy) from cell-tower sensors.
    Returns None if LBS is disabled, API key is missing, cell data is incomplete,
    or the provider fails to locate the cell.
    """
    if not getattr(settings, "lbs_enabled", False):
        return None

    api_key = (getattr(settings, "lbs_api_key", None) or "").strip()
    if not api_key:
        return None

    provider = (getattr(settings, "lbs_provider", "unwiredlabs") or "unwiredlabs").strip().lower()
    if provider not in ("unwiredlabs", "google"):
        return None

    cell = extract_cell_info(sensors)
    if not cell:
        return None

    cache_key = (provider, cell["radio"], cell["mcc"], cell["mnc"], cell["lac"], cell["cell_id"])
    now = time.monotonic()
    cached = _CELL_CACHE.get(cache_key)
    if cached is not None:
        expires_at, cached_val = cached
        if now < expires_at:
            return dict(cached_val) if cached_val is not None else None
        _CELL_CACHE.pop(cache_key, None)

    result: Optional[Dict[str, float]] = None
    try:
        if provider == "google":
            result = await _query_google(cell, api_key)
        else:
            result = await _query_unwiredlabs(cell, api_key)
    except Exception as exc:
        logger.warning("LBS lookup (%s) failed for %s: %s", provider, cache_key[1:], exc)

    ttl = max(60, int(getattr(settings, "lbs_cache_ttl_seconds", 86400) or 86400))
    _CELL_CACHE[cache_key] = (
        now + (ttl if result is not None else _NEGATIVE_CACHE_TTL_SECONDS),
        dict(result) if result is not None else None,
    )
    return result
