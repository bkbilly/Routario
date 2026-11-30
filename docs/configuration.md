# Configuration

All Routario settings are controlled via environment variables. Place them in a `.env` file in the project root or inject them directly into your Docker environment.

---

## Database

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `sqlite:///./routario.db` | Database connection string. SQLite is used by default — no setup required. Switch to `postgresql+asyncpg://` for production. |
| `DB_POOL_SIZE` | `20` | SQLAlchemy connection pool size (ignored for SQLite) |
| `DB_MAX_OVERFLOW` | `40` | Maximum overflow connections beyond the pool (ignored for SQLite) |

**SQLite** (default, no setup needed):
```env
DATABASE_URL=sqlite:///./routario.db
```

**PostgreSQL** (recommended for production):
```env
DATABASE_URL=postgresql+asyncpg://gps_user:password@localhost/gps_platform
```

See [Installation → Databases](installation.md#databases) for setup instructions.

---

## Redis

Redis is **optional**. When not available, Routario falls back to in-process WebSocket broadcasting automatically — suitable for single-worker deployments.

| Variable | Default | Description |
|---|---|---|
| `REDIS_URL` | `redis://localhost:6379` | Redis connection URL |
| `REDIS_CACHE_TTL` | `3600` | Default cache time-to-live in seconds |

---

## API Server

| Variable | Default | Description |
|---|---|---|
| `API_HOST` | `0.0.0.0` | Bind address for the FastAPI server |
| `API_PORT` | `8000` | HTTP port for the web interface and API |
| `API_WORKERS` | `4` | Reserved for external deployment tooling. The built-in `python app/main.py` launcher starts one Uvicorn process. |

!!! note "Multiple workers"
    Protocol listeners, cloud integration polling, alert checks, and scheduled report jobs run inside the application process. If you deploy with multiple API worker processes using external tooling, make sure only one process owns protocol listeners and background jobs, or split those responsibilities into a dedicated worker.

---

## Security

| Variable | Default | Description |
|---|---|---|
| `SECRET_KEY` | *(change me)* | JWT signing secret |
| `ALGORITHM` | `HS256` | JWT signing algorithm |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | `30` | JWT token lifetime in minutes |

!!! danger "Important"
    Always change `SECRET_KEY` to a long, random string before deploying to production. Never commit it to version control.

### Single Sign-On

Routario supports single sign-on through OpenID Connect providers such as Keycloak, Authentik, Okta, Google Workspace, Microsoft Entra ID, and Zitadel.

| Variable | Default | Description |
|---|---|---|
| `SSO_ENABLED` | `false` | Show the SSO login button and enable the OIDC login flow |
| `SSO_PROVIDER_NAME` | `SSO` | Button label, for example `Company SSO` |
| `SSO_ISSUER_URL` | — | OIDC issuer URL |
| `SSO_CLIENT_ID` | — | OIDC client ID |
| `SSO_CLIENT_SECRET` | — | OIDC client secret |
| `SSO_REDIRECT_URI` | auto | Public callback URL, usually `https://your-domain/api/sso/callback` |
| `SSO_ALLOWED_DOMAINS` | all | Optional comma-separated email domains, for example `example.com,example.org` |
| `SSO_SCOPES` | `openid email profile` | OIDC scopes to request |
| `SSO_REQUIRE_VERIFIED_EMAIL` | `true` | Reject users whose provider marks email as unverified |

Example:

```env
SSO_ENABLED=true
SSO_PROVIDER_NAME=Company SSO
SSO_ISSUER_URL=https://sso.example.com/application/o/routario/
SSO_CLIENT_ID=routario
SSO_CLIENT_SECRET=change-me
SSO_REDIRECT_URI=https://routario.example.com/api/sso/callback
SSO_ALLOWED_DOMAINS=example.com
```

SSO matches existing Routario users by email address. Create the Routario user first with the same email used by the SSO provider.

---

## Logging

| Variable | Default | Description |
|---|---|---|
| `LOG_LEVEL` | `INFO` | Python logging level: `DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL` |
| `LOG_FORMAT` | `%(asctime)s - %(name)s - %(levelname)s - %(message)s` | Python logging format string |

---

## Default Admin User

On first startup, Routario creates an admin account using these values. If the username already exists, these settings are ignored.

| Variable | Default | Description |
|---|---|---|
| `ADMIN_USERNAME` | `admin` | Initial admin username |
| `ADMIN_EMAIL` | `admin@example.com` | Initial admin email |
| `ADMIN_PASSWORD` | `admin_password` | Initial admin password — **change immediately** |

---

## Protocol Gateway

| Variable | Default | Description |
|---|---|---|
| `TCP_HOST` | `0.0.0.0` | Bind address for TCP protocol listeners |
| `UDP_HOST` | `0.0.0.0` | Bind address for UDP protocol listeners |

Protocol ports are opened only for protocols used by active devices. Creating, updating, deactivating, or deleting devices resynchronizes the running listeners.

---

## Valhalla (Routing and Speed Limit Alerts)

| Variable | Default | Description |
|---|---|---|
| `VALHALLA_URL` | `http://localhost:8002` | URL of the Valhalla routing engine used for route previews, planned route geometry, and speed limit lookups |
| `VALHALLA_ENABLED` | `true` | Set to `false` to disable without removing config |

---

## Geocoding (Optional)

Reverse geocoding populates start/end addresses on trips (stored in the database for future use).

| Variable | Default | Description |
|---|---|---|
| `GEOCODING_ENABLED` | `false` | Enable reverse geocoding |
| `GEOCODING_PROVIDER` | `nominatim` | Provider: `nominatim`, `google`, or `mapbox` |
| `GEOCODING_API_KEY` | — | API key for Google or Mapbox (not needed for Nominatim) |

---

## Push Notifications (VAPID)

Required for browser push notifications (PWA). Generate a VAPID key pair with:

```bash
npx web-push generate-vapid-keys
```

| Variable | Description |
|---|---|
| `VAPID_PRIVATE_KEY` | VAPID private key (Base64 URL-safe) |
| `VAPID_PUBLIC_KEY` | VAPID public key shared with the browser |
| `VAPID_MAILTO` | Contact address, e.g. `mailto:admin@example.com` |

---

## Feature Flags

| Variable | Default | Description |
|---|---|---|
| `ENABLE_WEBSOCKETS` | `true` | Enable real-time WebSocket updates |
| `ENABLE_NOTIFICATIONS` | `true` | Enable external alert notifications |
| `ENABLE_COMMAND_QUEUE` | `true` | Enable device command queuing and delivery |
| `OFFLINE_CHECK_INTERVAL_SECONDS` | `300` | How often to check for offline devices (seconds) |

---

## AI Copilot & LLM

Can be configured via environment variables or **User Settings → System Settings**:

| Variable | Default | Description |
|---|---|---|
| `LLM_ENABLED` | `false` | Enable the AI Copilot and LLM report generation |
| `LLM_ACTIVE_PROVIDER` | `gemini` | Active LLM provider |
| `LLM_GEMINI_API_KEY` | — | Gemini API key |
| `LLM_GEMINI_MODEL` | `gemini-2.5-flash-lite` | Model name for AI Copilot queries |
| `LLM_TEMPERATURE` | `0.2` | Sampling temperature |

---

## VoIP & SIP Voice Calls

Can be configured via environment variables or **User Settings → System Settings**:

| Variable | Default | Description |
|---|---|---|
| `VOIP_ENABLED` | `false` | Enable automated SIP voice call alerts |
| `VOIP_SERVER` | — | SIP PBX host or IP |
| `VOIP_PORT` | `5060` | SIP signaling port |
| `VOIP_USERNAME` | — | SIP account username |
| `VOIP_PASSWORD` | — | SIP account password |
| `VOIP_FROM_EXTENSION` | — | Outbound caller ID / extension (optional) |
| `VOIP_TTS_ENGINE` | `gtts` | Text-to-Speech engine (`gtts`, `espeak`, `gemini`) |
