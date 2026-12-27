"""
Protocol-Agnostic Device Parameter Registry
Allows both core protocols and plugins to provide device parameter schemas,
command encoding/chunking, and response parsing without replacing protocol decoders.
"""
from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)


class BaseParameterProvider:
    """Base interface for protocol parameter providers."""

    PROTOCOL: str = ""
    CONFIG_VALUES_KEY: str = "device_params"
    CONFIG_FIRMWARE_KEY: str = "device_firmware"
    SMS_AUTH_FIELDS: List[Dict[str, str]] = []
    SUPPORTS_CFG_IMPORT: bool = False
    SUPPORTS_DETECT: bool = True

    READ_COMMAND_TYPE: str = "getparam"
    WRITE_COMMAND_TYPE: str = "setparam"
    DETECT_COMMAND_TYPE: str = "getver"
    DETECT_COMMAND_PAYLOAD: str = "getver"

    def get_models(self) -> List[Dict[str, Any]]:
        return []

    def get_schema(self, model_id: Optional[str]) -> List[Dict[str, Any]]:
        return []

    def chunk_read_commands(self, param_ids: List[str], max_len: int = 140) -> List[str]:
        return []

    def chunk_write_commands(self, changes: Dict[str, Any], max_len: int = 140) -> List[str]:
        return []

    def extract_read_ids(self, command_type: str, payload: Optional[str]) -> List[str]:
        return []

    def extract_write_pairs(self, command_type: str, payload: Optional[str]) -> Dict[str, str]:
        return {}

    def parse_response(
        self,
        response_text: str,
        sent_command_type: Optional[str] = None,
        sent_payload: Optional[str] = None,
    ) -> Dict[str, str]:
        return {}

    def detect_model_from_response(self, response_text: str) -> Optional[str]:
        return None

    def format_sms_prefix(self, sms_auth: Optional[Dict[str, str]] = None) -> str:
        return ""

    def format_sms_command(self, cmd: str, sms_auth: Optional[Dict[str, str]] = None) -> str:
        return f"{self.format_sms_prefix(sms_auth)}{cmd}"

    def parse_cfg_bytes(self, raw_bytes: bytes) -> Dict[str, Any]:
        raise ValueError(f"Config file import is not supported for {self.PROTOCOL or 'this protocol'}")


class ParameterModelPack:
    """
    Lightweight extension for plugins that add device model schemas
    to an existing protocol without replacing its decoder or provider.
    """

    PROTOCOL: str = ""
    MODELS: List[Dict[str, Any]] = []
    SCHEMAS: Dict[str, List[Dict[str, Any]]] = {}

    def get_models(self) -> List[Dict[str, Any]]:
        return list(self.MODELS)

    def get_schema(self, model_id: Optional[str]) -> Optional[List[Dict[str, Any]]]:
        if not model_id:
            return None
        key = str(model_id).strip().upper()
        for m_id, schema in self.SCHEMAS.items():
            if str(m_id).strip().upper() == key:
                return list(schema)
        return None


class ParameterRegistry:
    """Central registry mapping protocols to parameter providers and model packs."""

    _providers: Dict[str, BaseParameterProvider] = {}
    _model_packs: Dict[str, List[Tuple[str, ParameterModelPack]]] = {}

    @classmethod
    def register_provider(cls, provider: BaseParameterProvider) -> str:
        proto = (provider.PROTOCOL or "").strip().lower()
        if not proto:
            raise ValueError("Parameter provider must define a non-empty PROTOCOL")
        cls._providers[proto] = provider
        logger.info("Registered parameter provider for protocol: %s", proto)
        return proto

    @classmethod
    def unregister_provider(cls, protocol: str) -> None:
        proto = (protocol or "").strip().lower()
        if proto in cls._providers:
            cls._providers.pop(proto, None)
            logger.info("Unregistered parameter provider for protocol: %s", proto)

    @classmethod
    def register_model_pack(cls, pack: ParameterModelPack, owner: str = "") -> str:
        proto = (pack.PROTOCOL or "").strip().lower()
        if not proto:
            raise ValueError("ParameterModelPack must define a non-empty PROTOCOL")
        pack_key = f"{proto}:{owner or id(pack)}"
        packs = cls._model_packs.setdefault(proto, [])
        # Replace if same key already registered
        packs[:] = [(k, p) for k, p in packs if k != pack_key]
        packs.append((pack_key, pack))
        logger.info("Registered parameter model pack '%s' for protocol: %s", pack_key, proto)
        return pack_key

    @classmethod
    def unregister_model_pack(cls, pack_key: str) -> None:
        if ":" not in pack_key:
            return
        proto = pack_key.split(":", 1)[0].strip().lower()
        packs = cls._model_packs.get(proto)
        if not packs:
            return
        packs[:] = [(k, p) for k, p in packs if k != pack_key]
        if not packs:
            cls._model_packs.pop(proto, None)
        logger.info("Unregistered parameter model pack: %s", pack_key)

    @classmethod
    def get_provider(cls, protocol: Optional[str]) -> Optional[BaseParameterProvider]:
        if not protocol:
            return None
        return cls._providers.get(protocol.strip().lower())

    @classmethod
    def has_support(cls, protocol: Optional[str]) -> bool:
        return cls.get_provider(protocol) is not None

    @classmethod
    def get_models(cls, protocol: Optional[str]) -> List[Dict[str, Any]]:
        if not protocol:
            return []
        proto = protocol.strip().lower()
        provider = cls._providers.get(proto)
        models: List[Dict[str, Any]] = []
        seen_ids = set()

        if provider:
            for m in provider.get_models():
                mid = str(m.get("id") or "")
                if mid and mid not in seen_ids:
                    seen_ids.add(mid)
                    models.append(m)

        for _, pack in cls._model_packs.get(proto, []):
            for m in pack.get_models():
                mid = str(m.get("id") or "")
                if mid and mid not in seen_ids:
                    seen_ids.add(mid)
                    models.append(m)

        return models

    @classmethod
    def get_schema(cls, protocol: Optional[str], model_id: Optional[str]) -> List[Dict[str, Any]]:
        if not protocol:
            return []
        proto = protocol.strip().lower()
        for _, pack in reversed(cls._model_packs.get(proto, [])):
            schema = pack.get_schema(model_id)
            if schema is not None:
                return schema
        provider = cls._providers.get(proto)
        return provider.get_schema(model_id) if provider else []
