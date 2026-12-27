"""
Example SIM Provider Plugin.
Demonstrates how a plugin can register a custom M2M/IoT SIM carrier
in SimProviderRegistry without modifying core sim_integrations files.
"""
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Tuple, Union

from sim_integrations.base import BaseSimIntegration
from sim_integrations.models import DataSessionStats, RemoteSimCard, SimProviderField


class CustomSimProvider(BaseSimIntegration):
    PROVIDER_ID = "custom_sim"
    DISPLAY_NAME = "Custom M2M SIM"
    SUPPORTS_SMS = True
    FIELDS = [
        SimProviderField(
            key="api_url",
            label="API Endpoint",
            field_type="text",
            required=True,
            placeholder="https://api.carrier.example.com",
        ),
        SimProviderField(
            key="api_key",
            label="API Key",
            field_type="password",
            required=True,
            placeholder="Enter carrier API key",
        ),
    ]

    async def test_credentials(self, credentials: Dict[str, Any]) -> Tuple[bool, str]:
        api_url = (credentials.get("api_url") or "").strip()
        api_key = (credentials.get("api_key") or "").strip()
        if not api_url or not api_key:
            return False, "API Endpoint and API Key are required"
        return True, "Custom SIM provider credentials look valid"

    async def fetch_remote_sims(self, credentials: Dict[str, Any]) -> List[RemoteSimCard]:
        # Replace with an HTTP call to your carrier's SIM inventory endpoint
        return []

    async def get_data_sessions(
        self,
        credentials: Dict[str, Any],
        date_from: Optional[Union[date, datetime, str]] = None,
        date_till: Optional[Union[date, datetime, str]] = None,
        msisdn: Optional[str] = None,
    ) -> DataSessionStats:
        return DataSessionStats(sessions=[], total_bytes=0, total_mb=0.0)

    async def send_sms(
        self,
        credentials: Dict[str, Any],
        msisdn: str,
        message: str,
    ) -> Tuple[bool, str]:
        api_key = (credentials.get("api_key") or "").strip()
        if not api_key:
            return False, "API Key is required"
        if not msisdn or not message:
            return False, "MSISDN and message are required"
        # Replace with an HTTP call to your carrier's SMS gateway endpoint
        return True, f"Queued SMS to {msisdn}"
