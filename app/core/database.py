"""
Database Service - Routario Platform
Database-agnostic async SQLAlchemy implementation.
Spatial operations delegated to core.spatial (Shapely).
"""
import json
import logging
import os
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import time
from typing import Any, Dict, List, Optional

import bcrypt
from sqlalchemy import and_, delete, func, or_, select, text, update
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import selectinload

from core.spatial import (
    calculate_distance_km,
    coords_to_wkt,
    point_in_geometry,
    wkt_to_geojson_coords,
)
from models.models import (
    Base,
    AlertHistory,
    CommandQueue,
    Company,
    Device,
    DeviceState,
    Geofence,
    LocationShare,
    PositionRecord,
    Trip,
    User,
    UserPasskey,
    Driver,
    user_device_association,
)
from models.schemas import (
    AlertCreate,
    CommandCreate,
    CompanyCreate,
    CompanyUpdate,
    DeviceCreate,
    NormalizedPosition,
    UserCreate,
    UserUpdate,
)
from core.auto_assign import handle_ignition_off, handle_trip_end, evaluate as evaluate_auto_assign

logger = logging.getLogger(__name__)


def _make_async_url(database_url: str) -> str:
    """
    Convert a plain DB URL to the async-driver variant expected by
    SQLAlchemy's async engine.

    Supported mappings
    ------------------
    postgresql://   -> postgresql+asyncpg://
    postgres://     -> postgresql+asyncpg://
    mysql://        -> mysql+aiomysql://
    mariadb://      -> mariadb+aiomysql://
    sqlite:///      -> sqlite+aiosqlite:///
    """
    url = database_url
    for prefix, replacement in [
        ("postgresql+asyncpg://", "postgresql+asyncpg://"),  # already correct
        ("postgres://",           "postgresql+asyncpg://"),
        ("postgresql://",         "postgresql+asyncpg://"),
        ("mysql+aiomysql://",     "mysql+aiomysql://"),       # already correct
        ("mysql://",              "mysql+aiomysql://"),
        ("mariadb+aiomysql://",   "mariadb+aiomysql://"),
        ("mariadb://",            "mariadb+aiomysql://"),
        ("sqlite+aiosqlite:///",  "sqlite+aiosqlite:///"),    # already correct
        ("sqlite:///",            "sqlite+aiosqlite:///"),
    ]:
        if url.startswith(prefix.split("+")[0].split("://")[0]):
            # Only replace if not already the async variant
            if not any(url.startswith(p) for p in [
                "postgresql+asyncpg://", "mysql+aiomysql://",
                "mariadb+aiomysql://", "sqlite+aiosqlite://"
            ]):
                url = replacement + url.split("://", 1)[1]
                break
    return url


def _is_postgres(url: str) -> bool:
    return "postgresql" in url or "asyncpg" in url


def _is_sqlite(url: str) -> bool:
    return "sqlite" in url


class DatabaseService:

    def __init__(self, database_url: str):
        async_url = _make_async_url(database_url)
        self._db_url = async_url
        self._is_postgres = _is_postgres(async_url)
        self._is_sqlite   = _is_sqlite(async_url)

        connect_args: dict = {}
        if self._is_sqlite:
            # timeout=30 sets sqlite3's busy-wait (seconds) for every connection
            connect_args = {"check_same_thread": False, "timeout": 30}

        self.engine: AsyncEngine = create_async_engine(
            async_url,
            echo=False,
            # SQLite: single connection prevents concurrent-writer lock errors.
            # WAL mode + busy_timeout handle any remaining contention.
            pool_size=5 if self._is_sqlite else 20,
            max_overflow=0 if self._is_sqlite else 40,
            pool_pre_ping=True,
            connect_args=connect_args,
        )

        if self._is_sqlite:
            from sqlalchemy import event

            @event.listens_for(self.engine.sync_engine, "connect")
            def _set_sqlite_pragmas(dbapi_conn, _rec):
                cur = dbapi_conn.cursor()
                cur.execute("PRAGMA foreign_keys=ON")
                cur.close()

        self.async_session_maker = async_sessionmaker(
            self.engine,
            class_=AsyncSession,
            expire_on_commit=False,
        )
        self._proto_mismatch_warn_times: Dict[tuple, float] = {}

    async def init_db(self):
        """Create all tables. PostgreSQL also enables the uuid extension."""
        async with self.engine.begin() as conn:
            if self._is_postgres:
                # uuid-ossp is helpful but not strictly required — ignore failure
                try:
                    await conn.execute(text("CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\";"))
                except Exception:
                    pass
            if self._is_sqlite:
                await conn.execute(text("PRAGMA journal_mode=WAL"))
                await conn.execute(text("PRAGMA busy_timeout=30000"))
                await conn.execute(text("PRAGMA synchronous=NORMAL"))

            await conn.run_sync(Base.metadata.create_all)

        # Run each migration in its own transaction so a no-op failure (column
        # already exists) on PostgreSQL doesn't abort the whole block.
        migrations = [
            "ALTER TABLE command_queue ADD COLUMN direction VARCHAR(10) DEFAULT 'sent'",
            "ALTER TABLE command_queue ADD COLUMN transport VARCHAR(20) DEFAULT 'gprs'",
            "ALTER TABLE integration_accounts ADD COLUMN state TEXT",
            "ALTER TABLE geofences ADD COLUMN buffer_meters INTEGER DEFAULT 50",
            # Old schema had a 'polygon' column (NOT NULL) that was renamed to
            # 'polygon_wkt' in the model. Drop the NOT NULL so inserts don't fail.
            "ALTER TABLE geofences ALTER COLUMN polygon DROP NOT NULL",
            "ALTER TABLE users ADD COLUMN units VARCHAR(10) DEFAULT 'metric'",
            "ALTER TABLE users ADD COLUMN currency VARCHAR(3) DEFAULT 'EUR'",
            "ALTER TABLE users ADD COLUMN theme VARCHAR(20) DEFAULT 'dark'",
            "ALTER TABLE users ADD COLUMN sidebar_compact BOOLEAN DEFAULT FALSE",
            "ALTER TABLE users ADD COLUMN time_format VARCHAR(10) DEFAULT 'auto'",
            "ALTER TABLE users ADD COLUMN date_format VARCHAR(20) DEFAULT 'auto'",
            "ALTER TABLE fuel_logs ADD COLUMN currency VARCHAR(3) DEFAULT 'EUR'",
            "ALTER TABLE fuel_logs ADD COLUMN exchange_rate FLOAT DEFAULT 1.0",
            "ALTER TABLE fuel_logs ADD COLUMN trip_distance_km FLOAT",
            "ALTER TABLE fuel_logs ADD COLUMN energy_type VARCHAR(10) DEFAULT 'fuel'",
            "ALTER TABLE devices ADD COLUMN fuel_type VARCHAR(20) DEFAULT 'fuel'",
            "ALTER TABLE devices ADD COLUMN checkin_token VARCHAR(64)",
            "ALTER TABLE logbook_entries ADD COLUMN currency VARCHAR(3) DEFAULT 'EUR'",
            "ALTER TABLE logbook_entries ADD COLUMN exchange_rate FLOAT DEFAULT 1.0",
            "ALTER TABLE users ADD COLUMN company_id INTEGER",
            "ALTER TABLE users ADD COLUMN is_company_admin BOOLEAN DEFAULT FALSE",
            "ALTER TABLE users ADD COLUMN permissions TEXT DEFAULT NULL",
            "ALTER TABLE users ADD COLUMN phone_number VARCHAR(50)",
            "ALTER TABLE companies ADD COLUMN app_name VARCHAR(100)",
            "ALTER TABLE companies ADD COLUMN login_slug VARCHAR(100)",
            "ALTER TABLE companies ADD COLUMN icon_filename VARCHAR(255)",
            "ALTER TABLE companies ADD COLUMN badge_filename VARCHAR(255)",
            "ALTER TABLE companies ADD COLUMN branding_version INTEGER DEFAULT 1",
            "ALTER TABLE companies ADD COLUMN billing_plan_id INTEGER",
            "ALTER TABLE companies ADD COLUMN billing_email VARCHAR(255)",
            "ALTER TABLE position_records ADD COLUMN gps_valid BOOLEAN DEFAULT TRUE",
            "ALTER TABLE companies ADD COLUMN billing_status VARCHAR(30) DEFAULT 'active'",
            "ALTER TABLE users ADD COLUMN mfa_enabled BOOLEAN DEFAULT FALSE",
            "ALTER TABLE users ADD COLUMN mfa_secret VARCHAR(64)",
            "ALTER TABLE users ADD COLUMN mfa_recovery_codes TEXT DEFAULT '[]'",
            "ALTER TABLE devices ADD COLUMN company_id INTEGER",
            "ALTER TABLE geofences ADD COLUMN user_id INTEGER",
            "ALTER TABLE device_states ADD COLUMN last_trip_id INTEGER",
            "ALTER TABLE devices ADD COLUMN custom_attributes JSON DEFAULT '{}'",
            "ALTER TABLE device_states ADD COLUMN current_driver_id INTEGER",
            "ALTER TABLE trips ADD COLUMN driver_id INTEGER",
            "ALTER TABLE drivers ADD COLUMN user_id INTEGER",
            "ALTER TABLE drivers ADD COLUMN assignment_rule TEXT",
            "ALTER TABLE drivers ADD COLUMN assignment_vehicles TEXT",
            "ALTER TABLE drivers ADD COLUMN assignment_mode VARCHAR(20)",
            "ALTER TABLE drivers ADD COLUMN assignment_grace_period INTEGER",
            "ALTER TABLE drivers ADD COLUMN assignment_clear VARCHAR(20)",
            "ALTER TABLE position_records ADD COLUMN driver_id INTEGER REFERENCES drivers(id) ON DELETE SET NULL",
            "ALTER TABLE trips ADD COLUMN eco_score FLOAT",
            "ALTER TABLE trips ADD COLUMN harsh_accel_count INTEGER DEFAULT 0",
            "ALTER TABLE trips ADD COLUMN harsh_brake_count INTEGER DEFAULT 0",
            "ALTER TABLE trips ADD COLUMN harsh_corner_count INTEGER DEFAULT 0",
            "ALTER TABLE trips ADD COLUMN speeding_duration_minutes FLOAT DEFAULT 0.0",
            "ALTER TABLE trips ADD COLUMN idling_duration_minutes FLOAT DEFAULT 0.0",
            """CREATE TABLE IF NOT EXISTS voice_messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sender_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
                recipient_ids TEXT DEFAULT '[]',
                file_path VARCHAR(256) NOT NULL,
                duration_seconds REAL DEFAULT 0.0,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            """CREATE TABLE IF NOT EXISTS voice_message_reads (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                message_id INTEGER NOT NULL REFERENCES voice_messages(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                read_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                UNIQUE(message_id, user_id)
            )""",
            """CREATE TABLE IF NOT EXISTS audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
                action VARCHAR(100) NOT NULL,
                target_type VARCHAR(100),
                target_id VARCHAR(100),
                ip_address VARCHAR(64),
                user_agent VARCHAR(500),
                metadata_json JSON DEFAULT '{}',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            """CREATE TABLE IF NOT EXISTS api_keys (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
                name VARCHAR(120) NOT NULL,
                key_prefix VARCHAR(24) NOT NULL,
                key_hash VARCHAR(128) NOT NULL UNIQUE,
                scopes JSON DEFAULT '[]',
                is_active BOOLEAN DEFAULT 1,
                expires_at DATETIME,
                last_used_at DATETIME,
                last_used_ip VARCHAR(64),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                revoked_at DATETIME
            )""",
            """CREATE TABLE IF NOT EXISTS billing_plans (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name VARCHAR(120) NOT NULL UNIQUE,
                currency VARCHAR(3) DEFAULT 'EUR',
                base_price_cents INTEGER DEFAULT 0,
                included_devices INTEGER DEFAULT 0,
                included_positions INTEGER DEFAULT 0,
                included_api_calls INTEGER DEFAULT 0,
                included_voip_calls INTEGER DEFAULT 0,
                price_per_device_cents INTEGER DEFAULT 0,
                price_per_1000_positions_cents INTEGER DEFAULT 0,
                price_per_1000_api_calls_cents INTEGER DEFAULT 0,
                price_per_voip_call_cents INTEGER DEFAULT 0,
                is_active BOOLEAN DEFAULT 1,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            """CREATE TABLE IF NOT EXISTS usage_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
                metric VARCHAR(80) NOT NULL,
                quantity INTEGER DEFAULT 1,
                source VARCHAR(80),
                metadata_json JSON DEFAULT '{}',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            """CREATE TABLE IF NOT EXISTS billing_invoices (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
                period_start DATETIME NOT NULL,
                period_end DATETIME NOT NULL,
                currency VARCHAR(3) DEFAULT 'EUR',
                exchange_rate FLOAT DEFAULT 1.0,
                amount_cents INTEGER DEFAULT 0,
                amount_display_cents INTEGER DEFAULT 0,
                status VARCHAR(30) DEFAULT 'draft',
                line_items JSON DEFAULT '[]',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            """CREATE TABLE IF NOT EXISTS currency_rates (
                currency VARCHAR(3) PRIMARY KEY,
                rate FLOAT NOT NULL DEFAULT 1.0,
                source VARCHAR(80) NOT NULL DEFAULT 'manual',
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            """CREATE TABLE IF NOT EXISTS support_tickets (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
                created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
                title VARCHAR(200) NOT NULL,
                description TEXT NOT NULL,
                category VARCHAR(50) NOT NULL DEFAULT 'other',
                priority VARCHAR(20) NOT NULL DEFAULT 'normal',
                status VARCHAR(30) NOT NULL DEFAULT 'open',
                related_type VARCHAR(50),
                related_id INTEGER,
                attachments JSON DEFAULT '[]',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                closed_at DATETIME
            )""",
            """CREATE TABLE IF NOT EXISTS support_ticket_comments (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ticket_id INTEGER NOT NULL REFERENCES support_tickets(id) ON DELETE CASCADE,
                author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                body TEXT NOT NULL,
                is_internal BOOLEAN DEFAULT FALSE,
                attachments JSON DEFAULT '[]',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            """CREATE TABLE IF NOT EXISTS planned_routes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
                name VARCHAR(200) NOT NULL,
                device_id INTEGER REFERENCES devices(id) ON DELETE SET NULL,
                driver_id INTEGER REFERENCES drivers(id) ON DELETE SET NULL,
                status VARCHAR(30) DEFAULT 'draft',
                route_geometry JSON,
                distance_km FLOAT,
                duration_minutes FLOAT,
                created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            """CREATE TABLE IF NOT EXISTS route_stops (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                route_id INTEGER NOT NULL REFERENCES planned_routes(id) ON DELETE CASCADE,
                sequence INTEGER NOT NULL,
                name VARCHAR(200),
                address VARCHAR(500),
                latitude FLOAT NOT NULL,
                longitude FLOAT NOT NULL,
                planned_arrival DATETIME,
                service_minutes INTEGER DEFAULT 0,
                stop_kind VARCHAR(30) DEFAULT 'stop',
                arrival_radius_m INTEGER DEFAULT 50,
                dwell_seconds INTEGER DEFAULT 0,
                status VARCHAR(30) DEFAULT 'pending',
                arrived_at DATETIME,
                completed_at DATETIME,
                notes TEXT
            )""",
            """CREATE TABLE IF NOT EXISTS user_passkeys (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                credential_id VARCHAR(512) NOT NULL UNIQUE,
                public_key TEXT NOT NULL,
                sign_count INTEGER NOT NULL DEFAULT 0,
                name VARCHAR(120),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                last_used_at DATETIME
            )""",
            "ALTER TABLE billing_plans ALTER COLUMN currency SET DEFAULT 'EUR'",
            "ALTER TABLE billing_plans ADD COLUMN included_voip_calls INTEGER DEFAULT 0",
            "ALTER TABLE billing_plans ADD COLUMN price_per_voip_call_cents INTEGER DEFAULT 0",
            "ALTER TABLE billing_invoices ALTER COLUMN currency SET DEFAULT 'EUR'",
            "ALTER TABLE billing_invoices ADD COLUMN exchange_rate FLOAT DEFAULT 1.0",
            "ALTER TABLE billing_invoices ADD COLUMN amount_display_cents INTEGER DEFAULT 0",
            "ALTER TABLE route_stops ADD COLUMN stop_kind VARCHAR(30) DEFAULT 'stop'",
            "ALTER TABLE route_stops ADD COLUMN arrival_radius_m INTEGER DEFAULT 50",
            "ALTER TABLE route_stops ADD COLUMN dwell_seconds INTEGER DEFAULT 0",
            "ALTER TABLE support_tickets ADD COLUMN attachments JSON DEFAULT '[]'",
            "ALTER TABLE support_ticket_comments ADD COLUMN attachments JSON DEFAULT '[]'",
            """CREATE TABLE IF NOT EXISTS sip_call_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                caller VARCHAR(100),
                recipient VARCHAR(100) NOT NULL,
                server VARCHAR(200),
                status VARCHAR(30) NOT NULL,
                duration_seconds FLOAT NOT NULL DEFAULT 0.0,
                ring_duration_seconds FLOAT NOT NULL DEFAULT 0.0,
                message TEXT,
                error_message TEXT,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            "CREATE INDEX IF NOT EXISTS ix_sip_call_logs_recipient ON sip_call_logs (recipient)",
            "CREATE INDEX IF NOT EXISTS ix_sip_call_logs_status ON sip_call_logs (status)",
            "CREATE INDEX IF NOT EXISTS ix_sip_call_logs_company_id ON sip_call_logs (company_id)",
            "CREATE INDEX IF NOT EXISTS ix_sip_call_logs_created_at ON sip_call_logs (created_at)",
            """CREATE TABLE IF NOT EXISTS sim_cards (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
                device_id INTEGER UNIQUE REFERENCES devices(id) ON DELETE SET NULL,
                provider_id VARCHAR(50),
                account_label VARCHAR(200),
                credentials JSON DEFAULT '{}',
                phone_number VARCHAR(50) NOT NULL UNIQUE,
                iccid VARCHAR(32),
                plan_name VARCHAR(100),
                balance FLOAT,
                remaining_data_mb FLOAT,
                currency VARCHAR(10) DEFAULT 'EUR',
                expiry_date VARCHAR(50),
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )""",
            "CREATE UNIQUE INDEX IF NOT EXISTS ix_sim_cards_phone_number ON sim_cards (phone_number)",
            "ALTER TABLE sim_cards ADD COLUMN remaining_data_mb FLOAT",
            "ALTER TABLE sim_cards ADD COLUMN iccid VARCHAR(32)",
            "CREATE INDEX IF NOT EXISTS ix_position_records_device_id_device_time ON position_records (device_id, device_time)",
            "CREATE INDEX IF NOT EXISTS ix_trips_device_id_start_time ON trips (device_id, start_time)",
            "CREATE INDEX IF NOT EXISTS ix_alert_history_device_id_created_at ON alert_history (device_id, created_at)",
            "CREATE INDEX IF NOT EXISTS ix_alert_history_user_id_created_at ON alert_history (user_id, created_at)",
            "CREATE INDEX IF NOT EXISTS ix_audit_logs_actor_created ON audit_logs (actor_user_id, created_at)",
            "CREATE INDEX IF NOT EXISTS ix_audit_logs_company_created ON audit_logs (company_id, created_at)",
            "CREATE INDEX IF NOT EXISTS ix_usage_events_company_metric_created ON usage_events (company_id, metric, created_at)",
            "ALTER TABLE users ADD COLUMN avatar_filename VARCHAR(255)",
            "ALTER TABLE drivers ADD COLUMN icon_filename VARCHAR(255)",
            "ALTER TABLE users ADD COLUMN is_driver BOOLEAN DEFAULT TRUE",
            "ALTER TABLE trips ADD COLUMN driver_name VARCHAR(100)",
            "ALTER TABLE trips ADD COLUMN driver_avatar_url VARCHAR(500)",
        ]
        if self._is_postgres:
            migrations.extend([
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_filename VARCHAR(255)",
                "ALTER TABLE drivers ADD COLUMN IF NOT EXISTS icon_filename VARCHAR(255)",
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_driver BOOLEAN DEFAULT TRUE",
                "ALTER TABLE trips ADD COLUMN IF NOT EXISTS driver_name VARCHAR(100)",
                "ALTER TABLE trips ADD COLUMN IF NOT EXISTS driver_avatar_url VARCHAR(500)",
                "ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS user_timezone VARCHAR(50) DEFAULT 'UTC'",
                "ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS options JSON DEFAULT '{}'",
                "ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS notification_channels JSON DEFAULT '[]'",
                "ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS attach_results BOOLEAN DEFAULT TRUE",
                "ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS attach_documents BOOLEAN DEFAULT TRUE",
                "ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS trigger_type VARCHAR(50) DEFAULT 'time'",
                "ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS trigger_options JSON DEFAULT '{}'",
                "ALTER TABLE scheduled_reports ADD COLUMN IF NOT EXISTS last_triggered_at TIMESTAMP",
                "ALTER TABLE sim_cards ADD COLUMN IF NOT EXISTS remaining_data_mb FLOAT",
                "ALTER TABLE sim_cards ADD COLUMN IF NOT EXISTS iccid VARCHAR(32)",
            ])
            migrations.append("ALTER TABLE users ADD COLUMN IF NOT EXISTS last_activity TIMESTAMP")
            migrations.append("ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_number VARCHAR(50)")
            migrations.append("ALTER TABLE devices ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP")
            migrations.append("ALTER TABLE companies ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP")
            migrations.append("ALTER TABLE users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP")
            migrations.append("ALTER TABLE drivers ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP")
            migrations.append("ALTER TABLE sim_cards ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP")
            migrations.append("ALTER TABLE geofences ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP")
            migrations.append("ALTER TABLE billing_plans ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMP")
            migrations.append("ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS endpoint TEXT")
            migrations.append("ALTER TABLE push_subscriptions DROP CONSTRAINT IF EXISTS push_subscriptions_user_id_key")
            migrations.append("CREATE INDEX IF NOT EXISTS ix_push_subscriptions_endpoint ON push_subscriptions (endpoint)")
            migrations.append("ALTER TABLE devices ALTER COLUMN imei TYPE VARCHAR(64)")
            migrations.append("ALTER TABLE alert_history ALTER COLUMN device_id DROP NOT NULL")
            migrations.append("ALTER TABLE sim_cards ALTER COLUMN provider_id DROP NOT NULL")
            migrations.append("ALTER TABLE sim_cards ALTER COLUMN account_label DROP NOT NULL")
            migrations.append("""
                ALTER TABLE drivers
                ALTER COLUMN assignment_vehicles TYPE JSONB
                USING CASE
                    WHEN assignment_vehicles IS NULL OR assignment_vehicles = 'null' THEN NULL
                    ELSE assignment_vehicles::jsonb
                END
            """)
        else:
            migrations.extend([
                "ALTER TABLE scheduled_reports ADD COLUMN user_timezone VARCHAR(50) DEFAULT 'UTC'",
                "ALTER TABLE scheduled_reports ADD COLUMN options JSON DEFAULT '{}'",
                "ALTER TABLE scheduled_reports ADD COLUMN notification_channels JSON DEFAULT '[]'",
                "ALTER TABLE scheduled_reports ADD COLUMN attach_results BOOLEAN DEFAULT TRUE",
                "ALTER TABLE scheduled_reports ADD COLUMN attach_documents BOOLEAN DEFAULT TRUE",
                "ALTER TABLE scheduled_reports ADD COLUMN trigger_type VARCHAR(50) DEFAULT 'time'",
                "ALTER TABLE scheduled_reports ADD COLUMN trigger_options JSON DEFAULT '{}'",
                "ALTER TABLE scheduled_reports ADD COLUMN last_triggered_at DATETIME",
            ])
            migrations.append("ALTER TABLE users ADD COLUMN last_activity DATETIME")
            migrations.append("ALTER TABLE users ADD COLUMN phone_number VARCHAR(50)")
            migrations.append("ALTER TABLE devices ADD COLUMN deleted_at DATETIME")
            migrations.append("ALTER TABLE companies ADD COLUMN deleted_at DATETIME")
            migrations.append("ALTER TABLE users ADD COLUMN deleted_at DATETIME")
            migrations.append("ALTER TABLE drivers ADD COLUMN deleted_at DATETIME")
            migrations.append("ALTER TABLE sim_cards ADD COLUMN deleted_at DATETIME")
            migrations.append("ALTER TABLE geofences ADD COLUMN deleted_at DATETIME")
            migrations.append("ALTER TABLE billing_plans ADD COLUMN deleted_at DATETIME")
            migrations.append("ALTER TABLE push_subscriptions ADD COLUMN endpoint TEXT")

        for stmt in migrations:
            if self._is_postgres:
                import re as _re
                stmt = _re.sub(
                    r"\bADD\s+COLUMN\b(?!\s+IF\s+NOT\s+EXISTS\b)",
                    "ADD COLUMN IF NOT EXISTS",
                    stmt,
                    flags=_re.IGNORECASE,
                )
                if "ALTER TABLE geofences ALTER COLUMN polygon DROP NOT NULL" in stmt:
                    stmt = (
                        "DO $$ BEGIN "
                        "IF EXISTS (SELECT 1 FROM information_schema.columns "
                        "WHERE table_schema = current_schema() AND table_name = 'geofences' AND column_name = 'polygon') THEN "
                        "ALTER TABLE geofences ALTER COLUMN polygon DROP NOT NULL; "
                        "END IF; END $$;"
                    )
                if "CREATE TABLE IF NOT EXISTS" in stmt:
                    stmt = _re.sub(
                        r"\bINTEGER\s+PRIMARY\s+KEY\s+AUTOINCREMENT\b",
                        "INTEGER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY",
                        stmt,
                        flags=_re.IGNORECASE,
                    )
                    stmt = _re.sub(r"\bDATETIME\b", "TIMESTAMP", stmt, flags=_re.IGNORECASE)
                    stmt = _re.sub(r"\bBOOLEAN\s+DEFAULT\s+1\b", "BOOLEAN DEFAULT TRUE", stmt, flags=_re.IGNORECASE)
                    stmt = _re.sub(r"\bBOOLEAN\s+DEFAULT\s+0\b", "BOOLEAN DEFAULT FALSE", stmt, flags=_re.IGNORECASE)
            try:
                async with self.engine.begin() as conn:
                    await conn.execute(text(stmt))
            except Exception:
                pass  # column/change already applied

        # Backfill trips.driver_name and trips.driver_avatar_url for existing trips
        try:
            async with self.engine.begin() as conn:
                await conn.execute(text("""
                    UPDATE trips
                    SET driver_name = (SELECT name FROM drivers WHERE drivers.id = trips.driver_id)
                    WHERE trips.driver_name IS NULL AND trips.driver_id IS NOT NULL
                """))
                await conn.execute(text("""
                    UPDATE trips
                    SET driver_avatar_url = (
                        SELECT CASE
                            WHEN drivers.icon_filename IS NOT NULL THEN '/uploads/avatars/drivers/' || drivers.icon_filename
                            ELSE '/icons/default-driver.svg'
                        END
                        FROM drivers WHERE drivers.id = trips.driver_id
                    )
                    WHERE trips.driver_avatar_url IS NULL AND trips.driver_id IS NOT NULL
                """))
        except Exception:
            pass

        # Migrate SQLite sim_cards table if provider_id/account_label have NOT NULL constraint
        if not self._is_postgres:
            try:
                async with self.engine.begin() as conn:
                    res = await conn.execute(text("PRAGMA table_info(sim_cards)"))
                    cols = {row[1]: row for row in res.fetchall()}
                    if "provider_id" in cols and cols["provider_id"][3] == 1:
                        await conn.execute(text("""
                            CREATE TABLE sim_cards_dg_tmp (
                                id INTEGER PRIMARY KEY AUTOINCREMENT,
                                company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
                                device_id INTEGER UNIQUE REFERENCES devices(id) ON DELETE SET NULL,
                                provider_id VARCHAR(50),
                                account_label VARCHAR(200),
                                credentials JSON DEFAULT '{}',
                                phone_number VARCHAR(50) NOT NULL UNIQUE,
                                iccid VARCHAR(32),
                                plan_name VARCHAR(100),
                                balance FLOAT,
                                remaining_data_mb FLOAT,
                                currency VARCHAR(10) DEFAULT 'EUR',
                                expiry_date VARCHAR(50),
                                created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                            )
                        """))
                        has_rem = "remaining_data_mb" in cols
                        rem_col_select = "remaining_data_mb" if has_rem else "NULL"
                        iccid_col_select = "iccid" if "iccid" in cols else "NULL"
                        await conn.execute(text(f"""
                            INSERT INTO sim_cards_dg_tmp (id, company_id, device_id, provider_id, account_label, credentials, phone_number, iccid, plan_name, balance, remaining_data_mb, currency, expiry_date, created_at)
                            SELECT id, company_id, device_id, provider_id, account_label, credentials, phone_number, {iccid_col_select}, plan_name, balance, {rem_col_select}, currency, expiry_date, created_at FROM sim_cards
                        """))
                        await conn.execute(text("DROP TABLE sim_cards"))
                        await conn.execute(text("ALTER TABLE sim_cards_dg_tmp RENAME TO sim_cards"))
                        await conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_sim_cards_phone_number ON sim_cards (phone_number)"))
            except Exception as e:
                logger.warning("SIM cards table migration warning: %s", e)

        # Grant all permissions to existing users who have never had permissions set.
        # NULL means "pre-permissions-feature" — give them full access so nothing breaks.
        try:
            from core.permissions import ALL_PERMISSIONS
            async with self.engine.begin() as conn:
                await conn.execute(
                    text("UPDATE users SET permissions = :p WHERE permissions IS NULL"),
                    {"p": json.dumps(ALL_PERMISSIONS)},
                )
        except Exception:
            pass

        # The billing UI now uses EUR. Normalize earlier default records so
        # existing plans and draft invoices render with the current currency.
        try:
            async with self.engine.begin() as conn:
                await conn.execute(text("UPDATE billing_plans SET currency = 'EUR' WHERE currency = 'USD'"))
                await conn.execute(text("UPDATE billing_invoices SET currency = 'EUR' WHERE currency = 'USD'"))
                await conn.execute(text("UPDATE billing_invoices SET amount_display_cents = amount_cents WHERE amount_display_cents IS NULL OR amount_display_cents = 0"))
        except Exception:
            pass

        try:
            from core.currency import DEFAULT_CURRENCY_RATES
            async with self.engine.begin() as conn:
                insert_sql = (
                    "INSERT INTO currency_rates (currency, rate, source) "
                    "VALUES (:currency, :rate, :source) ON CONFLICT (currency) DO NOTHING"
                    if self._is_postgres
                    else "INSERT OR IGNORE INTO currency_rates (currency, rate, source) "
                    "VALUES (:currency, :rate, :source)"
                )
                for currency, rate in DEFAULT_CURRENCY_RATES.items():
                    await conn.execute(
                        text(insert_sql),
                        {"currency": currency, "rate": float(rate), "source": "system" if currency == "EUR" else "default"},
                    )
        except Exception:
            pass

        # SQLite does not support ALTER COLUMN, so recreate alert_history to
        # make device_id nullable (needed for admin notifications without a device).
        if self._is_sqlite:
            try:
                async with self.engine.begin() as conn:
                    # Check if device_id is still NOT NULL by attempting a dry-run insert
                    result = await conn.execute(text(
                        "SELECT COUNT(*) FROM pragma_table_info('alert_history') "
                        "WHERE name='device_id' AND \"notnull\"=1"
                    ))
                    if result.scalar():
                        await conn.execute(text("""
                            CREATE TABLE alert_history_new (
                                id INTEGER PRIMARY KEY AUTOINCREMENT,
                                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                                device_id INTEGER REFERENCES devices(id) ON DELETE CASCADE,
                                alert_type VARCHAR(50) NOT NULL,
                                severity VARCHAR(20) DEFAULT 'info',
                                message TEXT NOT NULL,
                                latitude FLOAT,
                                longitude FLOAT,
                                address VARCHAR(500),
                                alert_metadata JSON DEFAULT '{}',
                                is_read BOOLEAN DEFAULT 0,
                                read_at DATETIME,
                                is_acknowledged BOOLEAN DEFAULT 0,
                                created_at DATETIME
                            )
                        """))
                        await conn.execute(text(
                            "INSERT INTO alert_history_new SELECT * FROM alert_history"
                        ))
                        await conn.execute(text("DROP TABLE alert_history"))
                        await conn.execute(text(
                            "ALTER TABLE alert_history_new RENAME TO alert_history"
                        ))
            except Exception:
                pass

        # Clean up orphaned rows from devices that were deleted while
        # SQLite foreign-key enforcement was off (pre-fix databases).
        if self._is_sqlite:
            async with self.engine.begin() as conn:
                for tbl, col in [
                    ("device_states",   "device_id"),
                    ("position_records","device_id"),
                    ("trips",           "device_id"),
                    ("alert_history",   "device_id"),
                    ("command_queue",   "device_id"),
                    ("geofences",       "device_id"),
                    ("location_shares", "device_id"),
                ]:
                    try:
                        await conn.execute(text(
                            f"DELETE FROM {tbl} WHERE {col} IS NOT NULL"
                            f" AND {col} NOT IN (SELECT id FROM devices)"
                        ))
                    except Exception:
                        pass  # table may not exist in older schemas

        logger.info("Database initialised (%s)", self._db_url.split("://")[0])

    @asynccontextmanager
    async def get_session(self) -> AsyncSession:
        async with self.async_session_maker() as session:
            try:
                yield session
                await session.commit()
            except Exception as exc:
                await session.rollback()
                logger.error("Database error: %s", exc, exc_info=True)
                raise

    async def close(self):
        await self.engine.dispose()

    # ── Distance (delegated to Shapely / Haversine) ───────────────

    async def _calculate_distance(
        self,
        session: AsyncSession,  # kept for API compatibility — not used
        lat1: float, lon1: float,
        lat2: float, lon2: float,
    ) -> float:
        return calculate_distance_km(lat1, lon1, lat2, lon2)

    # ── Geofence checks ───────────────────────────────────────────

    async def check_geofence_violations(
        self, device_id: int, latitude: float, longitude: float
    ) -> List[Dict[str, Any]]:
        async with self.get_session() as session:
            result = await session.execute(
                select(Geofence).where(
                    and_(
                        or_(Geofence.device_id == device_id, Geofence.device_id.is_(None)),
                        Geofence.is_active == True,
                        Geofence.deleted_at.is_(None),
                    )
                )
            )
            geofences = result.scalars().all()

        violations = []
        for gf in geofences:
            is_inside = point_in_geometry(latitude, longitude, gf.polygon_wkt, gf.buffer_meters or 50)
            if is_inside and gf.alert_on_enter:
                violations.append({
                    "type": "enter",
                    "geofence_id": gf.id,
                    "geofence_name": gf.name,
                })
            elif not is_inside and gf.alert_on_exit:
                violations.append({
                    "type": "exit",
                    "geofence_id": gf.id,
                    "geofence_name": gf.name,
                })
        return violations

    # ── Geofence CRUD ─────────────────────────────────────────────

    async def create_geofence(self, geofence_data: Dict[str, Any], user_id: int) -> Geofence:
        async with self.get_session() as session:
            geofence = Geofence(
                user_id=user_id,
                device_id=geofence_data.get("device_id"),
                name=geofence_data["name"],
                description=geofence_data.get("description"),
                polygon_wkt=coords_to_wkt(
                    geofence_data["polygon"],
                    geofence_data.get("geometry_type", "polygon"),
                ),
                alert_on_enter=geofence_data.get("alert_on_enter", False),
                alert_on_exit=geofence_data.get("alert_on_exit", False),
                color=geofence_data.get("color", "#3388ff"),
                geometry_type=geofence_data.get("geometry_type", "polygon"),
                buffer_meters=geofence_data.get("buffer_meters", 50),
            )
            session.add(geofence)
            await session.flush()
            return geofence

    async def update_geofence(
        self, geofence_id: int, update_data: dict, user_id: Optional[int] = None
    ) -> Optional[Geofence]:
        async with self.get_session() as session:
            result = await session.execute(
                select(Geofence).where(Geofence.id == geofence_id, Geofence.deleted_at.is_(None))
            )
            gf = result.scalar_one_or_none()
            if not gf:
                return None
            if user_id is not None and gf.user_id != user_id:
                return "forbidden"

            for field in ("name", "description", "color", "alert_on_enter",
                          "alert_on_exit", "geometry_type", "buffer_meters", "user_id"):
                if field in update_data and update_data[field] is not None:
                    setattr(gf, field, update_data[field])

            if update_data.get("polygon"):
                gtype = update_data.get("geometry_type") or gf.geometry_type or "polygon"
                gf.polygon_wkt = coords_to_wkt(update_data["polygon"], gtype)

            await session.flush()
            return gf

    async def get_geofences(
        self, device_id: Optional[int] = None, user_id: Optional[int] = None,
        company_id: Optional[int] = None
    ) -> List[Dict[str, Any]]:
        async with self.get_session() as session:
            query = (
                select(Geofence, User)
                .outerjoin(User, Geofence.user_id == User.id)
                .where(Geofence.is_active == True, Geofence.deleted_at.is_(None))
            )
            if company_id is not None:
                company_user_ids = select(User.id).where(User.company_id == company_id)
                query = query.where(Geofence.user_id.in_(company_user_ids))
            elif user_id is not None:
                query = query.where(Geofence.user_id == user_id)
            if device_id is not None:
                query = query.where(
                    or_(Geofence.device_id == device_id, Geofence.device_id.is_(None))
                )
            result = await session.execute(query)
            rows = result.all()

        return [
            {
                "id":               gf.id,
                "user_id":          gf.user_id,
                "owner_username":   user.username if user else None,
                "owner_avatar_url": user.avatar_url if user else None,
                "device_id":        gf.device_id,
                "name":             gf.name,
                "description":      gf.description,
                "alert_on_enter":   gf.alert_on_enter,
                "alert_on_exit":    gf.alert_on_exit,
                "is_active":        gf.is_active,
                "color":            gf.color,
                "geometry_type":    gf.geometry_type or "polygon",
                "buffer_meters":    gf.buffer_meters or 50,
                "created_at":       gf.created_at,
                "coordinates":      wkt_to_geojson_coords(
                    gf.polygon_wkt, gf.geometry_type or "polygon"
                ),
            }
            for gf, user in rows
        ]

    async def delete_geofence(self, geofence_id: int, user_id: Optional[int] = None):
        async with self.get_session() as session:
            result = await session.execute(
                select(Geofence).where(Geofence.id == geofence_id, Geofence.deleted_at.is_(None))
            )
            gf = result.scalar_one_or_none()
            if not gf:
                return False
            if user_id is not None and gf.user_id != user_id:
                return "forbidden"
            await session.execute(delete(Geofence).where(Geofence.id == geofence_id))
            return True

    # ── User CRUD ─────────────────────────────────────────────────

    async def create_user(self, user_data: UserCreate) -> User:
        async with self.get_session() as session:
            pw_hash = bcrypt.hashpw(
                user_data.password.encode(), bcrypt.gensalt()
            ).decode()
            is_driver = (
                user_data.is_driver
                if user_data.is_driver is not None
                else (not user_data.is_admin and not user_data.is_company_admin)
            )
            user = User(
                username=user_data.username,
                email=user_data.email,
                phone_number=user_data.phone_number.strip() if (user_data.phone_number and user_data.phone_number.strip()) else None,
                password_hash=pw_hash,
                is_admin=user_data.is_admin,
                company_id=user_data.company_id,
                is_company_admin=user_data.is_company_admin,
                is_driver=is_driver,
                notification_channels=user_data.notification_channels,
                language=user_data.language or "en",
                units=user_data.units or "metric",
                currency=(user_data.currency or "EUR").upper(),
                theme=user_data.theme or "dark",
                permissions=user_data.permissions if user_data.permissions is not None else [],
            )
            session.add(user)
            await session.flush()
            await session.refresh(user)
            if user.is_driver:
                shadow = Driver(
                    company_id=user.company_id,
                    name=user.username,
                    user_id=user.id,
                )
                session.add(shadow)
                await session.flush()
            return user

    async def authenticate_user(self, username: str, password: str) -> Optional[User]:
        identifier = (username or "").strip()
        identifier_lower = identifier.lower()
        async with self.get_session() as session:
            result = await session.execute(
                select(User).where(
                    User.deleted_at.is_(None),
                    or_(
                        func.lower(User.username) == identifier_lower,
                        func.lower(User.email) == identifier_lower,
                    ),
                )
            )
            user = result.scalar_one_or_none()
            if not user:
                return None
            if bcrypt.checkpw(password.encode(), user.password_hash.encode()):
                return user
        return None

    async def touch_user_activity(self, user_id: int, interval_minutes: int = 15) -> None:
        cutoff = datetime.utcnow() - timedelta(minutes=interval_minutes)
        async with self.get_session() as session:
            await session.execute(
                update(User)
                .where(
                    User.id == user_id,
                    or_(User.last_activity.is_(None), User.last_activity < cutoff),
                )
                .values(last_activity=datetime.utcnow())
            )

    async def update_user(self, user_id: int, user_data: UserUpdate) -> Optional[User]:
        async with self.get_session() as session:
            result = await session.execute(select(User).where(User.id == user_id, User.deleted_at.is_(None)))
            user = result.scalar_one_or_none()
            if not user:
                return None
            if user_data.email:
                user.email = user_data.email
            if user_data.phone_number is not None:
                user.phone_number = user_data.phone_number.strip() if user_data.phone_number.strip() else None
            if user_data.password:
                user.password_hash = bcrypt.hashpw(
                    user_data.password.encode(), bcrypt.gensalt()
                ).decode()
            if user_data.notification_channels is not None:
                user.notification_channels = user_data.notification_channels
            if user_data.language:
                user.language = user_data.language
            if user_data.units is not None:
                user.units = user_data.units
            if user_data.currency is not None:
                user.currency = user_data.currency.upper()
            if user_data.theme is not None:
                user.theme = user_data.theme
            if user_data.sidebar_compact is not None:
                user.sidebar_compact = user_data.sidebar_compact
            if user_data.time_format is not None:
                user.time_format = user_data.time_format
            if user_data.date_format is not None:
                user.date_format = user_data.date_format
            user_timezone = getattr(user_data, "timezone", None)
            if user_timezone is not None:
                user.timezone = user_timezone or "UTC"
            if user_data.webhook_urls is not None:
                user.webhook_urls = user_data.webhook_urls
            if user_data.is_admin is not None:
                user.is_admin = user_data.is_admin
            if user_data.is_company_admin is not None:
                user.is_company_admin = user_data.is_company_admin
            if "company_id" in user_data.model_fields_set:
                user.company_id = user_data.company_id
            elif user_data.company_id is not None:
                user.company_id = user_data.company_id
            if user_data.permissions is not None:
                user.permissions = user_data.permissions
            if user_data.is_driver is not None:
                user.is_driver = user_data.is_driver

            # Keep any linked driver in sync with the user's driver status, company and username
            if not user.is_driver:
                linked_driver = (await session.execute(
                    select(Driver).where(Driver.user_id == user_id)
                )).scalar_one_or_none()
                if linked_driver:
                    await session.execute(
                        update(Trip)
                        .where(Trip.driver_id == linked_driver.id)
                        .values(
                            _driver_name=linked_driver.name,
                            _driver_avatar_url=linked_driver.avatar_url,
                        )
                    )
                    await session.delete(linked_driver)
            else:
                existing_driver = (await session.execute(
                    select(Driver).where(Driver.user_id == user_id)
                )).scalar_one_or_none()
                if existing_driver:
                    existing_driver.company_id = user.company_id
                    existing_driver.name = user.username
                else:
                    new_driver = Driver(
                        company_id=user.company_id,
                        name=user.username,
                        user_id=user.id,
                    )
                    session.add(new_driver)

            await session.flush()
            await session.refresh(user)
            return user

    async def get_user(self, user_id: int) -> Optional[User]:
        async with self.get_session() as session:
            result = await session.execute(select(User).where(User.id == user_id, User.deleted_at.is_(None)))
            return result.scalar_one_or_none()

    async def get_users_by_ids(self, user_ids: List[int]) -> List[User]:
        ids = [int(uid) for uid in user_ids if uid is not None]
        if not ids:
            return []
        async with self.get_session() as session:
            result = await session.execute(select(User).where(User.id.in_(ids), User.deleted_at.is_(None)))
            return result.scalars().all()

    async def get_users_with_device_access(self, device: Device) -> List[User]:
        """Return all unique users with access to a device (assigned, superadmins, and company admins)."""
        users_by_id: Dict[int, User] = {
            u.id: u for u in (device.users or []) if u.id is not None and u.deleted_at is None
        }
        conditions = [User.is_admin == True]
        if device.company_id is not None:
            conditions.append(
                (User.is_company_admin == True) & (User.company_id == device.company_id)
            )
        async with self.get_session() as session:
            result = await session.execute(select(User).where(User.deleted_at.is_(None), or_(*conditions)))
            for user in result.scalars().all():
                users_by_id.setdefault(user.id, user)
        return list(users_by_id.values())

    async def get_notification_channels_by_names(
        self, names: List[str], company_id: Optional[int] = None
    ) -> List[Dict[str, str]]:
        """Look up notification channels by ID or name across superadmins and company users."""
        if not names:
            return []
        key_set = set(names)
        found_channels: List[Dict[str, str]] = []
        found_keys: set[str] = set()

        async with self.get_session() as session:
            conditions = [User.is_admin == True]
            if company_id is not None:
                conditions.append(User.company_id == company_id)
            stmt = select(User).where(User.deleted_at.is_(None), or_(*conditions))
            result = await session.execute(stmt)
            users = result.scalars().all()

            for user in users:
                channels = user.notification_channels or []
                for ch in channels:
                    if isinstance(ch, dict) and ch.get("url"):
                        ch_id = ch.get("id")
                        ch_name = ch.get("name")
                        matched_key = None
                        if ch_id and ch_id in key_set:
                            matched_key = ch_id
                        elif ch_name and ch_name in key_set:
                            matched_key = ch_name

                        if matched_key and matched_key not in found_keys:
                            found_channels.append(ch)
                            found_keys.add(matched_key)

        return found_channels

    async def get_user_by_username(self, username: str) -> Optional[User]:
        async with self.get_session() as session:
            result = await session.execute(
                select(User).where(User.username == username, User.deleted_at.is_(None))
            )
            return result.scalar_one_or_none()

    async def get_user_by_email(self, email: str) -> Optional[User]:
        identifier = (email or "").strip().lower()
        if not identifier:
            return None
        async with self.get_session() as session:
            result = await session.execute(
                select(User).where(func.lower(User.email) == identifier, User.deleted_at.is_(None))
            )
            return result.scalar_one_or_none()

    # ── Company CRUD ─────────────────────────────────────────────

    async def create_company(self, data: CompanyCreate) -> Company:
        async with self.get_session() as session:
            company = Company(
                name=data.name,
                app_name=(data.app_name or None),
                login_slug=(data.login_slug or None),
                billing_plan_id=data.billing_plan_id,
            )
            session.add(company)
            await session.flush()
            await session.refresh(company)
            return company

    async def get_company(self, company_id: int) -> Optional[Company]:
        async with self.get_session() as session:
            result = await session.execute(select(Company).where(Company.id == company_id, Company.deleted_at.is_(None)))
            return result.scalar_one_or_none()

    async def get_all_companies(self) -> List[Company]:
        async with self.get_session() as session:
            result = await session.execute(select(Company).where(Company.deleted_at.is_(None)))
            return result.scalars().all()

    async def update_company(self, company_id: int, data: CompanyUpdate) -> Optional[Company]:
        async with self.get_session() as session:
            result = await session.execute(select(Company).where(Company.id == company_id, Company.deleted_at.is_(None)))
            company = result.scalar_one_or_none()
            if not company:
                return None
            if data.name is not None:
                company.name = data.name
            if "app_name" in data.model_fields_set:
                next_app_name = data.app_name or None
                if company.app_name != next_app_name:
                    company.app_name = next_app_name
                    company.branding_version = (company.branding_version or 1) + 1
            if "login_slug" in data.model_fields_set:
                company.login_slug = data.login_slug or None
            if "billing_plan_id" in data.model_fields_set:
                company.billing_plan_id = data.billing_plan_id
            await session.flush()
            await session.refresh(company)
            return company

    async def delete_company(self, company_id: int) -> bool:
        async with self.get_session() as session:
            result = await session.execute(delete(Company).where(Company.id == company_id))
            return result.rowcount > 0

    # ── Device CRUD ───────────────────────────────────────────────

    async def create_device(self, device_data: DeviceCreate) -> Device:
        async with self.get_session() as session:
            device = Device(
                imei=device_data.imei,
                name=device_data.name,
                protocol=device_data.protocol,
                vehicle_type=device_data.vehicle_type,
                fuel_type=device_data.fuel_type or "fuel",
                license_plate=device_data.license_plate,
                custom_attributes=device_data.custom_attributes or {},
                config=device_data.config.model_dump(),
                company_id=device_data.company_id,
                is_active=device_data.is_active,
            )
            session.add(device)
            await session.flush()
            await session.refresh(device)
            # Use get-or-create to avoid UNIQUE constraint crash on retry
            await self._get_or_create_state(session, device.id)
            await session.flush()
            result = await session.execute(
                select(Device)
                .where(Device.id == device.id)
                .options(
                    selectinload(Device.state).selectinload(DeviceState.current_driver),
                    selectinload(Device.users),
                    selectinload(Device.sim_card),
                    selectinload(Device.company),
                )
            )
            return result.scalar_one()

    async def get_device_by_imei(self, imei: str) -> Optional[Device]:
        if not imei or not isinstance(imei, str) or '\x00' in imei:
            return None
        async with self.get_session() as session:
            result = await session.execute(
                select(Device)
                .where(Device.imei == imei, Device.deleted_at.is_(None))
                .options(
                    selectinload(Device.state).selectinload(DeviceState.current_driver),
                    selectinload(Device.users),
                    selectinload(Device.sim_card),
                    selectinload(Device.company),
                )
            )
            return result.scalar_one_or_none()

    async def get_device_by_id(self, device_id: int) -> Optional[Device]:
        async with self.get_session() as session:
            result = await session.execute(
                select(Device)
                .where(Device.id == device_id, Device.deleted_at.is_(None))
                .options(
                    selectinload(Device.state).selectinload(DeviceState.current_driver),
                    selectinload(Device.users),
                    selectinload(Device.sim_card),
                    selectinload(Device.company),
                )
            )
            return result.scalar_one_or_none()

    async def get_user_devices(
        self, user_id: int, is_active: Optional[bool] = None
    ) -> List[Device]:
        async with self.get_session() as session:
            q = (
                select(Device)
                .join(Device.users)
                .where(User.id == user_id, Device.deleted_at.is_(None))
                .options(
                    selectinload(Device.state).selectinload(DeviceState.current_driver),
                    selectinload(Device.sim_card),
                    selectinload(Device.company),
                )
            )
            if is_active is not None:
                q = q.where(Device.is_active == is_active)
            result = await session.execute(q)
            return result.scalars().all()

    async def get_websocket_devices_for_user(self, user_id: int) -> List[Device]:
        async with self.get_session() as session:
            user = await session.get(User, user_id)
            if not user:
                return []
            q = select(Device).where(Device.deleted_at.is_(None)).options(
                selectinload(Device.state).selectinload(DeviceState.current_driver),
                selectinload(Device.sim_card),
                selectinload(Device.company),
            )
            if user.is_admin:
                result = await session.execute(q)
                return result.scalars().all()
            if user.is_company_admin and user.company_id is not None:
                result = await session.execute(q.where(Device.company_id == user.company_id))
                return result.scalars().all()
            result = await session.execute(
                q.join(Device.users).where(User.id == user_id)
            )
            return result.scalars().all()

    async def update_device(
        self, device_id: int, device_data: DeviceCreate
    ) -> Optional[Device]:
        async with self.get_session() as session:
            result = await session.execute(
                select(Device)
                .where(Device.id == device_id, Device.deleted_at.is_(None))
                .options(
                    selectinload(Device.state).selectinload(DeviceState.current_driver),
                    selectinload(Device.users),
                    selectinload(Device.sim_card),
                    selectinload(Device.company),
                )
            )
            device = result.scalar_one_or_none()
            if not device:
                return None
            device.name              = device_data.name
            device.imei              = device_data.imei
            device.protocol          = device_data.protocol
            device.vehicle_type      = device_data.vehicle_type
            device.fuel_type         = device_data.fuel_type or "fuel"
            device.license_plate     = device_data.license_plate
            device.custom_attributes = device_data.custom_attributes or {}
            device.config            = device_data.config.model_dump()
            device.company_id        = device_data.company_id
            device.is_active         = device_data.is_active
            await session.flush()
            return device

    async def delete_device(self, device_id: int) -> bool:
        async with self.get_session() as session:
            result = await session.execute(
                delete(Device).where(Device.id == device_id)
            )
            return result.rowcount > 0

    async def add_device_to_user(
        self, user_id: int, device_id: int, access_level: str = "admin"
    ):
        async with self.get_session() as session:
            existing = await session.execute(
                select(user_device_association).where(
                    user_device_association.c.user_id == user_id,
                    user_device_association.c.device_id == device_id,
                )
            )
            if existing.first() is None:
                await session.execute(
                    user_device_association.insert().values(
                        user_id=user_id, device_id=device_id, access_level=access_level
                    )
                )

    # ── Position processing ───────────────────────────────────────

    async def process_position(self, position: NormalizedPosition) -> bool:
        if not position or not position.imei or not isinstance(position.imei, str) or '\x00' in position.imei:
            return False
        device_time = position.device_time
        if device_time.tzinfo is not None:
            device_time = device_time.astimezone(timezone.utc).replace(tzinfo=None)

        async with self.get_session() as session:
            device = await self._get_device_by_imei_internal(session, position.imei)
            if not device:
                logger.warning("Unknown device: %s", position.imei)
                return False
            if not device.is_active:
                logger.debug("Device %s is disabled, ignoring position update", position.imei)
                return False

            if position.protocol and device.protocol:
                if not self._is_protocol_compatible(device.protocol, position.protocol):
                    self._log_protocol_mismatch_warning(device, position)
                    return False

            state = await self._get_or_create_state(session, device.id)
            gps_valid = bool(getattr(position, "gps_valid", True))
            prev_last_gps_time = (state.sensors or {}).get("last_gps_time")
            pos_lat = position.latitude
            pos_lon = position.longitude
            lbs_loc = None

            if not gps_valid:
                from core.config import get_settings
                from core.lbs import resolve_cell_location

                lbs_settings = get_settings()
                if getattr(lbs_settings, "lbs_enabled", False):
                    delay_s = max(0, int(getattr(lbs_settings, "lbs_no_gps_delay_seconds", 300) or 0))
                    no_gps_long_enough = state.last_latitude is None or state.last_longitude is None
                    if not no_gps_long_enough and prev_last_gps_time:
                        try:
                            last_gps_dt = datetime.fromisoformat(str(prev_last_gps_time).rstrip("Z"))
                            no_gps_long_enough = (device_time - last_gps_dt).total_seconds() >= delay_s
                        except Exception:
                            no_gps_long_enough = True
                    if no_gps_long_enough:
                        lbs_loc = await resolve_cell_location(position.sensors, lbs_settings)
                        if lbs_loc:
                            pos_lat = lbs_loc["latitude"]
                            pos_lon = lbs_loc["longitude"]
                            merged_sensors = dict(position.sensors or {})
                            merged_sensors["position_source"] = "lbs"
                            if "accuracy" in lbs_loc:
                                merged_sensors["accuracy"] = lbs_loc["accuracy"]
                            position.sensors = merged_sensors

            distance_km = 0.0
            if gps_valid and state.last_latitude is not None and state.last_longitude is not None:
                raw_dist = calculate_distance_km(
                    state.last_latitude, state.last_longitude,
                    position.latitude, position.longitude,
                )
                # Stationary GPS jitter filter:
                # If speed is near zero (< 1.0 km/h) or ignition is off, and displacement is < 15 meters (0.015 km),
                # ignore the displacement to prevent odometer drift while parked.
                is_stationary = (
                    (position.speed is not None and position.speed < 1.0)
                    or (position.ignition is False)
                    or (state.ignition_on is False)
                )
                if is_stationary and raw_dist < 0.015:
                    distance_km = 0.0
                elif raw_dist > 50.0:
                    distance_km = 0.0
                else:
                    distance_km = raw_dist

            await self._handle_trip_logic(session, device, state, position, device_time)

            if gps_valid:
                state.total_odometer += distance_km
                if state.active_trip_id:
                    state.trip_odometer += distance_km
                    trip = await session.get(Trip, state.active_trip_id)
                    if trip:
                        if position.speed and position.speed > trip.max_speed:
                            trip.max_speed = position.speed

                state.last_latitude  = position.latitude
                state.last_longitude = position.longitude
                state.last_altitude  = position.altitude
                state.last_speed     = position.speed
                state.last_course    = position.course
                state.is_moving      = (position.speed or 0) > 1.0
            elif lbs_loc:
                state.last_latitude  = pos_lat
                state.last_longitude = pos_lon

            state.last_update    = datetime.utcnow()
            if position.ignition is not None:
                state.ignition_on = position.ignition
            state.is_online  = True

            if position.sensors:
                state.sensors = position.sensors
            if position.satellites is not None:
                state.sensors = {**(state.sensors or {}), "last_known_satellites": position.satellites}
            if gps_valid:
                state.sensors = {**(state.sensors or {}), "last_gps_time": device_time.isoformat()}
            elif prev_last_gps_time and "last_gps_time" not in (state.sensors or {}):
                state.sensors = {**(state.sensors or {}), "last_gps_time": prev_last_gps_time}

            await evaluate_auto_assign(session, device, state, position, device_time)

            if state.active_trip_id:
                trip = await session.get(Trip, state.active_trip_id)
                if trip and state.current_driver_id and trip.driver_id != state.current_driver_id:
                    trip.driver_id = state.current_driver_id
                    d_name = state.current_driver_name
                    d_avatar = state.current_driver_avatar_url
                    if not d_name:
                        driver_obj = await session.get(Driver, state.current_driver_id)
                        if driver_obj:
                            d_name = driver_obj.name
                            d_avatar = driver_obj.avatar_url
                    trip.driver_name = d_name
                    trip.driver_avatar_url = d_avatar

            rec = PositionRecord(
                device_id=device.id,
                latitude=pos_lat,
                longitude=pos_lon,
                gps_valid=gps_valid,
                altitude=position.altitude,
                speed=position.speed,
                course=position.course,
                satellites=position.satellites,
                ignition=position.ignition,
                sensors=position.sensors,
                device_time=device_time,
                server_time=(
                    position.server_time.replace(tzinfo=None)
                    if position.server_time else datetime.utcnow()
                ),
                driver_id=state.current_driver_id,
            )
            session.add(rec)
            await session.flush()
            return True

    @staticmethod
    def _is_protocol_compatible(configured: str, incoming: str) -> bool:
        cfg = (configured or "").strip().lower()
        inc = (incoming or "").strip().lower()
        if cfg == inc:
            return True
        flespi_aliases = {"flespi", "flespi_cloud"}
        if cfg in flespi_aliases and inc in flespi_aliases:
            return True
        return False

    def _log_protocol_mismatch_warning(self, device: Device, position: NormalizedPosition) -> None:
        now = time.monotonic()
        key = (device.id, (position.protocol or "").lower())
        last_warn = self._proto_mismatch_warn_times.get(key, 0.0)
        if now - last_warn >= 30.0:
            self._proto_mismatch_warn_times[key] = now
            logger.warning(
                "Ignored position for device '%s' (IMEI: %s): incoming protocol '%s' "
                "does not match configured protocol '%s'",
                device.name, position.imei, position.protocol, device.protocol,
            )

    async def _get_device_by_imei_internal(
        self, session: AsyncSession, imei: str
    ) -> Optional[Device]:
        if not imei or not isinstance(imei, str) or '\x00' in imei:
            return None
        result = await session.execute(select(Device).where(Device.imei == imei, Device.deleted_at.is_(None)))
        return result.scalar_one_or_none()

    async def _get_or_create_state(
        self, session: AsyncSession, device_id: int
    ) -> DeviceState:
        result = await session.execute(
            select(DeviceState).where(DeviceState.device_id == device_id)
        )
        state = result.scalar_one_or_none()
        if not state:
            state = DeviceState(device_id=device_id)
            session.add(state)
            await session.flush()
        return state

    async def _handle_trip_logic(
        self,
        session: AsyncSession,
        device: Device,
        state: DeviceState,
        position: NormalizedPosition,
        device_time: datetime,
    ):
        if position.ignition is None:
            return

        merge_gap_seconds = (device.config.get('trip_merge_gap_minutes') or 0) * 60

        if position.ignition and not state.active_trip_id:
            if state.last_ignition_off:
                off = state.last_ignition_off
                if off.tzinfo and not device_time.tzinfo:
                    off = off.replace(tzinfo=None)
                gap = (device_time - off).total_seconds()
                if 0 < gap < 30:
                    return
                # Merge into the previous trip if within the configured gap
                if merge_gap_seconds > 0 and 0 < gap <= merge_gap_seconds and state.last_trip_id:
                    prev_trip = await session.get(Trip, state.last_trip_id)
                    if prev_trip:
                        prev_trip.end_time = None
                        prev_trip.end_latitude = None
                        prev_trip.end_longitude = None
                        prev_trip.end_address = None
                        prev_trip.duration_minutes = 0
                        prev_trip.avg_speed = 0.0
                        state.active_trip_id  = prev_trip.id
                        state.last_ignition_on = device_time
                        state.trip_odometer   = prev_trip.distance_km
                        return
            gps_valid = bool(getattr(position, "gps_valid", True))
            trip_lat = position.latitude if gps_valid else state.last_latitude
            trip_lon = position.longitude if gps_valid else state.last_longitude
            start_addr = None
            try:
                from core.config import get_settings
                if get_settings().geocoding_enabled and trip_lat is not None and trip_lon is not None:
                    from services.geocoding import get_geocoding_service
                    geo_svc = get_geocoding_service()
                    start_addr = await geo_svc.reverse_geocode(trip_lat, trip_lon)
            except Exception as _geo_err:
                logger.warning("Trip start geocode skip: %s", _geo_err)

            driver_name = state.current_driver_name
            driver_avatar = state.current_driver_avatar_url
            if not driver_name and state.current_driver_id:
                driver_obj = await session.get(Driver, state.current_driver_id)
                if driver_obj:
                    driver_name = driver_obj.name
                    driver_avatar = driver_obj.avatar_url
            trip = Trip(
                device_id=device.id,
                start_time=device_time,
                start_latitude=trip_lat,
                start_longitude=trip_lon,
                start_address=start_addr,
                distance_km=0.0,
                driver_id=state.current_driver_id,
                driver_name=driver_name,
                driver_avatar_url=driver_avatar,
            )
            session.add(trip)
            await session.flush()
            state.active_trip_id   = trip.id
            state.last_ignition_on = device_time
            state.trip_odometer    = 0.0

        elif not position.ignition and state.active_trip_id:
            trip = await session.get(Trip, state.active_trip_id, options=[selectinload(Trip.driver)])
            if trip:
                gps_valid = bool(getattr(position, "gps_valid", True))
                trip_lat = position.latitude if gps_valid else state.last_latitude
                trip_lon = position.longitude if gps_valid else state.last_longitude
                trip.end_time        = device_time
                trip.end_latitude    = trip_lat
                trip.end_longitude   = trip_lon
                try:
                    from core.config import get_settings
                    if get_settings().geocoding_enabled and trip_lat is not None and trip_lon is not None:
                        from services.geocoding import get_geocoding_service
                        geo_svc = get_geocoding_service()
                        trip.end_address = await geo_svc.reverse_geocode(trip_lat, trip_lon)
                except Exception as _geo_err:
                    logger.warning("Trip end geocode skip: %s", _geo_err)

                trip.distance_km     = state.trip_odometer
                start = trip.start_time
                if start.tzinfo and not device_time.tzinfo:
                    start = start.replace(tzinfo=None)
                total_seconds = int((device_time - start).total_seconds())
                mins = int(total_seconds / 60)
                trip.duration_minutes = mins
                if mins > 0:
                    trip.avg_speed = (trip.distance_km / mins) * 60

                # Calculate Eco-Driving score and harsh telemetry events
                try:
                    from core.eco_driving import calculate_trip_eco_score_async
                    pos_q = select(PositionRecord).where(
                        PositionRecord.device_id == trip.device_id,
                        PositionRecord.device_time >= trip.start_time,
                        PositionRecord.device_time <= device_time,
                    ).order_by(PositionRecord.device_time.asc())
                    pos_res = await session.execute(pos_q)
                    trip_positions = pos_res.scalars().all()
                    speed_limit = float(device.config.get("speed_limit") or 120.0)
                    eco_res = await calculate_trip_eco_score_async(
                        trip_positions,
                        distance_km=trip.distance_km,
                        duration_minutes=trip.duration_minutes,
                        speed_limit_kmh=speed_limit,
                    )
                    trip.eco_score = eco_res["eco_score"]
                    trip.harsh_accel_count = eco_res["harsh_accel_count"]
                    trip.harsh_brake_count = eco_res["harsh_brake_count"]
                    trip.harsh_corner_count = eco_res["harsh_corner_count"]
                    trip.speeding_duration_minutes = eco_res["speeding_duration_minutes"]
                    trip.idling_duration_minutes = eco_res["idling_duration_minutes"]
                except Exception as _eco_err:
                    logger.warning("Trip eco score calculation error: %s", _eco_err)

                if not trip.driver_name and state.current_driver_name:
                    trip.driver_name = state.current_driver_name
                    trip.driver_avatar_url = state.current_driver_avatar_url
                elif not trip.driver_name and trip.driver_id:
                    driver = await session.get(Driver, trip.driver_id)
                    if driver:
                        trip.driver_name = driver.name
                        trip.driver_avatar_url = driver.avatar_url
                elif not trip.driver_name and "driver" in trip.__dict__ and trip.driver:
                    trip.driver_name = trip.driver.name
                    trip.driver_avatar_url = trip.driver.avatar_url

                from core.config import get_settings
                st = get_settings()
                if trip.distance_km < st.trip_min_distance_km or total_seconds < st.trip_min_duration_seconds:
                    await session.delete(trip)
            handle_ignition_off(state)
            state.last_trip_id     = state.active_trip_id
            state.active_trip_id   = None
            state.last_ignition_off = device_time
            handle_trip_end(state)
            if device.config.get('auto_clear_driver'):
                state.current_driver_id = None

    # ── Position history ──────────────────────────────────────────

    async def get_position_history(
        self,
        device_id: int | List[int],
        start_time: datetime,
        end_time: datetime,
        max_points: int = 1000,
        offset: int = 0,
        order: str = "asc",
    ) -> List[PositionRecord]:
        if start_time.tzinfo:
            start_time = start_time.astimezone(timezone.utc).replace(tzinfo=None)
        if end_time.tzinfo:
            end_time = end_time.astimezone(timezone.utc).replace(tzinfo=None)

        sort_col = (
            PositionRecord.device_time.desc()
            if order == "desc"
            else PositionRecord.device_time.asc()
        )
        device_filter = (
            PositionRecord.device_id.in_(list(device_id))
            if isinstance(device_id, (list, tuple, set))
            else (PositionRecord.device_id == device_id)
        )
        async with self.get_session() as session:
            result = await session.execute(
                select(PositionRecord)
                .where(
                    and_(
                        device_filter,
                        PositionRecord.device_time >= start_time,
                        PositionRecord.device_time <= end_time,
                    )
                )
                .order_by(sort_col)
                .offset(offset)
                .limit(max_points + 1)
            )
            return result.scalars().all()

    async def get_recent_positions(
        self, device_id: int, seconds: int = 15, max_points: int = 20
    ) -> List[PositionRecord]:
        cutoff = datetime.utcnow() - timedelta(seconds=seconds)
        try:
            async with self.get_session() as session:
                result = await session.execute(
                    select(PositionRecord)
                    .where(
                        and_(
                            PositionRecord.device_id == device_id,
                            PositionRecord.device_time >= cutoff,
                        )
                    )
                    .order_by(PositionRecord.device_time.asc())
                    .limit(max_points)
                )
                return result.scalars().all()
        except Exception as exc:
            logger.debug("get_recent_positions error: %s", exc)
            return []

    # ── Trips ─────────────────────────────────────────────────────

    async def get_device_trips(
        self, device_id: int, start_date: datetime, end_date: datetime
    ) -> List[Trip]:
        if start_date.tzinfo:
            start_date = start_date.astimezone(timezone.utc).replace(tzinfo=None)
        if end_date.tzinfo:
            end_date = end_date.astimezone(timezone.utc).replace(tzinfo=None)
        async with self.get_session() as session:
            result = await session.execute(
                select(Trip)
                .options(selectinload(Trip.driver))
                .where(
                    and_(
                        Trip.device_id == device_id,
                        Trip.start_time >= start_date,
                        Trip.start_time <= end_date,
                    )
                )
                .order_by(Trip.start_time.desc())
            )
            return result.scalars().all()

    # ── Alerts ────────────────────────────────────────────────────

    async def create_alert(self, alert_data: AlertCreate) -> AlertHistory:
        async with self.get_session() as session:
            alert = AlertHistory(
                user_id=alert_data.user_id,
                device_id=alert_data.device_id,
                alert_type=alert_data.alert_type,
                severity=alert_data.severity,
                message=alert_data.message,
                latitude=alert_data.latitude,
                longitude=alert_data.longitude,
                address=alert_data.address,
                alert_metadata=alert_data.alert_metadata,
            )
            session.add(alert)
            await session.flush()
            return alert

    async def update_alert_channel_status(self, alert_id: int, channel_statuses: List[Dict[str, Any]]) -> None:
        """Update channel_status in alert_metadata for an AlertHistory record."""
        async with self.get_session() as session:
            stmt = select(AlertHistory).where(AlertHistory.id == alert_id)
            result = await session.execute(stmt)
            alert = result.scalar_one_or_none()
            if alert:
                meta = dict(alert.alert_metadata or {})
                meta["channel_status"] = channel_statuses
                alert.alert_metadata = meta
                await session.flush()

    async def get_user_alerts(
        self,
        user_id: int,
        unread_only: bool = False,
        read_only: bool = False,
        device_id: Optional[int] = None,
        limit: int = 50,
        offset: int = 0,
        user_ids: Optional[List[int]] = None,
        include_all_users: bool = False,
    ) -> List[AlertHistory]:
        async with self.get_session() as session:
            query = select(AlertHistory, User.username).join(
                User, AlertHistory.user_id == User.id, isouter=True
            )
            if not include_all_users:
                if user_ids is not None:
                    if not user_ids:
                        return []
                    query = query.where(AlertHistory.user_id.in_(user_ids))
                else:
                    query = query.where(AlertHistory.user_id == user_id)
            if unread_only:
                query = query.where(AlertHistory.is_read == False)
            elif read_only:
                query = query.where(AlertHistory.is_read == True)
            if device_id:
                query = query.where(AlertHistory.device_id == device_id)
            query = query.order_by(AlertHistory.created_at.desc()).limit(limit).offset(offset)
            result = await session.execute(query)
            alerts = []
            for alert, uname in result.all():
                setattr(alert, "username", uname)
                alerts.append(alert)
            return alerts

    async def get_alerts_report(
        self,
        user_ids: List[int],
        device_ids: List[int],
        start_date: Optional[datetime],
        end_date: Optional[datetime],
        alert_type: Optional[str],
        limit: int,
        offset: int,
    ) -> List[dict]:
        async with self.get_session() as session:
            query = (
                select(AlertHistory, User.username, Device.name)
                .join(User, AlertHistory.user_id == User.id, isouter=True)
                .join(Device, AlertHistory.device_id == Device.id, isouter=True)
            )
            if user_ids:
                query = query.where(AlertHistory.user_id.in_(user_ids))
            if device_ids:
                query = query.where(AlertHistory.device_id.in_(device_ids))
            if start_date:
                query = query.where(AlertHistory.created_at >= start_date)
            if end_date:
                query = query.where(AlertHistory.created_at <= end_date)
            if alert_type:
                if "," in alert_type:
                    types = [t.strip() for t in alert_type.split(",") if t.strip()]
                    if types:
                        query = query.where(AlertHistory.alert_type.in_(types))
                else:
                    query = query.where(AlertHistory.alert_type == alert_type)
            query = query.order_by(AlertHistory.created_at.desc()).limit(limit).offset(offset)
            result = await session.execute(query)
            return [
                {
                    "id":          a.id,
                    "user_id":     a.user_id,
                    "username":    username,
                    "device_id":   a.device_id,
                    "device_name": device_name,
                    "alert_type":  a.alert_type,
                    "severity":    a.severity,
                    "message":     a.message,
                    "is_read":     a.is_read,
                    "created_at":  a.created_at.isoformat() if a.created_at else None,
                    "alert_metadata": a.alert_metadata or {},
                    "channel_status": (a.alert_metadata or {}).get("channel_status", []),
                }
                for a, username, device_name in result.all()
            ]

    async def mark_alert_read(self, alert_id: int) -> bool:
        async with self.get_session() as session:
            result = await session.execute(
                update(AlertHistory)
                .where(AlertHistory.id == alert_id)
                .values(is_read=True, read_at=datetime.utcnow())
            )
            return result.rowcount > 0

    async def mark_all_alerts_read(
        self,
        user_id: int,
        user_ids: Optional[List[int]] = None,
        include_all_users: bool = False,
    ) -> int:
        async with self.get_session() as session:
            stmt = update(AlertHistory).where(AlertHistory.is_read == False)
            if not include_all_users:
                if user_ids is not None:
                    if not user_ids:
                        return 0
                    stmt = stmt.where(AlertHistory.user_id.in_(user_ids))
                else:
                    stmt = stmt.where(AlertHistory.user_id == user_id)
            result = await session.execute(
                stmt.values(is_read=True, read_at=datetime.utcnow())
            )
            return result.rowcount

    async def delete_alert(self, alert_id: int) -> bool:
        async with self.get_session() as session:
            result = await session.execute(
                delete(AlertHistory).where(AlertHistory.id == alert_id)
            )
            return result.rowcount > 0

    async def update_device_alert_state(
        self, device_id: int, alert_states: Dict[str, Any]
    ):
        async with self.get_session() as session:
            await session.execute(
                update(DeviceState)
                .where(DeviceState.device_id == device_id)
                .values(alert_states=alert_states)
            )

    # ── Commands ──────────────────────────────────────────────────

    async def create_command(self, command_data: CommandCreate) -> CommandQueue:
        async with self.get_session() as session:
            cmd = CommandQueue(
                device_id=command_data.device_id,
                direction="sent",
                command_type=command_data.command_type,
                payload=command_data.payload,
                transport=(getattr(command_data, "transport", None) or "gprs").strip().lower(),
                max_retries=command_data.max_retries,
            )
            session.add(cmd)
            await session.flush()
            return cmd

    async def get_pending_commands(self, device_id: int) -> List[CommandQueue]:
        async with self.get_session() as session:
            result = await session.execute(
                select(CommandQueue)
                .where(
                    and_(
                        CommandQueue.device_id == device_id,
                        CommandQueue.status == "pending",
                    )
                )
                .order_by(CommandQueue.created_at)
            )
            return result.scalars().all()

    async def has_recent_sent_command(self, device_id: int, within_seconds: int = 30) -> bool:
        """Return True if a command was sent to this device recently and is still awaiting ACK."""
        cutoff = datetime.utcnow() - timedelta(seconds=within_seconds)
        async with self.get_session() as session:
            result = await session.execute(
                select(CommandQueue.id)
                .where(
                    and_(
                        CommandQueue.device_id == device_id,
                        CommandQueue.direction == "sent",
                        CommandQueue.status == "sent",
                        or_(CommandQueue.transport == "gprs", CommandQueue.transport.is_(None)),
                        CommandQueue.sent_at >= cutoff,
                    )
                )
                .limit(1)
            )
            return result.scalar_one_or_none() is not None

    async def mark_command_sent(self, command_id: int):
        async with self.get_session() as session:
            await session.execute(
                update(CommandQueue)
                .where(CommandQueue.id == command_id)
                .values(status="sent", sent_at=datetime.utcnow())
            )

    async def mark_oldest_sent_command_acked(
        self, device_id: int, response_text: str = ""
    ) -> bool:
        async with self.get_session() as session:
            # Record incoming response as its own entry with its own timestamp
            rec_cmd = CommandQueue(
                device_id=device_id,
                direction="received",
                command_type="response",
                payload=response_text or "ACK",
                status="received",
                created_at=datetime.utcnow(),
            )
            session.add(rec_cmd)

            # Update oldest active sent command to acked if available
            result = await session.execute(
                select(CommandQueue)
                .where(
                    and_(
                        CommandQueue.device_id == device_id,
                        CommandQueue.direction == "sent",
                        CommandQueue.status == "sent",
                        or_(CommandQueue.transport == "gprs", CommandQueue.transport.is_(None)),
                    )
                )
                .order_by(CommandQueue.sent_at.asc())
                .limit(1)
            )
            sent_cmd = result.scalar_one_or_none()
            if sent_cmd:
                sent_cmd.status = "acked"
                sent_cmd.acked_at = datetime.utcnow()
                sent_cmd.response = response_text or "ACK"

                # Sync device parameter / firmware ACKs into device.config
                if response_text:
                    dev = await session.get(Device, device_id)
                    if dev:
                        from protocols.parameters import ParameterRegistry

                        provider = ParameterRegistry.get_provider(dev.protocol)
                        if provider:
                            cfg = dict(dev.config or {})
                            ctype = (sent_cmd.command_type or "").lower()
                            payload_l = (sent_cmd.payload or "").strip().lower()
                            read_cmd = provider.READ_COMMAND_TYPE.lower()
                            write_cmd = provider.WRITE_COMMAND_TYPE.lower()
                            detect_cmd = provider.DETECT_COMMAND_TYPE.lower()

                            if ctype in (read_cmd, write_cmd) or (
                                ctype == "custom" and payload_l.startswith((f"{read_cmd} ", f"{write_cmd} "))
                            ):
                                parsed = provider.parse_response(
                                    response_text,
                                    sent_command_type=ctype,
                                    sent_payload=sent_cmd.payload,
                                )
                                if parsed:
                                    params_cache = dict(cfg.get(provider.CONFIG_VALUES_KEY) or {})
                                    now_iso = datetime.utcnow().isoformat() + "Z"
                                    for pid, val in parsed.items():
                                        params_cache[str(pid)] = {"value": val, "updated_at": now_iso}
                                    cfg[provider.CONFIG_VALUES_KEY] = params_cache
                                    dev.config = cfg
                            elif ctype in (detect_cmd, "getinfo") or (
                                ctype == "custom" and payload_l.startswith((detect_cmd, "getinfo"))
                            ):
                                cfg[provider.CONFIG_FIRMWARE_KEY] = response_text.strip()
                                detected = provider.detect_model_from_response(response_text)
                                if detected and not cfg.get("model"):
                                    cfg["model"] = detected
                                dev.config = cfg

            await session.flush()
            return True

    async def cancel_command(self, command_id: int, device_id: int) -> bool:
        async with self.get_session() as session:
            result = await session.execute(
                update(CommandQueue)
                .where(
                    and_(
                        CommandQueue.id == command_id,
                        CommandQueue.device_id == device_id,
                        CommandQueue.status.in_(["pending", "sent"]),
                    )
                )
                .values(status="canceled", response="Cancelled by user")
            )
            return result.rowcount > 0

    async def delete_command_history(self, command_id: int, device_id: int) -> bool:
        async with self.get_session() as session:
            result = await session.execute(
                delete(CommandQueue).where(
                    and_(
                        CommandQueue.id == command_id,
                        CommandQueue.device_id == device_id,
                    )
                )
            )
            await session.flush()
            return result.rowcount > 0

    async def get_device_commands(
        self, device_id: int, status: Optional[str] = None
    ) -> List[CommandQueue]:
        async with self.get_session() as session:
            query = select(CommandQueue).where(CommandQueue.device_id == device_id)
            if status:
                query = query.where(CommandQueue.status == status)
            result = await session.execute(
                query.order_by(CommandQueue.created_at.desc())
            )
            return result.scalars().all()

    # ── Device state helpers ──────────────────────────────────────

    async def get_device_state(self, device_id: int) -> Optional[DeviceState]:
        async with self.get_session() as session:
            result = await session.execute(
                select(DeviceState).where(DeviceState.device_id == device_id)
            )
            return result.scalar_one_or_none()

    async def get_all_active_devices_with_state(
        self,
    ) -> List[tuple[Device, DeviceState]]:
        async with self.get_session() as session:
            result = await session.execute(
                select(Device, DeviceState)
                .join(DeviceState, Device.id == DeviceState.device_id)
                .where(Device.is_active == True)
                .options(selectinload(Device.users))
            )
            return [(d, s) for d, s in result.all()]

    async def mark_device_offline(self, device_id: int):
        async with self.get_session() as session:
            await session.execute(
                update(DeviceState)
                .where(DeviceState.device_id == device_id)
                .values(is_online=False)
            )

    # ── Statistics ────────────────────────────────────────────────

    async def get_device_statistics(
        self, device_id: int, start_date: datetime, end_date: datetime
    ) -> Optional[Dict[str, Any]]:
        device = await self.get_device_by_id(device_id)
        if not device:
            return None
        if start_date.tzinfo:
            start_date = start_date.astimezone(timezone.utc).replace(tzinfo=None)
        if end_date.tzinfo:
            end_date = end_date.astimezone(timezone.utc).replace(tzinfo=None)

        trips = await self.get_device_trips(device_id, start_date, end_date)
        total_dist = sum(t.distance_km for t in trips)
        avg_speeds = [t.avg_speed for t in trips if t.avg_speed]
        max_speeds = [t.max_speed for t in trips if t.max_speed]

        async with self.get_session() as session:
            idle_count = await session.execute(
                select(func.count(PositionRecord.id)).where(
                    and_(
                        PositionRecord.device_id == device_id,
                        PositionRecord.device_time >= start_date,
                        PositionRecord.device_time <= end_date,
                        PositionRecord.ignition == True,
                        PositionRecord.speed < 1.0,
                    )
                )
            )
            total_idle = idle_count.scalar() or 0

        return {
            "device_id":                  device_id,
            "total_distance_km":          round(total_dist, 2),
            "total_trips":                len(trips),
            "avg_speed":                  round(sum(avg_speeds) / len(avg_speeds), 1) if avg_speeds else 0,
            "max_speed":                  round(max(max_speeds), 1) if max_speeds else 0,
            "total_idle_time_minutes":    total_idle,
            "total_driving_time_minutes": sum(
                t.duration_minutes for t in trips if t.duration_minutes
            ),
            "period_start": start_date,
            "period_end":   end_date,
        }

    # ── Unread alias ──────────────────────────────────────────────

    async def get_unread_alerts(
        self, user_id: int, limit: int = 50
    ) -> List[AlertHistory]:
        return await self.get_user_alerts(user_id, unread_only=True, limit=limit)


# ── Singleton ─────────────────────────────────────────────────────

db_service: Optional[DatabaseService] = None


async def init_database(database_url: str) -> DatabaseService:
    global db_service
    db_service = DatabaseService(database_url)
    await db_service.init_db()
    return db_service


def get_db() -> DatabaseService:
    if db_service is None:
        raise RuntimeError("Database not initialised — call init_database() first.")
    return db_service


def set_db(svc: Optional[DatabaseService]):
    global db_service
    db_service = svc
