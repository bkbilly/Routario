"""
Internationalization (i18n) helper for backend and shared locale discovery.

Reads single-file JSON translations from ``web/locales/<lang>.json``.
Adding a new language only requires placing a new ``<code>.json`` file
in ``web/locales/`` with a ``_meta`` object.
"""
import json
import logging
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

_PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
LOCALES_DIR = _PROJECT_ROOT / "web" / "locales"
DEFAULT_LANGUAGE = "en"

_cache: Dict[str, Dict[str, Any]] = {}
_mtimes: Dict[str, float] = {}


def _sanitize_lang(lang: Optional[str]) -> str:
    if not lang or not isinstance(lang, str):
        return DEFAULT_LANGUAGE
    cleaned = lang.strip().lower().split("-")[0].split("_")[0]
    if not re.match(r"^[a-z]{2,8}$", cleaned):
        return DEFAULT_LANGUAGE
    return cleaned


def _load_locale_file(lang: str) -> Dict[str, Any]:
    code = _sanitize_lang(lang)
    path = LOCALES_DIR / f"{code}.json"
    if not path.is_file():
        return {}
    try:
        mtime = path.stat().st_mtime
        if code in _cache and _mtimes.get(code) == mtime:
            return _cache[code]
        with path.open("r", encoding="utf-8") as fh:
            data = json.load(fh)
        if not isinstance(data, dict):
            return {}
        _cache[code] = data
        _mtimes[code] = mtime
        return data
    except Exception as exc:
        logger.warning("Failed to load locale file %s: %s", path, exc)
        return {}


def get_available_languages() -> List[Dict[str, str]]:
    """Return metadata for every language file present in ``web/locales/``."""
    if not LOCALES_DIR.is_dir():
        return [{"code": "en", "name": "English", "native_name": "English"}]

    languages: List[Dict[str, str]] = []
    for path in sorted(LOCALES_DIR.glob("*.json")):
        code = path.stem.lower()
        data = _load_locale_file(code)
        meta = data.get("_meta") if isinstance(data.get("_meta"), dict) else {}
        languages.append({
            "code": str(meta.get("code") or code),
            "name": str(meta.get("name") or code.upper()),
            "native_name": str(meta.get("native_name") or meta.get("name") or code.upper()),
        })

    # Keep English first, then sort others alphabetically by English name
    languages.sort(key=lambda item: (0 if item["code"] == DEFAULT_LANGUAGE else 1, item["name"].lower()))
    return languages or [{"code": "en", "name": "English", "native_name": "English"}]


def is_supported_language(lang: Optional[str]) -> bool:
    code = _sanitize_lang(lang)
    return (LOCALES_DIR / f"{code}.json").is_file()


def _lookup_key(data: Dict[str, Any], key: str) -> Optional[str]:
    node: Any = data
    for part in key.split("."):
        if not isinstance(node, dict) or part not in node:
            return None
        node = node[part]
    return node if isinstance(node, str) else None


def t(key: str, lang: Optional[str] = DEFAULT_LANGUAGE, default: Optional[str] = None, **kwargs: Any) -> str:
    """
    Translate a dot-separated key into ``lang`` with fallback to English.
    Supports Python ``str.format``-style ``{placeholder}`` interpolation.
    """
    code = _sanitize_lang(lang)
    text = _lookup_key(_load_locale_file(code), key)
    if text is None and code != DEFAULT_LANGUAGE:
        text = _lookup_key(_load_locale_file(DEFAULT_LANGUAGE), key)
    if text is None:
        text = default if default is not None else key
    if kwargs:
        try:
            return text.format(**kwargs)
        except Exception:
            return text
    return text
