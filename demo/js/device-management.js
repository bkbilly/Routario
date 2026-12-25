// ================================================================
//  device-management.js
//  Core: state, loaders, device table, modal, form submit,
//        alerts system, raw data tab.
//  Depends on: config.js, vehicle-icons.js,
//              device-management-integrations.js (loaded after this)
// ================================================================

// ── State ────────────────────────────────────────────────────────
let availableProtocols   = [];
let integrationProviders = [];
let integrationAccounts  = [];
let devices              = [];
let allDevices           = [];
let sortCol              = 'name';
let sortDir              = 1; // 1 = asc, -1 = desc
let userChannels         = [];
let editingDeviceId      = null;

// Alerts tab
let alertRows            = [];
let editingAlertUid      = null;
let pendingNewAlertRow   = null;
let uidCounter           = 0;
let cachedGeofenceOptions = [];  // { value, label } for current device
let cachedDriverOptions   = [];  // { value, label } — loaded once per modal open
let cachedDeviceOptions   = [];  // { value, label } — other devices for proximity alerts
let ALERT_TYPES     = {};
let protocolInfo = {};
let smtpEnabled          = false;
let voipEnabled          = false;

// Raw data tab
let rawData            = [];
let currentPage        = 1;
const itemsPerPage     = 50;
let currentRawDeviceId = null;

// Users tab
let allUsers                = [];
let allUsersLoaded          = false;
let allUsersLoadPromise     = null;
let allUsersLoadFailed      = false;
let notifyUsersResolvePromise = null;
let notifyUserLoadPromises  = new Map();
let notifyUserLoadFailedIds = new Set();
let deviceAlertUsers             = [];
let deviceAssignedUserIds        = new Set();
let initialDeviceAssignedUserIds = new Set();

// Companies & SIM cards
let allCompanies            = [];
let allSimCards             = [];
let simCardsLoaded          = false;

// Unsaved-changes guard
let _deviceModalSnapshot    = null;

// ── Constants ────────────────────────────────────────────────────
const DAYS             = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DEFAULT_PROTOCOL = 'teltonika';
const DEFAULT_TYPE     = 'car';
const isAdmin          = localStorage.getItem('is_admin') === 'true';
const isCompanyAdmin   = localStorage.getItem('is_company_admin') === 'true';
const hasAdminAccess   = isAdmin || isCompanyAdmin;

// ── Helpers ───────────────────────────────────────────────────────
function nextUid() { return ++uidCounter; }
function pad(n)    { return String(n).padStart(2, '0'); }

function _toId(v) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? n : null;
}

function _idSet(values) {
    return new Set((values || []).map(_toId).filter(id => id !== null));
}

function _sameId(a, b) {
    const aid = _toId(a);
    const bid = _toId(b);
    return aid !== null && bid !== null && aid === bid;
}

function _mergeUsersIntoCache(users) {
    (users || []).forEach(u => {
        if (!u || _toId(u.id) === null) return;
        const existing = allUsers.find(a => _sameId(a.id, u.id));
        if (existing) Object.assign(existing, u);
        else allUsers.push(u);
    });
}

function _findUserById(id) {
    return allUsers.find(u => _sameId(u.id, id))
        || deviceAlertUsers.find(u => _sameId(u.id, id))
        || null;
}

function _canViewUserChannel(targetUser, currentUserId) {
    if (!targetUser) return false;
    if (currentUserId && _sameId(targetUser.id, currentUserId)) return true;
    if (isAdmin) return true;
    if (targetUser.is_admin) return false;
    if (!isCompanyAdmin && targetUser.is_company_admin) return false;
    return true;
}

function _getVisibleNotificationChannels(currentUserId) {
    const channels = [];
    (userChannels || []).forEach(uc => {
        if (uc && (uc.id || uc.name)) {
            channels.push({
                id: uc.id,
                name: uc.name,
                isOtherUser: false,
                username: ''
            });
        }
    });
    [...allUsers, ...deviceAlertUsers].forEach(u => {
        if (!_canViewUserChannel(u, currentUserId)) return;
        const isOther = !_sameId(u.id, currentUserId);
        (u.notification_channels || []).forEach(nc => {
            if (nc && (nc.id || nc.name)) {
                const key = nc.id || nc.name;
                if (!channels.some(ac => (ac.id || ac.name) === key)) {
                    channels.push({
                        id: nc.id,
                        name: nc.name,
                        isOtherUser: isOther,
                        username: u.username || ''
                    });
                }
            }
        });
    });
    return channels;
}

function _hasUnresolvedNotifyUsers() {
    return _missingNotifyUserIds().length > 0;
}

function _missingNotifyUserIds() {
    if (isCompanyAdmin && (allUsersLoaded || allUsersLoadFailed)) return [];
    const missing = new Set();
    alertRows.forEach(row => {
        (row.notify_user_ids || []).forEach(id => {
            const numericId = _toId(id);
            if (numericId !== null && !_findUserById(numericId) && !notifyUserLoadFailedIds.has(numericId)) {
                missing.add(numericId);
            }
        });
    });
    return [...missing];
}

function protoBadgeHtml(protocol) {
    const hue = [...protocol].reduce((acc, c) => acc + c.charCodeAt(0), 0) % 360;
    const style = [
        `color: hsl(${hue}, 70%, 65%)`,
        `background: hsl(${hue}, 70%, 65%, 0.12)`,
        `border: 1px solid hsl(${hue}, 70%, 65%, 0.30)`,
    ].join(';');
    return `<span class="proto-badge" style="${style}">${_esc(protocol)}</span>`;
}

// ── Boot ─────────────────────────────────────────────────────────
let _devSectionInitialized = false;

async function initDeviceSection() {
    if (_devSectionInitialized) return;
    _devSectionInitialized = true;

    document.querySelectorAll('button[onclick*="openAddDeviceModal"]').forEach(btn => {
        btn.style.display = (isAdmin || isCompanyAdmin) && hasPermission('edit_devices') ? '' : 'none';
    });


    if (isAdmin) {
        document.querySelector('.devices-table')?.classList.add('show-company-col');
        document.getElementById('deviceCompanyGroup').style.display = '';
    }

    const canManageSim = isAdmin || (isCompanyAdmin && hasPermission('manage_sim_cards'));
    const canManageUsr = isAdmin || (isCompanyAdmin && hasPermission('manage_users'));

    const simCardGroup = document.getElementById('deviceSimCardGroup');
    if (simCardGroup) simCardGroup.style.display = canManageSim ? '' : 'none';

    await Promise.all([
        loadAlertTypes(),
        loadPublicSettings(),
        loadAvailableProtocols(),
        loadUserChannels(),
        loadDevices(),
        ...(canManageSim ? [loadSimCards()] : []),
        ...(isAdmin ? [loadAllCompanies()] : []),
        ...(canManageUsr ? [loadAllUsers()] : []),
    ]);
    populateAddAlertDropdown();

    // Re-evaluate supports_commands now that protocolInfo is guaranteed loaded
    const canSendCmds = hasPermission('send_commands');
    devices.forEach(d => {
        d.supports_commands = canSendCmds && (protocolInfo[d.protocol]?.supports_commands ?? false);
    });
    renderDeviceTable(devices);

    const urlParams = new URLSearchParams(window.location.search);
    const targetDeviceId = parseInt(urlParams.get('device_id'), 10);
    const requestedTab = urlParams.get('tab') || 'general';
    if (Number.isFinite(targetDeviceId)) {
        const targetDevice = devices.find(x => x.id === targetDeviceId);
        if (targetDevice) {
            let startTab = 'general';
            if (requestedTab === 'alerts' && hasPermission('manage_alerts')) {
                startTab = 'alerts';
            } else if (requestedTab === 'commands' && targetDevice.is_active !== false && targetDevice.supports_commands && canSendCmds) {
                startTab = 'commands';
            } else if (requestedTab === 'rawdata' && hasPermission('view_history')) {
                startTab = 'rawdata';
            }
            openDeviceModal(targetDevice.id, startTab);
        }
        window.history.replaceState({}, '', window.location.pathname + window.location.hash);
    }
}

// ── API Loaders ───────────────────────────────────────────────────
async function loadPublicSettings(signal = null) {
    try {
        const res = await apiFetch(`${API_BASE}/system-settings/public`, signal ? { signal } : {});
        if (res.ok) {
            const data = await res.json();
            smtpEnabled = data.smtp_enabled === true || String(data.smtp_enabled).toLowerCase() === 'true' || data.smtp_enabled === 1;
            voipEnabled = data.voip_enabled === true || String(data.voip_enabled).toLowerCase() === 'true' || data.voip_enabled === 1;
            if (typeof window !== 'undefined') {
                window.smtpEnabled = smtpEnabled;
                window.voipEnabled = voipEnabled;
            }
        }
    } catch (e) {
        if (e.name === 'AbortError') throw e;
        console.warn('Public settings load failed:', e);
    }
}

if (typeof window !== 'undefined' && !window.syncPublicSystemSettings) {
    window.syncPublicSystemSettings = loadPublicSettings;
}

function isEmailNotificationAvailable() {
    return smtpEnabled === true || (typeof window !== 'undefined' && window.smtpEnabled === true);
}

function isVoipNotificationAvailable() {
    return voipEnabled === true || (typeof window !== 'undefined' && window.voipEnabled === true);
}

async function loadAlertTypes() {
    try {
        const res = await apiFetch(`${API_BASE}/alerts/types`);
        if (res.ok) {
            ALERT_TYPES = await res.json();
            populateAddAlertDropdown();
        }
    } catch (e) { console.error('Failed to load alert types:', e); }
}

async function loadAvailableProtocols() {
    try {
        const fetchList = [
            apiFetch(`${API_BASE}/protocols`),
            apiFetch(`${API_BASE}/integrations/providers`),
            ...(hasPermission('manage_integrations') ? [apiFetch(`${API_BASE}/integrations/accounts`)] : []),
        ];
        const [protoRes, intgRes, accountsRes] = await Promise.all(fetchList);

        const data           = protoRes.ok    ? await protoRes.json()    : { protocols: [], protocol_info: {} };
        protocolInfo         = data.protocol_info || {};
        integrationProviders = intgRes.ok      ? await intgRes.json()     : [];
        integrationAccounts  = (accountsRes?.ok)  ? await accountsRes.json() : [];
        availableProtocols   = data.protocols || [];

        const sel = document.getElementById('deviceProtocol');
        if (!sel) return;
        sel.innerHTML = '<option value="">-- Select Protocol --</option>';

        const nativeNames = {
            teltonika: 'Teltonika', gt06: 'GT06 / Concox', osmand: 'OsmAnd',
            flespi: 'Flespi', totem: 'Totem', tk103: 'TK103', gps103: 'GPS103', h02: 'H02',
        };
        const nativeGroup = document.createElement('optgroup');
        nativeGroup.label = 'Native (direct connection)';
        [...availableProtocols].sort().forEach(p => {
            const opt  = document.createElement('option');
            opt.value  = p;
            const info = protocolInfo[p] || {};
            const port = info.port ? ` :${info.port}` : '';
            const type = info.protocol_types?.includes('udp') && info.protocol_types?.includes('tcp')
                ? ' TCP/UDP' : info.protocol_types?.[0]?.toUpperCase() || 'TCP';
            const label = nativeNames[p] || (p.charAt(0).toUpperCase() + p.slice(1));
            opt.textContent = `${label} — port ${info.port || '?'} ${type}`;
            nativeGroup.appendChild(opt);
        });
        sel.appendChild(nativeGroup);

        if (integrationProviders.length) {
            const canManage = hasPermission('manage_integrations');
            const intgGroup = document.createElement('optgroup');
            intgGroup.label = 'External Integrations';
            integrationProviders.forEach(p => {
                const opt               = document.createElement('option');
                opt.value               = p.provider_id;
                opt.textContent         = p.display_name;
                opt.dataset.integration = 'true';
                opt.disabled            = !canManage;
                intgGroup.appendChild(opt);
            });
            sel.appendChild(intgGroup);
        }

        sel.addEventListener('change', () => {
            onProtocolChange();
            refreshNativeEventAlerts();
        });

    } catch (e) {
        console.error('Error loading protocols:', e);
        showAlert('Failed to load protocols from server', 'error');
    }
}

async function loadUserChannels(forceRefresh = false) {
    try {
        const userId = localStorage.getItem('user_id') || 1;
        if (!forceRefresh && typeof permissionsReady !== 'undefined') {
            const currentUser = await permissionsReady;
            if (_sameId(currentUser?.id, userId) && Array.isArray(currentUser?.notification_channels) && currentUser.notification_channels.length > 0) {
                userChannels = currentUser.notification_channels;
                return;
            }
        }
        const res    = await apiFetch(`${API_BASE}/users/${userId}`);
        if (!res.ok) throw new Error();
        const user   = await res.json();
        userChannels = user.notification_channels || [];
        if (typeof permissionsReady !== 'undefined') {
            permissionsReady.then(u => { if (u) u.notification_channels = userChannels; }).catch(() => {});
        }
    } catch (e) { console.error('Error loading channels:', e); }
}

window.addEventListener('routario:notification-channels-updated', (evt) => {
    if (Array.isArray(evt.detail)) {
        userChannels = evt.detail;
        if (typeof permissionsReady !== 'undefined') {
            permissionsReady.then(u => { if (u) u.notification_channels = userChannels; }).catch(() => {});
        }
        if (typeof renderAlertsTable === 'function') {
            renderAlertsTable();
        }
    }
});

window.addEventListener('routario:users-updated', () => {
    loadAllUsers(true);
});

window.addEventListener('routario:companies-updated', () => {
    if (isAdmin) loadAllCompanies();
});

async function loadDevices() {
    try {
        const userId = localStorage.getItem('user_id') || 1;
        const res    = await apiFetch(`${API_BASE}/devices?user_id=${userId}&_t=${Date.now()}`);
        if (!res.ok) throw new Error(`Server returned ${res.status}`);
        devices    = await res.json();
        allDevices = [...devices];
        devices.sort((a, b) => a.name.localeCompare(b.name));
        allDevices = [...devices];
        const canSendCmds = hasPermission('send_commands');
        devices.forEach(d => {
            d.supports_commands = canSendCmds && (protocolInfo[d.protocol]?.supports_commands ?? false);
        });
        renderDeviceTable(devices);
        _updateClipsTabVisibility();
    } catch (e) {
        showAlert('Failed to load devices', 'error');
        console.error(e);
    }
}

async function loadGeofencesForDevice(deviceId) {
    try {
        const res = await apiFetch(`${API_BASE}/geofences?device_id=${deviceId}`);
        if (!res.ok) return [];
        return (await res.json()).map(g => ({ value: String(g.id), label: g.name }));
    } catch { return []; }
}

async function _loadDriverOptions(targetCompanyId = undefined) {
    if (!hasPermission('manage_drivers')) return [{ value: '', label: '— Any driver —' }];
    try {
        const res = await apiFetch(`${API_BASE}/drivers`);
        if (!res.ok) return [{ value: '', label: '— Any driver —' }];
        const drivers = await res.json();
        const compId = targetCompanyId !== undefined ? targetCompanyId : _getCurrentDeviceCompanyId();
        const filtered = (compId != null)
            ? drivers.filter(d => _sameId(d.company_id, compId))
            : drivers;
        return [
            { value: '', label: '— Any driver —' },
            ...filtered.map(d => ({ value: String(d.id), label: d.name })),
        ];
    } catch { return [{ value: '', label: '— Any driver —' }]; }
}

function _loadDeviceOptions(excludeDeviceId = editingDeviceId, targetCompanyId = undefined) {
    const compId = targetCompanyId !== undefined ? targetCompanyId : _getCurrentDeviceCompanyId();
    const list = Array.isArray(allDevices) ? allDevices : [];
    const filtered = list.filter(d => {
        if (excludeDeviceId != null && _sameId(d.id, excludeDeviceId)) return false;
        if (d.is_active === false) return false;
        if (compId != null && d.company_id != null && !_sameId(d.company_id, compId)) return false;
        return true;
    });
    return filtered.map(d => {
        const iconCfg = typeof VEHICLE_ICONS !== 'undefined'
            ? (VEHICLE_ICONS[d.vehicle_type] || VEHICLE_ICONS.other)
            : null;
        const icon = iconCfg?.emoji || '📍';
        const name = d.name || `Device #${d.id}`;
        return { value: String(d.id), label: `${icon} ${name}`, name };
    });
}

// ── Device Table ──────────────────────────────────────────────────
function sortDevices(col) {
    ({ col: sortCol, dir: sortDir } = RoutarioTables.toggleNumericSort(sortCol, sortDir, col));
    updateSortHeaders();
    filterDevices();
}

function updateSortHeaders() {
    RoutarioTables.updateSortHeaders('#section-devices, body > .container', {
        col: sortCol,
        dir: sortDir === 1 ? 'asc' : 'desc',
    });
}

function _deviceSortValue(d, col) {
    switch (col) {
        case 'name':      return (d.name || '').toLowerCase();
        case 'protocol':  return (d.protocol || '').toLowerCase();
        case 'plate':     return (d.license_plate || '').toLowerCase();
        case 'company':   return (allCompanies.find(c => _sameId(c.id, d.company_id))?.name || d.company_name || d.company?.name || '').toLowerCase();
        case 'last_seen': return d.state?.last_update ? new Date(d.state.last_update).getTime() : -Infinity;
        case 'odometer':  return d.state?.total_odometer ?? -Infinity;
        default:          return '';
    }
}

function filterDevices() {
    const q = (document.getElementById('deviceSearch').value || '').toLowerCase().trim();
    const filtered = q
        ? allDevices.filter(d => {
            const companyName = (allCompanies.find(c => _sameId(c.id, d.company_id))?.name || d.company_name || d.company?.name || '').toLowerCase();
            return (
                (d.name          || '').toLowerCase().includes(q) ||
                (d.imei          || '').toLowerCase().includes(q) ||
                (d.license_plate || '').toLowerCase().includes(q) ||
                (d.protocol      || '').toLowerCase().includes(q) ||
                (d.vehicle_type  || '').toLowerCase().includes(q) ||
                companyName.includes(q)
            );
        })
        : allDevices;
    const sorted = [...filtered].sort((a, b) => {
        const av = _deviceSortValue(a, sortCol);
        const bv = _deviceSortValue(b, sortCol);
        if (av < bv) return -sortDir;
        if (av > bv) return sortDir;
        return 0;
    });
    renderDeviceTable(sorted);
}

function renderDeviceTable(list) {
    const tbody = document.getElementById('devicesTableBody');
    const count = document.getElementById('devicesCount');
    count.textContent = `${list.length} device${list.length !== 1 ? 's' : ''}`;

    if (!list.length) {
        tbody.innerHTML = RoutarioTables.stateRow('<div style="font-size:2.5rem;margin-bottom:0.75rem;"><i class="mdi mdi-antenna"></i></div>No devices found', 7, { padding: '3rem' });
        return;
    }

    tbody.innerHTML = list.map(d => {
        const icon        = (VEHICLE_ICONS[d.vehicle_type] || VEHICLE_ICONS['other']).emoji;
        const lastSeen    = d.state?.last_update ? formatDateToLocalSplit(d.state.last_update) : '—';
        const odometer    = d.state?.total_odometer != null ? fmtOdometer(d.state.total_odometer) : '—';
        const plate       = d.license_plate || '—';
        const isDisabled  = d.is_active === false;
        const cmds        = !isDisabled && d.supports_commands !== false && hasPermission('send_commands');
        const companyName = allCompanies.find(c => _sameId(c.id, d.company_id))?.name || '—';
        const canEdit     = hasPermission('edit_devices');

        return `
        <tr class="device-row ${isDisabled ? 'device-row-disabled' : ''}" ondblclick="openDeviceModal(${d.id},'general')">
            <td style="text-align:center;font-size:1.25rem;">${icon}</td>
            <td>
                <span class="device-row-name">${_esc(d.name)}${isDisabled ? ' <span class="device-disabled-badge">Disabled</span>' : ''}</span>
                <div class="device-row-imei">${_esc(d.imei)}</div>
            </td>
            <td>${protoBadgeHtml(d.protocol)}</td>
            <td>${_esc(plate)}</td>
            <td class="company-col">${RoutarioUI.companyChip(companyName)}</td>
            <td style="font-size:0.85rem;color:var(--text-secondary);white-space:nowrap;">${lastSeen}</td>
            <td style="font-family:var(--font-mono);font-size:0.85rem;">${odometer}</td>
            <td style="text-align:right;white-space:nowrap;">
                ${cmds ? `<button class="btn btn-secondary tbl-btn" onclick="openDeviceModal(${d.id},'commands')" title="Commands"><i class="mdi mdi-antenna"></i></button>` : ''}
                <button class="btn btn-secondary tbl-btn" onclick="openDeviceModal(${d.id},'general')"><i class="mdi mdi-${canEdit ? 'pencil' : 'eye'}"></i> <span class="drv-btn-label">${canEdit ? 'Edit' : 'View'}</span></button>
            </td>
        </tr>`;
    }).join('');
}

let _alertsOptionsLoadedForDevice = null;
let _alertsOptionsLoadedCompanyId = null;
async function _ensureAlertOptionsLoaded(deviceId) {
    const compId = _getCurrentDeviceCompanyId();
    if (_alertsOptionsLoadedForDevice === deviceId && _alertsOptionsLoadedCompanyId === compId) return;
    _alertsOptionsLoadedForDevice = deviceId;
    _alertsOptionsLoadedCompanyId = compId;
    if (hasPermission('manage_alerts')) {
        if (deviceId) {
            loadGeofencesForDevice(deviceId).then(opts => {
                cachedGeofenceOptions = opts;
                renderAlertsTable();
            });
        }
        if (hasPermission('manage_drivers')) {
            _loadDriverOptions(compId).then(opts => {
                cachedDriverOptions = opts;
                renderAlertsTable();
            });
        }
        cachedDeviceOptions = _loadDeviceOptions(deviceId, compId);
    }
}

// ── Modal Tab Switcher ────────────────────────────────────────────
function switchModalTab(tabId, btn) {
    document.querySelectorAll('.modal-tab-content').forEach(el => el.classList.remove('active'));
    document.querySelectorAll('.modal-tab').forEach(el => el.classList.remove('active'));
    document.getElementById(`tab-${tabId}`)?.classList.add('active');
    (btn || document.querySelector(`.modal-tab[data-tab="${tabId}"]`))?.classList.add('active');
    const commandTabsBar = document.getElementById('commandTabsBar');
    if (commandTabsBar) commandTabsBar.style.display = tabId === 'commands' ? 'flex' : 'none';
    if (tabId !== 'commands') { clearInterval(commandHistoryInterval); commandHistoryInterval = null; }
    if (tabId !== 'parameters' && typeof stopDeviceParametersPolling === 'function') stopDeviceParametersPolling();
    if (tabId === 'alerts') _ensureAlertOptionsLoaded(editingDeviceId);
    if (tabId === 'rawdata'  && editingDeviceId) loadRawDataForModal(editingDeviceId);
    if (tabId === 'parameters' && editingDeviceId && typeof loadDeviceParameters === 'function') {
        loadDeviceParameters(editingDeviceId);
    }
    if (tabId === 'commands' && editingDeviceId) {
        currentCommandDeviceId = editingDeviceId;
        currentCommandDevice   = devices.find(d => d.id === editingDeviceId);
        switchCommandTab('send');
        loadAvailableCommands();
    }
}

// ── Open / Close Device Modal ─────────────────────────────────────
function setDeviceModalTitle(device = null) {
    const title = document.getElementById('modalTitle');
    if (!title) return;
    if (!device) {
        title.textContent = 'Add New Device';
        return;
    }
    const cfg = VEHICLE_ICONS[device.vehicle_type] || VEHICLE_ICONS.other;
    title.innerHTML = `
        <span style="display:inline-flex;align-items:center;gap:0.55rem;min-width:0;">
            <span aria-hidden="true" style="font-size:1.25rem;line-height:1;">${cfg.emoji}</span>
            <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${_esc(device.name)}</span>
        </span>
    `;
}

function openAddDeviceModal() {
    if (!(isAdmin || isCompanyAdmin) || !hasPermission('edit_devices')) {
        showAlert('Regular users cannot add devices', 'error');
        return;
    }
    editingDeviceId = null;

    setDeviceModalTitle();
    document.getElementById('submitText').textContent        = 'Add Device';
    document.getElementById('submitIcon').className         = 'mdi mdi-plus';
    document.getElementById('deleteDeviceBtn').style.display = 'none';
    document.getElementById('submitBtn').style.display       = '';
    const commandsTabBtnAdd = document.getElementById('commandsTabBtn');
    if (commandsTabBtnAdd) commandsTabBtnAdd.style.display = 'none';
    const paramsTabBtnAdd = document.getElementById('parametersTabBtn');
    if (paramsTabBtnAdd) paramsTabBtnAdd.style.display = 'none';
    const rawDataTabBtnAdd = document.querySelector('.modal-tab[data-tab="rawdata"]');
    if (rawDataTabBtnAdd) rawDataTabBtnAdd.style.display = hasPermission('view_history') ? '' : 'none';
    const alertsTabBtnAdd = document.querySelector('.modal-tab[data-tab="alerts"]');
    if (alertsTabBtnAdd) alertsTabBtnAdd.style.display = hasPermission('manage_alerts') ? '' : 'none';
    document.getElementById('deviceForm').reset();
    document.getElementById('deviceProtocol').value          = '';
    document.getElementById('currentOdometer').value         = '0.0';
    document.getElementById('offlineTimeoutHours').value     = '24';

    ['deviceName', 'licensePlate', 'vehicleType', 'currentOdometer', 'offlineTimeoutHours', 'tripMergeGapMinutes', 'deviceHasCamera', 'deviceDisabled'].forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.disabled = false;
            if (el.type === 'checkbox') el.checked = false;
        }
    });

    populateVehicleTypeSelect(document.getElementById('vehicleType'), DEFAULT_TYPE);
    const addFuelTypeEl = document.getElementById('deviceFuelType');
    if (addFuelTypeEl) { addFuelTypeEl.value = 'fuel'; addFuelTypeEl.disabled = false; }

    const panel = document.getElementById('integrationFieldsPanel');
    if (panel) { panel.style.display = 'none'; panel.innerHTML = ''; }
    const imeiInput = document.getElementById('deviceImei');
    if (imeiInput) { imeiInput.required = true; imeiInput.closest('.form-group').style.display = ''; imeiInput.disabled = false; }
    document.getElementById('deviceProtocol').disabled = false;

    if (isAdmin) populateDeviceCompanySelect();
    populateDeviceSimCardSelect(null, null, isAdmin ? null : (parseInt(localStorage.getItem('company_id')) || null));

    deviceAssignedUserIds = new Set();
    initialDeviceAssignedUserIds = new Set();
    _alertsOptionsLoadedForDevice = null;
    _alertsOptionsLoadedCompanyId = null;
    renderDeviceUsersMultiSelect();

    loadPublicSettings().then(() => {
        if (typeof renderAlertsTable === 'function') renderAlertsTable();
    });

    alertRows = [];
    renderAlertsTable();
    populateAddAlertDropdown();
    populateAlertProfileDeviceSelect();
    const exportBtnAdd = document.getElementById('exportDeviceProfileBtn');
    if (exportBtnAdd) exportBtnAdd.style.display = 'none';
    switchModalTab('general');
    document.getElementById('deviceModal').classList.add('active');
}

function openDeviceModal(deviceId, startTab = 'general') {
    const d = devices.find(x => x.id == deviceId);
    if (!d) return;
    editingDeviceId = d.id;
    _alertsOptionsLoadedForDevice = null;
    _alertsOptionsLoadedCompanyId = null;
    deviceAlertUsers = [];

    if (typeof syncPublicSystemSettings === 'function') {
        syncPublicSystemSettings().then(() => {
            if (typeof renderAlertsTable === 'function') renderAlertsTable();
        });
    }
    const canEditDevice = hasPermission('edit_devices');
    setDeviceModalTitle(d);
    document.getElementById('submitText').textContent        = 'Save';
    document.getElementById('submitIcon').className         = 'mdi mdi-content-save';
    document.getElementById('deleteDeviceBtn').style.display = canEditDevice ? 'inline-flex' : 'none';
    document.getElementById('submitBtn').style.display       = canEditDevice ? '' : 'none';
    const exportBtnEdit = document.getElementById('exportDeviceProfileBtn');
    if (exportBtnEdit) exportBtnEdit.style.display = 'inline-flex';
    const isDevDisabled = d.is_active === false;
    const commandsTabBtnEdit = document.getElementById('commandsTabBtn');
    if (commandsTabBtnEdit) commandsTabBtnEdit.style.display = (!isDevDisabled && d.supports_commands && hasPermission('send_commands')) ? '' : 'none';
    const paramsTabBtnEdit = document.getElementById('parametersTabBtn');
    if (paramsTabBtnEdit) {
        const supportsParams = protocolInfo[d.protocol]?.supports_parameters ?? false;
        const canManageParams = isAdmin || (isCompanyAdmin && hasPermission('manage_device_parameters'));
        paramsTabBtnEdit.style.display = (!isDevDisabled && supportsParams && canManageParams) ? '' : 'none';
    }
    const rawDataTabBtnEdit = document.querySelector('.modal-tab[data-tab="rawdata"]');
    if (rawDataTabBtnEdit) rawDataTabBtnEdit.style.display = hasPermission('view_history') ? '' : 'none';
    const alertsTabBtnEdit = document.querySelector('.modal-tab[data-tab="alerts"]');
    if (alertsTabBtnEdit) alertsTabBtnEdit.style.display = hasPermission('manage_alerts') ? '' : 'none';
    deviceAssignedUserIds = new Set();
    initialDeviceAssignedUserIds = new Set();

    document.getElementById('deviceName').value          = d.name;
    document.getElementById('deviceImei').value          = d.imei;
    document.getElementById('deviceProtocol').value      = d.protocol || DEFAULT_PROTOCOL;
    document.getElementById('licensePlate').value        = d.license_plate || '';
    renderCustomAttributes(d.custom_attributes || {});
    if (isAdmin) populateDeviceCompanySelect(d.company_id);
    populateDeviceSimCardSelect(d.sim_card_id, d.id, d.company_id);
    if (isAdmin || (isCompanyAdmin && hasPermission('manage_sim_cards'))) {
        const initialSimVal = String(document.getElementById('deviceSimCard')?.value || '');
        loadSimCards().then(() => {
            if (_sameId(editingDeviceId, d.id) && String(document.getElementById('deviceSimCard')?.value || '') === initialSimVal) {
                populateDeviceSimCardSelect(d.sim_card_id, d.id, d.company_id);
                if (_deviceModalSnapshot) {
                    _deviceModalSnapshot = _snapshotDeviceModal();
                }
            }
        });
    }
    renderDeviceUsersMultiSelect();
    if (d.id && hasAdminAccess && (isCompanyAdmin || d.company_id)) {
        loadDeviceAssignedUsers(d.id);
    }
    document.getElementById('currentOdometer').value     =
        d.state?.total_odometer != null ? toDisplayDist(d.state.total_odometer) : '0.0';
    document.getElementById('offlineTimeoutHours').value =
        d.config?.offline_timeout_hours ?? 24;
    document.getElementById('tripMergeGapMinutes').value =
        d.config?.trip_merge_gap_minutes ?? 0;
    document.getElementById('deviceHasCamera').checked =
        d.config?.has_camera ?? false;
    const disabledEl = document.getElementById('deviceDisabled');
    if (disabledEl) {
        disabledEl.checked = isDevDisabled;
    }

    const imeiEl     = document.getElementById('deviceImei');
    const protocolEl = document.getElementById('deviceProtocol');
    imeiEl.disabled     = !canEditDevice;
    protocolEl.disabled = !canEditDevice;
    // Lock protocol when it is an integration and the user can't manage integrations
    if (!hasPermission('manage_integrations') && integrationProviders.some(p => p.provider_id === d.protocol)) {
        protocolEl.disabled = true;
    }

    ['deviceName', 'licensePlate', 'vehicleType', 'deviceFuelType', 'currentOdometer', 'offlineTimeoutHours', 'tripMergeGapMinutes', 'deviceHasCamera', 'deviceDisabled'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = !canEditDevice;
    });

    populateVehicleTypeSelect(document.getElementById('vehicleType'), d.vehicle_type || DEFAULT_TYPE);
    const fuelTypeEl = document.getElementById('deviceFuelType');
    if (fuelTypeEl) fuelTypeEl.value = d.fuel_type || 'fuel';

    restoreIntegrationFields(d);
    if (!d.config?.integration?.provider) onProtocolChange();

    // Ensure the current user is always resolvable in the notify-users lookup
    const _myId = parseInt(localStorage.getItem('user_id'), 10);
    const _myName = localStorage.getItem('username');
    if (_myId && _myName && !allUsers.some(u => _sameId(u.id, _myId))) {
        allUsers.push({ id: _myId, username: _myName });
    }

    loadAlertsFromConfig(d.config || {});
    populateAlertProfileDeviceSelect();
    _alertsOptionsLoadedForDevice = null;
    switchModalTab(startTab);
    refreshNativeEventAlerts();
    document.getElementById('deviceModal').classList.add('active');
    _deviceModalSnapshot = _snapshotDeviceModal();
}

function _snapshotDeviceModal() {
    return JSON.stringify({
        name:          document.getElementById('deviceName')?.value,
        imei:          document.getElementById('deviceImei')?.value,
        protocol:      document.getElementById('deviceProtocol')?.value,
        plate:         document.getElementById('licensePlate')?.value,
        vehicleType:   document.getElementById('vehicleType')?.value,
        odometer:      document.getElementById('currentOdometer')?.value,
        offline:       document.getElementById('offlineTimeoutHours')?.value,
        mergeGap:      document.getElementById('tripMergeGapMinutes')?.value,
        simCard:       document.getElementById('deviceSimCard')?.value,
        company:       document.getElementById('deviceCompany')?.value,
        assignedUsers: Array.from(deviceAssignedUserIds).sort(),
        customAttrs:   readCustomAttributes(),
        alertRows:     alertRows,
        disabled:      document.getElementById('deviceDisabled')?.checked,
        paramDrafts:   typeof _paramsDrafts !== 'undefined' ? _paramsDrafts : {},
    });
}

function closeDeviceModal(force = false) {
    if (!force && _deviceModalSnapshot && _snapshotDeviceModal() !== _deviceModalSnapshot) {
        if (!confirm('You have unsaved changes. Discard them?')) return;
    }
    _deviceModalSnapshot = null;
    if (typeof _paramsDrafts !== 'undefined') _paramsDrafts = {};
    closeDeviceUsersDropdown();
    if (typeof stopDeviceParametersPolling === 'function') stopDeviceParametersPolling();
    document.getElementById('deviceModal').classList.remove('active');
    clearInterval(commandHistoryInterval);
    commandHistoryInterval = null;
}

function editDevice(id)       { openDeviceModal(id, 'general'); }
function openRawDataModal(id) { openDeviceModal(id, 'rawdata'); }

// ── Commands Tab ──────────────────────────────────────────────────
function openCommandModal(deviceId) {
    const d = devices.find(x => x.id == deviceId);
    if (d && d.is_active === false) {
        showAlert({ title: 'Device Disabled', message: 'Commands cannot be sent to a disabled device.', type: 'warning' });
        return;
    }
    openDeviceModal(deviceId, 'commands');
}

// ── Custom Attributes ─────────────────────────────────────────────
function renderCustomAttributes(attrs) {
    const list = document.getElementById('customAttributesList');
    if (!list) return;
    list.innerHTML = '';
    Object.entries(attrs).forEach(([k, v]) => _addCustomAttributeRow(k, v));
}

function addCustomAttribute() {
    _addCustomAttributeRow('', '');
}

function _addCustomAttributeRow(key, value) {
    const list = document.getElementById('customAttributesList');
    if (!list) return;
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:0.4rem;align-items:center;';
    row.innerHTML = `
        <input type="text" class="form-input custom-attr-key"   placeholder="Key"   value="${_escAttr(key)}"   style="flex:1;">
        <input type="text" class="form-input custom-attr-value" placeholder="Value" value="${_escAttr(value)}" style="flex:2;">
        <button type="button" class="btn btn-danger" style="padding:0.35rem 0.6rem;" onclick="this.closest('div').remove()"><i class="mdi mdi-close"></i></button>`;
    list.appendChild(row);
    row.querySelector('.custom-attr-key').focus();
}

function _escAttr(s) {
    return escapeHtml(s);
}
function _escAttrJson(v) {
    return JSON.stringify(v).replace(/"/g,'&quot;');
}

function readCustomAttributes() {
    const result = {};
    document.querySelectorAll('#customAttributesList > div').forEach(row => {
        const k = row.querySelector('.custom-attr-key')?.value.trim();
        const v = row.querySelector('.custom-attr-value')?.value.trim();
        if (k) result[k] = v ?? '';
    });
    return result;
}

// ── Form Submit ───────────────────────────────────────────────────
async function handleSubmit(event) {
    if (event) event.preventDefault();
    if (!hasPermission('edit_devices')) return;

    const activeTab = document.querySelector('.modal-tab.active')?.getAttribute('data-tab');
    if (activeTab === 'commands') {
        sendCommand();
        return;
    }

    const submitBtn  = document.getElementById('submitBtn');
    const submitText = document.getElementById('submitText');
    const submitLoad = document.getElementById('submitLoading');
    submitBtn.disabled       = true;
    submitText.style.display = 'none';
    submitLoad.style.display = 'inline-block';

    try {
        const existingConfig = editingDeviceId
            ? (devices.find(d => d.id === editingDeviceId)?.config || {})
            : {};

        const newConfig = buildConfigFromAlertRows(existingConfig);
        newConfig.sensors                = existingConfig.sensors     || {};
        newConfig.maintenance            = existingConfig.maintenance || {};
        newConfig.speed_duration_seconds = existingConfig.speed_duration_seconds || 30;
        newConfig.offline_timeout_hours  = parseInt(document.getElementById('offlineTimeoutHours').value) || 24;
        newConfig.trip_merge_gap_minutes = parseInt(document.getElementById('tripMergeGapMinutes').value) || 0;
        newConfig.has_camera             = document.getElementById('deviceHasCamera').checked;

        const isIntg     = _isIntegrationSelected();
        const providerId = document.getElementById('deviceProtocol').value;
        const deviceName = document.getElementById('deviceName').value.trim();
        const rawImei    = document.getElementById('deviceImei').value.trim();

        if (!deviceName) {
            showAlert({ title: 'Device name required', message: 'Please enter a device name before saving.', type: 'error' });
            return;
        }

        if (!providerId) {
            showAlert({ title: 'Protocol required', message: 'Please select a protocol before saving.', type: 'error' });
            return;
        }

        if (!isIntg && !rawImei) {
            showAlert({ title: 'IMEI required', message: 'Please enter a device identifier before saving.', type: 'error' });
            return;
        }

        const provider   = isIntg ? integrationProviders.find(p => p.provider_id === providerId) : null;

        if (isIntg && provider) {
            if (!hasAdminAccess) {
                // Non-admins cannot edit integration credentials — preserve as-is
                newConfig.integration = existingConfig.integration || {};
            } else {
                const existingIntegration = existingConfig.integration || {};
                const isExistingIntegration = editingDeviceId && existingIntegration.provider === providerId;
                const existingSel  = document.getElementById('intgAccountSelect');
                const accountId    = existingSel?.value ? parseInt(existingSel.value) : null;
                const account      = accountId ? integrationAccounts.find(a => a.id === accountId) : null;
                const accountLabel = account?.account_label
                    ?? document.getElementById('intgAccountLabel')?.value?.trim() ?? '';
                const remoteId     = document.getElementById('intgRemoteId')?.value?.trim() ?? '';
                const preservingExistingUnlabelledIntegration =
                    isExistingIntegration && !accountId && !accountLabel;

                if (!accountId && !preservingExistingUnlabelledIntegration) {
                    if (!accountLabel) {
                        showAlert({ title: 'Account label required', message: 'Enter an integration account label before saving.', type: 'error' });
                        return;
                    }
                    const missingCredential = (provider.fields || []).find(f =>
                        f.required && !document.getElementById(`intgField_${f.key}`)?.value?.trim()
                    );
                    if (missingCredential) {
                        showAlert({ title: 'Missing credentials', message: `Fill in ${missingCredential.label} before saving.`, type: 'error' });
                        return;
                    }
                }

                if (!accountId && accountLabel) {
                    const createdAccountId = await _ensureAccount(provider);
                    if (!createdAccountId) return;
                }

                newConfig.integration = {
                    provider:      providerId,
                    account_label: accountLabel,
                    remote_id:     remoteId,
                };
            }
        }

        let imei = rawImei;
        if (isIntg && !imei) {
            const remoteId = newConfig.integration?.remote_id || Date.now();
            imei = `EXT-${providerId}-${remoteId}`.slice(0, 64);
        }

        const payload = {
            name:          deviceName,
            imei,
            protocol:      providerId,
            vehicle_type:  document.getElementById('vehicleType').value    || DEFAULT_TYPE,
            fuel_type:     document.getElementById('deviceFuelType')?.value || 'fuel',
            license_plate:     document.getElementById('licensePlate').value || null,
            custom_attributes: readCustomAttributes(),
            config:        newConfig,
            is_active:     !document.getElementById('deviceDisabled')?.checked,
        };
        const simSel = document.getElementById('deviceSimCard');
        if ((isAdmin || (isCompanyAdmin && hasPermission('manage_sim_cards'))) && simCardsLoaded && simSel) {
            payload.sim_card_id = parseInt(simSel.value, 10) || null;
        }
        if (isAdmin) {
            const companyId = parseInt(document.getElementById('deviceCompany').value) || null;
            payload.company_id = companyId;
        }

        let response;
        if (editingDeviceId) {
            const odoDisplay = parseFloat(document.getElementById('currentOdometer').value) || null;
            const odo = odoDisplay !== null ? fromDisplayDist(odoDisplay) : null;
            const url = `${API_BASE}/devices/${editingDeviceId}${odo !== null ? `?new_odometer=${odo}` : ''}`;
            response  = await apiFetch(url, {
                method:  'PUT',
                headers: { 'Content-Type': 'application/json' },
                body:    JSON.stringify(payload),
            });
        } else {
            response = await apiFetch(`${API_BASE}/devices`, {
                method:  'POST',
                headers: { 'Content-Type': 'application/json' },
                body:    JSON.stringify(payload),
            });
        }

        if (response.ok) {
            let targetDeviceId = editingDeviceId;
            if (!targetDeviceId) {
                try {
                    const created = await response.clone().json();
                    targetDeviceId = created?.id;
                } catch (_) {}
            }
            if (targetDeviceId && hasAdminAccess && (isCompanyAdmin || payload.company_id)) {
                await syncDeviceUserAssignments(targetDeviceId);
            }

            showAlert(editingDeviceId ? 'Device updated' : 'Device added', 'success');
            _deviceModalSnapshot = null;
            closeDeviceModal(true);
            await Promise.all([
                loadDevices(),
                ...((isAdmin || (isCompanyAdmin && hasPermission('manage_sim_cards'))) ? [loadSimCards()] : []),
            ]);
            window.dispatchEvent(new CustomEvent('routario:devices-updated'));
            window.dispatchEvent(new CustomEvent('routario:users-updated'));
        } else {
            const err = await response.json();
            showAlert(err.detail || 'Failed to save device', 'error');
        }
    } catch (e) {
        showAlert('Failed to save device', 'error');
        console.error(e);
    } finally {
        submitBtn.disabled       = false;
        submitText.style.display = 'inline';
        submitLoad.style.display = 'none';
    }
}

// ── Delete Device ─────────────────────────────────────────────────
async function deleteCurrentDevice() {
    if (!editingDeviceId || !hasAdminAccess) return;
    const d = devices.find(x => x.id === editingDeviceId);
    if (!confirm(`Delete "${d?.name || 'this device'}"?\n\nThis cannot be undone.`)) return;
    try {
        const res = await apiFetch(`${API_BASE}/devices/${editingDeviceId}`, { method: 'DELETE' });
        if (res.ok) {
            showAlert('Device deleted', 'success');
            closeDeviceModal();
            await Promise.all([
                loadDevices(),
                ...((isAdmin || (isCompanyAdmin && hasPermission('manage_sim_cards'))) ? [loadSimCards()] : []),
            ]);
            window.dispatchEvent(new CustomEvent('routario:devices-updated'));
        } else {
            const err = await res.json();
            showAlert(err.detail || 'Failed to delete device', 'error');
        }
    } catch (e) { showAlert('Failed to delete device', 'error'); }
}

const deviceCommandSupportCache = {};

async function fetchDeviceCommandSupport(deviceId) {
    if (!deviceId) return { supports_commands: false, available_commands: [] };
    if (deviceCommandSupportCache[deviceId]) {
        return deviceCommandSupportCache[deviceId];
    }
    try {
        const res = await apiFetch(`${API_BASE}/devices/${deviceId}/command-support`);
        if (!res.ok) return { supports_commands: false, available_commands: [] };
        const data = await res.json();
        deviceCommandSupportCache[deviceId] = data;
        return data;
    } catch (e) {
        console.error('Failed to fetch command support:', e);
        return { supports_commands: false, available_commands: [] };
    }
}

function formatCommandLabel(cmdKey, supportData = {}) {
    if (!cmdKey || cmdKey === 'disabled') return 'Disabled';
    if (cmdKey.startsWith('user_cmd:')) {
        const id = cmdKey.split(':')[1];
        const u = (supportData.user_commands || []).find(c => String(c.id) === String(id));
        return u ? u.name : `User Cmd #${id}`;
    }
    if (cmdKey.startsWith('saved:')) {
        const id = cmdKey.split(':')[1];
        const s = (supportData.saved_commands || []).find(c => String(c.id) === String(id));
        return s ? s.name : `Saved Cmd #${id}`;
    }
    if (cmdKey.startsWith('setting:')) {
        const rawName = cmdKey.replace('setting:', '');
        return rawName.charAt(0).toUpperCase() + rawName.slice(1).replace(/_/g, ' ');
    }
    const knownLabels = {
        cut_engine: 'Cut Engine',
        resume_engine: 'Resume Engine',
        engine_stop: 'Engine Stop',
        engine_resume: 'Engine Resume',
        reboot: 'Reboot Device',
        reset: 'Reset Device',
        interval: 'Change Tracking Interval',
        custom: 'Custom Command',
    };
    if (knownLabels[cmdKey]) return knownLabels[cmdKey];
    return cmdKey.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
}

function populateAlertEditorCommandSelect(selectEl, supportData, currentVal) {
    if (!selectEl) return;
    selectEl.innerHTML = '';

    const disabledOpt = document.createElement('option');
    disabledOpt.value = 'disabled';
    disabledOpt.textContent = 'Disabled';
    if (!currentVal || currentVal === 'disabled') disabledOpt.selected = true;
    selectEl.appendChild(disabledOpt);

    if (!supportData || !supportData.supports_commands) return;

    // 1. User Defined Commands
    const userCmds = supportData.user_commands || [];
    if (userCmds.length > 0) {
        const userGrp = document.createElement('optgroup');
        userGrp.label = 'User Defined Commands';
        userCmds.forEach(uc => {
            const val = `user_cmd:${uc.id}`;
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = uc.name;
            if (currentVal === val) opt.selected = true;
            userGrp.appendChild(opt);
        });
        selectEl.appendChild(userGrp);
    }

    // 2. Integration Saved Commands
    const savedCmds = supportData.saved_commands || [];
    if (savedCmds.length > 0) {
        const savedGrp = document.createElement('optgroup');
        savedGrp.label = 'Saved Commands';
        savedCmds.forEach(sc => {
            const val = `saved:${sc.id}`;
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = sc.name;
            if (currentVal === val) opt.selected = true;
            savedGrp.appendChild(opt);
        });
        selectEl.appendChild(savedGrp);
    }

    // 3. Standard / Protocol Commands & Settings
    const available = supportData.available_commands || [];
    const standardCmds = available.filter(cmd => cmd !== 'custom' && !cmd.startsWith('saved:'));
    if (standardCmds.length > 0) {
        const stdGrp = document.createElement('optgroup');
        stdGrp.label = 'Device Settings & Commands';
        standardCmds.forEach(cmd => {
            const opt = document.createElement('option');
            opt.value = cmd;
            opt.textContent = formatCommandLabel(cmd, supportData);
            if (currentVal === cmd) opt.selected = true;
            stdGrp.appendChild(opt);
        });
        selectEl.appendChild(stdGrp);
    }

    // 4. Custom Command Option
    if (available.includes('custom') || (!userCmds.length && !savedCmds.length && !standardCmds.length)) {
        const customGrp = document.createElement('optgroup');
        customGrp.label = 'Custom Command';
        const customOpt = document.createElement('option');
        customOpt.value = 'custom';
        customOpt.textContent = 'Custom Command';
        if (currentVal === 'custom') customOpt.selected = true;
        customGrp.appendChild(customOpt);
        selectEl.appendChild(customGrp);
    }
}

