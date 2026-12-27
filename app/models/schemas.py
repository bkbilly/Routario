"""
Pydantic Schemas - Routario Platform
Request/Response models with validation
"""
import hashlib
import json
from datetime import datetime
from typing import Optional, Dict, Any, List, Union
from pydantic import BaseModel, Field, field_validator, ConfigDict, computed_field
from enum import Enum


def gravatar_url_for_email(email: Optional[str], size: Optional[int] = None) -> str:
    clean = (email or "").strip().lower().encode("utf-8")
    h = hashlib.sha256(clean).hexdigest()
    size_str = f"&s={size}" if size else ""
    return f"https://www.gravatar.com/avatar/{h}?d=wavatar{size_str}"


# ==================== Enums ====================

class AlertType(str, Enum):
    SPEEDING = "speeding"
    IDLING = "idling"
    GEOFENCE_ENTER = "geofence_enter"
    GEOFENCE_EXIT = "geofence_exit"
    PROXIMITY_ENTER = "proximity_enter"
    PROXIMITY_EXIT = "proximity_exit"
    OFFLINE = "offline"
    TOWING = "towing"
    MAINTENANCE = "maintenance"
    LOW_BATTERY = "low_battery"
    HARSH_BRAKE = "harsh_brake"
    HARSH_ACCEL = "harsh_accel"
    UNAUTHORIZED_DRIVER = "unauthorized_driver"
    ROUTE_WAYPOINT_SKIPPED = "route_waypoint_skipped"
    ROUTE_OFF_ROUTE = "route_off_route"
    ROUTE_COMPLETED = "route_completed"
    CUSTOM = "custom"
    NOTIFICATION = "notification"


class Severity(str, Enum):
    INFO = "info"
    WARNING = "warning"
    CRITICAL = "critical"


class CommandStatus(str, Enum):
    PENDING = "pending"
    SENT = "sent"
    ACKED = "acked"
    FAILED = "failed"
    TIMEOUT = "timeout"


# ==================== Normalized Position Schema ====================

class NormalizedPosition(BaseModel):
    """Standardized GPS position from any protocol"""
    model_config = ConfigDict(arbitrary_types_allowed=True)
    
    imei: str
    protocol: Optional[str] = None
    device_time: datetime
    server_time: Optional[datetime] = None
    
    latitude: float = Field(..., ge=-90, le=90)
    longitude: float = Field(..., ge=-180, le=180)
    gps_valid: bool = True
    altitude: Optional[float] = None
    
    speed: Optional[float] = Field(default=None, ge=0)  # km/h
    course: Optional[float] = Field(default=None, ge=0, le=360)  # degrees
    
    satellites: Optional[int] = Field(default=None, ge=0)
    hdop: Optional[float] = None
    
    ignition: Optional[bool] = None
    
    sensors: Dict[str, Any] = Field(default_factory=dict)
    raw_data: Optional[Dict[str, Any]] = None
    
    @field_validator('speed')
    @classmethod
    def validate_speed(cls, v):
        if v is not None and v > 300: return None
        return v


# ==================== Device Schemas ====================

class AlertSchedule(BaseModel):
    """Active-window schedule for an alert rule."""
    days:      List[int] = Field(default_factory=list)
    hourStart: int       = Field(0,  ge=0, le=23)
    hourEnd:   int       = Field(23, ge=0, le=23)


class AlertRow(BaseModel):
    """One row from the frontend alert table."""
    uid:             int
    alertKey:        str
    severity:        Optional[str]           = None
    params:          Dict[str, Any]          = Field(default_factory=dict)
    name:            Optional[str]           = None
    rule:            Optional[str]           = None
    channels:        List[str]               = Field(default_factory=list)
    schedule:        Optional[AlertSchedule] = None
    duration:        Optional[int]           = Field(None, ge=1)  # seconds; None = disabled
    notify_user_ids: Optional[List[int]]     = None
    send_push:              bool                    = True
    send_email:             bool                    = False
    send_voip:              bool                    = False
    action_command:         Optional[str]           = None
    action_command_payload: Optional[str]           = None


class CustomRule(BaseModel):
    """Definition for a custom alert rule"""
    name: str = Field(..., min_length=1)
    rule: str = Field(..., min_length=1)
    severity: Optional[str] = "warning"
    channels: List[str] = Field(default_factory=list)


class DeviceConfig(BaseModel):
    """Device configuration schema. ALL ALERT FIELDS ARE OPTIONAL AND DEFAULT TO None (DISABLED)."""
    offline_timeout_hours:   Optional[int]   = Field(None, ge=1, le=720)
    speed_tolerance:         Optional[float] = Field(None, ge=0)
    speed_duration_seconds:  Optional[int]   = Field(30,   ge=1)
    idle_timeout_minutes:    Optional[int]   = Field(None, ge=1)
    towing_threshold_meters: Optional[int]   = Field(None, ge=10)
    alert_channels: Dict[str, List[str]] = Field(default_factory=dict)
    alert_rows: List[AlertRow] = Field(default_factory=list)
    custom_rules: List[Union[CustomRule, str]] = Field(default_factory=list)
    sensors:     Dict[str, str] = Field(default_factory=dict)
    maintenance: Dict[str, int] = Field(default_factory=dict)
    integration: Optional[Dict[str, Any]] = Field(None)
    user_commands: List[Dict[str, Any]] = Field(default_factory=list)
    has_camera:        bool = False
    auto_clear_driver: bool = False


class DeviceCreate(BaseModel):
    imei: str = Field(..., min_length=1, max_length=64)
    name: str = Field(..., min_length=1, max_length=100)
    protocol: str = "teltonika"
    vehicle_type: Optional[str] = "car"
    fuel_type: Optional[str] = "fuel"
    license_plate: Optional[str] = None
    custom_attributes: Optional[Dict[str, str]] = Field(default_factory=dict)
    company_id: Optional[int] = None
    sim_card_id: Optional[int] = None
    is_active: bool = True
    config: DeviceConfig = Field(
        default_factory=lambda: DeviceConfig(
            offline_timeout_hours=None,
            speed_tolerance=None,
            speed_duration_seconds=30,
            idle_timeout_minutes=None,
            towing_threshold_meters=None,
            alert_channels={},
            custom_rules=[],
            sensors={},
            maintenance={},
            integration=None,
        )
    )


class DeviceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    imei: str
    name: str
    protocol: str
    vehicle_type: Optional[str]
    fuel_type: Optional[str] = "fuel"
    license_plate: Optional[str]
    checkin_token: Optional[str] = None
    custom_attributes: Optional[Dict[str, Any]] = None
    is_active: bool
    created_at: datetime
    config: Optional[Dict[str, Any]] = None
    company_id: Optional[int] = None
    company_name: Optional[str] = None
    sim_card_id: Optional[int] = None
    state: Optional["DeviceStateResponse"] = None


class DeviceStateResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    
    device_id: int
    last_latitude: Optional[float]
    last_longitude: Optional[float]
    last_altitude: Optional[float]
    last_speed: Optional[float]
    last_course: Optional[float]
    last_address: Optional[str]
    ignition_on: Optional[bool] = None
    is_moving: bool
    is_online: bool
    total_odometer: float
    last_update: Optional[datetime]
    sensors: Optional[Dict[str, Any]] = None
    current_driver_id: Optional[int] = None
    current_driver_name: Optional[str] = None
    current_driver_avatar_url: Optional[str] = None


# ==================== User Schemas ====================

class UserCreate(BaseModel):
    username: str = Field(..., min_length=3, max_length=100)
    email: str = Field(..., pattern=r'^[^@]+@[^@]+\.[^@]+$')
    phone_number: Optional[str] = None
    password: str = Field(..., min_length=8)
    notification_channels: List[Dict[str, str]] = Field(default_factory=list)
    language: Optional[str] = "en"
    units: Optional[str] = "metric"
    currency: Optional[str] = "EUR"
    theme: Optional[str] = "dark"
    is_admin: bool = False
    company_id: Optional[int] = None
    is_company_admin: bool = False
    is_driver: Optional[bool] = None
    permissions: Optional[List[str]] = None


class UserUpdate(BaseModel):
    """Schema for updating user details"""
    email: Optional[str] = Field(None, pattern=r'^[^@]+@[^@]+\.[^@]+$')
    phone_number: Optional[str] = None
    password: Optional[str] = Field(None, min_length=8)
    notification_channels: Optional[List[Dict[str, str]]] = None
    language: Optional[str] = None
    units: Optional[str] = None
    currency: Optional[str] = None
    theme: Optional[str] = None
    sidebar_compact: Optional[bool] = None
    time_format: Optional[str] = None
    date_format: Optional[str] = None
    timezone: Optional[str] = None
    is_admin: Optional[bool] = None
    is_company_admin: Optional[bool] = None
    company_id: Optional[int] = None
    is_driver: Optional[bool] = None
    webhook_urls: Optional[List[str]] = None
    permissions: Optional[List[str]] = None
    avatar_filename: Optional[str] = None


class UserLogin(BaseModel):
    username: str
    password: str
    mfa_code: Optional[str] = None


class MagicLinkRequest(BaseModel):
    email: str


class MagicLinkVerify(BaseModel):
    token: str
    mfa_code: Optional[str] = None


class Token(BaseModel):
    access_token: str = ""
    token_type: str
    user_id: int
    username: str
    email: Optional[str] = None
    avatar_url: Optional[str] = None
    is_admin: bool
    mfa_required: bool = False
    is_company_admin: bool = False
    is_driver: bool = True
    company_id: Optional[int] = None
    units: str = "metric"
    currency: str = "EUR"
    theme: str = "dark"
    sidebar_compact: bool = False
    time_format: str = "auto"
    date_format: str = "auto"
    permissions: List[str] = Field(default_factory=list)

    @field_validator('permissions', mode='before')
    @classmethod
    def validate_permissions(cls, v):
        if v is None:
            return []
        if isinstance(v, str):
            import json
            try:
                parsed = json.loads(v)
                return parsed if isinstance(parsed, list) else []
            except (json.JSONDecodeError, ValueError):
                return []
        return v


class UserResponse(BaseModel):
    """Schema for returning user details"""
    model_config = ConfigDict(from_attributes=True)
    id: int
    username: str
    email: str
    phone_number: Optional[str] = None
    is_admin: bool = False
    is_company_admin: bool = False
    is_driver: bool = True
    company_id: Optional[int] = None
    language: Optional[str] = "en"
    units: Optional[str] = "metric"
    currency: Optional[str] = "EUR"
    theme: Optional[str] = "dark"
    sidebar_compact: bool = False
    time_format: Optional[str] = "auto"
    date_format: Optional[str] = "auto"
    timezone: str = "UTC"
    notification_channels: List[Dict[str, str]] = Field(default_factory=list)
    created_at: datetime
    webhook_urls: List[str] = Field(default_factory=list)
    permissions: List[str] = Field(default_factory=list)
    mfa_enabled: bool = False
    avatar_filename: Optional[str] = None

    @computed_field
    @property
    def avatar_url(self) -> str:
        if self.avatar_filename:
            return f"/uploads/avatars/users/{self.avatar_filename}"
        return gravatar_url_for_email(self.email)

    @field_validator('notification_channels', 'webhook_urls', mode='before')
    @classmethod
    def validate_json_list(cls, v):
        if v is None:
            return []
        if isinstance(v, str):
            import json
            try:
                parsed = json.loads(v)
                return parsed if isinstance(parsed, list) else []
            except (json.JSONDecodeError, ValueError):
                return []
        if isinstance(v, dict):
            return []
        return v

    @field_validator('permissions', mode='before')
    @classmethod
    def validate_permissions(cls, v):
        if v is None:
            return []
        if isinstance(v, str):
            import json
            try:
                parsed = json.loads(v)
                return parsed if isinstance(parsed, list) else []
            except (json.JSONDecodeError, ValueError):
                return []
        return v


# ==================== Company Schemas ====================

class CompanyCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    app_name: Optional[str] = Field(None, max_length=100)
    login_slug: Optional[str] = Field(None, max_length=100)
    billing_plan_id: Optional[int] = None


class CompanyUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    app_name: Optional[str] = Field(None, max_length=100)
    login_slug: Optional[str] = Field(None, max_length=100)
    billing_plan_id: Optional[int] = None


class CompanyUserSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    username: str
    email: Optional[str] = None
    avatar_url: Optional[str] = None
    is_company_admin: bool = False


class CompanyDeviceSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    imei: Optional[str] = None
    license_plate: Optional[str] = None


class CompanyResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    name: str
    app_name: Optional[str] = None
    login_slug: Optional[str] = None
    icon_url: Optional[str] = None
    badge_url: Optional[str] = None
    branding_version: int = 1
    billing_plan_id: Optional[int] = None
    billing_email: Optional[str] = None
    billing_status: Optional[str] = None
    created_at: datetime
    user_count: Optional[int] = None
    device_count: Optional[int] = None
    users: List[CompanyUserSummary] = Field(default_factory=list)
    devices: List[CompanyDeviceSummary] = Field(default_factory=list)


# ==================== Position Schemas ====================

class PositionGeoJSON(BaseModel):
    """GeoJSON Point Feature for positions"""
    type: str = "Feature"
    geometry: Dict[str, Any]
    properties: Dict[str, Any]


class PositionHistoryRequest(BaseModel):
    """Request for position history"""
    device_id: Optional[int] = None
    device_ids: Optional[List[int]] = None
    start_time: datetime
    end_time: datetime
    max_points: int = Field(2000, ge=1, le=100000)
    offset: int = Field(0, ge=0)
    order: str = Field("asc", pattern="^(asc|desc)$")


class PositionHistoryResponse(BaseModel):
    """GeoJSON FeatureCollection for history playback"""
    type: str = "FeatureCollection"
    features: List[PositionGeoJSON]
    truncated: bool = False
    summary: Dict[str, Any] = Field(
        default_factory=lambda: {
            "total_distance_km": 0,
            "duration_minutes": 0,
            "max_speed": 0,
        }
    )


# ==================== Trip Schemas ====================

class TripResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    
    id: int
    device_id: int
    start_time: datetime
    end_time: Optional[datetime]
    start_latitude: Optional[float]
    start_longitude: Optional[float]
    end_latitude: Optional[float]
    end_longitude: Optional[float]
    distance_km: float
    max_speed: float
    avg_speed: float
    duration_minutes: float
    start_address: Optional[str]
    end_address: Optional[str]
    driver_id: Optional[int] = None
    driver_name: Optional[str] = None
    driver_avatar_url: Optional[str] = None
    eco_score: Optional[float] = None
    harsh_accel_count: int = 0
    harsh_brake_count: int = 0
    harsh_corner_count: int = 0
    speeding_duration_minutes: float = 0.0
    idling_duration_minutes: float = 0.0


class TripGeoJSON(BaseModel):
    type: str = "FeatureCollection"
    features: List[PositionGeoJSON]


# ==================== Geofence Schemas ====================

class GeofenceCreate(BaseModel):
    device_id: Optional[int] = None
    user_id: Optional[int] = None
    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = None
    polygon: List[List[float]]
    alert_on_enter: bool = False
    alert_on_exit: bool = False
    color: str = '#3388ff'
    geometry_type: str = 'polygon'
    buffer_meters: int = 50

class GeofenceUpdate(BaseModel):
    user_id: Optional[int] = None
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    description: Optional[str] = None
    polygon: Optional[List[List[float]]] = None
    alert_on_enter: Optional[bool] = None
    alert_on_exit: Optional[bool] = None
    color: Optional[str] = None
    geometry_type: Optional[str] = None
    buffer_meters: Optional[int] = None

class GeofenceResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    device_id: Optional[int]
    name: str
    description: Optional[str]
    alert_on_enter: bool
    alert_on_exit: bool
    is_active: bool
    color: str
    geometry_type: str = 'polygon'
    buffer_meters: int = 50
    coordinates: Optional[List[List[float]]] = None
    created_at: datetime


# ==================== Alert Schemas ====================

class AlertCreate(BaseModel):
    user_id: int
    device_id: Optional[int] = None
    alert_type: str
    severity: str = "info"
    message: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    address: Optional[str] = None
    alert_metadata: Dict[str, Any] = Field(default_factory=dict)


class AlertResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    
    id: int
    user_id: int
    username: Optional[str] = None
    device_id: Optional[int] = None
    alert_type: str
    severity: str
    message: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    address: Optional[str] = None
    alert_metadata: Optional[Dict[str, Any]]
    is_read: bool
    is_acknowledged: bool
    created_at: datetime


# ==================== Command Schemas ====================

class CommandCreate(BaseModel):
    device_id: int
    command_type: str
    payload: str = Field(..., description="Hex or ASCII command string")
    max_retries: int = Field(3, ge=0, le=10)
    transport: str = Field("gprs", description="Delivery transport: 'gprs' or 'sms'")
    sms_auth: Optional[Dict[str, str]] = None


class CommandResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    
    id: int
    device_id: int
    direction: Optional[str] = "sent"
    command_type: str
    payload: str
    transport: Optional[str] = "gprs"
    status: str
    created_at: datetime
    sent_at: Optional[datetime]
    acked_at: Optional[datetime]
    retry_count: int
    response: Optional[str]


# ==================== WebSocket Messages ====================

class WSMessageType(str, Enum):
    POSITION_UPDATE = "position_update"
    ALERT = "alert"
    DEVICE_STATUS = "device_status"
    TRIP_START = "trip_start"
    TRIP_END = "trip_end"


class WSMessage(BaseModel):
    """WebSocket message envelope"""
    type: WSMessageType
    device_id: int
    timestamp: datetime = Field(default_factory=datetime.utcnow)
    data: Dict[str, Any]


# ==================== Statistics Schemas ====================

class DeviceStatistics(BaseModel):
    """Aggregated device statistics"""
    device_id: int
    total_distance_km: float
    total_trips: int
    avg_speed: float
    max_speed: float
    total_idle_time_minutes: int
    total_driving_time_minutes: int
    period_start: datetime
    period_end: datetime


# ==================== Driver Schemas ====================

class DriverCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    phone: Optional[str] = None
    license_number: Optional[str] = None
    icon_filename: Optional[str] = None
    company_id: Optional[int] = None
    notes: Optional[str] = None
    assignment_rule: Optional[str] = None
    assignment_vehicles: Optional[List[int]] = None
    assignment_mode: Optional[str] = None
    assignment_grace_period: Optional[int] = None
    assignment_clear: Optional[str] = None

class DriverUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    phone: Optional[str] = None
    license_number: Optional[str] = None
    icon_filename: Optional[str] = None
    notes: Optional[str] = None
    company_id: Optional[int] = None
    assignment_rule: Optional[str] = None
    assignment_vehicles: Optional[List[int]] = None
    assignment_mode: Optional[str] = None
    assignment_grace_period: Optional[int] = None
    assignment_clear: Optional[str] = None

class DriverResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    company_id: Optional[int]
    user_id: Optional[int] = None
    name: str
    phone: Optional[str]
    license_number: Optional[str]
    icon_filename: Optional[str] = None
    avatar_url: Optional[str] = None
    notes: Optional[str]
    created_at: datetime
    assignment_rule: Optional[str] = None
    assignment_vehicles: Optional[List[int]] = None
    assignment_mode: Optional[str] = None
    assignment_grace_period: Optional[int] = None
    assignment_clear: Optional[str] = None

    @field_validator('assignment_vehicles', mode='before')
    @classmethod
    def validate_assignment_vehicles(cls, v):
        if v is None:
            return None
        if isinstance(v, str):
            try:
                parsed = json.loads(v)
            except (json.JSONDecodeError, ValueError):
                return None
            return parsed if isinstance(parsed, list) else None
        return v if isinstance(v, list) else None


# ==================== Fuel Schemas ====================

class FuelLogCreate(BaseModel):
    date: datetime
    energy_type: str = "fuel"
    liters: float = Field(..., gt=0)
    odometer_km: Optional[float] = None
    trip_distance_km: Optional[float] = None
    price_per_liter: Optional[float] = None
    full_tank: bool = True
    notes: Optional[str] = None

class FuelLogUpdate(BaseModel):
    date: Optional[datetime] = None
    energy_type: Optional[str] = None
    liters: Optional[float] = Field(None, gt=0)
    odometer_km: Optional[float] = None
    trip_distance_km: Optional[float] = None
    price_per_liter: Optional[float] = None
    full_tank: Optional[bool] = None
    notes: Optional[str] = None

class FuelLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    device_id: int
    date: datetime
    energy_type: str = "fuel"
    liters: float
    odometer_km: Optional[float] = None
    trip_distance_km: Optional[float] = None
    price_per_liter: Optional[float]
    currency: str = "EUR"
    exchange_rate: float = 1.0
    full_tank: bool
    notes: Optional[str]
    created_at: datetime


# ==================== Report Schemas ====================

class FleetReportRow(BaseModel):
    device_id: int
    device_name: str
    license_plate: Optional[str]
    driver_name: Optional[str] = None
    trips: int
    distance_km: float
    driving_minutes: float
    max_speed: float
    avg_speed: float

class FleetReport(BaseModel):
    start_date: datetime
    end_date: datetime
    rows: List[FleetReportRow]


class UserFleetReportRow(BaseModel):
    user_id: int
    username: str
    email: str
    phone_number: Optional[str] = None
    role: str
    company_id: Optional[int] = None
    company_name: Optional[str] = None
    assigned_devices: int
    assigned_device_names: List[str] = Field(default_factory=list)
    push_enabled: bool = False
    push_updated_at: Optional[datetime] = None
    notification_channel_count: int = 0
    notification_channel_names: List[str] = Field(default_factory=list)
    webhook_count: int = 0
    unread_alerts: int = 0
    total_alerts: int = 0
    critical_alerts: int = 0
    active_scheduled_reports: int = 0
    permission_count: int = 0
    key_permissions: List[str] = Field(default_factory=list)
    timezone: str = "UTC"
    language: str = "en"
    units: str = "metric"
    created_at: datetime
    last_activity: Optional[datetime] = None


class UserFleetReport(BaseModel):
    start_date: datetime
    end_date: datetime
    rows: List[UserFleetReportRow]


class VideoClipResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    device_id: int
    timestamp: datetime
    event_type: str
    camera: str
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    speed: Optional[float] = None
    file_path: Optional[str] = None
    thumbnail_path: Optional[str] = None
    file_size: Optional[int] = None
    duration: Optional[int] = None
    created_at: datetime

class TripReportRow(BaseModel):
    device_id: int
    device_name: str
    license_plate: Optional[str]
    driver_id: Optional[int] = None
    driver_user_id: Optional[int] = None
    driver_name: Optional[str]
    start_time: str
    end_time: Optional[str]
    distance_km: float
    duration_minutes: float
    avg_speed: float
    max_speed: float
    start_address: Optional[str]
    end_address: Optional[str]
    eco_score: Optional[float] = None
    harsh_accel_count: int = 0
    harsh_brake_count: int = 0
    harsh_corner_count: int = 0


# ==================== SIM Card Schemas ====================

class SimCardCreate(BaseModel):
    provider_id: Optional[str] = None
    account_label: Optional[str] = None
    credentials: Optional[Dict[str, Any]] = None
    phone_number: str
    iccid: Optional[str] = None
    plan_name: Optional[str] = None
    balance: Optional[float] = None
    remaining_data_mb: Optional[float] = None
    currency: str = "EUR"
    expiry_date: Optional[str] = None
    company_id: Optional[int] = None
    device_id: Optional[int] = None


class SimCardUpdate(BaseModel):
    provider_id: Optional[str] = None
    account_label: Optional[str] = None
    credentials: Optional[Dict[str, Any]] = None
    phone_number: Optional[str] = None
    iccid: Optional[str] = None
    plan_name: Optional[str] = None
    balance: Optional[float] = None
    remaining_data_mb: Optional[float] = None
    currency: Optional[str] = None
    expiry_date: Optional[str] = None
    company_id: Optional[int] = None
    device_id: Optional[int] = None


class SimCardResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    company_id: Optional[int] = None
    device_id: Optional[int] = None
    device_name: Optional[str] = None
    provider_id: Optional[str] = None
    account_label: Optional[str] = None
    phone_number: str
    iccid: Optional[str] = None
    plan_name: Optional[str] = None
    balance: Optional[float] = None
    remaining_data_mb: Optional[float] = None
    currency: str = "EUR"
    expiry_date: Optional[str] = None
    credentials: Optional[Dict[str, Any]] = None
    created_at: datetime


class SimSmsLogResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    sim_card_id: int
    user_id: Optional[int] = None
    sender_name: Optional[str] = None
    phone_number: str
    provider_id: Optional[str] = None
    message: str
    status: str
    provider_response: Optional[str] = None
    sent_at: datetime

