"""
i18n API Routes
Exposes available languages discovered from ``web/locales/*.json``.
"""
from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse

from core.i18n import _load_locale_file, _sanitize_lang, get_available_languages, is_supported_language

router = APIRouter(prefix="/api/i18n", tags=["i18n"])


@router.get("/languages")
async def list_languages():
    """List all available UI/backend languages discovered in ``web/locales/``."""
    return {"languages": get_available_languages()}


@router.get("/{lang}")
async def get_locale_bundle(lang: str):
    """Return the full translation JSON bundle for the requested language."""
    code = _sanitize_lang(lang)
    if not is_supported_language(code):
        raise HTTPException(status_code=404, detail=f"Language '{lang}' not found")
    return JSONResponse(content=_load_locale_file(code))
