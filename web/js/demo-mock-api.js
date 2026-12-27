'use strict';

(() => {
    window.ROUTARIO_DEMO = true;
    window.initPWA = async function initPWA() { return null; };
    window.enablePushNotifications = async function enablePushNotifications() { return false; };

    class DemoWebSocket extends EventTarget {
        constructor() {
            super();
            this.readyState = DemoWebSocket.CONNECTING;
            setTimeout(() => {
                this.readyState = DemoWebSocket.OPEN;
                this.onopen?.({ type: 'open' });
                this.dispatchEvent(new Event('open'));
            }, 25);
        }
        send() {}
        close() {
            this.readyState = DemoWebSocket.CLOSED;
            this.onclose?.({ type: 'close', reason: 'demo' });
            this.dispatchEvent(new Event('close'));
        }
    }
    DemoWebSocket.CONNECTING = 0;
    DemoWebSocket.OPEN = 1;
    DemoWebSocket.CLOSING = 2;
    DemoWebSocket.CLOSED = 3;
    window.WebSocket = DemoWebSocket;

    const DEMO_USER = {
        id: 1,
        username: 'demo',
        email: 'demo@routario.local',
        phone_number: '+30 691 234 5678',
        is_admin: true,
        is_company_admin: true,
        company_id: null,
        units: 'metric',
        currency: 'EUR',
        theme: 'dark',
        timezone: 'Europe/Athens',
        time_format: '24',
        date_format: 'YYYY-MM-DD',
        sidebar_compact: false,
        mfa_enabled: false,
        mfa_secret: null,
        mfa_recovery_codes: [],
        notification_channels: [
            { id: 'nc_ops_email', name: 'Ops Email', url: 'mailto:ops@example.com' },
            { id: 'nc_dispatch_slack', name: 'Dispatch Slack', url: 'slack://demo/webhook' },
        ],
        webhook_urls: [
            'https://demo.routario.com/api/webhooks/telematics',
            'https://hooks.slack.com/services/demo/telemetry',
        ],
        permissions: [
            'view_dashboard', 'view_management', 'view_devices', 'edit_devices', 'send_commands', 'manage_device_parameters',
            'manage_alerts', 'manage_integrations', 'manage_geofences', 'view_history',
            'manage_routes', 'manage_logbook', 'manage_fuel', 'manage_maintenance',
            'voice_ptt', 'live_share', 'manage_users', 'manage_drivers', 'manage_sim_cards', 'manage_mfa',
            'view_reports', 'llm', 'view_health', 'view_audit',
            'manage_api_keys', 'manage_tickets', 'manage_webhooks', 'manage_backups',
        ],
    };

    const now = new Date();
    const iso = minutesAgo => new Date(now.getTime() - minutesAgo * 60000).toISOString();
    const dateIn = days => new Date(now.getTime() + days * 86400000).toISOString().split('T')[0];

    const demoSimProviders = [
        {
            provider_id: '1nce',
            display_name: '1NCE IoT Connectivity',
            description: 'Global cellular IoT flat-rate connectivity with lifetime 500MB / 10-year plans.',
            fields: [
                { key: 'client_id', label: 'Client ID', field_type: 'text', required: true, placeholder: 'OAuth2 Client ID' },
                { key: 'client_secret', label: 'Client Secret', field_type: 'password', required: true, placeholder: 'OAuth2 Client Secret' },
            ],
            supports_remote_sim_discovery: true,
            supports_live_stats: true,
        },
        {
            provider_id: 'thingsmobile',
            display_name: 'Things Mobile',
            description: 'Global M2M / IoT roaming operator supporting pay-per-use and shared bundles.',
            fields: [
                { key: 'username', label: 'Username (Email)', field_type: 'text', required: true, placeholder: 'user@example.com' },
                { key: 'token', label: 'API Token', field_type: 'password', required: true, placeholder: 'Things Mobile API token' },
            ],
            supports_remote_sim_discovery: true,
            supports_live_stats: true,
        },
        {
            provider_id: 'iotsim_gr',
            display_name: 'IoTSim.gr',
            description: 'Greek and European M2M portal with local Cosmote/Vodafone roaming.',
            fields: [
                { key: 'username', label: 'Portal Username', field_type: 'text', required: true, placeholder: 'Username' },
                { key: 'password', label: 'Portal Password', field_type: 'password', required: true, placeholder: 'Password' },
            ],
            supports_remote_sim_discovery: true,
            supports_live_stats: true,
        },
    ];

    let demoSimCards = [
        {
            id: 1,
            company_id: 1,
            provider_id: '1nce',
            account_label: 'Main Fleet SIM 1',
            phone_number: '+4915788881201',
            plan_name: '500MB IoT Flex',
            balance: null,
            remaining_data_mb: 432.5,
            currency: 'EUR',
            expiry_date: dateIn(730),
            device_id: 1,
            device_name: 'Athens Van 12',
            credentials: { client_id: 'demo_1nce_client', client_secret: '********' },
            created_at: iso(10080),
        },
        {
            id: 2,
            company_id: 1,
            provider_id: 'thingsmobile',
            account_label: 'Truck Delivery SIM',
            phone_number: '882360024412345',
            plan_name: 'Pay-per-use plan',
            balance: 18.75,
            remaining_data_mb: null,
            currency: 'EUR',
            expiry_date: dateIn(365),
            device_id: 2,
            device_name: 'Piraeus Truck 4',
            credentials: { username: 'demo_tm_user', token: '********' },
            created_at: iso(20160),
        },
        {
            id: 3,
            company_id: 2,
            provider_id: 'iotsim_gr',
            account_label: 'IoTSim Fleet Primary',
            phone_number: '+306901234567',
            plan_name: '500MB IoT',
            balance: 6.50,
            remaining_data_mb: 488.2,
            currency: 'EUR',
            expiry_date: dateIn(540),
            device_id: 3,
            device_name: 'Thessaloniki Courier 08',
            credentials: { username: 'demo_iotsim', password: '********' },
            created_at: iso(30240),
        },
        {
            id: 4,
            company_id: 1,
            provider_id: null,
            account_label: 'Local Backup SIM',
            phone_number: '+306945557890',
            plan_name: 'Vodafone IoT 2GB',
            balance: 24.00,
            remaining_data_mb: 1850.0,
            currency: 'EUR',
            expiry_date: dateIn(180),
            device_id: 4,
            device_name: 'Patras Reefer 02',
            credentials: {},
            created_at: iso(40320),
        },
        {
            id: 5,
            company_id: null,
            provider_id: '1nce',
            account_label: 'Warehouse Spare SIM',
            phone_number: '+4915788889999',
            plan_name: '500MB IoT Flex',
            balance: null,
            remaining_data_mb: 500.0,
            currency: 'EUR',
            expiry_date: dateIn(1000),
            device_id: null,
            device_name: null,
            credentials: { client_id: 'demo_1nce_client', client_secret: '********' },
            created_at: iso(50400),
        },
    ];
    const devices = [
        {
            id: 1, name: 'Athens Van 12', imei: 'demo-0001', protocol: 'teltonika',
            vehicle_type: 'van', license_plate: 'ATH-1201', company_id: 1, company_name: 'Demo Fleet',
            supports_commands: true, is_active: true,
            custom_attributes: { department: 'Operations' },
            config: {
                offline_timeout_hours: 24,
                trip_merge_gap_minutes: 5,
                alert_rows: [
                    { alertKey: 'speed_tolerance', params: { overspeed_percent: 10, duration_seconds: 30 }, channels: ['Ops Email'], schedule: null, notify_user_ids: [1] },
                    { alertKey: 'offline_detection', params: { timeout_hours: 4 }, channels: ['Dispatch Slack'], schedule: null, notify_user_ids: [1] },
                    { alertKey: 'maintenance_alert', uid: 'demo-maint-van-service', params: { maintenance_type: 'service', custom_label: '', tracking_mode: 'km', next_service_km: 24825, interval_km: 5000, warning_km: 500 }, channels: ['Ops Email'], schedule: null, notify_user_ids: [1] },
                ],
                alert_channels: { speed_tolerance: ['Ops Email'], offline_detection: ['Dispatch Slack'], maintenance_alert: ['Ops Email'] },
            },
            state: {
                device_id: 1, last_latitude: 37.9838, last_longitude: 23.7275, last_speed: 38,
                last_course: 84, ignition_on: true, is_online: true, total_odometer: 24819.4,
                last_altitude: 84, satellites: 12,
                last_update: iso(3), current_driver: { id: 1, name: 'Nikos Demo' },
                sensors: { ignition: true, fuel_level: 62, battery_voltage: 12.7, last_known_satellites: 12, last_gps_time: iso(3), accuracy: 12 },
            },
        },
        {
            id: 2, name: 'Piraeus Truck 4', imei: 'demo-0002', protocol: 'gt06',
            vehicle_type: 'truck', license_plate: 'PIR-4040', company_id: 1, company_name: 'Demo Fleet',
            supports_commands: false, is_active: true,
            custom_attributes: { department: 'Logistics' },
            config: {
                offline_timeout_hours: 24,
                trip_merge_gap_minutes: 10,
                alert_rows: [
                    { alertKey: 'idle_timeout_minutes', params: { timeout_minutes: 12, speed_threshold: 2 }, channels: ['Ops Email'], schedule: null, notify_user_ids: [1] },
                    { alertKey: 'maintenance_alert', uid: 'demo-maint-truck-oil', params: { maintenance_type: 'oil_change', custom_label: '', tracking_mode: 'both', next_service_km: 88100, interval_km: 10000, warning_km: 500, next_service_date: dateIn(-3), interval_days: 180, warning_days: 14 }, channels: ['Ops Email'], schedule: null, notify_user_ids: [1] },
                ],
                alert_channels: { idle_timeout_minutes: ['Ops Email'], maintenance_alert: ['Ops Email'] },
            },
            state: {
                device_id: 2, last_latitude: 37.942, last_longitude: 23.646, last_speed: 0,
                last_course: 182, ignition_on: false, is_online: true, total_odometer: 88120.8,
                last_altitude: 26, satellites: 10,
                last_update: iso(8), current_driver: { id: 2, name: 'Maria Demo' },
                sensors: { ignition: false, fuel_level: 44, temperature: 21, last_known_satellites: 10, last_gps_time: iso(8), accuracy: 18 },
            },
        },
        {
            id: 3, name: 'Thessaloniki Car 7', imei: 'demo-0003', protocol: 'osmand',
            vehicle_type: 'car', license_plate: 'SKG-7007', company_id: 1, company_name: 'Demo Fleet',
            supports_commands: false, is_active: true,
            custom_attributes: { department: 'Sales' },
            config: { offline_timeout_hours: 12, trip_merge_gap_minutes: 0, alert_rows: [], alert_channels: {} },
            state: {
                device_id: 3, last_latitude: 40.6401, last_longitude: 22.9444, last_speed: 74,
                last_course: 31, ignition_on: true, is_online: false, total_odometer: 15790.2,
                last_altitude: 32, satellites: 9,
                last_update: iso(95), current_driver: null,
                sensors: { ignition: true, battery_voltage: 12.3, last_known_satellites: 9, last_gps_time: iso(95), accuracy: 22 },
            },
        },
    ];

    const demoSystemSettingsCategories = {
        'Core System & Operations': [
            { key: 'log_level', label: 'System Log Level', type: 'str', category: 'Core System & Operations', description: 'Global logging verbosity level', secret: false, readonly: false, value: 'INFO', has_value: true, options: ['DEBUG', 'INFO', 'WARNING', 'ERROR'] },
            { key: 'offline_check_interval_seconds', label: 'Offline Check Interval (s)', type: 'int', category: 'Core System & Operations', description: 'Offline device detection check frequency in seconds', secret: false, readonly: false, value: 30, has_value: true },
            { key: 'enable_websockets', label: 'WebSockets Enabled', type: 'bool', category: 'Core System & Operations', description: 'Enable live WebSocket connection server', secret: false, readonly: false, value: true, has_value: true },
            { key: 'enable_notifications', label: 'Notifications Enabled', type: 'bool', category: 'Core System & Operations', description: 'Enable push notification delivery system', secret: false, readonly: false, value: true, has_value: true },
            { key: 'enable_command_queue', label: 'Command Queue Enabled', type: 'bool', category: 'Core System & Operations', description: 'Enable background queueing for device commands', secret: false, readonly: false, value: true, has_value: true }
        ],
        'Email & SMTP Notifications': [
            { key: 'smtp_enabled', label: 'SMTP Email Enabled', type: 'bool', category: 'Email & SMTP Notifications', description: 'Enable sending platform system emails for alerts and ticket assignments', secret: false, readonly: false, value: true, has_value: true },
            { key: 'smtp_host', label: 'SMTP Server Host', type: 'str', category: 'Email & SMTP Notifications', description: 'SMTP server host address (e.g. smtp.gmail.com)', secret: false, readonly: false, value: 'smtp.gmail.com', has_value: true },
            { key: 'smtp_port', label: 'SMTP Server Port', type: 'int', category: 'Email & SMTP Notifications', description: 'SMTP server port (usually 587 for TLS, 465 for SSL)', secret: false, readonly: false, value: 587, has_value: true },
            { key: 'smtp_username', label: 'SMTP Username / Email', type: 'str', category: 'Email & SMTP Notifications', description: 'Authentication username or email address', secret: false, readonly: false, value: 'alerts@routario.local', has_value: true },
            { key: 'smtp_password', label: 'SMTP Password', type: 'str', category: 'Email & SMTP Notifications', description: 'SMTP authentication password or app password', secret: true, readonly: false, value: '', has_value: true },
            { key: 'smtp_use_tls', label: 'Use STARTTLS', type: 'bool', category: 'Email & SMTP Notifications', description: 'Enable TLS encryption for outgoing emails', secret: false, readonly: false, value: true, has_value: true },
            { key: 'smtp_from_email', label: 'Sender Email (From)', type: 'str', category: 'Email & SMTP Notifications', description: 'Email address shown as the sender', secret: false, readonly: false, value: 'noreply@routario.local', has_value: true },
            { key: 'smtp_from_name', label: 'Sender Name', type: 'str', category: 'Email & SMTP Notifications', description: 'Display name for sent emails', secret: false, readonly: false, value: 'Routario Telematics', has_value: true }
        ],
        'VoIP & SIP Voice Calls': [
            { key: 'voip_enabled', label: 'VoIP Calling Enabled', type: 'bool', category: 'VoIP & SIP Voice Calls', description: 'Enable placing automated SIP / VoIP voice call alarms for critical alerts', secret: false, readonly: false, value: true, has_value: true },
            { key: 'voip_server', label: 'SIP Server Host', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'SIP PBX server host address or IP (e.g. 192.168.1.100 or sip.example.com)', secret: false, readonly: false, value: 'sip.routario.local', has_value: true },
            { key: 'voip_port', label: 'SIP Server Port', type: 'int', category: 'VoIP & SIP Voice Calls', description: 'SIP signaling port (default 5060 for UDP/TCP, 5061 for TLS)', secret: false, readonly: false, value: 5060, has_value: true },
            { key: 'voip_username', label: 'SIP Username', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'SIP account username or registration ID', secret: false, readonly: false, value: 'routario_bot', has_value: true },
            { key: 'voip_password', label: 'SIP Password', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'SIP account authentication password', secret: true, readonly: false, value: '', has_value: true },
            { key: 'voip_from_extension', label: 'Caller ID / Extension', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'Outbound caller extension / ID (optional, defaults to username)', secret: false, readonly: false, value: '1000', has_value: true },
            { key: 'voip_repeat', label: 'Message Repeat Count', type: 'int', category: 'VoIP & SIP Voice Calls', description: 'Number of times voice alarm message repeats on answer', secret: false, readonly: false, value: 2, has_value: true },
            { key: 'voip_pause_seconds', label: 'Repeat Pause Duration (Seconds)', type: 'int', category: 'VoIP & SIP Voice Calls', description: 'Seconds of silence between voice message repetitions', secret: false, readonly: false, value: 2, has_value: true },
            { key: 'voip_tts_engine', label: 'TTS Engine', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'Text-to-speech generation engine for voice alarms', secret: false, readonly: false, value: 'gtts', has_value: true, options: ['gtts', 'espeak', 'gemini'] },
            { key: 'voip_gtts_language', label: 'gTTS Language', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'Voice language for Google Translate TTS synthesis', secret: false, readonly: false, value: 'en', has_value: true, options: [
                { value: 'af', label: 'Afrikaans' }, { value: 'sq', label: 'Albanian' }, { value: 'am', label: 'Amharic' }, { value: 'ar', label: 'Arabic' },
                { value: 'eu', label: 'Basque' }, { value: 'bn', label: 'Bengali' }, { value: 'bs', label: 'Bosnian' }, { value: 'bg', label: 'Bulgarian' },
                { value: 'yue', label: 'Cantonese' }, { value: 'ca', label: 'Catalan' }, { value: 'zh-CN', label: 'Chinese (Simplified)' }, { value: 'zh-TW', label: 'Chinese (Traditional)' },
                { value: 'hr', label: 'Croatian' }, { value: 'cs', label: 'Czech' }, { value: 'da', label: 'Danish' }, { value: 'nl', label: 'Dutch' },
                { value: 'en', label: 'English' }, { value: 'et', label: 'Estonian' }, { value: 'tl', label: 'Filipino' }, { value: 'fi', label: 'Finnish' },
                { value: 'fr', label: 'French' }, { value: 'fr-CA', label: 'French (Canada)' }, { value: 'gl', label: 'Galician' }, { value: 'de', label: 'German' },
                { value: 'el', label: 'Greek' }, { value: 'gu', label: 'Gujarati' }, { value: 'ha', label: 'Hausa' }, { value: 'iw', label: 'Hebrew' },
                { value: 'hi', label: 'Hindi' }, { value: 'hu', label: 'Hungarian' }, { value: 'is', label: 'Icelandic' }, { value: 'id', label: 'Indonesian' },
                { value: 'it', label: 'Italian' }, { value: 'ja', label: 'Japanese' }, { value: 'jw', label: 'Javanese' }, { value: 'kn', label: 'Kannada' },
                { value: 'km', label: 'Khmer' }, { value: 'ko', label: 'Korean' }, { value: 'la', label: 'Latin' }, { value: 'lv', label: 'Latvian' },
                { value: 'lt', label: 'Lithuanian' }, { value: 'ms', label: 'Malay' }, { value: 'ml', label: 'Malayalam' }, { value: 'mr', label: 'Marathi' },
                { value: 'my', label: 'Myanmar (Burmese)' }, { value: 'ne', label: 'Nepali' }, { value: 'no', label: 'Norwegian' }, { value: 'pl', label: 'Polish' },
                { value: 'pt', label: 'Portuguese (Brazil)' }, { value: 'pt-PT', label: 'Portuguese (Portugal)' }, { value: 'pa', label: 'Punjabi (Gurmukhi)' },
                { value: 'ro', label: 'Romanian' }, { value: 'ru', label: 'Russian' }, { value: 'sr', label: 'Serbian' }, { value: 'si', label: 'Sinhala' },
                { value: 'sk', label: 'Slovak' }, { value: 'es', label: 'Spanish' }, { value: 'su', label: 'Sundanese' }, { value: 'sw', label: 'Swahili' },
                { value: 'sv', label: 'Swedish' }, { value: 'ta', label: 'Tamil' }, { value: 'te', label: 'Telugu' }, { value: 'th', label: 'Thai' },
                { value: 'tr', label: 'Turkish' }, { value: 'uk', label: 'Ukrainian' }, { value: 'ur', label: 'Urdu' }, { value: 'vi', label: 'Vietnamese' }, { value: 'cy', label: 'Welsh' }
            ]},
            { key: 'voip_espeak_voice', label: 'eSpeak Voice / Language', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'Voice language variant for eSpeak synthesis', secret: false, readonly: false, value: 'en', has_value: true, options: [
                { value: 'af', label: 'Afrikaans' }, { value: 'sq', label: 'Albanian' }, { value: 'am', label: 'Amharic' }, { value: 'ar', label: 'Arabic' },
                { value: 'hy', label: 'Armenian' }, { value: 'az', label: 'Azerbaijani' }, { value: 'eu', label: 'Basque' }, { value: 'bn', label: 'Bengali' },
                { value: 'bs', label: 'Bosnian' }, { value: 'bg', label: 'Bulgarian' }, { value: 'my', label: 'Burmese' }, { value: 'ca', label: 'Catalan' },
                { value: 'zh', label: 'Chinese (Mandarin)' }, { value: 'zh-yue', label: 'Chinese (Cantonese)' }, { value: 'hr', label: 'Croatian' }, { value: 'cs', label: 'Czech' },
                { value: 'da', label: 'Danish' }, { value: 'nl', label: 'Dutch' }, { value: 'en', label: 'English (Default)' }, { value: 'en-us', label: 'English (US)' },
                { value: 'en-uk', label: 'English (UK)' }, { value: 'en-sc', label: 'English (Scotland)' }, { value: 'eo', label: 'Esperanto' }, { value: 'et', label: 'Estonian' },
                { value: 'tl', label: 'Filipino' }, { value: 'fi', label: 'Finnish' }, { value: 'fr', label: 'French' }, { value: 'fr-be', label: 'French (Belgium)' },
                { value: 'gl', label: 'Galician' }, { value: 'ka', label: 'Georgian' }, { value: 'de', label: 'German' }, { value: 'el', label: 'Greek' },
                { value: 'gu', label: 'Gujarati' }, { value: 'ha', label: 'Hausa' }, { value: 'he', label: 'Hebrew' }, { value: 'hi', label: 'Hindi' },
                { value: 'hu', label: 'Hungarian' }, { value: 'is', label: 'Icelandic' }, { value: 'id', label: 'Indonesian' }, { value: 'ga', label: 'Irish' },
                { value: 'it', label: 'Italian' }, { value: 'ja', label: 'Japanese' }, { value: 'kn', label: 'Kannada' }, { value: 'kk', label: 'Kazakh' },
                { value: 'ko', label: 'Korean' }, { value: 'la', label: 'Latin' }, { value: 'lv', label: 'Latvian' }, { value: 'lt', label: 'Lithuanian' },
                { value: 'ms', label: 'Malay' }, { value: 'ml', label: 'Malayalam' }, { value: 'mr', label: 'Marathi' }, { value: 'ne', label: 'Nepali' },
                { value: 'no', label: 'Norwegian' }, { value: 'fa', label: 'Persian (Farsi)' }, { value: 'pl', label: 'Polish' }, { value: 'pt', label: 'Portuguese (Brazil)' },
                { value: 'pt-pt', label: 'Portuguese (Portugal)' }, { value: 'pa', label: 'Punjabi' }, { value: 'ro', label: 'Romanian' }, { value: 'ru', label: 'Russian' },
                { value: 'sr', label: 'Serbian' }, { value: 'si', label: 'Sinhala' }, { value: 'sk', label: 'Slovak' }, { value: 'es', label: 'Spanish' },
                { value: 'es-la', label: 'Spanish (Latin America)' }, { value: 'sw', label: 'Swahili' }, { value: 'sv', label: 'Swedish' }, { value: 'ta', label: 'Tamil' },
                { value: 'te', label: 'Telugu' }, { value: 'th', label: 'Thai' }, { value: 'tr', label: 'Turkish' }, { value: 'uk', label: 'Ukrainian' },
                { value: 'ur', label: 'Urdu' }, { value: 'uz', label: 'Uzbek' }, { value: 'vi', label: 'Vietnamese' }, { value: 'cy', label: 'Welsh' }
            ]},
            { key: 'voip_espeak_speed', label: 'eSpeak Speech Speed (WPM)', type: 'int', category: 'VoIP & SIP Voice Calls', description: 'Speech speed in words per minute', secret: false, readonly: false, value: 150, has_value: true },
            { key: 'voip_espeak_pitch', label: 'eSpeak Voice Pitch', type: 'int', category: 'VoIP & SIP Voice Calls', description: 'Voice pitch level', secret: false, readonly: false, value: 50, has_value: true },
            { key: 'voip_gemini_api_key', label: 'Gemini API Key (Optional)', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'Leave blank to use the platform Gemini key', secret: true, readonly: false, value: '', has_value: true },
            { key: 'voip_gemini_model', label: 'Gemini Audio Model', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'Google Gemini Text-to-Speech audio model', secret: false, readonly: false, value: 'gemini-2.5-flash-preview-tts', has_value: true, options: ['gemini-2.5-flash-preview-tts', 'gemini-3.1-flash-tts-preview', 'gemini-2.5-pro-preview-tts'] },
            { key: 'voip_gemini_voice', label: 'Gemini Neural Voice', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'Persona and timbre for voice alarms', secret: false, readonly: false, value: 'Aoede', has_value: true, options: ['Aoede', 'Puck', 'Charon', 'Kore', 'Fenrir'] },
            { key: 'voip_gemini_language', label: 'Gemini Voice Language', type: 'str', category: 'VoIP & SIP Voice Calls', description: 'Voice language for synthesis (alerts will be automatically translated if not in English)', secret: false, readonly: false, value: 'en', has_value: true, options: [
                { value: 'en', label: 'English (Original / Default)' },
                { value: 'el', label: 'Greek' },
                { value: 'es', label: 'Spanish' },
                { value: 'fr', label: 'French' },
                { value: 'de', label: 'German' },
                { value: 'it', label: 'Italian' },
                { value: 'pt', label: 'Portuguese' },
                { value: 'nl', label: 'Dutch' },
                { value: 'ru', label: 'Russian' },
                { value: 'tr', label: 'Turkish' },
                { value: 'zh', label: 'Chinese' },
                { value: 'ja', label: 'Japanese' },
                { value: 'ar', label: 'Arabic' }
            ] },
            { key: 'voip_tts_cache_retention_days', label: 'TTS Cache Retention (Days)', type: 'int', category: 'VoIP & SIP Voice Calls', description: 'Days to keep cached TTS audio files in uploads/tts (0 to disable auto-purge)', secret: false, readonly: false, value: 30, has_value: true }
        ],
        'AI Copilot & LLM Engine': [
            { key: 'llm_enabled', label: 'LLM Copilot Enabled', type: 'bool', category: 'AI Copilot & LLM Engine', description: 'Enable AI-driven custom reports and natural language queries', secret: false, readonly: false, value: true, has_value: true },
            { key: 'llm_active_provider', label: 'Active LLM Provider', type: 'str', category: 'AI Copilot & LLM Engine', description: 'Selected LLM backend service', secret: false, readonly: false, value: 'gemini', has_value: true, options: ['gemini', 'openai', 'claude'] },
            { key: 'llm_gemini_api_key', label: 'Gemini API Key', type: 'str', category: 'AI Copilot & LLM Engine', description: 'Google Gemini API key for AI custom report generation', secret: true, readonly: false, value: '', has_value: true },
            { key: 'llm_gemini_model', label: 'Gemini Model Version', type: 'str', category: 'AI Copilot & LLM Engine', description: 'Gemini model identifier', secret: false, readonly: false, value: 'gemini-2.5-flash-lite', has_value: true }
        ],
        'Web Push Notifications': [
            { key: 'vapid_public_key', label: 'VAPID Public Key', type: 'str', category: 'Web Push Notifications', description: 'Public key for browser push notifications', secret: false, readonly: false, value: 'BEl62iUYgUivxIkv69yViEuiBI788gY7U...', has_value: true },
            { key: 'vapid_mailto', label: 'VAPID Contact Email', type: 'str', category: 'Web Push Notifications', description: 'Admin contact mailto for push service providers', secret: false, readonly: false, value: 'mailto:admin@routario.local', has_value: true }
        ],
        'Telematics & Trip Rules': [
            { key: 'trip_min_distance_km', label: 'Min Trip Distance (km)', type: 'float', category: 'Telematics & Trip Rules', description: 'Minimum distance threshold to classify movement as a trip', secret: false, readonly: false, value: 0.1, has_value: true },
            { key: 'trip_min_duration_seconds', label: 'Min Trip Duration (s)', type: 'int', category: 'Telematics & Trip Rules', description: 'Minimum duration threshold in seconds to record a trip', secret: false, readonly: false, value: 60, has_value: true }
        ],
        'Maps, Geocoding & Routing': [
            { key: 'valhalla_enabled', label: 'Valhalla Routing Enabled', type: 'bool', category: 'Maps, Geocoding & Routing', description: 'Enable local Valhalla map routing and speed limit lookups', secret: false, readonly: false, value: true, has_value: true },
            { key: 'valhalla_url', label: 'Valhalla Server URL', type: 'str', category: 'Maps, Geocoding & Routing', description: 'URL of Valhalla routing server instance', secret: false, readonly: false, value: 'http://localhost:8002', has_value: true }
        ],
        'History Data & Retention': [
            { key: 'history_batch_size', label: 'History Batch Query Limit', type: 'int', category: 'History Data & Retention', description: 'Maximum position records retrieved per history query batch', secret: false, readonly: false, value: 2000, has_value: true },
            { key: 'history_max_api_limit', label: 'History API Record Limit', type: 'int', category: 'History Data & Retention', description: 'Hard limit for max positions returned via API', secret: false, readonly: false, value: 10000, has_value: true },
            { key: 'history_retention_enabled', label: 'History Retention Enabled', type: 'bool', category: 'History Data & Retention', description: 'Enable automatic purging of position records older than retention period', secret: false, readonly: false, value: false, has_value: true },
            { key: 'history_retention_days', label: 'Data Retention Period (Days)', type: 'int', category: 'History Data & Retention', description: 'Number of days to keep historical telemetry position logs', secret: false, readonly: false, value: 90, has_value: true }
        ],
        'Security & Token Policies': [
            { key: 'admin_username', label: 'Default Superuser Name', type: 'str', category: 'Security & Token Policies', description: 'Primary administrator username', secret: false, readonly: true, value: 'admin', has_value: true }
        ]
    };

    const users = [
        DEMO_USER,
        { id: 2, username: 'dispatcher', email: 'dispatch@routario.local', phone_number: '+30 692 345 6789', is_admin: false, is_company_admin: false, company_id: 1, permissions: ['view_reports', 'view_devices'], units: 'metric', currency: 'EUR', theme: 'dark', mfa_enabled: false, mfa_secret: null, mfa_recovery_codes: [] },
        {
            id: 3,
            username: 'fleetadmin',
            email: 'fleetadmin@routario.local',
            phone_number: '+30 693 456 7890',
            is_admin: false,
            is_company_admin: true,
            company_id: 1,
            permissions: [
                'view_dashboard', 'view_management', 'view_devices', 'edit_devices', 'manage_alerts',
                'manage_geofences', 'view_history', 'view_reports', 'manage_routes',
                'manage_tickets', 'manage_users', 'send_commands', 'manage_drivers', 'manage_fuel',
                'manage_maintenance', 'manage_logbook', 'live_share',
            ],
            units: 'metric',
            currency: 'EUR',
            theme: 'dark',
            mfa_enabled: false,
            mfa_secret: null,
            mfa_recovery_codes: [],
        },
    ];
    let demoPasskeys = [];
    let demoCompanies = [
        { id: 1, name: 'Demo Fleet', app_name: 'Routario Demo', login_slug: 'demo-fleet', billing_plan_id: 1, user_count: users.length, device_count: devices.length, created_at: iso(10000), branding_version: 1, icon_url: null, badge_url: null },
    ];
    let billingPlans = [
        {
            id: 1,
            name: 'Fleet Starter',
            currency: 'EUR',
            base_price_cents: 4900,
            included_devices: 5,
            included_positions: 250000,
            included_api_calls: 10000,
            included_voip_calls: 50,
            price_per_device_cents: 900,
            price_per_1000_positions_cents: 12,
            price_per_1000_api_calls_cents: 30,
            price_per_voip_call_cents: 15,
            is_active: true,
            created_at: iso(20000),
        },
        {
            id: 2,
            name: 'Operations Pro',
            currency: 'EUR',
            base_price_cents: 14900,
            included_devices: 25,
            included_positions: 1500000,
            included_api_calls: 100000,
            included_voip_calls: 300,
            price_per_device_cents: 650,
            price_per_1000_positions_cents: 8,
            price_per_1000_api_calls_cents: 18,
            price_per_voip_call_cents: 10,
            is_active: true,
            created_at: iso(18000),
        },
    ];
    let currencyRates = [
        { currency: 'EUR', rate: 1, source: 'system', updated_at: iso(60) },
        { currency: 'USD', rate: 1.08, source: 'manual', updated_at: iso(60) },
        { currency: 'GBP', rate: 0.86, source: 'manual', updated_at: iso(60) },
        { currency: 'CHF', rate: 0.95, source: 'manual', updated_at: iso(60) },
    ];
    let apiKeys = [
        {
            id: 1,
            name: 'Demo reporting key',
            user_id: 1,
            company_id: null,
            key_prefix: 'rt_demo_001',
            scopes: ['devices:read', 'positions:read', 'reports:read'],
            is_active: true,
            expires_at: null,
            last_used_at: iso(180),
            last_used_ip: '127.0.0.1',
            created_at: iso(5000),
            revoked_at: null,
        },
    ];
    let runtimeLogs = [
        { timestamp: iso(2), level: 'info', logger: 'routario.gateway', module: 'gateway', function: 'handle_position', line: 214, message: 'Accepted Teltonika position from Athens Van 12', exception: null },
        { timestamp: iso(6), level: 'debug', logger: 'routario.websocket', module: 'main', function: 'broadcast_position', line: 736, message: 'Broadcast position update to 3 dashboard clients', exception: null },
        { timestamp: iso(14), level: 'warning', logger: 'routario.integrations.traccar', module: 'engine', function: 'poll_account', line: 118, message: 'Traccar demo account returned no new positions', exception: null },
        { timestamp: iso(23), level: 'info', logger: 'routario.reports', module: 'schedule_runner', function: 'run_due_schedules', line: 302, message: 'Generated scheduled fleet summary for Demo Fleet', exception: null },
        { timestamp: iso(37), level: 'error', logger: 'routario.notifications.email', module: 'z_apprise', function: 'send', line: 91, message: 'Demo email notification failed for invalid recipient', exception: 'ValueError: invalid demo recipient address' },
        { timestamp: iso(55), level: 'info', logger: 'routario.tickets', module: 'tickets', function: 'create_ticket', line: 426, message: 'Support ticket #101 created by demo', exception: null },
        { timestamp: iso(68), level: 'debug', logger: 'routario.reports', module: 'reports', function: 'report_types', line: 74, message: 'Loaded 10 backend-defined report definitions', exception: null },
        { timestamp: iso(82), level: 'info', logger: 'routario.alerts', module: 'alert_engine', function: 'evaluate_device', line: 211, message: 'Evaluated 3 active alert rules for Piraeus Truck 4', exception: null },
        { timestamp: iso(96), level: 'warning', logger: 'routario.health', module: 'runtime_health', function: 'check_protocol_listeners', line: 156, message: 'GT06 listener is active but has not received data for 18 minutes', exception: null },
        { timestamp: iso(110), level: 'debug', logger: 'routario.auth', module: 'auth', function: 'get_current_user', line: 88, message: 'Resolved demo user permissions from token', exception: null },
        { timestamp: iso(126), level: 'info', logger: 'routario.routes', module: 'route_progress', function: 'update_route_progress', line: 264, message: 'Route progress updated for Piraeus Port Delivery Loop', exception: null },
        { timestamp: iso(142), level: 'error', logger: 'routario.gateway.teltonika', module: 'teltonika', function: 'decode_packet', line: 319, message: 'Rejected malformed demo AVL packet', exception: 'DecodeError: invalid codec id 0xff' },
        { timestamp: iso(158), level: 'critical', logger: 'routario.database', module: 'database', function: 'health_check', line: 184, message: 'Demo database pool exhausted during readiness check', exception: 'TimeoutError: connection pool checkout timed out' },
        { timestamp: iso(174), level: 'info', logger: 'routario.backup', module: 'backup', function: 'download_backup', line: 182, message: 'Company-scoped backup archive prepared for Demo Fleet', exception: null },
        { timestamp: iso(190), level: 'debug', logger: 'routario.push', module: 'push_notifications', function: 'send_web_push', line: 245, message: 'Skipped browser push for offline demo subscription endpoint', exception: null },
        { timestamp: iso(206), level: 'warning', logger: 'routario.tickets', module: 'tickets', function: 'store_upload', line: 234, message: 'Ticket attachment demo-invoice.pdf is near the configured upload size warning threshold', exception: null },
    ];
    let demoTickets = [
        {
            id: 101,
            title: 'Route completion report did not arrive',
            description: 'The scheduled route completion report for Piraeus Truck 4 did not send to the dispatch email this morning.',
            status: 'open',
            priority: 'high',
            category: 'route',
            related_type: 'device',
            related_id: 2,
            company_id: 1,
            created_by: 1,
            creator_name: 'demo',
            assigned_to: 3,
            assignee_name: 'fleetadmin',
            created_at: iso(240),
            updated_at: iso(55),
            internal_notes: 'Check notification channel and schedule history before closing.',
            attachments: [
                { name: 'missing-report-screenshot.png', size: 184320, url: '/uploads/tickets/demo/missing-report-screenshot.png' },
                { name: 'schedule-settings.csv', size: 9216, url: '/uploads/tickets/demo/schedule-settings.csv' },
            ],
            comments: [
                {
                    id: 1001,
                    ticket_id: 101,
                    author_id: 3,
                    author_name: 'fleetadmin',
                    body: 'I can see the schedule ran successfully, but the email channel rejected the recipient. I will update the channel and rerun the report.',
                    is_internal: false,
                    created_at: iso(90),
                    updated_at: iso(90),
                    attachments: [{ name: 'schedule-run-log.txt', size: 4096, url: '/uploads/tickets/demo/schedule-run-log.txt' }],
                },
            ],
        },
        {
            id: 102,
            title: 'Athens Van 12 shows stale fuel level',
            description: 'Fuel level has stayed at 62% since yesterday even though the vehicle was refueled.',
            status: 'in_progress',
            priority: 'normal',
            category: 'device',
            related_type: 'device',
            related_id: 1,
            company_id: 1,
            created_by: 2,
            creator_name: 'dispatcher',
            assigned_to: 1,
            assignee_name: 'demo',
            created_at: iso(720),
            updated_at: iso(180),
            internal_notes: '',
            attachments: [{ name: 'fuel-sensor-reading.jpg', size: 512000, url: '/uploads/tickets/demo/fuel-sensor-reading.jpg' }],
            comments: [
                {
                    id: 1002,
                    ticket_id: 102,
                    author_id: 1,
                    author_name: 'demo',
                    body: 'The last raw payload still contains the old fuel value. Please confirm the device wiring after the next ignition cycle.',
                    is_internal: false,
                    created_at: iso(180),
                    updated_at: iso(180),
                    attachments: [],
                },
            ],
        },
        {
            id: 103,
            title: 'Need access for new maintenance user',
            description: 'Please create access for the maintenance desk so they can upload service records and invoices.',
            status: 'waiting_on_user',
            priority: 'low',
            category: 'access',
            related_type: null,
            related_id: null,
            company_id: 1,
            created_by: 3,
            creator_name: 'fleetadmin',
            assigned_to: null,
            assignee_name: null,
            created_at: iso(1320),
            updated_at: iso(540),
            internal_notes: '',
            attachments: [],
            comments: [],
        },
    ];
    const apiKeyScopes = [
        'devices:read', 'devices:write', 'positions:read', 'commands:send',
        'reports:read', 'routes:read', 'routes:write', 'billing:read',
    ];
    const drivers = [
        { id: 1, name: 'Nikos Demo', phone: '+30 210 000 1001', license_number: 'DEMO-A1', assigned_device_id: 1 },
        { id: 2, name: 'Maria Demo', phone: '+30 210 000 1002', license_number: 'DEMO-B2', assigned_device_id: 2 },
    ];
    let voiceMessages = [
        { id: 1, sender_id: 2, sender_name: 'dispatcher', recipient_ids: [1], created_at: iso(18), duration_seconds: 7, is_read: false },
        { id: 2, sender_id: 1, sender_name: 'demo', recipient_ids: [], created_at: iso(95), duration_seconds: 4, is_read: true },
    ];
    let schedules = [
        {
            id: 1, name: 'Weekly fleet summary', report_type: 'summary',
            filter_device_ids: [], filter_user_ids: [], options: {},
            notification_channels: ['Ops Email'], attach_results: true, attach_documents: false,
            sensors_historical: false, date_range: 'last_7_days', trigger_type: 'time',
            trigger_options: {}, frequency: 'weekly',
            run_time: '07:00', day_of_week: 1, day_of_month: 1, timezone: 'Europe/Athens',
            keep_runs: 10, is_active: true, next_run: iso(-1200), last_triggered_at: null, run_count: 2,
        },
    ];
    let demoAlerts = [
        {
            id: 1,
            device_id: 2,
            device_name: 'Piraeus Truck 4',
            alert_type: 'idling',
            severity: 'info',
            message: 'Idling for 12 minutes near Drapetsona',
            created_at: iso(100),
            latitude: 37.97,
            longitude: 23.688,
            address: 'Drapetsona, Piraeus',
            is_read: false,
            alert_metadata: { config_key: 'idle_timeout_minutes' },
        },
        {
            id: 2,
            device_id: 1,
            device_name: 'Athens Van 12',
            alert_type: 'speeding',
            severity: 'warning',
            message: 'Vehicle exceeded 90 km/h',
            created_at: iso(30),
            latitude: 38.0118,
            longitude: 23.7695,
            address: 'Leof. Kifisias, Athens',
            is_read: false,
            alert_metadata: { config_key: 'speed_tolerance' },
        },
    ];
    let plannedRoutes = [
        {
            id: 1,
            name: 'Piraeus Port Delivery Loop',
            device_id: 2,
            device_name: 'Piraeus Truck 4',
            status: 'active',
            distance_km: 8.6,
            duration_minutes: 24,
            created_at: iso(360),
            updated_at: iso(12),
            route_geometry: {
                provider: 'demo',
                coordinates: [
                    [23.646, 37.942],
                    [23.6515, 37.9475],
                    [23.6605, 37.9528],
                    [23.671, 37.9605],
                    [23.688, 37.97],
                ],
            },
            stops: [
                { id: 1, route_id: 1, sequence: 0, name: 'Piraeus Warehouse', stop_kind: 'stop', latitude: 37.942, longitude: 23.646, arrival_radius_m: 80, status: 'completed', arrived_at: iso(130), completed_at: iso(126), notes: 'Loaded pallets for port deliveries.' },
                { id: 2, route_id: 1, sequence: 1, name: 'Keratsini Checkpoint', stop_kind: 'waypoint', latitude: 37.9528, longitude: 23.6605, arrival_radius_m: 70, status: 'arrived', arrived_at: iso(104), completed_at: null, notes: 'Driver waiting for gate clearance.' },
                { id: 3, route_id: 1, sequence: 2, name: 'Drapetsona Drop-off', stop_kind: 'stop', latitude: 37.97, longitude: 23.688, arrival_radius_m: 90, status: 'pending', arrived_at: null, completed_at: null, notes: 'Final delivery point.' },
            ],
        },
    ];
    let demoGeofences = [
        {
            id: 1,
            user_id: 1,
            owner_username: 'demo',
            name: 'Lamia Transit Zone',
            description: 'Large demo geofence on the Athens-Thessaloniki corridor near Lamia.',
            color: '#10b981',
            geometry_type: 'polygon',
            coordinates: [
                [22.285, 39.010],
                [22.535, 39.040],
                [22.555, 38.865],
                [22.325, 38.820],
                [22.285, 39.010],
            ],
            created_at: iso(7200),
            updated_at: iso(60),
        },
    ];

    let demoPluginRepositories = [
        {
            id: 'official-routario',
            name: 'Routario Official Plugin Repository',
            url: 'https://github.com/bkbilly/Routario/tree/main/plugins',
            subfolder: '',
            manifest_url: 'https://raw.githubusercontent.com/bkbilly/Routario/main/plugins/manifest.json',
            enabled: true,
            last_synced_at: iso(10),
            error: null,
            plugin_count: 4,
        },
    ];

    let demoPluginCatalog = [
        {
            id: 'teltonika_fmb130_params',
            name: 'Teltonika FMB130 Parameter Pack',
            version: '1.0.0',
            description: 'Adds Teltonika FMB130 hardware model and parameter schema to the Device Parameters tab without modifying core protocols.',
            author: 'Routario Community',
            categories: ['parameters'],
            category: 'parameters',
            icon: 'mdi-tune',
            icon_url: null,
            dependencies: [],
            path: 'examples/teltonika_fmb130_params',
            download_url: 'https://raw.githubusercontent.com/bkbilly/Routario/main/plugins/examples/teltonika_fmb130_params/plugin.json',
            files: ['plugin.json', 'parameters.py'],
            requires_restart: false,
            repository_name: 'Routario Official Plugin Repository',
            repository_url: 'https://github.com/bkbilly/Routario/tree/main/plugins',
        },
        {
            id: 'custom_sim_provider',
            name: 'Custom M2M SIM Provider',
            version: '1.0.0',
            description: 'Example SIM provider plugin demonstrating BaseSimIntegration registration, credential testing, SIM discovery, and SMS sending.',
            author: 'Routario Community',
            categories: ['sim_providers'],
            category: 'sim_providers',
            icon: 'mdi-sim',
            icon_url: null,
            dependencies: [],
            path: 'examples/custom_sim_provider',
            download_url: 'https://raw.githubusercontent.com/bkbilly/Routario/main/plugins/examples/custom_sim_provider/plugin.json',
            files: ['plugin.json', 'sim_provider.py'],
            requires_restart: false,
            repository_name: 'Routario Official Plugin Repository',
            repository_url: 'https://github.com/bkbilly/Routario/tree/main/plugins',
        },
        {
            id: 'cold_chain_guard',
            name: 'Cold-Chain & Temperature Guard',
            version: '1.0.0',
            description: 'Real-time temperature and humidity monitoring with spoilage alerts, compliance audit reports, and BLE beacon protocol decoding.',
            author: 'Routario Community',
            categories: ['protocols', 'alerts', 'reports', 'integrations'],
            category: 'protocols',
            icon: 'mdi-snowflake',
            icon_url: null,
            dependencies: [],
            path: 'examples/cold_chain_guard',
            download_url: 'https://raw.githubusercontent.com/bkbilly/Routario/main/plugins/examples/cold_chain_guard/plugin.json',
            files: ['__init__.py', 'plugin.json', 'protocol_decoder.py', 'alerts.py', 'reports.py', 'integration.py'],
            requires_restart: false,
            repository_name: 'Routario Official Plugin Repository',
            repository_url: 'https://github.com/bkbilly/Routario/tree/main/plugins',
        },
        {
            id: 'obd_fuel_eco_analytics',
            name: 'OBD-II Fuel & Eco-Driving Analytics',
            version: '1.1.0',
            description: 'Advanced fuel consumption telemetry analysis, harsh acceleration/braking scoring, and idle fuel waste reporting.',
            author: 'Telematics Lab',
            categories: ['protocols', 'alerts', 'reports'],
            category: 'protocols',
            icon: 'mdi-gas-station',
            icon_url: null,
            dependencies: [],
            path: 'examples/obd_fuel_eco_analytics',
            download_url: 'https://raw.githubusercontent.com/bkbilly/Routario/main/plugins/examples/obd_fuel_eco_analytics/plugin.json',
            files: ['__init__.py', 'plugin.json', 'fuel_decoder.py', 'eco_score.py', 'alerts.py'],
            requires_restart: false,
            repository_name: 'Routario Official Plugin Repository',
            repository_url: 'https://github.com/bkbilly/Routario/tree/main/plugins',
        },
        {
            id: 'teltonika_advanced_can',
            name: 'Teltonika CAN Bus Telemetry Extended',
            version: '2.0.1',
            description: 'Extended Teltonika FMB series decoder for LVCAN, ALL-CAN300, tachograph driver card status, and axle load sensors.',
            author: 'IoT Protocol Group',
            categories: ['protocols', 'alerts', 'reports'],
            category: 'protocols',
            icon: 'mdi-car-connected',
            icon_url: null,
            dependencies: [],
            path: 'examples/teltonika_advanced_can',
            download_url: 'https://raw.githubusercontent.com/bkbilly/Routario/main/plugins/examples/teltonika_advanced_can/plugin.json',
            files: ['__init__.py', 'plugin.json', 'decoder.py', 'tacho.py'],
            requires_restart: false,
            repository_name: 'Routario Official Plugin Repository',
            repository_url: 'https://github.com/bkbilly/Routario/tree/main/plugins',
        },
        {
            id: 'samsara_cloud_sync',
            name: 'Samsara Cloud Platform Connector',
            version: '1.2.0',
            description: 'Bi-directional sync of assets, drivers, hours-of-service (HOS), and telematics streams with Samsara Cloud API.',
            author: 'Cloud Integrations',
            categories: ['alerts', 'integrations'],
            category: 'integrations',
            icon: 'mdi-cloud-sync',
            icon_url: null,
            dependencies: [],
            path: 'examples/samsara_cloud_sync',
            download_url: 'https://raw.githubusercontent.com/bkbilly/Routario/main/plugins/examples/samsara_cloud_sync/plugin.json',
            files: ['__init__.py', 'plugin.json', 'client.py', 'sync.py'],
            requires_restart: false,
            repository_name: 'Routario Official Plugin Repository',
            repository_url: 'https://github.com/bkbilly/Routario/tree/main/plugins',
        },
    ];

    let demoInstalledPlugins = [
        {
            id: 'teltonika_fmb130_params',
            name: 'Teltonika FMB130 Parameter Pack',
            version: '1.0.0',
            description: 'Adds Teltonika FMB130 hardware model and parameter schema to the Device Parameters tab without modifying core protocols.',
            author: 'Routario Community',
            categories: ['parameters'],
            category: 'parameters',
            icon: 'mdi-tune',
            icon_url: null,
            dependencies: [],
            path: 'examples/teltonika_fmb130_params',
            download_url: 'https://raw.githubusercontent.com/bkbilly/Routario/main/plugins/examples/teltonika_fmb130_params/plugin.json',
            files: ['plugin.json', 'parameters.py'],
            requires_restart: false,
            repository_name: 'Routario Official Plugin Repository',
            repository_url: 'https://github.com/bkbilly/Routario/tree/main/plugins',
        },
        {
            id: 'custom_sim_provider',
            name: 'Custom M2M SIM Provider',
            version: '1.0.0',
            description: 'Example SIM provider plugin demonstrating BaseSimIntegration registration, credential testing, SIM discovery, and SMS sending.',
            author: 'Routario Community',
            categories: ['sim_providers'],
            category: 'sim_providers',
            icon: 'mdi-sim',
            icon_url: null,
            dependencies: [],
            path: 'examples/custom_sim_provider',
            download_url: 'https://raw.githubusercontent.com/bkbilly/Routario/main/plugins/examples/custom_sim_provider/plugin.json',
            files: ['plugin.json', 'sim_provider.py'],
            requires_restart: false,
            repository_name: 'Routario Official Plugin Repository',
            repository_url: 'https://github.com/bkbilly/Routario/tree/main/plugins',
        },
        {
            id: 'cold_chain_guard',
            manifest: {
                id: 'cold_chain_guard',
                name: 'Cold-Chain & Temperature Guard',
                version: '1.0.0',
                description: 'Real-time temperature and humidity monitoring with spoilage alerts, compliance audit reports, and BLE beacon protocol decoding.',
                author: 'Routario Community',
                categories: ['protocols', 'alerts', 'reports', 'integrations'],
                category: 'protocols',
                icon: 'mdi-snowflake',
                icon_url: null,
                dependencies: [],
                path: 'examples/cold_chain_guard',
                requires_restart: false,
            },
            path: '/app/plugins/installed/cold_chain_guard',
            enabled: true,
            is_loaded: true,
            load_error: null,
            requires_restart: false,
            components: {
                protocols: ['temp_beacon_udp'],
                alerts: ['temperature_breach'],
                reports: ['cold_chain_compliance'],
                integrations: ['sensorcloud_telemetry'],
            },
            usage: {
                total_devices: 1,
                devices: [
                    {
                        id: 1,
                        name: 'Athens Van 12',
                        imei: 'demo-0001',
                        protocol: 'temp_beacon_udp',
                        company_id: 1,
                        company_name: 'Demo Fleet',
                        user_names: ['demo'],
                    },
                ],
                total_alerts: 1,
                alert_rules: [
                    {
                        device_id: 1,
                        device_name: 'Athens Van 12',
                        alert_key: 'temperature_breach',
                        company_name: 'Demo Fleet',
                        user_names: ['demo'],
                        params: { max_temp_c: 4, duration_min: 15 },
                    },
                ],
                total_reports: 0,
                report_schedules: [],
                total_integrations: 0,
                integrations: [],
                summary_text: '1 device, 1 alert',
                in_use: true,
            },
            installed_at: iso(1440),
            update_available: null,
            latest_manifest: null,
        },
        {
            id: 'obd_fuel_eco_analytics',
            manifest: {
                id: 'obd_fuel_eco_analytics',
                name: 'OBD-II Fuel & Eco-Driving Analytics',
                version: '1.0.0',
                description: 'Advanced fuel consumption telemetry analysis, harsh acceleration/braking scoring, and idle fuel waste reporting.',
                author: 'Telematics Lab',
                categories: ['protocols', 'alerts', 'reports'],
                category: 'protocols',
                icon: 'mdi-gas-station',
                icon_url: null,
                dependencies: [],
                path: 'examples/obd_fuel_eco_analytics',
                requires_restart: false,
            },
            path: '/app/plugins/installed/obd_fuel_eco_analytics',
            enabled: true,
            is_loaded: true,
            load_error: null,
            requires_restart: false,
            components: {
                protocols: ['obd2_can_telemetry'],
                alerts: ['fuel_drain_theft'],
                reports: ['fuel_eco_scorecard'],
                integrations: [],
            },
            usage: {
                total_devices: 0,
                devices: [],
                total_alerts: 0,
                alert_rules: [],
                total_reports: 0,
                report_schedules: [],
                total_integrations: 0,
                integrations: [],
                summary_text: 'Not in use',
                in_use: false,
            },
            installed_at: iso(2880),
            update_available: '1.1.0',
            latest_manifest: null,
        },
    ];

    const reportDefs = [
        { key: 'alerts', label: 'Alerts', description: 'Alert history for the selected period. Admins can filter by user.', renderer: 'alerts', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: true, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'audit', label: 'Audit', description: 'System security and admin audit log of logins, configuration changes, and user actions (super admins).', renderer: 'table', needs_date_range: true, supports_vehicle_filter: false, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, super_admin_required: true, schedule_supported: false, schedule_uses_device_filter: false, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'billing', label: 'Billing', description: 'Draft billing usage and totals by company for the selected billing period.', renderer: 'table', needs_date_range: false, supports_vehicle_filter: false, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, company_admin_required: true, schedule_supported: true, schedule_uses_device_filter: false, schedule_uses_user_filter: false, controls: [
            { key: 'period_type', label: 'Billing Period', type: 'select', default: 'year', options: [{ value: 'year', label: 'Year' }, { value: 'month', label: 'Month' }] },
            { key: 'year', label: 'Year', type: 'number', default: now.getFullYear(), min: 1970, max: 2100, step: 1 },
            { key: 'month', label: 'Month', type: 'select', default: now.getMonth() + 1, visible_when: { key: 'period_type', value: 'month' }, options: [
                { value: 1, label: 'January' }, { value: 2, label: 'February' }, { value: 3, label: 'March' }, { value: 4, label: 'April' },
                { value: 5, label: 'May' }, { value: 6, label: 'June' }, { value: 7, label: 'July' }, { value: 8, label: 'August' },
                { value: 9, label: 'September' }, { value: 10, label: 'October' }, { value: 11, label: 'November' }, { value: 12, label: 'December' },
            ] },
        ], schedule_controls: [{ key: 'billing_period', label: 'Billing Period', type: 'select', default: 'this_month', options: [{ value: 'this_year', label: 'This year' }, { value: 'last_year', label: 'Last year' }, { value: 'this_month', label: 'This month' }, { value: 'last_month', label: 'Last month' }] }] },
        { key: 'daily', label: 'Daily Activity', description: 'Trip activity aggregated by day for the whole fleet, each vehicle, or each driver.', renderer: 'daily', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: true, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [{ key: 'group_by', label: 'Daily Breakdown', type: 'select', default: 'fleet', options: [{ value: 'fleet', label: 'Fleet total' }, { value: 'vehicles', label: 'Vehicles' }, { value: 'drivers', label: 'Drivers' }] }], schedule_controls: [] },
        { key: 'drivers', label: 'Driver Activity', description: 'Activity per driver for the selected period - trips, distance, driving time, and top speed.', renderer: 'drivers', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'eco_driving', label: 'Eco-Driving', description: 'Driver safety performance, eco scores (0-100), harsh accelerations, harsh braking, sharp cornering, and speeding metrics.', renderer: 'table', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: true, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'geofences', label: 'Geofence Activity', description: 'Geofence enter and exit activity by vehicle, geofence, event, and recipient.', renderer: 'geofences', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'idle_stop', label: 'Idle & Stops', description: 'Stationary intervals split into engine-on idling and parked stops for the selected vehicles.', renderer: 'table', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [{ key: 'event_filter', label: 'Event Type', type: 'select', default: 'all', options: [{ value: 'all', label: 'Idle & Stops' }, { value: 'idle', label: 'Idle Only (Ignition On)' }, { value: 'stop', label: 'Stops Only (Parked)' }] }, { key: 'min_minutes', label: 'Min Duration (min)', type: 'number', default: 5, min: 1, max: 1440 }], schedule_controls: [] },
        { key: 'logbook', label: 'Logbook', description: 'Fuel, EV charging, service history, and upcoming or overdue maintenance for the selected vehicles.', renderer: 'logbook', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [{ key: 'logbook_type', label: 'Logbook Type', type: 'select', default: 'maintenance', options: [{ value: 'maintenance', label: 'Maintenance' }, { value: 'fuel', label: 'Fuel' }] }], schedule_controls: [] },
        { key: 'sensor_graphs', label: 'Sensor Graphs', description: 'Interactive sensor graphs and data tables for up to 5 vehicles across a date range.', renderer: 'sensor_graphs', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'sensors', label: 'Vehicle Sensors', description: 'Current sensor readings for all vehicles. Enable historical data to view sensor values over a date range.', renderer: 'sensors', needs_date_range: false, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: true, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'sim_cards', label: 'SIM Cards', description: 'SIM card data usage, cost, and session history for assigned vehicles over the selected period.', renderer: 'table', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'sip_calls', label: 'SIP Calls', description: 'Outbound VoIP and SIP voice call history, call duration, status, and destination extensions.', renderer: 'table', needs_date_range: true, supports_vehicle_filter: false, supports_user_filter: true, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: false, schedule_uses_user_filter: true, controls: [], schedule_controls: [] },
        { key: 'sms_commands', label: 'SMS & Commands', description: 'Audit log of device commands (GPRS & SMS) and SIM SMS messages sent during the period.', renderer: 'table', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [{ key: 'channel_filter', label: 'Transport', type: 'select', default: 'all', options: [{ value: 'all', label: 'All (GPRS & SMS)' }, { value: 'sms', label: 'SMS Only' }, { value: 'gprs', label: 'GPRS Only' }] }], schedule_controls: [] },
        { key: 'speeding', label: 'Speeding', description: 'Speeding alert events and road-limit violations for the selected vehicles and period.', renderer: 'table', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'summary', label: 'Fleet Summary', description: 'Totals per vehicle for the selected period - trips, distance, driving time, and top speed.', renderer: 'summary', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'trips', label: 'Trip List', description: 'Individual trips with start/end location, distance, duration, and driver. Click any row to view the route on a map.', renderer: 'trips', needs_date_range: true, supports_vehicle_filter: true, supports_user_filter: false, supports_driver_filter: false, supports_historical_toggle: false, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: false, controls: [], schedule_controls: [] },
        { key: 'users', label: 'User Fleet', description: 'Account readiness by user - vehicle access, push status, notification channels, alert backlog, schedules, and key permissions.', renderer: 'users', needs_date_range: true, supports_vehicle_filter: false, supports_user_filter: true, supports_driver_filter: false, supports_historical_toggle: false, company_admin_required: true, schedule_supported: true, schedule_uses_device_filter: true, schedule_uses_user_filter: true, controls: [], schedule_controls: [] },
    ];

    const alertTypes = {
        speed_tolerance: {
            label: 'Speed Limit Alert', icon: '⚡', severity: 'warning',
            desc: "Fires when the vehicle exceeds the road's actual speed limit by more than the configured tolerance.",
            fields: [
                { key: 'overspeed_percent', label: 'Overspeed Tolerance', field_type: 'number', default: 10, unit: '%', min_value: 0, max_value: 50 },
                { key: 'duration_seconds', label: 'Confirmation Duration', field_type: 'number', default: 15, unit: 'seconds', min_value: 0, max_value: 300 },
                { key: 'min_speed_kmh', label: 'Minimum Speed to Check', field_type: 'number', default: 30, unit: 'km/h', min_value: 0, max_value: 100 },
                { key: 'check_interval_seconds', label: 'Valhalla Query Interval', field_type: 'number', default: 10, unit: 'seconds', min_value: 5, max_value: 60 },
                { key: 'trace_seconds', label: 'Trace Window', field_type: 'number', default: 15, unit: 'seconds', min_value: 5, max_value: 60 },
            ],
        },
        idle_timeout_minutes: {
            label: 'Idle Timeout Alert', icon: '🅿️', severity: 'info',
            desc: 'Fires when the vehicle idles longer than the configured duration.',
            fields: [
                { key: 'timeout_minutes', label: 'Idle Timeout', field_type: 'number', default: 10, unit: 'minutes', min_value: 1, max_value: 120 },
                { key: 'speed_threshold', label: 'Speed Threshold', field_type: 'number', default: 2, unit: 'km/h', min_value: 0, max_value: 10, required: false },
            ],
        },
        geofence_alert: {
            label: 'Geofence Alert', icon: '📍', severity: 'warning',
            desc: 'Fires when the vehicle enters or exits a specific geofence.',
            fields: [
                { key: 'geofence_id', label: 'Geofence', field_type: 'select', default: null, required: true, options: [] },
                { key: 'event_type', label: 'Trigger On', field_type: 'select', default: 'both', required: true, options: [{ value: 'enter', label: 'Enter only' }, { value: 'exit', label: 'Exit only' }, { value: 'both', label: 'Enter & Exit' }] },
            ],
        },
        offline_detection: {
            label: 'Offline Detection', icon: '📴', severity: 'warning',
            desc: 'Fires when the device has not reported for a configurable number of hours.',
            fields: [{ key: 'timeout_hours', label: 'Offline Timeout', field_type: 'number', default: 24, unit: 'hours', min_value: 1, max_value: 720 }],
        },
        towing_threshold_meters: {
            label: 'Towing Alert', icon: '🚨', severity: 'critical',
            desc: 'Fires when the vehicle moves significantly while the ignition is off.',
            fields: [
                { key: 'threshold_meters', label: 'Movement Threshold', field_type: 'number', default: 100, unit: 'meters', min_value: 10, max_value: 1000 },
                { key: 'reset_on_ignition', label: 'Reset anchor when ignition turns on', field_type: 'checkbox', default: true, required: false },
            ],
        },
        low_battery: {
            label: 'Low Battery Alert', icon: '🪫', severity: 'warning',
            desc: 'Fires when the vehicle battery voltage drops below the configured threshold.',
            fields: [
                { key: 'battery_type', label: 'Battery Type', field_type: 'select', default: 'lead_acid', updates_field: 'voltage_threshold', options: [{ value: 'lead_acid', label: 'Lead Acid', threshold: 12.2 }, { value: 'agm', label: 'AGM', threshold: 12.3 }, { value: 'lithium', label: 'Lithium (LiFePO4)', threshold: 13.1 }] },
                { key: 'voltage_threshold', label: 'Voltage Threshold', field_type: 'number', default: 12.2, unit: 'V', min_value: 5, max_value: 32 },
                { key: 'voltage_sensor', label: 'Voltage Sensor', field_type: 'text', default: 'external_voltage' },
            ],
        },
        maintenance_alert: {
            label: 'Maintenance Due', icon: '🔧', severity: 'info',
            desc: 'Fires when a maintenance interval is approaching or due.',
            fields: [
                { key: 'maintenance_type', label: 'Maintenance Type', field_type: 'select', default: 'service', required: true, options: [{ value: 'service', label: '🔧 Service' }, { value: 'oil_change', label: '🛢️ Oil Change' }, { value: 'tire_change', label: '🔄 Tire Change' }, { value: 'brake_service', label: '🛑 Brake Service' }, { value: 'air_filter', label: '💨 Air Filter' }, { value: 'custom', label: '⚙️ Custom' }] },
                { key: 'custom_label', label: 'Custom Label', field_type: 'text', default: '', required: false, show_if: { key: 'maintenance_type', value: 'custom' } },
                { key: 'tracking_mode', label: 'Track By', field_type: 'select', default: 'km', required: true, options: [{ value: 'km', label: 'Mileage only' }, { value: 'days', label: 'Time only' }, { value: 'both', label: 'Either' }] },
                { key: 'next_service_km', label: 'Next Service At', field_type: 'number', default: 0, unit: 'km', min_value: 0, max_value: 9999999, required: true, show_if: { key: 'tracking_mode', values: ['km', 'both'] } },
                { key: 'interval_km', label: 'Repeat Every', field_type: 'number', default: 5000, unit: 'km', min_value: 10, max_value: 100000, required: false, show_if: { key: 'tracking_mode', values: ['km', 'both'] } },
                { key: 'warning_km', label: 'Warn When Within', field_type: 'number', default: 500, unit: 'km', min_value: 10, max_value: 5000, required: false, show_if: { key: 'tracking_mode', values: ['km', 'both'] } },
                { key: 'next_service_date', label: 'Next Service Date', field_type: 'date', default: '', required: true, show_if: { key: 'tracking_mode', values: ['days', 'both'] } },
                { key: 'interval_days', label: 'Repeat Every', field_type: 'number', default: 180, unit: 'days', min_value: 1, max_value: 3650, required: false, show_if: { key: 'tracking_mode', values: ['days', 'both'] } },
                { key: 'warning_days', label: 'Warn When Within', field_type: 'number', default: 14, unit: 'days', min_value: 1, max_value: 365, required: false, show_if: { key: 'tracking_mode', values: ['days', 'both'] } },
            ],
        },
        no_driver: {
            label: 'No / Unexpected Driver', icon: '🧑‍✈️', severity: 'warning',
            desc: 'Fires when the vehicle is moving without the expected driver.',
            fields: [
                { key: 'min_speed', label: 'Minimum speed', field_type: 'number', default: 5, unit: 'km/h', min_value: 0, max_value: 200 },
                { key: 'duration_seconds', label: 'Missing driver duration', field_type: 'number', default: 0, unit: 'seconds', min_value: 0, max_value: 86400, required: false },
                { key: 'expected_driver', label: 'Expected driver', field_type: 'driver_select', default: '', required: false },
            ],
        },
        route_waypoint_skipped: {
            label: 'Route Progress Alert', icon: '🏁', severity: 'warning',
            desc: 'Fires when the vehicle skips an earlier route point or completes the assigned route.',
            fields: [
                { key: 'event_type', label: 'Trigger On', field_type: 'select', default: 'skipped', options: [{ value: 'skipped', label: 'Skipped route point' }, { value: 'completed', label: 'Route completed' }, { value: 'both', label: 'Skipped point or completed route' }] },
                { key: 'point_scope', label: 'Check', field_type: 'select', default: 'all', options: [{ value: 'all', label: 'Stops and waypoints' }, { value: 'stops', label: 'Stops only' }, { value: 'waypoints', label: 'Waypoints only' }], show_if: { key: 'event_type', values: ['skipped', 'both'] } },
            ],
        },
        route_off_route: {
            label: 'Route Deviation Alert', icon: '🧭', severity: 'warning',
            desc: 'Fires when a vehicle remains farther than the configured distance from the route path.',
            fields: [
                { key: 'distance_meters', label: 'Allowed Deviation', field_type: 'number', default: 150, unit: 'meters', min_value: 10, max_value: 5000 },
                { key: 'duration_seconds', label: 'Confirmation Duration', field_type: 'number', default: 60, unit: 'seconds', min_value: 0, max_value: 3600 },
            ],
        },
        __custom__: {
            label: 'Custom Rule', icon: '⚡', severity: 'warning',
            desc: 'Fires when a user-defined rule expression evaluates to true.',
            fields: [
                { key: 'name', label: 'Rule Name', field_type: 'text', default: '', required: true },
                { key: 'rule', label: 'Condition', field_type: 'text', default: '', required: true },
            ],
        },
    };
    const scheduleTriggers = [
        { value: 'time', label: 'Time schedule', alert_type: 'time', icon: '🕒', description: 'Run on a daily, weekly, or monthly time schedule.', source: 'schedule' },
        { value: '__custom__', key: '__custom__', alert_type: 'custom', label: alertTypes.__custom__.label, icon: alertTypes.__custom__.icon, description: alertTypes.__custom__.desc, severity: alertTypes.__custom__.severity, source: 'alert', fields: alertTypes.__custom__.fields },
        { value: 'speed_tolerance', key: 'speed_tolerance', alert_type: 'speeding', label: alertTypes.speed_tolerance.label, icon: alertTypes.speed_tolerance.icon, description: alertTypes.speed_tolerance.desc, severity: alertTypes.speed_tolerance.severity, source: 'alert', fields: alertTypes.speed_tolerance.fields },
        { value: 'idle_timeout_minutes', key: 'idle_timeout_minutes', alert_type: 'idling', label: alertTypes.idle_timeout_minutes.label, icon: alertTypes.idle_timeout_minutes.icon, description: alertTypes.idle_timeout_minutes.desc, severity: alertTypes.idle_timeout_minutes.severity, source: 'alert', fields: alertTypes.idle_timeout_minutes.fields },
        { value: 'geofence_alert', key: 'geofence_alert', alert_type: 'geofence_enter', label: alertTypes.geofence_alert.label, icon: alertTypes.geofence_alert.icon, description: alertTypes.geofence_alert.desc, severity: alertTypes.geofence_alert.severity, source: 'alert', fields: alertTypes.geofence_alert.fields },
        { value: 'offline_detection', key: 'offline_detection', alert_type: 'offline', label: alertTypes.offline_detection.label, icon: alertTypes.offline_detection.icon, description: alertTypes.offline_detection.desc, severity: alertTypes.offline_detection.severity, source: 'alert', fields: alertTypes.offline_detection.fields },
        { value: 'towing_threshold_meters', key: 'towing_threshold_meters', alert_type: 'towing', label: alertTypes.towing_threshold_meters.label, icon: alertTypes.towing_threshold_meters.icon, description: alertTypes.towing_threshold_meters.desc, severity: alertTypes.towing_threshold_meters.severity, source: 'alert', fields: alertTypes.towing_threshold_meters.fields },
        { value: 'maintenance_alert', key: 'maintenance_alert', alert_type: 'maintenance', label: alertTypes.maintenance_alert.label, icon: alertTypes.maintenance_alert.icon, description: alertTypes.maintenance_alert.desc, severity: alertTypes.maintenance_alert.severity, source: 'alert', fields: alertTypes.maintenance_alert.fields },
        { value: 'low_battery', key: 'low_battery', alert_type: 'low_battery', label: alertTypes.low_battery.label, icon: alertTypes.low_battery.icon, description: alertTypes.low_battery.desc, severity: alertTypes.low_battery.severity, source: 'alert', fields: alertTypes.low_battery.fields },
        { value: 'no_driver', key: 'no_driver', alert_type: 'unauthorized_driver', label: alertTypes.no_driver.label, icon: alertTypes.no_driver.icon, description: alertTypes.no_driver.desc, severity: alertTypes.no_driver.severity, source: 'alert', fields: alertTypes.no_driver.fields },
        { value: 'route_waypoint_skipped', key: 'route_waypoint_skipped', alert_type: 'route_waypoint_skipped', label: alertTypes.route_waypoint_skipped.label, icon: alertTypes.route_waypoint_skipped.icon, description: alertTypes.route_waypoint_skipped.desc, severity: alertTypes.route_waypoint_skipped.severity, source: 'alert', fields: alertTypes.route_waypoint_skipped.fields },
        { value: 'route_off_route', key: 'route_off_route', alert_type: 'route_off_route', label: alertTypes.route_off_route.label, icon: alertTypes.route_off_route.icon, description: alertTypes.route_off_route.desc, severity: alertTypes.route_off_route.severity, source: 'alert', fields: alertTypes.route_off_route.fields },
    ];

    function json(data, status = 200) {
        return new Response(JSON.stringify(data), {
            status,
            headers: { 'Content-Type': 'application/json' },
        });
    }

    function text(data, status = 200, contentType = 'text/plain') {
        return new Response(data, { status, headers: { 'Content-Type': contentType } });
    }

    function emptyAudio() {
        return new Response(new Uint8Array(), { status: 200, headers: { 'Content-Type': 'audio/webm' } });
    }

    function pathOf(input) {
        return new URL(typeof input === 'string' ? input : input.url, location.href).pathname;
    }

    function queryOf(input) {
        return new URL(typeof input === 'string' ? input : input.url, location.href).searchParams;
    }

    function methodOf(options = {}) {
        return String(options.method || 'GET').toUpperCase();
    }

    function bodyOf(options = {}) {
        const raw = options.body;
        if (!raw) return {};
        if (raw instanceof FormData) {
            const data = {};
            raw.forEach((value, key) => {
                if (key === 'attachments') {
                    if (!Array.isArray(data.attachments)) data.attachments = [];
                    data.attachments.push(value);
                    return;
                }
                data[key] = value;
            });
            return data;
        }
        if (typeof raw === 'string') {
            try { return JSON.parse(raw || '{}'); } catch { return {}; }
        }
        return raw;
    }

    function runtimeLogPayload(limit = 1000) {
        const records = runtimeLogs.slice(-limit);
        const counts = records.reduce((acc, row) => {
            const level = row.level || 'info';
            acc.total += 1;
            acc[level] = (acc[level] || 0) + 1;
            return acc;
        }, { total: 0, debug: 0, info: 0, warning: 0, error: 0, critical: 0 });
        return { records, counts };
    }

    function demoAttachment(file, ticketId) {
        const name = file?.name || 'demo-attachment.txt';
        const size = Number(file?.size || 2048);
        return {
            name,
            size,
            url: `/uploads/tickets/demo-${ticketId}/${encodeURIComponent(name)}`,
        };
    }

    function ticketUserName(userId) {
        return users.find(u => Number(u.id) === Number(userId))?.username || null;
    }

    function normalizeTicket(ticket) {
        return {
            ...ticket,
            comments: (ticket.comments || []).map(comment => ({ ...comment })),
            attachments: (ticket.attachments || []).map(file => ({ ...file })),
        };
    }

    function touchTicket(ticket) {
        ticket.updated_at = iso(0);
        return ticket;
    }

    function filteredDevices(input) {
        const ids = (queryOf(input).get('device_ids') || '').split(',').map(v => parseInt(v, 10)).filter(Boolean);
        return ids.length ? devices.filter(d => ids.includes(d.id)) : devices;
    }

    function reportPayload(type, input) {
        if (type === 'trips') {
            const devs = filteredDevices(input);
            const driverAddresses = [
                { from: 'Athens Central Depot, Leof. Athinon 45', to: 'Kifisia Logistics Hub, Tatoiou 120' },
                { from: 'Piraeus Port Container Terminal, Gate 2', to: 'Aspropyrgos Industrial Zone, Ag. Georgiou 12' },
                { from: 'Marousi Tech Park, Kifisias 64', to: 'Ellinikon Distribution Center, Poseidonos 22' },
                { from: 'Peristeri Warehouse B, Thivon 180', to: 'Koropi Cargo Terminal, Attikis Odou 15' },
            ];
            const rows = devs.flatMap((d, idx) => {
                const addrs1 = driverAddresses[idx % driverAddresses.length];
                const addrs2 = driverAddresses[(idx + 1) % driverAddresses.length];
                const driver = drivers[idx % drivers.length];
                return [
                    {
                        id: idx * 2 + 1,
                        device_id: d.id,
                        device_name: d.name,
                        license_plate: d.license_plate,
                        driver_id: driver?.id || idx + 1,
                        driver_name: driver?.name || 'Driver',
                        start_time: iso(1440 + idx * 60),
                        end_time: iso(1380 + idx * 60),
                        start_address: addrs1.from,
                        end_address: addrs1.to,
                        start_latitude: 37.9838 + idx * 0.02,
                        start_longitude: 23.7275 + idx * 0.02,
                        end_latitude: 38.0456 + idx * 0.03,
                        end_longitude: 23.8567 + idx * 0.03,
                        distance_km: parseFloat((42.8 + idx * 9.2).toFixed(1)),
                        duration_minutes: 58 + idx * 7,
                        avg_speed: 54 + idx * 2,
                        max_speed: 94 + idx * 3,
                    },
                    {
                        id: idx * 2 + 2,
                        device_id: d.id,
                        device_name: d.name,
                        license_plate: d.license_plate,
                        driver_id: driver?.id || idx + 1,
                        driver_name: driver?.name || 'Driver',
                        start_time: iso(720 + idx * 45),
                        end_time: iso(660 + idx * 45),
                        start_address: addrs2.from,
                        end_address: addrs2.to,
                        start_latitude: 37.9429 + idx * 0.01,
                        start_longitude: 23.6469 + idx * 0.01,
                        end_latitude: 38.0612 + idx * 0.02,
                        end_longitude: 23.5912 + idx * 0.02,
                        distance_km: parseFloat((26.5 + idx * 5.4).toFixed(1)),
                        duration_minutes: 41 + idx * 4,
                        avg_speed: 47 + idx,
                        max_speed: 88 + idx * 2,
                    },
                ];
            });
            const totalDist = rows.reduce((a, r) => a + r.distance_km, 0);
            const totalMin = rows.reduce((a, r) => a + r.duration_minutes, 0);
            const topSpeed = Math.max(...rows.map(r => r.max_speed), 0);
            return {
                type: 'trips',
                columns: [
                    { key: 'start_time', label: 'Start Date', type: 'datetime' },
                    { key: 'device_name', label: 'Vehicle', type: 'text', detail_key: 'license_plate' },
                    { key: 'start_address', label: 'From', type: 'text', max_width: 200 },
                    { key: 'end_address', label: 'To', type: 'text', max_width: 200 },
                    { key: 'distance_km', label: 'Distance (km)', type: 'number', decimals: 1 },
                    { key: 'duration_minutes', label: 'Duration', type: 'duration_minutes' },
                    { key: 'avg_speed', label: 'Avg Speed', type: 'number', decimals: 1, suffix: ' km/h' },
                    { key: 'max_speed', label: 'Top Speed', type: 'number', decimals: 1, suffix: ' km/h' },
                    { key: 'driver_name', label: 'Driver', type: 'text' },
                ],
                summary: [
                    { label: 'Trips', value: rows.length },
                    { label: 'Total Distance (km)', value: `${totalDist.toFixed(1)}` },
                    { label: 'Driving Time (h)', value: `${(totalMin / 60).toFixed(1)}` },
                    { label: 'Top Speed', value: `${topSpeed.toFixed(1)} km/h` },
                ],
                rows,
                default_sort: { key: 'start_time', dir: -1 },
                csv_filename: 'trip_list.csv',
                row_action: { type: 'trip_map' },
            };
        }
        if (type === 'alerts') {
            const rows = [
                { created_at: iso(30), device_name: 'Athens Van 12', alert_type: 'speeding', severity: 'warning', message: 'Vehicle exceeded 90 km/h', is_read: false, username: 'demo' },
                { created_at: iso(300), device_name: 'Piraeus Truck 4', alert_type: 'idling', severity: 'info', message: 'Idling for 12 minutes', is_read: true, username: 'dispatcher' },
            ];
            return table('alerts', rows, [
                ['created_at', 'Time', 'datetime_split'], ['device_name', 'Vehicle'], ['alert_type', 'Type'], ['severity', 'Severity', 'severity'], ['message', 'Message'], ['username', 'User'], ['is_read', 'Status', 'read_status'],
            ], [{ label: 'Total Alerts', value: rows.length }, { label: 'Unread', value: 1 }], { key: 'created_at', dir: -1 });
        }
        if (type === 'users') {
            const rows = users.map(u => ({ username: u.username, email: u.email, assigned_devices: u.id === 1 ? 3 : 1, push_enabled: u.id === 1, notification_channel_count: u.id === 1 ? 2 : 0, webhook_count: 1, unread_alerts: u.id === 1 ? 1 : 0, last_activity: iso(u.id * 45) }));
            return table('users', rows, [
                ['username', 'User'], ['email', 'Email'], ['assigned_devices', 'Devices', 'integer'], ['push_enabled', 'Push', 'bool_active'], ['notification_channel_count', 'Channels', 'integer'], ['webhook_count', 'Webhooks', 'integer'], ['unread_alerts', 'Unread', 'integer'], ['last_activity', 'Last Activity', 'datetime_split'],
            ], [{ label: 'Users', value: rows.length }, { label: 'Unread Alerts', value: 1 }]);
        }
        if (type === 'drivers') {
            const rows = drivers.map((driver, idx) => ({
                driver: driver.name,
                trips: 3 + idx,
                distance_km: 148.4 + idx * 37.2,
                driving_minutes: 214 + idx * 52,
                avg_speed: 47 + idx * 4,
                max_speed: 92 + idx * 5,
                vehicle_count: 1,
                vehicle_list: devices.find(d => d.id === driver.assigned_device_id)?.name || 'Unassigned',
            }));
            return table('drivers', rows, [
                ['driver', 'Driver'], ['trips', 'Trips', 'integer'], ['distance_km', 'Distance (km)', 'number'], ['driving_minutes', 'Drive Time', 'duration_minutes'], ['avg_speed', 'Avg Speed', 'number'], ['max_speed', 'Top Speed', 'number'], ['vehicle_count', 'Vehicles', 'integer'],
            ], [{ label: 'Drivers', value: rows.length }, { label: 'Total Trips', value: rows.reduce((a, r) => a + r.trips, 0) }, { label: 'Distance (km)', value: rows.reduce((a, r) => a + r.distance_km, 0).toFixed(1) }], { key: 'driver', dir: 1 });
        }
        if (type === 'daily') {
            const rows = [
                { date: iso(60).slice(0, 10), trips: 7, distance_km: 238.6, driving_minutes: 312 },
                { date: iso(1500).slice(0, 10), trips: 5, distance_km: 184.2, driving_minutes: 251 },
                { date: iso(2940).slice(0, 10), trips: 6, distance_km: 205.7, driving_minutes: 286 },
            ];
            return table('daily', rows, [
                ['date', 'Date'], ['trips', 'Trips', 'integer'], ['distance_km', 'Distance (km)', 'number'], ['driving_minutes', 'Drive Time', 'duration_minutes'],
            ], [{ label: 'Days', value: rows.length }, { label: 'Total Trips', value: rows.reduce((a, r) => a + r.trips, 0) }, { label: 'Driving Time (h)', value: (rows.reduce((a, r) => a + r.driving_minutes, 0) / 60).toFixed(1) }], { key: 'date', dir: -1 });
        }
        if (type === 'geofences') {
            const rows = [
                { created_at: iso(45), device_id: 1, vehicle: 'Athens Van 12', license_plate: 'ATH-1201', geofence_name: 'Athens Depot Zone', event: 'Exit', severity: 'warning', notification_count: 1, latitude: 37.9841, longitude: 23.7278, message: 'Geofence Exited: Athens Depot Zone', recipients_text: 'demo' },
                { created_at: iso(210), device_id: 2, vehicle: 'Piraeus Truck 4', license_plate: 'PIR-4040', geofence_name: 'Lamia Transit Zone', event: 'Enter', severity: 'info', notification_count: 2, latitude: 38.902, longitude: 22.434, message: 'Geofence Entered: Lamia Transit Zone', recipients_text: 'demo, dispatcher' },
            ];
            return table('geofences', rows, [
                ['created_at', 'Date / Time', 'datetime'], ['vehicle', 'Vehicle'], ['geofence_name', 'Geofence'], ['event', 'Event'], ['severity', 'Severity', 'severity'], ['notification_count', 'Notifications', 'integer'], ['latitude', 'Latitude', 'number'], ['longitude', 'Longitude', 'number'], ['message', 'Message'],
            ], [{ label: 'Events', value: rows.length }, { label: 'Entries', value: 1 }, { label: 'Exits', value: 1 }], { key: 'created_at', dir: -1 });
        }
        if (type === 'logbook') {
            const rows = [
                { date: iso(6000), vehicle: 'Athens Van 12', license_plate: 'ATH-1201', type: 'Service', description: 'Oil and filter service', odometer_km: 24800, cost_cents: 18500, vendor: 'Demo Service Center' },
                { date: iso(4200), vehicle: 'Piraeus Truck 4', license_plate: 'PIR-4040', type: 'Fuel', description: 'Diesel refill', odometer_km: 88080, cost_cents: 9600, vendor: 'Port Fuel Station' },
            ];
            return table('logbook', rows, [
                ['date', 'Date', 'datetime_split'], ['vehicle', 'Vehicle'], ['license_plate', 'Plate'], ['type', 'Type'], ['description', 'Description'], ['odometer_km', 'Odometer (km)', 'number'], ['cost_cents', 'Cost', 'currency_cents'], ['vendor', 'Vendor'],
            ], [{ label: 'Entries', value: rows.length }, { label: 'Total Cost', value: typeof fmtMoneyCents === 'function' ? fmtMoneyCents(rows.reduce((a, r) => a + r.cost_cents, 0)) : '281.00' }], { key: 'date', dir: -1 });
        }
        if (type === 'sensor_graphs') {
            const devs = filteredDevices(input).slice(0, 5);
            const available_sensors = [
                { key: 'speed', label: 'Speed', unit: 'km/h', decimals: 1, type: 'number' },
                { key: 'battery', label: 'Battery', unit: '%', decimals: 0, type: 'number' },
                { key: 'ignition', label: 'Ignition', unit: '', decimals: 0, type: 'bool_on' },
                { key: 'altitude', label: 'Altitude', unit: 'm', decimals: 0, type: 'number' },
                { key: 'fuel_level', label: 'Fuel Level', unit: '%', decimals: 0, type: 'number' },
                { key: 'temperature', label: 'Temperature', unit: '°C', decimals: 1, type: 'number' },
            ];
            const qSensors = (queryOf(input).get('sensors') || '').split(',').filter(Boolean);
            const active_sensors = qSensors.length ? qSensors : ['speed', 'battery', 'ignition'];

            const rows = [];
            const series = devs.map(d => ({ id: d.id, name: d.name, license_plate: d.license_plate, points: [] }));

            for (let i = 24; i >= 0; i--) {
                const t = iso(i * 15);
                devs.forEach((d, idx) => {
                    const speed = Math.max(0, Math.round(50 + Math.sin(i / 2 + idx) * 35 + (idx * 5)));
                    const battery = Math.min(100, Math.max(20, Math.round(90 - (24 - i) * 1.2 - idx * 5)));
                    const ignition = speed > 5 ? 1 : 0;
                    const altitude = Math.round(80 + Math.cos(i / 3 + idx) * 25);
                    const fuel_level = Math.max(10, Math.round(85 - (24 - i) * 1.1 - idx * 8));
                    const temperature = parseFloat((22.5 + Math.sin(i / 4 + idx) * 4).toFixed(1));

                    const point = { time: t };
                    const row = { device_id: d.id, vehicle: d.name, license_plate: d.license_plate, time: t };

                    if (active_sensors.includes('speed')) { point.speed = speed; row.speed = speed; }
                    if (active_sensors.includes('battery')) { point.battery = battery; row.battery = battery; }
                    if (active_sensors.includes('ignition')) { point.ignition = ignition; row.ignition = ignition; }
                    if (active_sensors.includes('altitude')) { point.altitude = altitude; row.altitude = altitude; }
                    if (active_sensors.includes('fuel_level')) { point.fuel_level = fuel_level; row.fuel_level = fuel_level; }
                    if (active_sensors.includes('temperature')) { point.temperature = temperature; row.temperature = temperature; }

                    rows.push(row);
                    series[idx].points.push(point);
                });
            }

            const columns = [
                { key: 'vehicle', label: 'Vehicle', type: 'text' },
                { key: 'time', label: 'GPS Time', type: 'datetime' },
            ];
            active_sensors.forEach(k => {
                const s = available_sensors.find(x => x.key === k) || { label: k, unit: '', decimals: 1, type: 'number' };
                columns.push({
                    key: k,
                    label: s.label + (s.unit ? ` (${s.unit})` : ''),
                    type: s.type,
                    decimals: s.decimals,
                    suffix: s.unit ? ` ${s.unit}` : ''
                });
            });

            return {
                type: 'sensor_graphs',
                columns,
                summary: [
                    { label: 'Vehicles', value: devs.length },
                    { label: 'Active Sensors', value: active_sensors.length },
                    { label: 'Total Points', value: rows.length },
                ],
                rows,
                available_sensors,
                active_sensors,
                vehicles: devs.map(d => ({ id: d.id, name: d.name, license_plate: d.license_plate })),
                series,
                default_sort: { key: 'time', dir: -1 },
                csv_filename: 'sensor_graphs.csv'
            };
        }
        if (type === 'sim_cards') {
            const devs = filteredDevices(input);
            const simList = (demoSimCards && demoSimCards.length) ? demoSimCards : [
                { id: 1, phone_number: '+306981234567', iccid: '8930000000000000001', provider_id: '1nce', plan_name: '1NCE IoT Lifetime 500MB', account_label: '1NCE Core', balance: 10.00, remaining_data_mb: 412.50, currency: 'EUR', expiry_date: '2030-12-31', device_id: devs[0]?.id || 1 },
                { id: 2, phone_number: '+306987654321', iccid: '8930000000000000002', provider_id: 'thingsmobile', plan_name: 'ThingsMobile Unlimited EU', account_label: 'ThingsMobile Corp', balance: 25.40, remaining_data_mb: 850.00, currency: 'EUR', expiry_date: '2028-06-30', device_id: devs[1]?.id || 2 },
                { id: 3, phone_number: '+306912345678', iccid: '8930000000000000003', provider_id: 'iotsim_gr', plan_name: 'IoTSim Fleet Standard', account_label: 'IoTSim GR Account', balance: 14.50, remaining_data_mb: 620.00, currency: 'EUR', expiry_date: '2027-09-15', device_id: devs[2]?.id || 3 },
                { id: 4, phone_number: '+306900112233', iccid: '8930000000000000004', provider_id: null, plan_name: 'Manual Fleet SIM', account_label: 'Cosmote Backup', balance: null, remaining_data_mb: null, currency: 'EUR', expiry_date: '2029-01-01', device_id: devs[3]?.id || 4 },
            ];
            const rows = simList.map((sc, idx) => {
                const dev = devs.find(d => d.id === sc.device_id) || devs[idx % devs.length] || { name: 'Vehicle', license_plate: 'ABC-1234' };
                const mb = (18.4 + idx * 7.6);
                const cost = (1.84 + idx * 0.76);
                return {
                    vehicle: dev.name || '-',
                    license_plate: dev.license_plate || null,
                    phone_number: sc.phone_number,
                    provider: sc.provider_id || 'Manual',
                    account_label: sc.account_label || '-',
                    plan_name: sc.plan_name || '-',
                    balance: sc.balance,
                    remaining_data_mb: sc.remaining_data_mb,
                    currency: sc.currency || 'EUR',
                    data_usage_mb: mb,
                    cost: cost,
                    expiry_date: sc.expiry_date || null,
                    status: 'Active',
                    status_error: null,
                };
            });
            const totalMb = rows.reduce((a, r) => a + (r.data_usage_mb || 0), 0);
            const totalCost = rows.reduce((a, r) => a + (r.cost || 0), 0);
            return {
                type: 'sim_cards',
                columns: [
                    { key: 'vehicle', label: 'Vehicle', type: 'text', detail_key: 'license_plate' },
                    { key: 'phone_number', label: 'Phone / MSISDN', type: 'text' },
                    { key: 'provider', label: 'Provider', type: 'provider' },
                    { key: 'plan_name', label: 'Plan', type: 'text' },
                    { key: 'data_usage_mb', label: 'Data (MB)', type: 'number', decimals: 2, suffix: ' MB' },
                    { key: 'cost', label: 'Cost', type: 'number', decimals: 2 },
                    { key: 'balance', label: 'Balance', type: 'number', decimals: 2 },
                    { key: 'remaining_data_mb', label: 'Remaining Data', type: 'number', decimals: 2, suffix: ' MB', empty: '—' },
                    { key: 'expiry_date', label: 'Expiry', type: 'date', empty: '—' },
                    { key: 'status', label: 'Status', type: 'status' },
                ],
                summary: [
                    { label: 'Assigned SIMs', value: rows.length },
                    { label: 'Total Data Usage', value: `${totalMb.toFixed(2)} MB` },
                    { label: 'Total Cost', value: `${totalCost.toFixed(2)} EUR` },
                ],
                rows,
                default_sort: { key: 'data_usage_mb', dir: -1 },
                csv_filename: 'sim_cards.csv',
            };
        }
        if (type === 'speeding') {
            const devs = filteredDevices(input);
            const rows = [
                { created_at: iso(1.5), vehicle: devs[0]?.name || 'Alpha Van', license_plate: devs[0]?.license_plate || 'IKA-4821', speed_kmh: 98.4, limit_kmh: 80, excess_kmh: 18.4, severity: 'warning', message: 'Speeding: 98.4 km/h — road limit 80 km/h (+10% tolerance = 88 km/h).' },
                { created_at: iso(4.2), vehicle: devs[1]?.name || 'Bravo Truck', license_plate: devs[1]?.license_plate || 'ZKB-9104', speed_kmh: 64.0, limit_kmh: 50, excess_kmh: 14.0, severity: 'warning', message: 'Speeding: 64.0 km/h — road limit 50 km/h (+10% tolerance = 55 km/h).' },
            ];
            return {
                type: 'speeding',
                columns: [
                    { key: 'created_at', label: 'Date / Time', type: 'datetime' },
                    { key: 'vehicle', label: 'Vehicle', type: 'text', detail_key: 'license_plate' },
                    { key: 'speed_kmh', label: 'Speed', type: 'number', decimals: 1, suffix: ' km/h' },
                    { key: 'limit_kmh', label: 'Limit', type: 'number', decimals: 0, suffix: ' km/h' },
                    { key: 'excess_kmh', label: 'Over Limit', type: 'number', decimals: 1, suffix: ' km/h' },
                    { key: 'severity', label: 'Severity', type: 'severity' },
                    { key: 'message', label: 'Details', type: 'text', max_width: 280 },
                ],
                summary: [
                    { label: 'Speeding Events', value: rows.length, tone: 'warning' },
                    { label: 'Vehicles', value: new Set(rows.map(r => r.vehicle)).size },
                    { label: 'Peak Speed', value: '98.4 km/h' },
                ],
                rows,
                default_sort: { key: 'created_at', dir: -1 },
                csv_filename: 'speeding.csv',
            };
        }
        if (type === 'idle_stop') {
            const ef = queryOf(input).get('event_filter') || 'all';
            const devs = filteredDevices(input);
            const allRows = [
                { vehicle: devs[0]?.name || 'Alpha Van', license_plate: devs[0]?.license_plate || 'IKA-4821', event_type: 'Idle', start_time: iso(3.0), end_time: iso(2.7), duration_min: 18.0, coordinates: '37.98380, 23.72750' },
                { vehicle: devs[1]?.name || 'Bravo Truck', license_plate: devs[1]?.license_plate || 'ZKB-9104', event_type: 'Stop', start_time: iso(5.5), end_time: iso(4.5), duration_min: 60.0, coordinates: '37.97150, 23.72670' },
            ];
            const rows = allRows.filter(r => ef === 'all' || r.event_type.toLowerCase() === ef);
            return {
                type: 'idle_stop',
                columns: [
                    { key: 'vehicle', label: 'Vehicle', type: 'text', detail_key: 'license_plate' },
                    { key: 'event_type', label: 'Type', type: 'text' },
                    { key: 'start_time', label: 'Start', type: 'datetime' },
                    { key: 'end_time', label: 'End', type: 'datetime' },
                    { key: 'duration_min', label: 'Duration', type: 'number', decimals: 1, suffix: ' min' },
                    { key: 'coordinates', label: 'Location', type: 'text' },
                ],
                summary: [
                    { label: 'Total Events', value: rows.length },
                    { label: 'Idle Events', value: rows.filter(r => r.event_type === 'Idle').length, tone: 'warning' },
                    { label: 'Total Idle', value: `${rows.filter(r => r.event_type === 'Idle').reduce((s, r) => s + r.duration_min, 0).toFixed(0)} min` },
                    { label: 'Stop Events', value: rows.filter(r => r.event_type === 'Stop').length },
                    { label: 'Total Stopped', value: `${rows.filter(r => r.event_type === 'Stop').reduce((s, r) => s + r.duration_min, 0).toFixed(0)} min` },
                ],
                rows,
                default_sort: { key: 'start_time', dir: -1 },
                csv_filename: 'idle_stop.csv',
            };
        }
        if (type === 'sms_commands') {
            const cf = queryOf(input).get('channel_filter') || 'all';
            const devs = filteredDevices(input);
            const allRows = [
                { timestamp: iso(0.4), vehicle: devs[0]?.name || 'Alpha Van', license_plate: devs[0]?.license_plate || 'IKA-4821', source: 'Command Queue', transport: 'SMS', command_type: 'getparam', payload: '1000;1001;1002', status: 'Sent', response: null },
                { timestamp: iso(1.2), vehicle: devs[0]?.name || 'Alpha Van', license_plate: devs[0]?.license_plate || 'IKA-4821', source: 'Command Queue', transport: 'GPRS', command_type: 'getver', payload: 'getver', status: 'Acked', response: 'Ver:03.29.00.Rev.18 FMC920' },
                { timestamp: iso(2.5), vehicle: devs[1]?.name || 'Bravo Truck', license_plate: devs[1]?.license_plate || 'ZKB-9104', source: 'SIM SMS (admin)', transport: 'SMS', command_type: 'sms', payload: '  getgps', status: 'Sent', response: 'Accepted by carrier' },
            ];
            const rows = allRows.filter(r => cf === 'all' || r.transport.toLowerCase() === cf);
            return {
                type: 'sms_commands',
                columns: [
                    { key: 'timestamp', label: 'Date / Time', type: 'datetime' },
                    { key: 'vehicle', label: 'Vehicle / Number', type: 'text', detail_key: 'license_plate' },
                    { key: 'source', label: 'Source', type: 'text' },
                    { key: 'transport', label: 'Transport', type: 'text' },
                    { key: 'command_type', label: 'Type', type: 'text' },
                    { key: 'payload', label: 'Command / Message', type: 'text', max_width: 260 },
                    { key: 'status', label: 'Status', type: 'text' },
                    { key: 'response', label: 'Response', type: 'text', max_width: 220 },
                ],
                summary: [
                    { label: 'Total Entries', value: rows.length },
                    { label: 'SMS', value: rows.filter(r => r.transport === 'SMS').length },
                    { label: 'GPRS', value: rows.filter(r => r.transport === 'GPRS').length },
                    { label: 'Acked', value: rows.filter(r => r.status === 'Acked').length, tone: 'success' },
                ],
                rows,
                default_sort: { key: 'timestamp', dir: -1 },
                csv_filename: 'sms_commands.csv',
            };
        }
        if (type === 'sensors') {
            const isHistorical = queryOf(input).get('historical') === 'true';
            if (!isHistorical) {
                const rows = filteredDevices(input).map(d => ({
                    id: d.id,
                    name: d.name,
                    license_plate: d.license_plate,
                    current_driver_name: d.state?.current_driver?.name || null,
                    last_update: d.state?.last_update || iso(5),
                    ignition_on: d.state?.ignition_on ?? true,
                    last_speed: d.state?.last_speed ?? 48.5,
                    last_altitude: d.state?.last_altitude ?? 120,
                    sensor__fuel_level: d.state?.sensors?.fuel_level ?? 74,
                    sensor__battery_voltage: d.state?.sensors?.battery_voltage ?? 13.8,
                    sensor__temperature: d.state?.sensors?.temperature ?? 24.1,
                    sensor__satellites: d.state?.sensors?.last_known_satellites ?? 12,
                }));
                return {
                    type: 'sensors',
                    historical: false,
                    columns: [
                        { key: 'name', label: 'Vehicle', type: 'text' },
                        { key: 'license_plate', label: 'Plate', type: 'text' },
                        { key: 'current_driver_name', label: 'Driver', type: 'text' },
                        { key: 'last_update', label: 'Last Seen', type: 'datetime' },
                        { key: 'ignition_on', label: 'Ignition', type: 'bool_on' },
                        { key: 'last_speed', label: 'Speed', type: 'number', decimals: 1, suffix: ' km/h' },
                        { key: 'last_altitude', label: 'Altitude', type: 'number', decimals: 0, suffix: ' m' },
                        { key: 'sensor__fuel_level', label: 'fuel_level', type: 'auto' },
                        { key: 'sensor__battery_voltage', label: 'battery_voltage', type: 'auto' },
                        { key: 'sensor__temperature', label: 'temperature', type: 'auto' },
                        { key: 'sensor__satellites', label: 'satellites', type: 'auto' },
                    ],
                    summary: [
                        { label: 'Vehicles', value: rows.length },
                        { label: 'Online', value: rows.filter(r => r.last_update).length },
                    ],
                    rows,
                    default_sort: { key: 'name', dir: 1 },
                    csv_filename: 'vehicle_sensors.csv',
                };
            } else {
                const devs = filteredDevices(input);
                const rows = [];
                for (let i = 20; i >= 0; i--) {
                    const t = iso(i * 30);
                    const serverT = iso(i * 30 - 2);
                    devs.forEach((d, idx) => {
                        rows.push({
                            device_id: d.id,
                            vehicle: d.name,
                            time: t,
                            gps_time: t,
                            server_time: serverT,
                            time_diff: 2.0,
                            driver_name: drivers[idx % drivers.length]?.name || 'Driver',
                            ignition: (i % 3 !== 0),
                            speed: Math.max(0, Math.round(45 + Math.sin(i + idx) * 30)),
                            altitude: 90 + idx * 15,
                            sensor__fuel_level: Math.max(10, 80 - i),
                            sensor__battery_voltage: 13.6,
                            sensor__temperature: 22.0 + idx,
                        });
                    });
                }
                return {
                    type: 'sensors',
                    historical: true,
                    columns: [
                        { key: 'vehicle', label: 'Vehicle', type: 'text' },
                        { key: 'gps_time', label: 'GPS Time', type: 'datetime' },
                        { key: 'server_time', label: 'Server Time', type: 'datetime' },
                        { key: 'time_diff', label: 'Time Difference', type: 'time_diff' },
                        { key: 'driver_name', label: 'Driver', type: 'text' },
                        { key: 'ignition', label: 'Ignition', type: 'bool_on' },
                        { key: 'speed', label: 'Speed', type: 'number', decimals: 1, suffix: ' km/h' },
                        { key: 'altitude', label: 'Altitude', type: 'number', decimals: 0, suffix: ' m' },
                        { key: 'sensor__fuel_level', label: 'fuel_level', type: 'auto' },
                        { key: 'sensor__battery_voltage', label: 'battery_voltage', type: 'auto' },
                        { key: 'sensor__temperature', label: 'temperature', type: 'auto' },
                    ],
                    summary: [
                        { label: 'Vehicles', value: devs.length },
                        { label: 'Total Records', value: rows.length },
                    ],
                    rows,
                    default_sort: { key: 'gps_time', dir: -1 },
                    csv_filename: 'vehicle_sensors_history.csv',
                };
            }
        }
        if (type === 'summary') {
            const rows = filteredDevices(input).map((d, idx) => ({
                device_id: d.id,
                device_name: d.name,
                license_plate: d.license_plate,
                driver_name: d.state?.current_driver?.name || drivers[idx % drivers.length]?.name || null,
                trips: 4 + idx * 2,
                distance_km: parseFloat((180.5 + idx * 42.3).toFixed(1)),
                driving_minutes: 245 + idx * 55,
                max_speed: 104 - idx * 4,
                avg_speed: 52 + idx * 3,
            }));
            const totalTrips = rows.reduce((a, r) => a + r.trips, 0);
            const totalDist = parseFloat(rows.reduce((a, r) => a + r.distance_km, 0).toFixed(1));
            const totalMin = rows.reduce((a, r) => a + r.driving_minutes, 0);
            const topSpeed = Math.max(...rows.map(r => r.max_speed), 0);
            return {
                type: 'summary',
                columns: [
                    { key: 'device_name', label: 'Vehicle', type: 'text' },
                    { key: 'license_plate', label: 'Plate', type: 'text' },
                    { key: 'driver_name', label: 'Driver', type: 'text' },
                    { key: 'trips', label: 'Trips', type: 'integer' },
                    { key: 'distance_km', label: 'Distance (km)', type: 'number', decimals: 1 },
                    { key: 'driving_minutes', label: 'Drive Time', type: 'duration_minutes' },
                    { key: 'avg_speed', label: 'Avg Speed', type: 'number', decimals: 1, suffix: ' km/h' },
                    { key: 'max_speed', label: 'Top Speed', type: 'number', decimals: 1, suffix: ' km/h' },
                ],
                summary: [
                    { label: 'Vehicles', value: rows.length },
                    { label: 'Total Trips', value: totalTrips },
                    { label: 'Total Distance (km)', value: totalDist },
                    { label: 'Driving Time (h)', value: (totalMin / 60).toFixed(1) },
                    { label: 'Top Speed (km/h)', value: topSpeed },
                ],
                rows,
                total_row: {
                    device_name: 'Total',
                    trips: totalTrips,
                    distance_km: totalDist,
                    driving_minutes: totalMin,
                    avg_speed: null,
                    max_speed: topSpeed,
                },
                default_sort: { key: 'device_name', dir: 1 },
                csv_filename: 'fleet_summary.csv',
            };
        }
        if (type === 'audit') {
            const rows = [
                { created_at: iso(25), action: 'route.updated', actor: 'demo', actor_user_id: 1, company: 'Demo Fleet', company_id: 1, target: 'planned_route 1', ip_address: '127.0.0.1', metadata_text: 'status: active' },
                { created_at: iso(140), action: 'billing.plan_updated', actor: 'demo', actor_user_id: 1, company: 'Demo Fleet', company_id: 1, target: 'billing_plan 1', ip_address: '127.0.0.1', metadata_text: 'plan: Fleet Starter' },
            ];
            return table('audit', rows, [
                ['created_at', 'Time', 'datetime'], ['action', 'Action'], ['actor', 'User'], ['company', 'Company'], ['target', 'Target'], ['ip_address', 'IP'], ['metadata_text', 'Metadata'],
            ], [{ label: 'Events', value: rows.length }, { label: 'Actions', value: rows.length }], { key: 'created_at', dir: -1 });
        }
        if (type === 'sip_calls') {
            const rows = [
                { id: 1, created_at: iso(15), recipient: '+306912345678', caller: 'routario-alert', status: 'completed', duration_seconds: 42, ring_duration_seconds: 6, server: 'sip.routario.net:5060', message: 'Alert: Vehicle 101 exceeded speed limit (112 km/h in 80 zone)', user: 'demo', company: 'Demo Fleet' },
                { id: 2, created_at: iso(180), recipient: '+306987654321', caller: 'routario-alert', status: 'completed', duration_seconds: 28, ring_duration_seconds: 4, server: 'sip.routario.net:5060', message: 'Alert: Geofence Central Depot exit detected', user: 'demo', company: 'Demo Fleet' },
                { id: 3, created_at: iso(360), recipient: '+306900112233', caller: 'routario-alert', status: 'no_answer', duration_seconds: 0, ring_duration_seconds: 25, server: 'sip.routario.net:5060', message: 'Alert: SOS panic button triggered for Vehicle 204', user: 'demo', company: 'Demo Fleet' },
                { id: 4, created_at: iso(720), recipient: '+306944556677', caller: 'routario-alert', status: 'busy', duration_seconds: 0, ring_duration_seconds: 3, server: 'sip.routario.net:5060', message: 'Alert: Vehicle 302 low battery warning', user: 'demo', company: 'Demo Fleet' },
                { id: 5, created_at: iso(1440), recipient: '+306999887766', caller: 'routario-alert', status: 'completed', duration_seconds: 35, ring_duration_seconds: 8, server: 'sip.routario.net:5060', message: 'Alert: Harsh braking event detected on Highway A1', user: 'demo', company: 'Demo Fleet' },
            ];
            const answered = rows.filter(r => r.status === 'completed');
            const totalDuration = answered.reduce((acc, r) => acc + r.duration_seconds, 0);
            const avgDuration = answered.length ? Math.round(totalDuration / answered.length) : 0;
            return table('sip_calls', rows, [
                ['created_at', 'Date / Time', 'datetime'],
                ['recipient', 'Recipient', 'text'],
                ['caller', 'Caller', 'text'],
                ['status', 'Status', 'status'],
                ['duration_seconds', 'Call Duration', 'duration_seconds'],
                ['ring_duration_seconds', 'Ring Duration', 'duration_seconds'],
                ['server', 'SIP Server', 'text'],
                ['message', 'Message', 'text'],
                ['user', 'User', 'text'],
                ['company', 'Company', 'text'],
            ], [
                { label: 'Total Calls', value: rows.length },
                { label: 'Answered', value: answered.length, tone: 'success' },
                { label: 'Unanswered / Failed', value: rows.length - answered.length, tone: 'danger' },
                { label: 'Total Duration', value: `${totalDuration}s` },
                { label: 'Avg Duration', value: `${avgDuration}s` },
            ], { key: 'created_at', dir: -1 });
        }
        if (type === 'billing') {
            const company = demoCompanies[0];
            const plan = billingPlans.find(p => p.id === company.billing_plan_id);
            const rows = [
                { company_id: company.id, company_name: company.name, period_key: `year:${now.getFullYear()}`, period_label: String(now.getFullYear()), plan_name: plan?.name || 'No plan', active_devices: devices.length, positions: 384200, api_calls: 12840, voip_calls: 42, total_display_cents: 64200, currency: 'EUR' },
            ];
            const payload = table('billing', rows, [
                ['company_name', 'Company'], ['period_label', 'Period'], ['plan_name', 'Plan'], ['active_devices', 'Active Devices', 'integer'], ['positions', 'Positions', 'integer'], ['api_calls', 'API Calls', 'integer'], ['voip_calls', 'VoIP Calls', 'integer'], ['total_display_cents', 'Draft Total', 'currency_cents'],
            ], [{ label: 'Companies', value: rows.length }, { label: 'Draft Total', value: '€642.00' }], { key: 'company_name', dir: 1 });
            payload.row_action = { type: 'billing_detail', label: 'View billing details' };
            return payload;
        }
    }

    function table(type, rows, columns, summary = [], defaultSort = null) {
        return {
            type,
            columns: columns.map(([key, label, colType]) => ({ key, label, type: colType || 'text' })),
            summary,
            rows,
            default_sort: defaultSort || { key: columns[0][0], dir: 1 },
            csv_filename: `${type}_demo.csv`,
        };
    }

    function historyPositions(params = {}) {
        const deviceId = parseInt(params.device_id || '1', 10);
        const d = devices.find(item => item.id === deviceId) || devices[0];
        const baseLat = d.state.last_latitude;
        const baseLng = d.state.last_longitude;
        return Array.from({ length: 16 }, (_, i) => {
            const time = iso(240 - i * 10);
            return {
                type: 'Feature',
                geometry: {
                    type: 'Point',
                    coordinates: [baseLng + i * 0.003, baseLat + i * 0.002],
                },
                properties: {
                    id: i + 1,
                    device_id: d.id,
                    time,
                    device_time: time,
                    server_time: iso(239 - i * 10),
                    speed: 35 + (i % 5) * 8,
                    course: (d.state.last_course + i * 8) % 360,
                    altitude: 80 + i,
                    satellites: 12,
                    ignition: i % 4 !== 0,
                    trip_id: i < 8 ? 101 : 102,
                    driver_name: d.state.current_driver?.name || null,
                    sensors: { ...d.state.sensors, rpm: 1800 + i * 45, fuel_level: Math.max(20, 62 - i) },
                },
            };
        });
    }

    function historyTrips(deviceId) {
        const d = devices.find(item => item.id === deviceId) || devices[0];
        const driverName = 'Nikos Demo';
        const driverAvatar = '/icons/default-driver.svg';
        return [
            {
                id: 102,
                device_id: d.id,
                device_name: d.name,
                driver_name: driverName,
                driver_avatar_url: driverAvatar,
                start_time: iso(160),
                end_time: iso(90),
                distance_km: 12.4,
                duration_minutes: 70,
                max_speed: 72,
                avg_speed: 39,
            },
            {
                id: 101,
                device_id: d.id,
                device_name: d.name,
                driver_name: driverName,
                driver_avatar_url: driverAvatar,
                start_time: iso(240),
                end_time: iso(170),
                distance_km: 10.8,
                duration_minutes: 70,
                max_speed: 68,
                avg_speed: 36,
            },
        ];
    }

    async function mockFetch(input, options = {}) {
        const url = new URL(typeof input === 'string' ? input : input.url, location.href);
        const path = url.pathname;
        const method = methodOf(options);
        const body = bodyOf(options);

        if (path.endsWith('/api/login') && method === 'POST') {
            if ((body.username === 'demo' || body.username === 'demo@routario.local') && body.password === 'demo') {
                return json({ access_token: 'demo-token', user_id: 1, username: 'demo', is_admin: true, is_company_admin: true, company_id: null, units: 'metric', currency: 'EUR', theme: DEMO_USER.theme || 'dark', permissions: DEMO_USER.permissions });
            }
            if ((body.username === 'fleetadmin' || body.username === 'fleetadmin@routario.local') && body.password === 'demo') {
                const user = users.find(u => u.username === 'fleetadmin');
                return json({ access_token: 'demo-company-admin-token', user_id: user.id, username: user.username, is_admin: false, is_company_admin: true, company_id: 1, units: user.units, currency: user.currency, theme: user.theme || 'dark', permissions: user.permissions });
            }
            return json({ detail: 'Invalid credentials' }, 401);
        }
        if (path.endsWith('/health/ready')) return json({ ok: true, checks: { database: { ok: true, latency_ms: 2, database_type: 'mock', storage_bytes: 5898240, storage_human: '5.62 MB' }, redis: { ok: true, optional: true, mode: 'in_process' }, runtime: { ok: true, app_version: 'demo', python_version: 'n/a', uptime_seconds: 3600 } } });
        if (path.includes('/branding/')) return json({ app_name: 'Routario Demo', branding_version: 1, icon_url: null });
        if (!path.includes('/api/')) return null;

        const apiPath = path.slice(path.indexOf('/api/') + 4);
        if (apiPath === '/system-settings/public') {
            const smtpItem = demoSystemSettingsCategories['Email & SMTP Notifications']?.find(i => i.key === 'smtp_enabled');
            const smtpEnabled = smtpItem ? (smtpItem.value === true || String(smtpItem.value).toLowerCase() === 'true' || smtpItem.value === 1) : false;
            const voipItem = demoSystemSettingsCategories['VoIP & SIP Voice Calls']?.find(i => i.key === 'voip_enabled');
            const voipEnabled = voipItem ? (voipItem.value === true || String(voipItem.value).toLowerCase() === 'true' || voipItem.value === 1) : false;
            return json({
                history_batch_size: 2000,
                history_max_api_limit: 10000,
                trip_min_distance_km: 0.1,
                trip_min_duration_seconds: 60,
                llm_enabled: true,
                smtp_enabled: smtpEnabled,
                voip_enabled: voipEnabled,
            });
        }
        if (apiPath === '/system-settings') {
            if (method === 'POST' || method === 'PUT') {
                const settingsToUpdate = body.settings || (body.key ? { [body.key]: body.value } : {});
                for (const [key, value] of Object.entries(settingsToUpdate)) {
                    for (const catList of Object.values(demoSystemSettingsCategories)) {
                        const item = catList.find(i => i.key === key);
                        if (item) {
                            item.value = value;
                            item.has_value = Boolean(value);
                            break;
                        }
                    }
                }
                return json({ status: 'ok', message: 'System settings saved successfully!' });
            }
            return json({ categories: demoSystemSettingsCategories });
        }
        if (apiPath.startsWith('/system/version')) {
            return json({
                current_version: '2026.10.0',
                latest_version: '2026.10.0',
                update_available: false,
                has_newer_release: false,
                commits_behind: 0,
                release_name: 'Release 2026.10.0',
                release_url: 'https://github.com/bkbilly/Routario/releases/tag/2026.10.0',
                release_notes: '### Release 2026.10.0\n\n- Real-time alert toast & notification cross-page dismissal sync\n- Web push dismiss enhancements\n- Performance improvements and stability fixes',
                newer_releases: [
                    {
                        tag: '2026.10.0',
                        name: '2026.10.0',
                        html_url: 'https://github.com/bkbilly/Routario/releases/tag/2026.10.0',
                        published_at: '2026-10-04T17:44:00Z',
                        body: '## 🌟 Highlights & What\'s New\n\n### 🔔 Real-time Alerts & Push Sync\n- **Toast Synchronization**: Real-time alert toasts synchronize across multiple browser tabs automatically.\n- **Web Push Action Buttons**: Dismiss notifications directly from system tray push notifications.\n- **Security & Integrity**: Cascading permission validation and role-based checks.',
                    }
                ],
                newer_count: 0,
                deployment: {
                    mode: 'git',
                    is_docker: false,
                    has_git: true,
                    can_auto_update: true,
                    description: 'Demo environment (Mock Git)',
                    manual_command: 'git pull && pip install -r requirements.txt',
                },
                version_details: {
                    version: '2026.10.0',
                    commit: 'demo',
                    git_describe: '2026.10.0-demo',
                    git_branch: 'main',
                },
            });
        }
        if (apiPath === '/system/update/status') {
            return json({
                status: 'idle',
                stage: '',
                progress: 0,
                target_version: '2026.10.0',
                logs: ['[Demo Mode] System update simulation ready.'],
                error: null,
            });
        }
        if (apiPath === '/system/update' && method === 'POST') {
            return json({
                ok: true,
                message: 'Demo mode: Update simulated successfully.',
            });
        }
        if (apiPath.match(/^\/users\/\d+\/notify$/)) {
            return json({ status: 'sent', push_delivered: true });
        }
        if (apiPath === '/users/me' || apiPath === '/users/1' || apiPath.match(/^\/users\/\d+$/)) {
            const uid = apiPath === '/users/me' ? 1 : Number(apiPath.split('/').pop());
            const targetUser = users.find(u => u.id === uid) || (uid === 1 ? DEMO_USER : null);
            if (!targetUser) return json({ detail: 'User not found' }, 404);
            if (method === 'DELETE') {
                const idx = users.findIndex(u => u.id === uid);
                if (idx >= 0) users.splice(idx, 1);
                return json({ status: 'deleted' });
            }
            if (method === 'PUT' || method === 'PATCH') {
                if (Array.isArray(body.webhook_urls)) targetUser.webhook_urls = body.webhook_urls;
                if (Array.isArray(body.notification_channels)) targetUser.notification_channels = body.notification_channels;
                if (body.units !== undefined) targetUser.units = body.units;
                if (body.currency !== undefined) targetUser.currency = body.currency;
                if (body.theme !== undefined) targetUser.theme = body.theme;
                if (body.time_format !== undefined) targetUser.time_format = body.time_format;
                if (body.date_format !== undefined) targetUser.date_format = body.date_format;
                if (body.sidebar_compact !== undefined) targetUser.sidebar_compact = body.sidebar_compact;
                if (body.email !== undefined) targetUser.email = body.email;
                if (body.username !== undefined) targetUser.username = body.username;
                if (body.phone_number !== undefined) targetUser.phone_number = body.phone_number;
                if (body.is_admin !== undefined) targetUser.is_admin = Boolean(body.is_admin);
                if (body.is_company_admin !== undefined) targetUser.is_company_admin = Boolean(body.is_company_admin);
                if (body.company_id !== undefined) {
                    targetUser.company_id = body.company_id;
                    const drv = drivers.find(d => d.user_id === targetUser.id);
                    if (drv) drv.company_id = targetUser.company_id;
                }
                if (body.permissions !== undefined) targetUser.permissions = body.permissions;
            }
            return json(targetUser);
        }
        if (apiPath === '/users') {
            if (method === 'POST') {
                const newUser = {
                    id: Date.now(),
                    username: body.username,
                    email: body.email,
                    phone_number: body.phone_number || null,
                    is_admin: Boolean(body.is_admin),
                    is_company_admin: Boolean(body.is_company_admin),
                    company_id: body.company_id || null,
                    units: body.units || 'metric',
                    currency: body.currency || 'EUR',
                    theme: body.theme || 'dark',
                    permissions: body.permissions || [],
                    created_at: new Date().toISOString(),
                };
                users.push(newUser);
                return json(newUser);
            }
            return json(users);
        }
        if (apiPath === '/runtime-logs') {
            const limit = parseInt(url.searchParams.get('limit') || '1000', 10);
            return json(runtimeLogPayload(limit));
        }
        if (apiPath === '/devices' || apiPath === '/devices/all') {
            if (method === 'POST') {
                const isAdmin = localStorage.getItem('is_admin') === 'true';
                const isCompanyAdmin = localStorage.getItem('is_company_admin') === 'true';
                if (!isAdmin && !isCompanyAdmin) {
                    return json({ detail: 'Regular users cannot create devices' }, 403);
                }
                const newDev = {
                    id: Date.now(),
                    created_at: iso(0),
                    is_active: body?.is_active !== false,
                    state: { total_odometer: 0, is_online: false },
                    ...body,
                };
                devices.push(newDev);
                return json(newDev);
            }
            const activeOnly = url.searchParams.get('is_active') === 'true';
            return json(activeOnly ? devices.filter(d => d.is_active !== false) : devices);
        }
        if (apiPath.match(/^\/devices\/\d+\/command$/)) {
            const id = Number(apiPath.split('/')[2]);
            const d = devices.find(item => item.id === id);
            if (d && d.is_active === false) {
                return json({ detail: 'Cannot send command to a disabled device' }, 400);
            }
            return json({ status: 'queued', id: Date.now() });
        }
        if (apiPath.match(/^\/devices\/\d+$/)) {
            const id = Number(apiPath.split('/')[2]);
            const d = devices.find(item => item.id === id);
            if (!d) return json({ detail: 'Not found' }, 404);
            if (method === 'PUT') Object.assign(d, body);
            return json(d);
        }
        if (apiPath.match(/^\/devices\/\d+\/sensors\/[^/]+\/history/)) {
            const parts = apiPath.split('/');
            const devId = Number(parts[2]);
            const sensorKey = decodeURIComponent(parts[4].split('?')[0]);
            const d = devices.find(item => item.id === devId) || devices[0];
            const pts = historyPositions({ device_id: devId });
            const metaLabels = {
                speed: { label: 'Speed', unit: 'km/h', decimals: 1 },
                altitude: { label: 'Altitude', unit: 'm', decimals: 0 },
                satellites: { label: 'Satellites', unit: '', decimals: 0 },
                ignition: { label: 'Ignition', unit: '', decimals: 0 },
                odometer: { label: 'Odometer', unit: 'km', decimals: 1 },
                total_odometer: { label: 'Total Odometer', unit: 'km', decimals: 1 },
                battery: { label: 'Battery', unit: '%', decimals: 0 },
                battery_voltage: { label: 'Battery Voltage', unit: 'V', decimals: 2 },
                fuel_level: { label: 'Fuel Level', unit: '%', decimals: 0 },
                fuel: { label: 'Fuel', unit: '%', decimals: 0 },
                temperature: { label: 'Temperature', unit: '°C', decimals: 1 },
                temp: { label: 'Temperature', unit: '°C', decimals: 1 },
                rpm: { label: 'Engine RPM', unit: 'RPM', decimals: 0 },
            };
            const meta = metaLabels[sensorKey] || { label: sensorKey.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()), unit: '', decimals: 1 };
            let isNumeric = false;
            let sum = 0, count = 0, min = null, max = null;
            let onCount = 0, offCount = 0, changes = 0;
            let prevVal = null;

            const readings = pts.map(p => {
                const props = p.properties;
                let val = null;
                if (sensorKey === 'speed') val = props.speed;
                else if (sensorKey === 'altitude') val = props.altitude;
                else if (sensorKey === 'satellites') val = props.satellites;
                else if (sensorKey === 'ignition') val = props.ignition;
                else if (sensorKey === 'odometer' || sensorKey === 'total_odometer') val = props.sensors?.total_odometer || props.sensors?.odometer || 12045.2;
                else val = props.sensors?.[sensorKey] ?? (sensorKey === 'battery_voltage' ? 12.4 + (props.id % 5) * 0.1 : 50 + (props.id % 10));

                let delta = null;
                if (typeof val === 'number') {
                    isNumeric = true;
                    sum += val;
                    count++;
                    min = min === null ? val : Math.min(min, val);
                    max = max === null ? val : Math.max(max, val);
                    if (prevVal !== null && typeof prevVal === 'number') {
                        delta = Number((val - prevVal).toFixed(meta.decimals));
                    }
                } else if (typeof val === 'boolean') {
                    if (val) onCount++; else offCount++;
                    if (prevVal !== null && prevVal !== val) {
                        changes++;
                        delta = val ? 'ON' : 'OFF';
                    }
                }
                prevVal = val;
                return {
                    time: props.time,
                    value: val,
                    delta,
                    latitude: p.geometry.coordinates[1],
                    longitude: p.geometry.coordinates[0],
                };
            });
            readings.reverse();
            return json({
                device_id: d.id,
                device_name: d.name,
                sensor_key: sensorKey,
                label: meta.label,
                unit: meta.unit,
                summary: {
                    count: readings.length,
                    latest: readings[0]?.value ?? null,
                    min: min !== null ? Number(min.toFixed(meta.decimals)) : null,
                    max: max !== null ? Number(max.toFixed(meta.decimals)) : null,
                    avg: count > 0 ? Number((sum / count).toFixed(meta.decimals)) : null,
                    is_numeric: isNumeric,
                    on_count: onCount,
                    off_count: offCount,
                    changes_count: changes,
                },
                truncated: false,
                readings,
            });
        }
        if (apiPath.match(/^\/devices\/\d+\/trips$/)) return json(historyTrips(Number(apiPath.split('/')[2])));
        if (apiPath.match(/^\/devices\/\d+\/state$/)) return json(devices.find(d => d.id === Number(apiPath.split('/')[2]))?.state || {});
        if (apiPath.match(/^\/devices\/\d+\/users$/)) {
            if (method === 'POST') return json({ status: 'success' });
            return json(users);
        }
        if (apiPath === '/drivers') {
            if (method === 'POST') {
                const newDriver = {
                    id: Date.now(),
                    created_at: iso(0),
                    ...body,
                };
                drivers.push(newDriver);
                return json(newDriver, 201);
            }
            return json(drivers);
        }
        if (apiPath.match(/^\/drivers\/\d+$/) && method === 'DELETE') {
            const drvId = Number(apiPath.split('/')[2]);
            const idx = drivers.findIndex(d => d.id === drvId);
            if (idx >= 0) drivers.splice(idx, 1);
            return json({ status: 'deleted' });
        }
        if (apiPath === '/drivers/assign') {
            if (method === 'POST') {
                const devId = Number(url.searchParams.get('device_id'));
                const drvId = url.searchParams.get('driver_id') ? Number(url.searchParams.get('driver_id')) : null;
                const drv = drivers.find(d => d.id === drvId);
                if (drv) drv.assigned_device_id = devId;
                return json({ status: 'assigned', device_id: devId, driver_id: drvId });
            }
            return json({ detail: 'Method not allowed' }, 405);
        }
        if (apiPath === '/companies') {
            if (method === 'POST') {
                const company = { id: Date.now(), user_count: 0, device_count: 0, users: [], devices: [], created_at: iso(0), branding_version: 1, icon_url: null, badge_url: null, ...body };
                demoCompanies.push(company);
                return json(company);
            }
            return json(demoCompanies.map(c => {
                const coUsers = users.filter(u => u.company_id === c.id).sort((a, b) => {
                    const aAdmin = Boolean(a.is_company_admin);
                    const bAdmin = Boolean(b.is_company_admin);
                    if (aAdmin && !bAdmin) return -1;
                    if (!aAdmin && bAdmin) return 1;
                    return (a.username || '').localeCompare(b.username || '');
                });
                const coDevices = devices.filter(d => d.company_id === c.id);
                return {
                    ...c,
                    user_count: coUsers.length,
                    device_count: coDevices.length,
                    users: coUsers.map(u => ({ id: u.id, username: u.username, email: u.email, is_company_admin: Boolean(u.is_company_admin) })),
                    devices: coDevices.map(d => ({ id: d.id, name: d.name, imei: d.imei, license_plate: d.license_plate })),
                };
            }));
        }
        if (apiPath.match(/^\/companies\/\d+\/users$/)) {
            const id = Number(apiPath.split('/')[2]);
            if (method === 'POST') {
                const userId = Number(url.searchParams.get('user_id'));
                const action = url.searchParams.get('action') || 'add';
                const u = users.find(x => x.id === userId);
                if (u) {
                    if (action === 'add') {
                        u.company_id = id;
                    } else {
                        u.company_id = null;
                        u.is_company_admin = false;
                    }
                    const drv = drivers.find(d => d.user_id === u.id);
                    if (drv) drv.company_id = u.company_id;
                }
                return json({ status: 'success' });
            }
            return json(users.filter(u => u.company_id === id).sort((a, b) => {
                const aAdmin = Boolean(a.is_company_admin);
                const bAdmin = Boolean(b.is_company_admin);
                if (aAdmin && !bAdmin) return -1;
                if (!aAdmin && bAdmin) return 1;
                return (a.username || '').localeCompare(b.username || '');
            }));
        }
        if (apiPath.match(/^\/companies\/\d+\/devices$/)) {
            const id = Number(apiPath.split('/')[2]);
            if (method === 'POST') {
                const devId = Number(url.searchParams.get('device_id'));
                const action = url.searchParams.get('action') || 'add';
                const d = devices.find(x => x.id === devId);
                if (d) {
                    d.company_id = action === 'add' ? id : null;
                    const cmp = demoCompanies.find(c => c.id === id);
                    d.company_name = (action === 'add' && cmp) ? cmp.name : null;
                }
                return json({ status: 'success' });
            }
            return json(devices.filter(d => d.company_id === id));
        }
        if (apiPath.match(/^\/companies\/\d+$/)) {
            const id = Number(apiPath.split('/')[2]);
            const idx = demoCompanies.findIndex(c => c.id === id);
            if (idx < 0) return json({ detail: 'Not found' }, 404);
            if (method === 'PUT') demoCompanies[idx] = { ...demoCompanies[idx], ...body };
            const c = demoCompanies[idx];
            const coUsers = users.filter(u => u.company_id === c.id).sort((a, b) => {
                const aAdmin = Boolean(a.is_company_admin);
                const bAdmin = Boolean(b.is_company_admin);
                if (aAdmin && !bAdmin) return -1;
                if (!aAdmin && bAdmin) return 1;
                return (a.username || '').localeCompare(b.username || '');
            });
            const coDevices = devices.filter(d => d.company_id === c.id);
            return json({
                ...c,
                user_count: coUsers.length,
                device_count: coDevices.length,
                users: coUsers.map(u => ({ id: u.id, username: u.username, email: u.email, is_company_admin: Boolean(u.is_company_admin) })),
                devices: coDevices.map(d => ({ id: d.id, name: d.name, imei: d.imei, license_plate: d.license_plate })),
            });
        }
        if (apiPath === '/billing/plans') {
            if (method === 'POST') {
                const plan = { id: Date.now(), is_active: true, created_at: iso(0), ...body };
                billingPlans.push(plan);
                return json(plan);
            }
            return json(billingPlans);
        }
        if (apiPath.match(/^\/billing\/plans\/\d+$/)) {
            const id = Number(apiPath.split('/')[3]);
            const idx = billingPlans.findIndex(plan => plan.id === id);
            if (idx < 0) return json({ detail: 'Plan not found' }, 404);
            if (method === 'DELETE') {
                billingPlans = billingPlans.filter(plan => plan.id !== id);
                demoCompanies = demoCompanies.map(company => Number(company.billing_plan_id) === id ? { ...company, billing_plan_id: null } : company);
                return json({ status: 'deleted' });
            }
            if (method === 'PUT') billingPlans[idx] = { ...billingPlans[idx], ...body };
            return json(billingPlans[idx]);
        }
        if (apiPath.match(/^\/billing\/companies\/\d+$/) && method === 'PUT') {
            const id = Number(apiPath.split('/')[3]);
            const idx = demoCompanies.findIndex(company => company.id === id);
            if (idx < 0) return json({ detail: 'Company not found' }, 404);
            demoCompanies[idx] = { ...demoCompanies[idx], billing_plan_id: body.plan_id ?? null };
            return json({
                company_id: id,
                billing_plan_id: demoCompanies[idx].billing_plan_id,
                billing_email: demoCompanies[idx].billing_email || null,
                billing_status: demoCompanies[idx].billing_status || 'active',
            });
        }
        if (apiPath === '/protocols') return json({
            protocols: ['teltonika', 'gt06', 'osmand'],
            protocol_info: {
                teltonika: { port: 5027, protocol_types: ['tcp', 'udp'], supports_commands: true, supports_camera: true, supports_parameters: true },
                gt06: { port: 5023, protocol_types: ['tcp'], supports_commands: false, supports_camera: false, supports_parameters: false },
                osmand: { port: 5055, protocol_types: ['http'], supports_commands: false, supports_camera: false, supports_parameters: false },
            },
        });
        if (apiPath.match(/^\/devices\/\d+\/parameters$/)) {
            const devId = parseInt(apiPath.split('/')[2], 10);
            const dev = devices.find(d => d.id === devId);
            if (!dev) return json({ detail: 'Device not found' }, 404);
            if (dev.protocol !== 'teltonika') return json({ detail: `Protocol '${dev.protocol}' does not support device parameters` }, 400);
            const cfg = dev.config || {};
            const sim = (typeof demoSimCards !== 'undefined' ? demoSimCards.find(s => s.device_id === devId) : null);
            const demoSchema = [
                { id: '101', category: 'System', label: 'Ignition Settings (Source)', type: 'enum', options: [{ value: '0', label: '0 - DIN1' }, { value: '1', label: '1 - DIN1 or Accelerometer' }, { value: '4', label: '4 - Power Voltage' }], description: 'Source used to determine ignition state.' },
                { id: '102', category: 'System', label: 'Sleep Mode', type: 'enum', options: [{ value: '0', label: '0 - Disable' }, { value: '2', label: '2 - Deep Sleep' }, { value: '3', label: '3 - Online Deep Sleep' }], description: 'Power-saving sleep mode.' },
                { id: '103', category: 'System', label: 'Sleep Timeout', type: 'int', min: 1, max: 3000, unit: 'min', depends_on: { id: '102', neq: '0', reason: 'Requires Sleep Mode (#102) ≠ Disable' }, description: 'Delay before entering sleep mode.' },
                { id: '108', category: 'System', label: 'LED Indication', type: 'bool', description: 'Enable or disable physical status LEDs.' },
                { id: '2001', category: 'GPRS & Server', label: 'APN', type: 'string', critical: true, description: 'Cellular Access Point Name.' },
                { id: '2004', category: 'GPRS & Server', label: 'Server Domain / IP', type: 'string', critical: true, description: 'Primary server hostname or IP.' },
                { id: '2005', category: 'GPRS & Server', label: 'Server Port', type: 'int', min: 1, max: 65535, critical: true, description: 'Primary server port.' },
                { id: '2010', category: 'GPRS & Server', label: 'Secondary Server Mode', type: 'enum', critical: true, options: [{ value: '0', label: '0 - Disable' }, { value: '1', label: '1 - Backup' }, { value: '2', label: '2 - Duplicate' }], description: 'Backup or duplicate server mode.' },
                { id: '10000', category: 'Data Acquisition', label: 'Home On Stop: Min Period', type: 'int', min: 0, max: 2592000, unit: 's', description: 'Acquisition interval while stopped.' },
                { id: '10050', category: 'Data Acquisition', label: 'Home Moving: Min Period', type: 'int', min: 0, max: 2592000, unit: 's', description: 'Acquisition interval while moving.' },
                { id: '11600', category: 'Features', label: 'Towing Detection Priority', type: 'enum', options: [{ value: '0', label: '0 - None' }, { value: '1', label: '1 - Low' }, { value: '2', label: '2 - High' }], description: 'Towing detection priority.' },
                { id: '11605', category: 'Features', label: 'Towing Threshold', type: 'float', min: 0, max: 5, unit: 'g', depends_on: { id: '11600', neq: '0', reason: 'Requires Towing Detection Priority (#11600) ≠ None' }, description: 'Acceleration threshold.' },
                { id: '134', category: 'Bluetooth & Beacons', label: 'Beacon Detection Mode', type: 'enum', options: [{ value: '0', label: '0 - Disable' }, { value: '1', label: '1 - All Beacons' }, { value: '2', label: '2 - Configured Beacons' }], description: 'BLE beacon scanning mode.' },
                { id: 'beacon_list', category: 'Bluetooth & Beacons', label: 'Configured Beacon List', type: 'list', start_id: 1600, count: 20, item_type: 'string', placeholder: 'UUID-Major-Minor', depends_on: { id: '134', eq: '2', reason: 'Requires Beacon Detection Mode (#134) = 2' }, description: 'Configured BLE beacons (1600–1619).' },
                { id: '50000', category: 'I/O Priorities', label: 'Ignition Priority', type: 'enum', options: [{ value: '0', label: '0 - None' }, { value: '1', label: '1 - Low' }, { value: '2', label: '2 - High' }], description: 'Ignition (IO 239) reporting priority.' },
            ];
            if (!cfg.teltonika_params) {
                const nowIso = new Date().toISOString();
                cfg.teltonika_params = {
                    '101': { value: '1', updated_at: nowIso },
                    '102': { value: '2', updated_at: nowIso },
                    '103': { value: '5', updated_at: nowIso },
                    '108': { value: '1', updated_at: nowIso },
                    '2001': { value: 'internet', updated_at: nowIso },
                    '2004': { value: 'demo.routario.local', updated_at: nowIso },
                    '2005': { value: '5027', updated_at: nowIso },
                    '2010': { value: '0', updated_at: nowIso },
                    '10000': { value: '3600', updated_at: nowIso },
                    '10050': { value: '60', updated_at: nowIso },
                    '11600': { value: '2', updated_at: nowIso },
                    '11605': { value: '0.4', updated_at: nowIso },
                    '134': { value: '2', updated_at: nowIso },
                    '50000': { value: '2', updated_at: nowIso },
                };
                cfg.model = cfg.model || 'fmc920';
                cfg.teltonika_firmware = cfg.teltonika_firmware || 'Ver:03.29.00.Rev.18 FMC920';
                dev.config = cfg;
            }
            return json({
                model: cfg.model || null,
                firmware: cfg.teltonika_firmware || null,
                available_models: [{ id: 'fmc920', label: 'Teltonika FMC920', description: 'Demo FMC920 schema' }],
                schema: cfg.model === 'fmc920' ? demoSchema : [],
                values: cfg.teltonika_params || {},
                pending: {},
                pending_reads: {},
                pending_detect_command_id: null,
                has_pending_reads: false,
                sms_available: Boolean(sim),
                sim_phone_number: sim?.phone_number || null,
                sms_auth_fields: [
                    { key: 'sms_login', label: 'SMS Login', type: 'text', placeholder: 'SMS Login' },
                    { key: 'sms_password', label: 'SMS Password', type: 'password', placeholder: 'SMS Password' },
                ],
                sms_auth: { sms_login: cfg.sms_login || '', sms_password: cfg.sms_password || '' },
            });
        }
        if (apiPath.match(/^\/devices\/\d+\/parameters\/model$/) && method === 'PUT') {
            const devId = parseInt(apiPath.split('/')[2], 10);
            const dev = devices.find(d => d.id === devId);
            if (!dev) return json({ detail: 'Device not found' }, 404);
            dev.config = { ...(dev.config || {}), model: body.model || null };
            return json({ ok: true, model: dev.config.model });
        }
        if (apiPath.match(/^\/devices\/\d+\/parameters\/sms-auth$/) && method === 'PUT') {
            const devId = parseInt(apiPath.split('/')[2], 10);
            const dev = devices.find(d => d.id === devId);
            if (!dev) return json({ detail: 'Device not found' }, 404);
            const sa = body.sms_auth || {};
            dev.config = { ...(dev.config || {}), sms_login: sa.sms_login || '', sms_password: sa.sms_password || '' };
            return json({ ok: true });
        }
        if (apiPath.match(/^\/devices\/\d+\/parameters\/(read|write|detect|reparse)$/) && method === 'POST') {
            const parts = apiPath.split('/');
            const devId = parseInt(parts[2], 10);
            const action = parts[4];
            const dev = devices.find(d => d.id === devId);
            if (!dev) return json({ detail: 'Device not found' }, 404);
            dev.config = dev.config || {};
            const nowIso = new Date().toISOString();
            if (action === 'write' && body.changes) {
                const vals = { ...(dev.config.teltonika_params || {}) };
                Object.entries(body.changes).forEach(([k, v]) => { vals[String(k)] = { value: String(v), updated_at: nowIso }; });
                dev.config.teltonika_params = vals;
                return json({ ok: true, transport: body.transport || 'gprs', queued_commands: 1, command_ids: [] });
            }
            if (action === 'detect') {
                dev.config.model = 'fmc920';
                dev.config.teltonika_firmware = 'Ver:03.29.00.Rev.18 FMC920';
                return json({ ok: true, transport: body.transport || 'gprs', command_id: 999 });
            }
            if (action === 'reparse') {
                return json({ ok: true, parsed_count: Object.keys(dev.config.teltonika_params || {}).length });
            }
            return json({ ok: true, transport: body.transport || 'gprs', queued_commands: 1, command_ids: [] });
        }
        if (apiPath === '/tiles/maps' || apiPath === '/tiles/maps/admin') {
            return json([
                {
                    id: 'demo_offline_map',
                    filename: 'demo_city.mbtiles',
                    name: 'Demo City (Offline)',
                    description: 'Pre-bundled demo offline map',
                    format: 'png',
                    container_type: 'mbtiles',
                    min_zoom: 10,
                    max_zoom: 16,
                    bounds: [23.6, 37.9, 23.8, 38.1],
                    center: [23.7275, 37.9838, 12],
                    size_bytes: 48500000,
                    enabled: true,
                    is_default: false,
                    tile_url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png'
                }
            ]);
        }
        if (apiPath === '/tiles/maps/scan' && method === 'POST') {
            return json([]);
        }
        if (apiPath === '/integrations/providers' || apiPath === '/integrations/accounts') return json([]);
        if (apiPath === '/alerts/types') return json(alertTypes);
        if (apiPath.match(/^\/alerts\/\d+\/read$/) && method === 'POST') {
            const id = Number(apiPath.split('/')[2]);
            demoAlerts = demoAlerts.map(alert => alert.id === id ? { ...alert, is_read: true } : alert);
            return json({ ok: true });
        }
        if (apiPath === '/alerts/test-trigger' && method === 'POST') {
            const dev = demoDevices.find(d => d.id === Number(body?.device_id)) || demoDevices[0];
            const channelStatus = [];
            if (body?.send_push !== false) channelStatus.push({ name: 'Web Push', status: 'sent' });
            if (body?.send_email) channelStatus.push({ name: 'System Email', status: 'sent' });
            if (body?.send_voip) channelStatus.push({ name: 'VoIP Call', status: 'sent' });
            (body?.channels || []).forEach(ch => channelStatus.push({ name: ch, status: 'sent' }));
            if (channelStatus.length === 0) channelStatus.push({ name: 'Web Push', status: 'sent' });

            let alertMsg = body?.message;
            if (!alertMsg) {
                const k = (body?.alert_type || '').toLowerCase();
                const p = body?.params || {};
                if (k.includes('speed')) {
                    const lim = Number(p.speed_limit || p.limit || p.value || 90);
                    alertMsg = `Speeding: ${(lim + 12).toFixed(1)} km/h — road limit ${lim.toFixed(0)} km/h.`;
                } else if (k.includes('idle')) {
                    const t = Number(p.idle_timeout_minutes || p.value || 10);
                    alertMsg = `Idle Alert: Vehicle idling for ${t} min.`;
                } else if (k.includes('battery')) {
                    const v = Number(p.voltage_threshold || p.value || 11.8);
                    alertMsg = `Low Battery: ${(v - 0.4).toFixed(2)}V (threshold ${v.toFixed(1)}V)`;
                } else if (k.includes('offline')) {
                    const h = Number(p.offline_timeout_hours || p.value || 2);
                    alertMsg = `Device offline for over ${h}h.`;
                } else if (k.includes('tow')) {
                    const m = Number(p.towing_threshold_meters || p.value || 50);
                    alertMsg = `Towing Alert: Vehicle moved ${m}m while parked.`;
                } else if (k.includes('geofence')) {
                    alertMsg = `Geofence Enter: ${p.geofence_name || 'Main Yard'}`;
                } else if (k.includes('event')) {
                    alertMsg = `Device Event: ${p.event_label || p.sensor_key || 'Panic Button'}`;
                } else if (body?.rule_name) {
                    alertMsg = `${body.rule_name} triggered.`;
                } else {
                    alertMsg = `${body?.alert_type || 'Alert'} triggered.`;
                }
            }

            const newAlert = {
                id: demoAlerts.length ? Math.max(...demoAlerts.map(a => a.id)) + 1 : 1,
                device_id: dev ? dev.id : 1,
                device_name: dev ? dev.name : 'Demo Vehicle',
                alert_type: body?.alert_type || 'custom',
                severity: body?.severity || 'warning',
                message: alertMsg,
                created_at: new Date().toISOString(),
                latitude: dev?.last_latitude || 37.97,
                longitude: dev?.last_longitude || 23.688,
                address: dev?.last_address || 'Athens, Greece',
                is_read: false,
                alert_metadata: {
                    rule_name: body?.rule_name,
                    is_test: true,
                    channel_status: channelStatus,
                },
                channel_status: channelStatus,
            };
            demoAlerts.unshift(newAlert);
            return json(newAlert);
        }
        if (apiPath === '/alerts/report' || apiPath.startsWith('/alerts')) {
            const deviceIdsParam = url.searchParams.get('device_ids');
            const alertTypeParam = url.searchParams.get('alert_type');
            const readOnly = url.searchParams.get('read_only') === 'true';
            const unreadOnly = url.searchParams.get('unread_only') === 'true';
            let rows = demoAlerts.slice().sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
            if (deviceIdsParam) {
                const devIds = deviceIdsParam.split(',').map(Number);
                rows = rows.filter(a => devIds.includes(Number(a.device_id)));
            }
            if (alertTypeParam) {
                rows = rows.filter(a => a.alert_type === alertTypeParam);
            }
            if (readOnly) rows = rows.filter(alert => alert.is_read);
            if (unreadOnly) rows = rows.filter(alert => !alert.is_read);
            const offset = parseInt(url.searchParams.get('offset') || '0', 10);
            const limit = parseInt(url.searchParams.get('limit') || String(rows.length), 10);
            return json(rows.slice(offset, offset + limit).map(a => ({
                ...a,
                channel_status: a.channel_status || a.alert_metadata?.channel_status || [],
            })));
        }
        if (apiPath === '/voice/users') return json(users.map(u => ({ id: u.id, username: u.username, is_admin: !!u.is_admin, is_company_admin: !!u.is_company_admin })));
        if (apiPath === '/voice/messages') {
            if (method === 'DELETE') {
                voiceMessages = [];
                return text('', 204);
            }
            const page = parseInt(url.searchParams.get('page') || '1', 10);
            const pageSize = parseInt(url.searchParams.get('page_size') || '20', 10);
            const start = Math.max(0, (page - 1) * pageSize);
            const items = voiceMessages.slice(start, start + pageSize);
            return json({ items, total: voiceMessages.length, pages: Math.max(1, Math.ceil(voiceMessages.length / pageSize)), page });
        }
        if (apiPath === '/voice/messages/read-all') {
            voiceMessages = voiceMessages.map(m => ({ ...m, is_read: true }));
            return json({ ok: true });
        }
        if (apiPath.match(/^\/voice\/messages\/\d+\/read$/)) {
            const id = Number(apiPath.split('/')[3]);
            voiceMessages = voiceMessages.map(m => m.id === id ? { ...m, is_read: true } : m);
            return json({ ok: true });
        }
        if (apiPath.match(/^\/voice\/messages\/\d+\/audio$/)) return emptyAudio();
        if (apiPath.match(/^\/voice\/messages\/\d+$/)) {
            const id = Number(apiPath.split('/')[3]);
            if (method === 'DELETE') {
                voiceMessages = voiceMessages.filter(m => m.id !== id);
                return text('', 204);
            }
            return json(voiceMessages.find(m => m.id === id) || { detail: 'Not found' }, voiceMessages.some(m => m.id === id) ? 200 : 404);
        }
        if (apiPath === '/geofences' || apiPath.startsWith('/geofences?')) return json(demoGeofences);
        if (apiPath === '/positions/history') {
            const points = historyPositions(body);
            return json({
                type: 'FeatureCollection',
                features: points,
                truncated: false,
                count: points.length,
            });
        }
        if (apiPath === '/planned-routes') return json(plannedRoutes);
        if (apiPath.match(/^\/planned-routes\/\d+$/)) {
            const id = Number(apiPath.split('/')[2]);
            return json(plannedRoutes.find(route => route.id === id) || { detail: 'Not found' }, plannedRoutes.some(route => route.id === id) ? 200 : 404);
        }
        if (apiPath === '/planned-routes/preview') return json({ distance_km: 18.4, duration_minutes: 32, route_geometry: { provider: 'demo', coordinates: [[23.646, 37.942], [23.6605, 37.9528], [23.688, 37.97]] } });
        if (apiPath === '/reports/types') return json(reportDefs);
        if (apiPath.startsWith('/reports/export/pdf') || apiPath.endsWith('/pdf')) return text('Routario demo PDF export placeholder', 200, 'application/pdf');
        if (apiPath === '/reports/billing/details') {
            const company = demoCompanies[0];
            const plan = billingPlans.find(p => p.id === company.billing_plan_id);
            return json({
                company: { id: company.id, name: company.name, billing_email: 'billing@example.com', billing_status: 'active' },
                period: { key: queryOf(input).get('period') || `year:${now.getFullYear()}`, label: String(now.getFullYear()) },
                currency: 'EUR',
                plan: plan ? {
                    name: plan.name,
                    base_price_display_cents: plan.base_price_cents,
                    included_devices: plan.included_devices,
                    included_positions: plan.included_positions,
                    included_api_calls: plan.included_api_calls,
                    included_voip_calls: plan.included_voip_calls ?? 0,
                    price_per_device_display_cents: plan.price_per_device_cents,
                    price_per_1000_positions_display_cents: plan.price_per_1000_positions_cents,
                    price_per_1000_api_calls_display_cents: plan.price_per_1000_api_calls_cents,
                    price_per_voip_call_display_cents: plan.price_per_voip_call_cents ?? 0,
                } : null,
                usage: { active_devices: devices.length, positions: 384200, api_calls: 12840, voip_calls: 42, events: { support_minutes: 35 } },
                line_items: [
                    { label: 'Base subscription', quantity: 1, amount_display_cents: 4900 },
                    { label: 'Additional devices', quantity: 0, amount_display_cents: 0 },
                    { label: 'Position overage', quantity: 134200, amount_display_cents: 1610 },
                    { label: 'Additional VoIP calls', quantity: 0, amount_display_cents: 0 },
                ],
                total_display_cents: 6510,
                breakdown_grain: 'monthly',
                breakdown: [
                    { period: 'Jan', active_devices: 3, positions: 120000, api_calls: 3900, amount_display_cents: 5120, line_items: [{ label: 'Base subscription', quantity: 1, amount_display_cents: 4900 }] },
                    { period: 'Feb', active_devices: 3, positions: 132400, api_calls: 4200, amount_display_cents: 5270, line_items: [{ label: 'Base subscription', quantity: 1, amount_display_cents: 4900 }] },
                    { period: 'Mar', active_devices: 3, positions: 131800, api_calls: 4740, amount_display_cents: 5360, line_items: [{ label: 'Base subscription', quantity: 1, amount_display_cents: 4900 }] },
                ],
            });
        }
        if (apiPath === '/reports/sensor-keys' || apiPath === '/reports/sensor_graphs/keys') {
            return json({
                sensors: [
                    { key: 'speed', label: 'Speed', unit: 'km/h', decimals: 1, type: 'number' },
                    { key: 'battery', label: 'Battery', unit: '%', decimals: 0, type: 'number' },
                    { key: 'ignition', label: 'Ignition', unit: '', decimals: 0, type: 'bool_on' },
                    { key: 'altitude', label: 'Altitude', unit: 'm', decimals: 0, type: 'number' },
                    { key: 'fuel_level', label: 'Fuel Level', unit: '%', decimals: 0, type: 'number' },
                    { key: 'temperature', label: 'Temperature', unit: '°C', decimals: 1, type: 'number' },
                ],
                max_vehicles: 5
            });
        }
        if (apiPath.startsWith('/reports/')) return json(reportPayload(apiPath.split('/')[2], input));
        if (apiPath === '/report-schedules/triggers') return json(scheduleTriggers);
        if (apiPath === '/report-schedules') {
            if (method === 'POST') {
                const schedule = {
                    id: Date.now(),
                    ...body,
                    trigger_type: body.trigger_type || 'time',
                    trigger_options: body.trigger_options || {},
                    run_count: 0,
                    next_run: (body.trigger_type || 'time') === 'time' ? iso(-1440) : null,
                    last_triggered_at: null,
                };
                schedules.push(schedule);
                return json(schedule);
            }
            return json(schedules);
        }
        if (apiPath.match(/^\/report-schedules\/\d+$/)) {
            const id = Number(apiPath.split('/')[2]);
            if (method === 'DELETE') {
                schedules = schedules.filter(s => s.id !== id);
                return text('', 204);
            }
            const idx = schedules.findIndex(s => s.id === id);
            if (idx >= 0 && method === 'PUT') schedules[idx] = { ...schedules[idx], ...body };
            return json(schedules[idx] || { detail: 'Not found' }, idx >= 0 ? 200 : 404);
        }
        if (apiPath.match(/^\/report-schedules\/\d+\/runs/)) return json([{ id: 1, run_at: iso(120), status: 'success', row_count: 3, error: null }]);
        if (apiPath === '/api-keys/scopes') return json({ scopes: apiKeyScopes });
        if (apiPath === '/api-keys') {
            if (method === 'POST') {
                const key = {
                    id: Date.now(),
                    name: body.name || 'API Key',
                    user_id: 1,
                    company_id: null,
                    key_prefix: `rt_demo_${String(Date.now()).slice(-4)}`,
                    scopes: Array.isArray(body.scopes) ? body.scopes : ['devices:read', 'positions:read', 'reports:read'],
                    is_active: true,
                    expires_at: body.expires_at || null,
                    last_used_at: null,
                    last_used_ip: null,
                    created_at: iso(0),
                    revoked_at: null,
                };
                apiKeys.unshift(key);
                return json({ ...key, key: `${key.key_prefix}_example_secret_value` });
            }
            return json(apiKeys);
        }
        if (apiPath.match(/^\/api-keys\/\d+$/) && method === 'PUT') {
            const id = Number(apiPath.split('/')[2]);
            const target = apiKeys.find(key => key.id === id);
            if (!target) return json({ detail: 'API key not found' }, 404);
            if (body.name) target.name = body.name;
            if (body.scopes) target.scopes = body.scopes;
            return json(target);
        }
        if (apiPath.match(/^\/api-keys\/\d+$/) && method === 'DELETE') {
            const id = Number(apiPath.split('/')[2]);
            apiKeys = apiKeys.map(key => key.id === id ? { ...key, is_active: false, revoked_at: iso(0) } : key);
            return json({ status: 'revoked' });
        }
        if (apiPath === '/tickets/assignees') return json(users.filter(u => u.is_admin || u.is_company_admin));
        if (apiPath === '/tickets') {
            if (method === 'POST') {
                const ticket = {
                    id: Date.now(),
                    title: String(body.title || 'Demo ticket'),
                    description: String(body.description || ''),
                    status: 'open',
                    priority: String(body.priority || 'normal'),
                    category: String(body.category || 'other'),
                    related_type: body.related_type || null,
                    related_id: body.related_id ? Number(body.related_id) : null,
                    company_id: 1,
                    created_by: 1,
                    creator_name: 'demo',
                    assigned_to: null,
                    assignee_name: null,
                    created_at: iso(0),
                    updated_at: iso(0),
                    internal_notes: '',
                    attachments: (body.attachments || []).map(file => demoAttachment(file, Date.now())),
                    comments: [],
                };
                demoTickets.unshift(ticket);
                runtimeLogs.push({ timestamp: iso(0), level: 'info', logger: 'routario.tickets', module: 'tickets', function: 'create_ticket', line: 426, message: `Support ticket #${ticket.id} created in demo`, exception: null });
                return json(normalizeTicket(ticket), 201);
            }
            return json(demoTickets.map(normalizeTicket));
        }
        if (apiPath.match(/^\/tickets\/\d+\/attachments\/\d+$/) && method === 'DELETE') {
            const [, , ticketId, , attachmentIndex] = apiPath.split('/');
            const ticket = demoTickets.find(item => item.id === Number(ticketId));
            if (!ticket) return json({ detail: 'Ticket not found' }, 404);
            ticket.attachments.splice(Number(attachmentIndex), 1);
            return json(normalizeTicket(touchTicket(ticket)));
        }
        if (apiPath.match(/^\/tickets\/\d+\/comments$/)) {
            const ticketId = Number(apiPath.split('/')[2]);
            const ticket = demoTickets.find(item => item.id === ticketId);
            if (!ticket) return json({ detail: 'Ticket not found' }, 404);
            if (method === 'POST') {
                const comment = {
                    id: Date.now(),
                    ticket_id: ticket.id,
                    author_id: 1,
                    author_name: 'demo',
                    body: String(body.body || ''),
                    is_internal: body.is_internal === true || body.is_internal === 'true',
                    created_at: iso(0),
                    updated_at: iso(0),
                    attachments: (body.attachments || []).map(file => demoAttachment(file, ticket.id)),
                };
                ticket.comments.push(comment);
                return json(normalizeTicket(touchTicket(ticket)), 201);
            }
        }
        if (apiPath.match(/^\/tickets\/\d+\/comments\/\d+\/attachments\/\d+$/) && method === 'DELETE') {
            const parts = apiPath.split('/');
            const ticket = demoTickets.find(item => item.id === Number(parts[2]));
            const comment = ticket?.comments.find(item => item.id === Number(parts[4]));
            if (!ticket || !comment) return json({ detail: 'Comment not found' }, 404);
            comment.attachments.splice(Number(parts[6]), 1);
            return json(normalizeTicket(touchTicket(ticket)));
        }
        if (apiPath.match(/^\/tickets\/\d+\/comments\/\d+$/)) {
            const parts = apiPath.split('/');
            const ticket = demoTickets.find(item => item.id === Number(parts[2]));
            const comment = ticket?.comments.find(item => item.id === Number(parts[4]));
            if (!ticket || !comment) return json({ detail: 'Comment not found' }, 404);
            if (method === 'PATCH') {
                if (body.body !== undefined) comment.body = String(body.body);
                if (body.is_internal !== undefined) comment.is_internal = body.is_internal === true || body.is_internal === 'true';
                if (Array.isArray(body.attachments)) comment.attachments.push(...body.attachments.map(file => demoAttachment(file, ticket.id)));
                comment.updated_at = iso(0);
                return json(normalizeTicket(touchTicket(ticket)));
            }
        }
        if (apiPath.match(/^\/tickets\/\d+$/)) {
            const id = Number(apiPath.split('/')[2]);
            const ticket = demoTickets.find(item => item.id === id);
            if (!ticket) return json({ detail: 'Ticket not found' }, 404);
            if (method === 'PATCH') {
                ['title', 'description', 'status', 'priority', 'category', 'internal_notes'].forEach(key => {
                    if (body[key] !== undefined) ticket[key] = String(body[key]);
                });
                if (body.assigned_to !== undefined) {
                    ticket.assigned_to = body.assigned_to ? Number(body.assigned_to) : null;
                    ticket.assignee_name = ticket.assigned_to ? ticketUserName(ticket.assigned_to) : null;
                }
                if (Array.isArray(body.attachments)) ticket.attachments.push(...body.attachments.map(file => demoAttachment(file, ticket.id)));
                return json(normalizeTicket(touchTicket(ticket)));
            }
            return json(normalizeTicket(ticket));
        }
        if (apiPath === '/system-settings/test-smtp' && method === 'POST') {
            return json({ success: true, message: `Test email sent successfully to ${body.recipient_email || 'demo@routario.local'}!` });
        }
        if (apiPath === '/system-settings/test-voip' && method === 'POST') {
            return json({ success: true, message: `Test VoIP voice call completed successfully to '${body.target_extension || '+491701234567'}'!` });
        }
        if (apiPath === '/auth-methods') {
            return json({ email_magic_link: true, passkeys: true });
        }
        if (apiPath === '/auth/magic-link/request' && method === 'POST') {
            return json({ message: 'If an account exists with this email address, a sign-in link has been sent to your inbox.' });
        }
        if (apiPath === '/auth/magic-link/verify' && method === 'POST') {
            return json({ access_token: 'demo-token', user_id: 1, username: 'demo', is_admin: true, is_company_admin: true, company_id: null, units: 'metric', currency: 'EUR', theme: DEMO_USER.theme || 'dark', permissions: DEMO_USER.permissions });
        }
        if (apiPath === '/sim-cards/providers') return json(demoSimProviders);
        if (apiPath === '/sim-cards/test-connection' && method === 'POST') {
            return json({ ok: true, message: `Authentication with ${body.provider_id || 'SIM provider'} was successful.` });
        }
        if (apiPath === '/sim-cards/remote-sims') {
            return json([
                { phone_number: '+4915788881201', label: '1NCE SIM #1 (Active)', plan_name: '500MB IoT Flex', balance: null, remaining_data_mb: 432.5, currency: 'EUR', expiry_date: dateIn(730) },
                { phone_number: '+4915788881202', label: '1NCE SIM #2 (Active)', plan_name: '500MB IoT Flex', balance: null, remaining_data_mb: 380.0, currency: 'EUR', expiry_date: dateIn(730) },
                { phone_number: '+4915788889999', label: '1NCE SIM #3 (Unassigned)', plan_name: '500MB IoT Flex', balance: null, remaining_data_mb: 500.0, currency: 'EUR', expiry_date: dateIn(1000) },
            ]);
        }
        if (apiPath === '/sim-cards') {
            if (method === 'POST') {
                const newSim = {
                    id: Date.now(),
                    company_id: body.company_id || null,
                    provider_id: body.provider_id || null,
                    account_label: body.account_label || '',
                    phone_number: body.phone_number || '',
                    plan_name: body.plan_name || null,
                    balance: body.balance !== undefined ? body.balance : null,
                    remaining_data_mb: body.remaining_data_mb !== undefined ? body.remaining_data_mb : null,
                    currency: body.currency || 'EUR',
                    expiry_date: body.expiry_date || null,
                    device_id: body.device_id || null,
                    device_name: devices.find(d => d.id === body.device_id)?.name || null,
                    credentials: body.credentials || {},
                    created_at: iso(0),
                };
                demoSimCards.push(newSim);
                return json(newSim, 201);
            }
            return json(demoSimCards);
        }
        if (apiPath.match(/^\/sim-cards\/\d+$/)) {
            const id = Number(apiPath.split('/')[2]);
            const idx = demoSimCards.findIndex(s => s.id === id);
            if (idx < 0) return json({ detail: 'SIM card not found' }, 404);
            if (method === 'DELETE') {
                demoSimCards.splice(idx, 1);
                return text('', 204);
            }
            if (method === 'PUT') {
                demoSimCards[idx] = {
                    ...demoSimCards[idx],
                    ...body,
                    device_name: body.device_id ? (devices.find(d => d.id === body.device_id)?.name || null) : null,
                };
                return json(demoSimCards[idx]);
            }
            return json(demoSimCards[idx]);
        }
        if (apiPath === '/currency/rates') {
            if (method === 'PUT') {
                currencyRates = (body.rates || []).map(row => ({
                    currency: String(row.currency || '').toUpperCase(),
                    rate: Number(row.rate || 1),
                    source: String(row.currency || '').toUpperCase() === 'EUR' ? 'system' : 'manual',
                    updated_at: iso(0),
                }));
                if (!currencyRates.some(row => row.currency === 'EUR')) {
                    currencyRates.unshift({ currency: 'EUR', rate: 1, source: 'system', updated_at: iso(0) });
                }
            }
            return json(currencyRates);
        }
        if (apiPath === '/currency/rates/refresh') return json(currencyRates);

        // ── Plugins API (Demo Mock) ──────────────────────────────────────────
        if (apiPath === '/plugins/installed') {
            return json(demoInstalledPlugins);
        }
        if (apiPath.match(/^\/plugins\/[^/]+\/usage$/)) {
            const pluginId = decodeURIComponent(apiPath.split('/')[2]);
            const p = demoInstalledPlugins.find(x => x.id === pluginId);
            if (!p) return json({ detail: `Plugin '${pluginId}' not found` }, 404);
            return json(p.usage || {
                total_devices: 0,
                devices: [],
                total_alerts: 0,
                alert_rules: [],
                total_reports: 0,
                report_schedules: [],
                total_integrations: 0,
                integrations: [],
                summary_text: 'Not in use',
                in_use: false,
            });
        }
        if (apiPath.match(/^\/plugins\/[^/]+\/toggle$/)) {
            const pluginId = decodeURIComponent(apiPath.split('/')[2]);
            const p = demoInstalledPlugins.find(x => x.id === pluginId);
            if (!p) return json({ detail: `Plugin '${pluginId}' not found` }, 404);
            p.enabled = !!body.enabled;
            return json(p);
        }
        if (apiPath === '/plugins/repositories') {
            if (method === 'POST') {
                const cleanUrl = String(body.url || '').trim();
                const newRepo = {
                    id: Math.random().toString(36).substring(2, 10),
                    name: body.name || (cleanUrl.includes('/') ? cleanUrl.split('/').filter(Boolean).pop() : 'Custom Repo'),
                    url: cleanUrl,
                    subfolder: body.subfolder || '',
                    manifest_url: cleanUrl ? (cleanUrl.replace('github.com', 'raw.githubusercontent.com').replace('/tree/', '/') + '/manifest.json') : '',
                    enabled: true,
                    last_synced_at: iso(0),
                    error: null,
                    plugin_count: 2,
                };
                demoPluginRepositories.push(newRepo);
                return json(newRepo, 201);
            }
            return json(demoPluginRepositories);
        }
        if (apiPath.match(/^\/plugins\/repositories\/[^/]+$/)) {
            const repoId = decodeURIComponent(apiPath.split('/')[3]);
            const idx = demoPluginRepositories.findIndex(r => r.id === repoId);
            if (idx >= 0 && method === 'DELETE') {
                demoPluginRepositories.splice(idx, 1);
                return json({ status: 'deleted', repo_id: repoId });
            }
            return json({ detail: 'Repository not found' }, 404);
        }
        if (apiPath === '/plugins/catalog') {
            return json(demoPluginCatalog);
        }
        if (apiPath === '/plugins/install') {
            const pid = body.plugin_id;
            const catItem = demoPluginCatalog.find(c => c.id === pid) || {
                id: pid || 'custom_installed_plugin',
                name: pid || 'Custom Plugin',
                version: '1.0.0',
                description: 'Installed from external repository source.',
                author: 'Community',
                categories: ['protocols', 'integrations'],
                category: 'protocols',
                icon: 'mdi-puzzle',
                icon_url: null,
            };
            let existing = demoInstalledPlugins.find(p => p.id === catItem.id);
            if (!existing) {
                existing = {
                    id: catItem.id,
                    manifest: {
                        id: catItem.id,
                        name: catItem.name,
                        version: catItem.version || '1.0.0',
                        description: catItem.description || '',
                        author: catItem.author || '',
                        categories: catItem.categories || ['protocols'],
                        category: catItem.category || 'protocols',
                        icon: catItem.icon || 'mdi-puzzle',
                        icon_url: catItem.icon_url || null,
                        dependencies: catItem.dependencies || [],
                        path: catItem.path || `examples/${catItem.id}`,
                        requires_restart: false,
                    },
                    path: `/app/plugins/installed/${catItem.id}`,
                    enabled: true,
                    is_loaded: true,
                    load_error: null,
                    requires_restart: false,
                    components: {
                        protocols: (catItem.categories || []).includes('protocols') ? [`${catItem.id}_protocol`] : [],
                        alerts: (catItem.categories || []).includes('alerts') ? [`${catItem.id}_alert`] : [],
                        reports: (catItem.categories || []).includes('reports') ? [`${catItem.id}_report`] : [],
                        integrations: (catItem.categories || []).includes('integrations') ? [`${catItem.id}_integration`] : [],
                    },
                    usage: {
                        total_devices: 0,
                        devices: [],
                        total_alerts: 0,
                        alert_rules: [],
                        total_reports: 0,
                        report_schedules: [],
                        total_integrations: 0,
                        integrations: [],
                        summary_text: 'Not in use',
                        in_use: false,
                    },
                    installed_at: iso(0),
                    update_available: null,
                    latest_manifest: null,
                };
                demoInstalledPlugins.push(existing);
            } else {
                existing.manifest.version = catItem.version;
                existing.update_available = null;
            }
            return json(existing);
        }
        if (apiPath.match(/^\/plugins\/[^/]+\/uninstall$/)) {
            const pluginId = decodeURIComponent(apiPath.split('/')[2]);
            const idx = demoInstalledPlugins.findIndex(p => p.id === pluginId);
            if (idx >= 0) {
                demoInstalledPlugins.splice(idx, 1);
                return json({ status: 'uninstalled', plugin_id: pluginId });
            }
            return json({ detail: `Plugin '${pluginId}' not found` }, 404);
        }
        if (apiPath === '/plugins/upload') {
            const customId = 'custom_telematics_pack_' + Math.floor(Math.random() * 900 + 100);
            const uploaded = {
                id: customId,
                manifest: {
                    id: customId,
                    name: 'Custom Telematics Pack (Demo ZIP)',
                    version: '1.0.0',
                    description: 'Custom plugin package uploaded from ZIP archive in demo mode.',
                    author: 'Demo Admin',
                    categories: ['protocols', 'alerts'],
                    category: 'protocols',
                    icon: 'mdi-package-variant-closed',
                    icon_url: null,
                    dependencies: [],
                    path: `custom/${customId}`,
                    requires_restart: false,
                },
                path: `/app/plugins/installed/${customId}`,
                enabled: true,
                is_loaded: true,
                load_error: null,
                requires_restart: false,
                components: {
                    protocols: ['custom_avl_proto'],
                    alerts: ['custom_harsh_event'],
                    reports: [],
                    integrations: [],
                },
                usage: {
                    total_devices: 0,
                    devices: [],
                    total_alerts: 0,
                    alert_rules: [],
                    total_reports: 0,
                    report_schedules: [],
                    total_integrations: 0,
                    integrations: [],
                    summary_text: 'Not in use',
                    in_use: false,
                },
                installed_at: iso(0),
                update_available: null,
                latest_manifest: null,
            };
            demoInstalledPlugins.push(uploaded);
            return json(uploaded);
        }

        // ── MFA (2FA) API (Demo Mock) ────────────────────────────────────────
        if (apiPath === '/mfa/status') {
            return json({ enabled: Boolean(DEMO_USER.mfa_enabled) });
        }
        if (apiPath === '/mfa/setup') {
            const secret = 'JBSWY3DPEHPK3PXP';
            const recoveryCodes = [
                '4a8f-2b1c', '9e3d-7f5a', '1c6b-8d2e', '3f4a-5b6c',
                '7d8e-9f0a', '2b3c-4d5e', '6f7a-8b9c', '0d1e-2f3a'
            ];
            DEMO_USER._temp_mfa_secret = secret;
            DEMO_USER._temp_recovery_codes = recoveryCodes;
            return json({
                secret,
                provisioning_uri: `otpauth://totp/Routario:${encodeURIComponent(DEMO_USER.username)}?secret=${secret}&issuer=Routario`,
                recovery_codes: recoveryCodes,
            });
        }
        if (apiPath === '/mfa/enable') {
            if (!body.code) return json({ detail: 'Invalid MFA code' }, 400);
            DEMO_USER.mfa_enabled = true;
            DEMO_USER.mfa_secret = DEMO_USER._temp_mfa_secret || 'JBSWY3DPEHPK3PXP';
            DEMO_USER.mfa_recovery_codes = DEMO_USER._temp_recovery_codes || [];
            return json({ status: 'enabled' });
        }
        if (apiPath === '/mfa/disable') {
            DEMO_USER.mfa_enabled = false;
            DEMO_USER.mfa_secret = null;
            DEMO_USER.mfa_recovery_codes = [];
            return json({ status: 'disabled' });
        }
        if (apiPath.match(/^\/mfa\/users\/\d+\/status$/)) {
            const uid = Number(apiPath.split('/')[3]);
            const target = users.find(u => u.id === uid) || (uid === 1 ? DEMO_USER : null);
            if (!target) return json({ detail: 'User not found' }, 404);
            return json({ user_id: target.id, enabled: Boolean(target.mfa_enabled) });
        }
        if (apiPath.match(/^\/mfa\/users\/\d+\/setup$/)) {
            const uid = Number(apiPath.split('/')[3]);
            const target = users.find(u => u.id === uid) || (uid === 1 ? DEMO_USER : null);
            if (!target) return json({ detail: 'User not found' }, 404);
            const secret = 'JBSWY3DPEHPK3PXP';
            const recoveryCodes = [
                '4a8f-2b1c', '9e3d-7f5a', '1c6b-8d2e', '3f4a-5b6c',
                '7d8e-9f0a', '2b3c-4d5e', '6f7a-8b9c', '0d1e-2f3a'
            ];
            target._temp_mfa_secret = secret;
            target._temp_recovery_codes = recoveryCodes;
            return json({
                secret,
                provisioning_uri: `otpauth://totp/Routario:${encodeURIComponent(target.username)}?secret=${secret}&issuer=Routario`,
                recovery_codes: recoveryCodes,
            });
        }
        if (apiPath.match(/^\/mfa\/users\/\d+\/enable$/)) {
            const uid = Number(apiPath.split('/')[3]);
            const target = users.find(u => u.id === uid) || (uid === 1 ? DEMO_USER : null);
            if (!target) return json({ detail: 'User not found' }, 404);
            if (!body.code) return json({ detail: 'Invalid MFA code' }, 400);
            target.mfa_enabled = true;
            target.mfa_secret = target._temp_mfa_secret || 'JBSWY3DPEHPK3PXP';
            target.mfa_recovery_codes = target._temp_recovery_codes || [];
            return json({ status: 'enabled' });
        }
        if (apiPath.match(/^\/mfa\/users\/\d+\/disable$/)) {
            const uid = Number(apiPath.split('/')[3]);
            const target = users.find(u => u.id === uid) || (uid === 1 ? DEMO_USER : null);
            if (!target) return json({ detail: 'User not found' }, 404);
            target.mfa_enabled = false;
            target.mfa_secret = null;
            target.mfa_recovery_codes = [];
            return json({ status: 'disabled' });
        }

        // ── Passkeys API (Demo Mock) ─────────────────────────────────────────
        if (apiPath === '/passkeys') {
            return json(demoPasskeys);
        }
        if (apiPath === '/passkeys/register/options') {
            return json({
                challenge: 'demo-passkey-challenge',
                rp: { name: 'Routario Demo', id: location.hostname },
                user: { id: 'demo-user-id', name: DEMO_USER.username, displayName: DEMO_USER.username },
                pubKeyCredParams: [{ alg: -7, type: 'public-key' }, { alg: -257, type: 'public-key' }],
            });
        }
        if (apiPath === '/passkeys/register/verify') {
            const newKey = {
                id: Math.random().toString(36).substring(2, 10),
                name: body.name || 'Demo Passkey',
                last_used_at: null,
                created_at: iso(0),
            };
            demoPasskeys.push(newKey);
            return json(newKey, 201);
        }
        if (apiPath === '/passkeys/login/options') {
            return json({
                state: 'demo-passkey-login-state',
                options: JSON.stringify({
                    challenge: 'demo-login-challenge',
                    rpId: location.hostname,
                    allowCredentials: [],
                    userVerification: 'required'
                })
            });
        }
        if (apiPath === '/passkeys/login/verify') {
            return json({
                access_token: 'demo-token',
                token_type: 'bearer',
                user_id: 1,
                username: 'demo',
                is_admin: true,
                mfa_required: false,
                is_company_admin: true,
                company_id: null,
                units: 'metric',
                currency: 'EUR',
                theme: DEMO_USER.theme || 'dark',
                permissions: DEMO_USER.permissions
            });
        }
        if (apiPath.match(/^\/passkeys\/[^/]+$/)) {
            const keyId = apiPath.split('/')[2];
            const idx = demoPasskeys.findIndex(k => k.id === keyId);
            if (method === 'DELETE') {
                if (idx >= 0) demoPasskeys.splice(idx, 1);
                return json({ status: 'deleted' });
            }
            if (method === 'PUT' && idx >= 0) {
                if (body.name) demoPasskeys[idx].name = body.name;
                return json(demoPasskeys[idx]);
            }
        }

        // ── Backup API (Demo Mock) ───────────────────────────────────────────
        if (apiPath === '/admin/backup/download') {
            return new Response(new Blob(['Demo backup archive contents']), {
                status: 200,
                headers: {
                    'Content-Type': 'application/gzip',
                    'Content-Disposition': 'attachment; filename=routario_demo_backup.tar.gz',
                },
            });
        }
        if (apiPath === '/admin/backup/restore') {
            return json({ status: 'ok', message: 'Backup restored successfully (demo simulation).' });
        }

        if (apiPath.startsWith('/dashcam/clips')) return json([]);
        if (apiPath.startsWith('/share')) return json([]);

        return json({ detail: `Demo mock endpoint not implemented: ${apiPath}` }, method === 'GET' ? 200 : 201);
    }

    const realFetch = window.fetch.bind(window);
    window.fetch = async (input, options = {}) => {
        const mocked = await mockFetch(input, options).catch(error => json({ detail: error.message }, 500));
        return mocked || realFetch(input, options);
    };

    function initDemoLogin() {
        document.body.classList.add('demo-mode');
        const username = document.getElementById('username');
        const password = document.getElementById('password');
        if (username && password) {
            if (!username.value) username.value = 'demo';
            if (!password.value) password.value = 'demo';
            const card = document.querySelector('.login-card');
            if (card && !document.getElementById('demoLoginHint')) {
                const hint = document.createElement('div');
                hint.id = 'demoLoginHint';
                hint.style.cssText = 'margin:-0.75rem 0 1.25rem;color:#9ca3af;font-size:0.85rem;';
                hint.innerHTML = 'Demo login: <strong>demo</strong> / <strong>demo</strong><br>Company admin: <strong>fleetadmin</strong> / <strong>demo</strong>';
                card.querySelector('form')?.prepend(hint);
            }
        }
    }

    if (document.readyState === 'loading') {
        window.addEventListener('DOMContentLoaded', initDemoLogin);
    } else {
        initDemoLogin();
    }
})();
