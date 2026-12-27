'use strict';

let _reportData          = [];
let _reportPayload       = null;
let _reportPage          = 1;
let _reportPageSize      = 50;
let _lastReportPdfUrl    = null;
let _sortCol             = null;
let _sortDir             = 1;
let _allDevices          = [];
let _selectedIds         = new Set(); // empty = all
let _sensorsHistoryMode  = false;
let _tripRows            = []; // sorted trip rows, for map button index lookup
let _sensorChart         = null;
let _availableSensors    = [];
let _selectedSensors     = new Set();
let _sensorViewMode      = 'both'; // 'both' | 'graph' | 'table'

let _allUsers            = [];
let _selectedUserIds     = new Set(); // empty = all visible users
let _allDrivers          = [];
let _selectedDriverIds   = new Set(); // empty = all visible drivers
let _reportDefs          = [];
let _reportDefMap        = {};
let _reportRenderToken   = 0;
let _healthRows          = [];
let _healthSort          = { col: 'name', dir: 'asc' };
let _runtimeLogRows      = [];
let _runtimeLogCounts    = {};
let _runtimeLogLevelFilter = '';
let _runtimeLogGroupDuplicates = localStorage.getItem('runtime_log_group_duplicates') !== null
    ? localStorage.getItem('runtime_log_group_duplicates') === 'true'
    : true;
let _expandedLogGroups   = new Set();
let _runtimeLogWs        = null;
let _runtimeLogReconnect = null;
let _billingDetail       = null;
let _billingDetailPdfUrl = null;
let _selectedBillingKey  = null;
let _sfControlValues     = {};
let _notificationChannels = [];
let _scheduleTriggerDefs = [];
let _scheduleTriggerMap  = {};
let _sfTriggerOptions    = {};
let _scheduleGeofenceOptions = null;
let _lastScheduleTrigger = null;
let _scheduleTriggerRenderToken = 0;
const _REPORT_TABS = [
    { name: 'reports', panelId: 'panelReports', tabId: 'tabReports' },
    { name: 'schedules', panelId: 'panelSchedules', tabId: 'tabSchedules' },
    { name: 'health', panelId: 'panelHealth', tabId: 'tabHealth' },
    { name: 'logs', panelId: 'panelLogs', tabId: 'tabLogs' },
];

const _IS_ADMIN         = localStorage.getItem('is_admin') === 'true';
const _IS_COMPANY_ADMIN = localStorage.getItem('is_company_admin') === 'true';
const _CAN_SEE_USERS    = _IS_ADMIN || (_IS_COMPANY_ADMIN && (typeof hasPermission === 'function' ? hasPermission('manage_users') : false));
const _CAN_SEE_LOGS     = _IS_ADMIN;

function isDateFormatDefault() {
    const df = localStorage.getItem('date_format') || 'auto';
    return df === 'auto';
}

function initReportDateInputs() {
    const isDef = isDateFormatDefault();
    ['startDate', 'endDate'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        const group = el.closest('.form-group');
        if (isDef) {
            el.type = 'date';
            if (group) group.classList.add('is-native');
        } else {
            el.type = 'text';
            if (group) group.classList.remove('is-native');
        }
    });
}
window.initReportDateInputs = initReportDateInputs;

function setReportInputDate(inputId, date) {
    const el = document.getElementById(inputId);
    if (!el || !date) return;
    const d = _parseUtcDate(date);
    if (!d) return;
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    el.dataset.iso = ymd;
    const isDef = isDateFormatDefault();
    const group = el.closest('.form-group');
    if (isDef) {
        if (el.type !== 'date') el.type = 'date';
        if (group) group.classList.add('is-native');
        el.value = ymd;
    } else {
        if (el.type !== 'text') el.type = 'text';
        if (group) group.classList.remove('is-native');
        el.value = typeof formatDateValue === 'function' ? formatDateValue(d) : ymd;
        const picker = document.getElementById(inputId + 'Picker');
        if (picker) picker.value = ymd;
    }
}

function getReportInputDate(inputId) {
    const el = document.getElementById(inputId);
    if (!el) return null;
    if (el.type === 'date' && el.value) {
        return _parseUtcDate(el.value);
    }
    if (el.dataset.iso) {
        const d = _parseUtcDate(el.dataset.iso);
        if (d) return d;
    }
    const val = (el.value || '').trim();
    if (!val) return null;
    return typeof parseUserDateTime === 'function' ? parseUserDateTime(val) : _parseUtcDate(val);
}

function getReportInputIso(inputId) {
    const d = getReportInputDate(inputId);
    if (!d) return '';
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function openReportDatePicker(inputId) {
    const picker = document.getElementById(inputId + 'Picker');
    if (!picker) return;
    const current = getReportInputDate(inputId) || new Date();
    picker.value = `${current.getFullYear()}-${String(current.getMonth() + 1).padStart(2, '0')}-${String(current.getDate()).padStart(2, '0')}`;
    if (typeof picker.showPicker === 'function') {
        try {
            picker.showPicker();
            return;
        } catch (_) {}
    }
    picker.focus();
    picker.click();
}
window.openReportDatePicker = openReportDatePicker;

document.addEventListener('DOMContentLoaded', async () => {
    checkLogin();
    await permissionsReady;
    const canSeeReports = hasPermission('view_reports') || hasPermission('view_audit');
    if (!canSeeReports && !hasPermission('view_health') && !_CAN_SEE_LOGS) {
        if (hasPermission('view_dashboard')) { window.location.href = 'gps-dashboard.html'; }
        else if (hasPermission('view_management')) { window.location.href = 'management.html'; }
        else { window.location.href = 'user-settings.html'; }
        return;
    }

    document.getElementById('tabReports').style.display = canSeeReports ? '' : 'none';
    document.getElementById('tabSchedules').style.display = hasPermission('view_reports') ? '' : 'none';
    document.getElementById('tabHealth').style.display = hasPermission('view_health') ? '' : 'none';
    document.getElementById('tabLogs').style.display = _CAN_SEE_LOGS ? '' : 'none';

    initReportDateInputs();
    const now   = new Date();
    const start = new Date(now);
    start.setDate(start.getDate() - 30);
    setReportInputDate('endDate', now);
    setReportInputDate('startDate', start);

    if (canSeeReports) {
        _notificationChannels = (await permissionsReady)?.notification_channels || [];
        await _loadDevices();
        if (_CAN_SEE_USERS) await _loadUsers();
        await _loadDrivers();
        await _loadReportTypes();
        await _loadScheduleTriggers();
        _updateDescription();
        if (window.location.search) {
            await _applyReportUrlParams();
        }
    }
    _injectNavScheduleAction();
    const hash = RoutarioTabs.hashValue();
    switchTab(_validReportTab(hash) ? hash : canSeeReports ? 'reports' : hasPermission('view_health') ? 'health' : 'logs', false);

    ['startDate', 'endDate'].forEach(id => {
        const picker = document.getElementById(id + 'Picker');
        if (picker) {
            picker.addEventListener('change', () => {
                if (picker.value) {
                    setReportInputDate(id, picker.value);
                    if (document.getElementById('reportType')?.value === 'sensor_graphs') _fetchAvailableSensors();
                }
            });
        }
        const input = document.getElementById(id);
        if (input) {
            input.addEventListener('input', () => {
                input.dataset.iso = '';
            });
            input.addEventListener('change', () => {
                const parsed = getReportInputDate(id);
                if (parsed) {
                    setReportInputDate(id, parsed);
                }
                if (document.getElementById('reportType')?.value === 'sensor_graphs') _fetchAvailableSensors();
            });
        }
    });

    window.addEventListener('hashchange', () => {
        const next = RoutarioTabs.hashValue();
        switchTab(_validReportTab(next) ? next : 'reports', false);
    });

    window.addEventListener('storage', (e) => {
        if (e.key === 'date_format') {
            initReportDateInputs();
            const now = new Date();
            const start = new Date(now);
            start.setDate(start.getDate() - 30);
            setReportInputDate('endDate', now);
            setReportInputDate('startDate', start);
        }
    });

    document.addEventListener('click', e => {
        closeExportMenus();
        const wrap = document.getElementById('vehSelectWrap');
        if (wrap && !wrap.contains(e.target)) wrap.classList.remove('open');
        const uwrap = document.getElementById('userSelectWrap');
        if (uwrap && !uwrap.contains(e.target)) uwrap.classList.remove('open');
        const dwrap = document.getElementById('driverSelectWrap');
        if (dwrap && !dwrap.contains(e.target)) dwrap.classList.remove('open');
    });

    [
        ['pdfExportModal', closePdfExportModal],
        ['schedModal', closeScheduleModal],
        ['tripMapModal', closeTripMap],
        ['billingDetailModal', closeBillingDetail],
        ['ecoDetailModal', closeEcoDetail],
    ].forEach(([id, fn]) => RoutarioModals.bindDismiss(document.getElementById(id), fn));
});

document.addEventListener('input', e => {
    if (e.target?.closest?.('#schedModal')) _clearScheduleValidation();
});

document.addEventListener('change', e => {
    if (e.target?.closest?.('#schedModal')) _clearScheduleValidation();
});

async function _loadDevices() {
    try {
        const res = await apiFetch(`${API_BASE}/devices`);
        if (!res.ok) return;
        _allDevices = await res.json();
        const list = document.getElementById('vehOptsList');
        list.innerHTML = '';
        _allDevices.forEach(d => {
            const label = document.createElement('label');
            label.className = 'veh-opt';
            label.innerHTML = `
                <input type="checkbox" data-id="${d.id}" onchange="onVehCheck(this)">
                <span>${_esc(d.name)}${d.license_plate ? ` <span style="color:var(--text-muted);font-size:0.8rem;">(${_esc(d.license_plate)})</span>` : ''}</span>`;
            list.appendChild(label);
        });
    } catch (e) { console.error(e); }
}

async function _loadUsers() {
    if (!_CAN_SEE_USERS) return;
    try {
        const res = await apiFetch(`${API_BASE}/users`);
        if (!res.ok) return;
        _allUsers = await res.json();
        const list = document.getElementById('userOptsList');
        list.innerHTML = '';
        _allUsers.forEach(u => {
            const label = document.createElement('label');
            label.className = 'veh-opt';
            const uAvatar = u.avatar_url || 'https://www.gravatar.com/avatar/?d=wavatar';
            label.innerHTML = `<input type="checkbox" data-id="${u.id}" onchange="onUserCheck(this)">
                <img src="${uAvatar}" style="width:16px;height:16px;border-radius:50%;object-fit:cover;margin:0 4px;vertical-align:middle;" onerror="this.src='https://www.gravatar.com/avatar/?d=wavatar'">
                <span>${_esc(u.username)}${u.email ? ` <span style="color:var(--text-muted);font-size:0.8rem;">(${_esc(u.email)})</span>` : ''}</span>`;
            list.appendChild(label);
        });
    } catch (e) { console.error(e); }
}

async function _loadDrivers() {
    try {
        const res = await apiFetch(`${API_BASE}/drivers`);
        if (!res.ok) return;
        _allDrivers = await res.json();
        _renderDriverOptions();
    } catch (e) { console.error(e); }
}

async function _loadReportTypes() {
    try {
        const res = await apiFetch(`${API_BASE}/reports/types`);
        if (!res.ok) return;
        _reportDefs = await res.json();

        // Add AI Custom Report definition if user has llm permission
        try {
            const perms = JSON.parse(localStorage.getItem('user_permissions') || '[]');
            const isAdmin = localStorage.getItem('is_admin') === 'true';
            if (isAdmin || perms.includes('llm')) {
                _reportDefs.push({
                    key: 'ai_custom',
                    label: '✨ AI Custom Report',
                    description: 'Generate an AI-driven customized analytics report using your specified query prompt.',
                    supports_vehicle_filter: true,
                    needs_date_range: true,
                });
            }
        } catch (err) {}

        _reportDefMap = Object.fromEntries(_reportDefs.map(d => [d.key, d]));
        _populateReportSelect('reportType', _reportDefs);
        _populateReportSelect('sfType', _reportDefs.filter(d => d.schedule_supported !== false));
        _syncReportFilters();
        _updateDescription();
    } catch (e) {
        console.error(e);
        _reportDefs = [];
        showAlert('Failed to load report types.', 'error');
    }
    _populateReportSelect('reportType', _reportDefs);
    _populateReportSelect('sfType', _reportDefs.filter(d => d.schedule_supported !== false));
    _syncReportFilters();
}

async function _loadScheduleTriggers() {
    try {
        const res = await apiFetch(`${API_BASE}/report-schedules/triggers`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        _scheduleTriggerDefs = await res.json();
    } catch (e) {
        console.error(e);
        _scheduleTriggerDefs = [];
        showAlert('Failed to load schedule triggers.', 'error');
    }
    _scheduleTriggerMap = Object.fromEntries(_scheduleTriggerDefs.map(d => [d.value, d]));
    _populateScheduleTriggerSelect();
}

function _populateScheduleTriggerSelect() {
    const select = document.getElementById('sfTriggerType');
    if (!select) return;
    const current = select.value || 'time';
    select.disabled = !_scheduleTriggerDefs.length;
    const grouped = _scheduleTriggerDefs.reduce((acc, d) => {
        const label = d.source === 'alert' ? 'Alerts' : d.source === 'route' ? 'Routes' : 'Schedule';
        (acc[label] ||= []).push(d);
        return acc;
    }, {});
    select.innerHTML = _scheduleTriggerDefs.length
        ? Object.entries(grouped).map(([label, defs]) =>
            `<optgroup label="${_esc(label)}">${
                defs.map(d => `<option value="${_esc(d.value)}">${_esc(`${d.icon || ''} ${d.label}`.trim())}</option>`).join('')
            }</optgroup>`
        ).join('')
        : '<option value="">Triggers unavailable</option>';
    if (_scheduleTriggerDefs.some(d => d.value === current)) select.value = current;
    else if (_scheduleTriggerDefs.some(d => d.value === 'time')) select.value = 'time';
}

const _REPORT_ICONS = {
    summary:       '📊',
    trips:         '🛣️',
    daily:         '📅',
    drivers:       '👤',
    eco_driving:   '🌿',
    speeding:      '🚨',
    idle_stop:     '🅿️',
    sensors:       '🔌',
    sensor_graphs: '📈',
    logbook:       '📋',
    geofences:     '📍',
    sim_cards:     '📶',
    sms_commands:  '💬',
    alerts:        '🔔',
    sip_calls:     '📞',
    users:         '👥',
    billing:       '💳',
    audit:         '🛡️',
    ai_custom:     '✨',
};

function _reportIcon(key) {
    return _REPORT_ICONS[key] || '📄';
}

function _tr(key, fallback) {
    return typeof t === 'function' ? t(key, fallback) : fallback;
}

function _groupedReportDefs(defs) {
    const categoryMap = [
        [_tr('reports.groups.fleet', 'Fleet & Vehicles'), ['summary', 'sensors', 'sensor_graphs', 'trips', 'daily', 'speeding', 'idle_stop', 'drivers', 'eco_driving', 'sim_cards', 'logbook', 'geofences']],
        [_tr('reports.groups.system', 'System & Management'), ['alerts', 'sms_commands', 'sip_calls', 'users', 'billing', 'audit']],
        [_tr('reports.groups.ai', 'AI & Analytics'), ['ai_custom']],
    ];

    const defMap = Object.fromEntries(defs.map(d => [d.key, d]));
    const assignedKeys = new Set();
    const groups = [];

    for (const [catName, keys] of categoryMap) {
        const catDefs = keys.map(k => defMap[k]).filter(Boolean);
        if (catDefs.length) {
            catDefs.forEach(d => assignedKeys.add(d.key));
            groups.push({ label: catName, defs: catDefs });
        }
    }

    const remainingDefs = defs.filter(d => !assignedKeys.has(d.key));
    if (remainingDefs.length) {
        groups.push({ label: _tr('reports.groups.other', 'Other Reports'), defs: remainingDefs });
    }
    return groups;
}

function _syncReportTypeLabel() {
    const labelEl = document.getElementById('reportTypeLabel');
    const select = document.getElementById('reportType');
    if (!labelEl || !select) return;
    const def = _reportDefMap[select.value];
    if (!def) {
        labelEl.textContent = select.options[select.selectedIndex]?.textContent || 'Select report';
        return;
    }
    const icon = _reportIcon(def.key);
    labelEl.textContent = String(def.label || '').startsWith(icon) ? def.label : `${icon} ${def.label}`;
}

function _renderReportTypeDropdown(query = '') {
    const listEl = document.getElementById('reportTypeOptsList');
    if (!listEl) return;
    const q = String(query || '').trim().toLowerCase();
    const current = document.getElementById('reportType')?.value || '';
    const groups = _groupedReportDefs(_reportDefs);

    const htmlParts = [];
    for (const g of groups) {
        const matched = g.defs.filter(d => {
            if (!q) return true;
            return (d.label || '').toLowerCase().includes(q)
                || (d.description || '').toLowerCase().includes(q)
                || (d.key || '').toLowerCase().includes(q)
                || g.label.toLowerCase().includes(q);
        });
        if (!matched.length) continue;
        htmlParts.push(`<div class="report-type-group-label">${_esc(g.label)}</div>`);
        for (const d of matched) {
            const icon = _reportIcon(d.key);
            const title = String(d.label || '').startsWith(icon) ? d.label : `${icon} ${d.label}`;
            const active = d.key === current ? 'active' : '';
            htmlParts.push(`
                <button type="button" class="report-type-opt ${active}" onclick="selectReportType('${_esc(d.key)}')">
                    <span class="report-type-opt-title">${_esc(title)}</span>
                    ${d.description ? `<span class="report-type-opt-desc">${_esc(d.description)}</span>` : ''}
                </button>
            `);
        }
    }

    listEl.innerHTML = htmlParts.length
        ? htmlParts.join('')
        : `<div style="padding:0.9rem;text-align:center;color:var(--text-muted);font-size:0.82rem;">${_esc(_tr('reports.noMatchingReports', 'No matching reports'))}</div>`;
}

function toggleReportTypeDropdown(e) {
    if (e) e.stopPropagation();
    const wrap = document.getElementById('reportTypeSelectWrap');
    if (!wrap) return;
    const willOpen = !wrap.classList.contains('open');
    document.querySelectorAll('.veh-select-wrap.open').forEach(el => {
        if (el !== wrap) el.classList.remove('open');
    });
    wrap.classList.toggle('open', willOpen);
    if (willOpen) {
        const dropdown = document.getElementById('reportTypeDropdown');
        if (dropdown && typeof RoutarioMultiSelect?.positionDropdown === 'function') {
            RoutarioMultiSelect.positionDropdown(wrap, dropdown, 360);
        }
        const input = document.getElementById('reportTypeSearch');
        if (input) {
            input.value = '';
            _renderReportTypeDropdown('');
            const isTouch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
            if (window.innerWidth > 640 && !isTouch) {
                setTimeout(() => input.focus(), 10);
            }
        }
    }
}

function filterReportTypeOptions(query) {
    _renderReportTypeDropdown(query);
}

function selectReportType(key) {
    const select = document.getElementById('reportType');
    const wrap = document.getElementById('reportTypeSelectWrap');
    if (wrap) wrap.classList.remove('open');
    if (!select) return;
    select.value = key;
    _syncReportTypeLabel();
    _renderReportTypeDropdown(document.getElementById('reportTypeSearch')?.value || '');
    onReportTypeChange();
}

if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
        const wrap = document.getElementById('reportTypeSelectWrap');
        if (wrap && (e.target === wrap || !wrap.contains(e.target))) wrap.classList.remove('open');
    });
}

function _populateReportSelect(id, defs) {
    const select = document.getElementById(id);
    if (!select) return;
    const current = select.value;
    if (!defs || !defs.length) {
        select.innerHTML = '<option value="">No reports available</option>';
        if (id === 'reportType') {
            _syncReportTypeLabel();
            _renderReportTypeDropdown('');
        }
        return;
    }

    const groups = _groupedReportDefs(defs);

    select.innerHTML = groups.map(g =>
        `<optgroup label="${_esc(g.label)}">${
            g.defs.map(d => {
                const icon = _reportIcon(d.key);
                const lbl = String(d.label || '').startsWith(icon) ? d.label : `${icon} ${d.label}`;
                return `<option value="${_esc(d.key)}">${_esc(lbl)}</option>`;
            }).join('')
        }</optgroup>`
    ).join('');

    if (defs.some(d => d.key === current)) {
        select.value = current;
    } else if (defs.length) {
        select.value = defs[0].key;
    }

    if (id === 'reportType') {
        _syncReportTypeLabel();
        _renderReportTypeDropdown('');
    }
}

function _renderDriverOptions() {
    const list = document.getElementById('driverOptsList');
    if (!list) return;
    list.innerHTML = '';
    _allDrivers.forEach(d => {
        const label = document.createElement('label');
        label.className = 'veh-opt';
        const dAvatar = d.avatar_url || '/icons/default-driver.svg';
        label.innerHTML = `<input type="checkbox" data-id="${d.id}" onchange="onDriverCheck(this)" ${_selectedDriverIds.has(d.id) ? 'checked' : ''}>
            <img src="${dAvatar}" style="width:16px;height:16px;border-radius:50%;object-fit:cover;margin:0 4px;vertical-align:middle;" onerror="this.src='/icons/default-driver.svg'">
            <span>${_esc(d.name)}</span>`;
        list.appendChild(label);
    });
    _syncAllDriverCheck();
    _updateDriverLabel();
}

function _mergeDriversFromTrips(rows) {
    const existing = new Map(_allDrivers.map(d => [d.id, d]));
    rows.forEach(r => {
        if (!r.driver_id || existing.has(r.driver_id)) return;
        existing.set(r.driver_id, { id: r.driver_id, name: r.driver_name || `Driver ${r.driver_id}` });
    });
    _allDrivers = [...existing.values()].sort((a, b) => a.name.localeCompare(b.name));
    _renderDriverOptions();
}

const _driverMulti = RoutarioMultiSelect.create({
    wrapId: 'driverSelectWrap', listId: 'driverOptsList', allCheckId: 'allDriverCheck', labelId: 'driverSelectLabel',
    selectedSet: _selectedDriverIds, getItems: () => _allDrivers, getItemLabel: d => d.name,
    emptyLabel: 'All drivers', singular: 'driver', plural: 'drivers',
    onChange: () => { if (_isDailyDriverMode() && _reportData.length) _renderReport(); },
});
function toggleDriverDropdown(e) { _driverMulti.toggle(e); }
function onDriverCheck(cb) { _driverMulti.onCheck(cb); }
function toggleAllDrivers(cb) { _driverMulti.toggleAll(cb); }
function _syncAllDriverCheck() { _driverMulti.syncAll(); }
function _updateDriverLabel() { _driverMulti.updateLabel(); }

const _userMulti = RoutarioMultiSelect.create({
    wrapId: 'userSelectWrap', listId: 'userOptsList', allCheckId: 'allUserCheck', labelId: 'userSelectLabel',
    selectedSet: _selectedUserIds, getItems: () => _allUsers, getItemLabel: u => u.username,
    emptyLabel: 'All users', singular: 'user', plural: 'users',
});
function toggleUserDropdown(e) { _userMulti.toggle(e); }
function onUserCheck(cb) { _userMulti.onCheck(cb); }
function toggleAllUsers(cb) { _userMulti.toggleAll(cb); }
function _syncAllUserCheck() { _userMulti.syncAll(); }
function _updateUserLabel() { _userMulti.updateLabel(); }

const _isSensorGraphsReport = () => document.getElementById('reportType')?.value === 'sensor_graphs';
const _vehMulti = RoutarioMultiSelect.create({
    wrapId: 'vehSelectWrap', listId: 'vehOptsList', allCheckId: 'allVehCheck', labelId: 'vehSelectLabel',
    selectedSet: _selectedIds, getItems: () => _allDevices, getItemLabel: d => d.name,
    emptyLabel: () => (_isSensorGraphsReport() ? 'Select vehicles (max 5)' : 'All vehicles'),
    singular: 'vehicle', plural: 'vehicles',
    allowAll: () => !_isSensorGraphsReport(),
    maxSelect: () => (_isSensorGraphsReport() ? 5 : Infinity),
    onMaxExceeded: () => showAlert('Maximum 5 vehicles can be selected for Sensor Graphs.', 'warning'),
    onAllBlocked: () => showAlert('Please select up to 5 individual vehicles for Sensor Graphs.', 'info'),
    onChange: () => { if (_isSensorGraphsReport()) _fetchAvailableSensors(); },
});
function toggleVehDropdown(e) { _vehMulti.toggle(e); }
function onVehCheck(cb) { _vehMulti.onCheck(cb); }
function toggleAllVehicles(cb) { _vehMulti.toggleAll(cb); }
function _syncAllCheck() { _vehMulti.syncAll(); }
function _updateVehLabel() { _vehMulti.updateLabel(); }

function _isDailyDriverMode() {
    return _getReportControlValue('group_by') === 'drivers';
}

function _syncReportFilters() {
    const type = document.getElementById('reportType').value;
    const def = _reportDefMap[type] || {};
    _renderReportControls(def.controls || []);
    const dailyDrivers = _isDailyDriverMode();

    const aiGroup = document.getElementById('aiReportPromptGroup');
    if (aiGroup) aiGroup.style.display = (type === 'ai_custom') ? '' : 'none';

    const sensorSelectGroup = document.getElementById('sensorSelectGroup');
    if (sensorSelectGroup) sensorSelectGroup.style.display = (type === 'sensor_graphs') ? '' : 'none';

    const sensorViewModeGroup = document.getElementById('sensorViewModeGroup');
    if (sensorViewModeGroup) sensorViewModeGroup.style.display = (type === 'sensor_graphs') ? '' : 'none';

    document.getElementById('historyCheckGroup').style.display = def.supports_historical_toggle ? '' : 'none';
    document.getElementById('vehicleSelectGroup').style.display = (def.supports_vehicle_filter === false || dailyDrivers) ? 'none' : '';
    document.getElementById('dateFromGroup').style.display = def.needs_date_range === false && !document.getElementById('historyCheck').checked ? 'none' : '';
    document.getElementById('dateToGroup').style.display  = def.needs_date_range === false && !document.getElementById('historyCheck').checked ? 'none' : '';
    document.getElementById('userSelectGroup').style.display = (def.supports_user_filter && _CAN_SEE_USERS) ? '' : 'none';
    document.getElementById('driverSelectGroup').style.display = (def.supports_driver_filter && dailyDrivers) ? '' : 'none';

    if (type === 'sensor_graphs') {
        // By default for sensor graphs, do not select all vehicles
        if (_selectedIds.size > 5) {
            const first5 = [..._selectedIds].slice(0, 5);
            _selectedIds = new Set(first5);
            document.querySelectorAll('#vehOptsList input[type=checkbox]').forEach(el => {
                el.checked = _selectedIds.has(parseInt(el.dataset.id));
            });
        }
        const allChk = document.getElementById('allVehCheck');
        if (allChk) allChk.checked = false;
        _fetchAvailableSensors();
    } else {
        const graphCard = document.getElementById('sensorGraphCard');
        if (graphCard) graphCard.style.display = 'none';
        _syncAllCheck();
    }
    _updateVehLabel();
}

function _renderReportControls(controls) {
    const wrap = document.getElementById('reportControlsGroup');
    if (!wrap) return;
    const current = _getReportControlValues();
    wrap.innerHTML = _renderControlInputs(controls, current, 'report-control', 'onReportControlChange()');
}

function _getReportControlValues() {
    const values = {};
    document.querySelectorAll('.report-control').forEach(el => {
        values[el.dataset.key] = el.value;
    });
    return values;
}

function _getReportControlValue(key) {
    const el = document.querySelector(`.report-control[data-key="${CSS.escape(key)}"]`);
    return el ? el.value : undefined;
}

function _cleanMarkdownFromText(str) {
    if (!str) return '';
    return str.replace(/\*\*(.*?)\*\*/g, '$1')
              .replace(/\*(.*?)\*/g, '$1')
              .replace(/`(.*?)`/g, '$1');
}

function _parseMarkdownTablesToReportPayload(text) {
    if (!text) return null;
    const lines = text.split('\n');
    let tableRows = [];

    for (let i = 0; i < lines.length; i++) {
        let line = lines[i].trim();
        if (line.startsWith('|') && line.endsWith('|')) {
            if (line.replace(/[\s|:-]/g, '') === '') continue;
            let cells = line.split('|').slice(1, -1).map(c => c.trim());
            tableRows.push(cells);
        }
    }

    if (tableRows.length < 2) return null;

    const headers = tableRows[0];
    const dataRows = tableRows.slice(1);

    const columns = headers.map((h, idx) => ({
        key: `col_${idx}`,
        label: _cleanMarkdownFromText(h) || `Column ${idx + 1}`
    }));

    const rows = dataRows.map(row => {
        const rowObj = {};
        columns.forEach((col, idx) => {
            rowObj[col.key] = row[idx] !== undefined ? _cleanMarkdownFromText(row[idx]) : '';
        });
        return rowObj;
    });

    return { columns, rows };
}

function _formatAiTableCellContent(str) {
    if (!str) return '';
    let html = _esc(str);
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
    html = html.replace(/`(.*?)`/g, '<code style="background:var(--bg-secondary);padding:2px 4px;border-radius:3px;font-family:monospace;font-size:0.85em;">$1</code>');
    return html;
}

let _aiReportTableCache = [];
function _buildAiReportHtmlTable(rows) {
    if (!rows.length) return '';
    let header = rows[0];
    let body = rows.slice(1);

    let ths = header.map(h => `<th style="padding:0.6rem 0.85rem;border:1px solid var(--border-color);background:var(--bg-secondary);text-align:left;font-weight:600;font-size:0.85rem;">${_formatAiTableCellContent(h)}</th>`).join('');
    let trs = body.map(row => {
        let tds = row.map(c => `<td style="padding:0.5rem 0.85rem;border:1px solid var(--border-color);font-size:0.86rem;">${_formatAiTableCellContent(c)}</td>`).join('');
        return `<tr>${tds}</tr>`;
    }).join('');

    let tableHtml = `<div style="overflow-x:auto;margin:1rem 0;"><table style="width:100%;border-collapse:collapse;border:1px solid var(--border-color);border-radius:8px;background:var(--bg-card);"><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`;
    let key = `__AI_REPORT_TABLE_${_aiReportTableCache.length}__`;
    _aiReportTableCache.push(tableHtml);
    return key;
}

function _renderAiReportMarkdown(reportText) {
    const table = document.getElementById('reportTable');
    const noData = document.getElementById('noData');
    const summary = document.getElementById('summaryBar');
    const exportWrap = document.getElementById('exportMenuWrap');
    const card = document.getElementById('aiReportResultCard');

    if (noData) noData.style.display = 'none';
    if (summary) summary.style.display = 'none';

    const parsedPayload = _parseMarkdownTablesToReportPayload(reportText);

    if (parsedPayload && parsedPayload.rows.length > 0) {
        _reportPayload = {
            columns: parsedPayload.columns,
            rows: parsedPayload.rows,
            type: 'ai_custom',
            csv_filename: 'ai_custom_report.csv'
        };
        _reportData = parsedPayload.rows;
        _viewingRunData = true;
        _renderReport();
    } else {
        if (table) table.style.display = 'none';
        if (exportWrap) exportWrap.style.display = 'none';
    }

    _aiReportTableCache = [];
    let lines = (reportText || '').split('\n');
    let out = [];
    let inTable = false;
    let tableRows = [];

    for (let i = 0; i < lines.length; i++) {
        let line = lines[i].trim();
        if (line.startsWith('|') && line.endsWith('|')) {
            if (line.replace(/[\s|:-]/g, '') === '') {
                continue;
            }
            inTable = true;
            let cells = line.split('|').slice(1, -1).map(c => c.trim());
            tableRows.push(cells);
        } else {
            if (inTable) {
                out.push(_buildAiReportHtmlTable(tableRows));
                inTable = false;
                tableRows = [];
            }
            out.push(line);
        }
    }
    if (inTable && tableRows.length) {
        out.push(_buildAiReportHtmlTable(tableRows));
    }

    let html = out.join('\n');
    html = _esc(html);

    // Headers
    html = html.replace(/^### (.*$)/gim, '<h3 style="font-size:1.1rem;color:var(--accent-primary);margin-top:1.25rem;margin-bottom:0.5rem;">$1</h3>');
    html = html.replace(/^## (.*$)/gim, '<h2 style="font-size:1.25rem;color:var(--text-primary);margin-top:1.5rem;margin-bottom:0.75rem;border-bottom:1px solid var(--border-color);padding-bottom:0.4rem;">$1</h2>');
    html = html.replace(/^# (.*$)/gim, '<h1 style="font-size:1.4rem;color:var(--text-primary);margin-bottom:1rem;">$1</h1>');

    // Bold & Italics
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');

    // Bullet points
    html = html.replace(/^\s*-\s+(.*$)/gim, '• $1<br>');

    // Code blocks
    html = html.replace(/`(.*?)`/g, '<code style="background:var(--bg-secondary);padding:2px 5px;border-radius:4px;font-family:monospace;font-size:0.85em;">$1</code>');

    // Restore table placeholders
    html = html.replace(/__AI_REPORT_TABLE_(\d+)__/g, (match, idx) => {
        return _aiReportTableCache[idx] || '';
    });

    // Clean up newlines around block-level HTML elements
    html = html.replace(/\n?(<\/?(h[1-6]|ul|ol|li|blockquote|pre|table|thead|tbody|tr|th|td|div|hr)[^>]*>)\n?/gi, '$1');
    html = html.replace(/\n+/g, '<br>');

    if (card) {
        card.style.display = '';
        card.innerHTML = `
            <div style="background:var(--bg-card);border:1px solid var(--border-color);border-radius:12px;padding:1.75rem 2.25rem;text-align:left;max-width:960px;margin:0 auto;line-height:1.6;font-size:0.92rem;color:var(--text-primary);box-shadow:0 4px 12px rgba(0,0,0,0.05);">
                <div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:1rem;color:var(--accent-primary);font-weight:600;font-size:0.95rem;">
                    <i class="mdi mdi-sparkles"></i> AI Fleet Custom Analysis & Recommendations
                </div>
                ${html}
            </div>
        `;
    }
}

function _renderControlInputs(controls, current, className, onchange) {
    return (controls || []).map(c => {
        if (c.visible_when && String(current[c.visible_when.key] ?? '') !== String(c.visible_when.value)) return '';
        const value = current[c.key] ?? c.default;
        let input = '';
        if (c.type === 'select') {
            const options = (c.options || []).map(o => {
                const selected = String(o.value) === String(value) ? 'selected' : '';
                return `<option value="${_esc(o.value)}" ${selected}>${_esc(o.label)}</option>`;
            }).join('');
            input = `<select class="form-input ${className}" data-key="${_esc(c.key)}" onchange="${onchange}">${options}</select>`;
        } else if (c.type === 'number') {
            input = `<input type="number" class="form-input ${className}" data-key="${_esc(c.key)}"
                value="${_esc(value)}" min="${_esc(c.min ?? '')}" max="${_esc(c.max ?? '')}" step="${_esc(c.step ?? 1)}"
                onchange="${onchange}" oninput="${onchange}">`;
        } else {
            return '';
        }
        return `<div class="form-group">
            <label class="form-label">${_esc(c.label)}</label>
            ${input}
        </div>`;
    }).join('');
}

function _getReportControlValue(key) {
    return [...document.querySelectorAll('.report-control')].find(el => el.dataset.key === key)?.value || '';
}

function _getReportControlValues() {
    const values = {};
    document.querySelectorAll('.report-control').forEach(el => { values[el.dataset.key] = el.value; });
    return values;
}

function _getScheduleControlValues() {
    const values = {};
    document.querySelectorAll('.schedule-control').forEach(el => { values[el.dataset.key] = el.value; });
    return values;
}

function onReportTypeChange() {
    _syncReportTypeLabel();
    _reportData = [];
    _reportPayload = null;
    _reportPage = 1;
    _lastReportPdfUrl = null;
    _selectedBillingKey = null;
    _billingDetail = null;
    _billingDetailPdfUrl = null;
    _sensorsHistoryMode = false;
    document.getElementById('reportTable').style.display = 'none';
    const pagEl = document.getElementById('reportPagination');
    if (pagEl) pagEl.style.display = 'none';
    document.getElementById('noData').style.display = 'none';
    const graphCard = document.getElementById('sensorGraphCard');
    if (graphCard) graphCard.style.display = 'none';
    const card = document.getElementById('aiReportResultCard');
    if (card) card.style.display = 'none';
    document.getElementById('summaryBar').style.display = 'none';
    document.getElementById('exportMenuWrap').style.display = 'none';
    closeExportMenus();
    document.getElementById('historyCheck').checked = false;

    const type = document.getElementById('reportType').value;
    if (type === 'sensor_graphs') {
        _selectedIds.clear();
        document.querySelectorAll('#vehOptsList input[type=checkbox]').forEach(el => { el.checked = false; });
        const allChk = document.getElementById('allVehCheck');
        if (allChk) allChk.checked = false;
        _availableSensors = [];
        _selectedSensors.clear();
        const pillList = document.getElementById('sensorPillsList');
        if (pillList) pillList.innerHTML = '<span style="font-size:0.8rem;color:var(--text-muted);">Please select at least 1 vehicle above to view available sensors.</span>';
    }

    _syncReportFilters();
    _updateDescription();
}

function _updateDescription() {
    const type = document.getElementById('reportType').value;
    document.getElementById('reportDescription').textContent = _reportDefMap[type]?.description || '';
}

async function _applyReportUrlParams() {
    const params = new URLSearchParams(window.location.search);
    const type = params.get('type');
    if (!type) return;

    const reportTypeSelect = document.getElementById('reportType');
    if (reportTypeSelect && [...reportTypeSelect.options].some(o => o.value === type)) {
        reportTypeSelect.value = type;
        onReportTypeChange();
    }

    const startParam = params.get('start') || params.get('start_date');
    if (startParam) {
        const d = new Date(startParam);
        if (!isNaN(d.getTime())) setReportInputDate('startDate', d);
    }
    const endParam = params.get('end') || params.get('end_date');
    if (endParam) {
        const d = new Date(endParam);
        if (!isNaN(d.getTime())) setReportInputDate('endDate', d);
    }

    const deviceIdsParam = params.get('device_ids') || params.get('device_id');
    if (deviceIdsParam) {
        const ids = deviceIdsParam.split(',').map(s => parseInt(s.trim(), 10)).filter(n => !isNaN(n));
        if (ids.length) {
            _selectedIds = new Set(ids);
            document.querySelectorAll('#vehOptsList input[type=checkbox]').forEach(el => {
                el.checked = _selectedIds.has(parseInt(el.dataset.id, 10));
            });
            _updateVehLabel();
            _syncAllCheck();
        }
    }

    if (type === 'sensor_graphs') {
        await _fetchAvailableSensors();
        const sensorsParam = params.get('sensors') || params.get('sensor');
        if (sensorsParam) {
            const requested = sensorsParam.split(',').map(s => s.trim()).filter(Boolean);
            _selectedSensors.clear();
            requested.forEach(k => _selectedSensors.add(k));
            _renderSensorPills();
        }
    }

    if (params.get('autorun') === '1' || params.get('autorun') === 'true') {
        await runReport();
    }
}

function onHistoryCheckChange() {
    const checked = document.getElementById('historyCheck').checked;
    document.getElementById('dateFromGroup').style.display = checked ? '' : 'none';
    document.getElementById('dateToGroup').style.display   = checked ? '' : 'none';
}

function onReportControlChange() {
    _reportData = [];
    _reportPayload = null;
    _reportPage = 1;
    _lastReportPdfUrl = null;
    _selectedBillingKey = null;
    _billingDetail = null;
    _billingDetailPdfUrl = null;
    document.getElementById('reportTable').style.display = 'none';
    const pagEl = document.getElementById('reportPagination');
    if (pagEl) pagEl.style.display = 'none';
    document.getElementById('noData').style.display = 'none';
    document.getElementById('summaryBar').style.display = 'none';
    document.getElementById('exportMenuWrap').style.display = 'none';
    closeExportMenus();
    _syncReportFilters();
}


async function generateReport() {
    const type = document.getElementById('reportType').value;
    const def = _reportDefMap[type];
    if (!type || !def) { showAlert('Please select a report type.', 'warning'); return; }

    const historical = !!(def.supports_historical_toggle && document.getElementById('historyCheck').checked);
    const needsRange = def.needs_date_range !== false || historical;
    const start = getReportInputIso('startDate');
    const end   = getReportInputIso('endDate');

    if (type === 'ai_custom') {
        const prompt = document.getElementById('aiReportPrompt')?.value.trim();
        if (!prompt) { showAlert('Please enter an AI Report Prompt.', 'warning'); return; }
        const card = document.getElementById('aiReportResultCard');
        const noData = document.getElementById('noData');
        const table = document.getElementById('reportTable');
        const summary = document.getElementById('summaryBar');
        const exportWrap = document.getElementById('exportMenuWrap');

        if (table) table.style.display = 'none';
        if (noData) noData.style.display = 'none';
        if (summary) summary.style.display = 'none';
        if (exportWrap) exportWrap.style.display = 'none';
        if (card) card.style.display = 'none';

        try {
            _setReportLoading(true);
            await _nextFrame();
            const res = await apiFetch(`${API_BASE}/llm/report`, {
                method: 'POST',
                body: JSON.stringify({
                    prompt: prompt,
                    device_ids: _selectedIds.size ? [..._selectedIds] : null,
                    start_time: start ? `${start}T00:00:00` : null,
                    end_time: end ? `${end}T23:59:59` : null,
                }),
            });
            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.detail || `Server returned HTTP ${res.status}`);
            }
            const data = await res.json();
            _renderAiReportMarkdown(data.report);
        } catch (e) {
            console.error('AI Report Error:', e);
            showAlert(e.message || 'Error generating AI report.', 'error');
            if (card) {
                card.style.display = '';
                card.innerHTML = `
                    <div style="background:rgba(239,68,68,0.08);border:1px solid rgba(239,68,68,0.3);border-radius:12px;padding:1.5rem 2rem;max-width:850px;margin:0 auto;text-align:center;color:var(--accent-danger);">
                        <i class="mdi mdi-alert-circle-outline" style="font-size:2rem;display:block;margin-bottom:0.5rem;"></i>
                        <strong style="font-size:1.05rem;">AI Report Generation Failed</strong>
                        <p style="margin:0.5rem 0 0 0;font-size:0.9rem;opacity:0.9;">${_esc(e.message)}</p>
                    </div>
                `;
            }
        } finally {
            _setReportLoading(false);
        }
        return;
    }
    if (needsRange && (!start || !end)) { showAlert('Please select a date range.', 'warning'); return; }

    const params = new URLSearchParams();
    if (needsRange) {
        params.set('start_date', _localDateToUtcIso(start, false));
        params.set('end_date', _localDateToUtcIso(end, true));
    }
    if (def.supports_vehicle_filter !== false && _selectedIds.size && !_isDailyDriverMode()) {
        params.set('device_ids', [..._selectedIds].join(','));
    }
    if (def.supports_user_filter && _selectedUserIds.size) {
        params.set('user_ids', [..._selectedUserIds].join(','));
    }
    if (def.supports_driver_filter && _selectedDriverIds.size) {
        params.set('driver_ids', [..._selectedDriverIds].join(','));
    }
    Object.entries(_getReportControlValues()).forEach(([key, value]) => {
        if (value !== '') params.set(key, value);
    });
    if (def.supports_historical_toggle) {
        params.set('historical', historical ? 'true' : 'false');
    }

    if (type === 'sensor_graphs') {
        if (_selectedIds.size === 0) {
            showAlert('Please select at least one vehicle (up to 5) for Sensor Graphs.', 'warning');
            return;
        }
        if (_selectedIds.size > 5) {
            showAlert('Maximum 5 vehicles can be selected for Sensor Graphs.', 'warning');
            return;
        }
        if (_selectedSensors.size === 0) {
            showAlert('Please select at least one sensor from the available sensors list.', 'warning');
            return;
        }
        params.set('sensors', [..._selectedSensors].join(','));
    }

    const endpoint = `${API_BASE}/reports/${encodeURIComponent(type)}${params.toString() ? `?${params}` : ''}`;
    const pdfEndpoint = `${API_BASE}/reports/${encodeURIComponent(type)}/pdf${params.toString() ? `?${params}` : ''}`;

    try {
        _setReportLoading(true);
        await _nextFrame();
        const res = await apiFetch(endpoint);
        if (!res.ok) { showAlert('Failed to load report.', 'error'); return; }
        const data = await res.json();
        _reportPayload = Array.isArray(data) ? { rows: data, columns: [] } : data;
        _reportData = _reportPayload.rows || [];
        if (def.supports_driver_filter) _mergeDriversFromTrips(_reportData);
        _sortCol = _reportPayload.default_sort?.key || null;
        _sortDir = _reportPayload.default_sort?.dir || 1;
        _reportPage = 1;
        _lastReportPdfUrl = pdfEndpoint;
        await _renderReport();
    } catch (e) {
        console.error(e);
        showAlert('Error generating report.', 'error');
    } finally {
        _setReportLoading(false);
    }
}

function _setReportLoading(isLoading) {
    const btn = document.getElementById('generateReportBtn');
    const table = document.getElementById('reportTable');
    const noData = document.getElementById('noData');
    const summary = document.getElementById('summaryBar');
    const exportWrap = document.getElementById('exportMenuWrap');
    const graphCard = document.getElementById('sensorGraphCard');
    const pagination = document.getElementById('reportPagination');

    const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
    if (btn) {
        btn.disabled = isLoading;
        btn.innerHTML = isLoading
            ? `<i class="mdi mdi-loading mdi-spin"></i> <span data-i18n="reports.generating">${_tr('reports.generating', 'Generating')}</span>`
            : `<i class="mdi mdi-chart-bar"></i> <span data-i18n="reports.generate">${_tr('reports.generate', 'Generate')}</span>`;
    }
    const truncBanner = document.getElementById('reportTruncationBanner');
    if (truncBanner) truncBanner.style.display = 'none';
    if (isLoading) {
        table.style.display = 'none';
        if (graphCard) graphCard.style.display = 'none';
        if (pagination) pagination.style.display = 'none';
        summary.style.display = 'none';
        exportWrap.style.display = 'none';
        noData.innerHTML = `<i class="mdi mdi-loading mdi-spin"></i> ${_tr('reports.generatingReport', 'Generating report...')}`;
        noData.style.display = '';
    } else {
        noData.textContent = _tr('reports.noData', 'No data found for the selected period.');
    }
}

function _nextFrame() {
    return new Promise(resolve => {
        if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
        else setTimeout(resolve, 0);
    });
}

async function _renderReport() {
    const token = ++_reportRenderToken;
    const table   = document.getElementById('reportTable');
    const noData  = document.getElementById('noData');
    const sumBar  = document.getElementById('summaryBar');
    const expWrap = document.getElementById('exportMenuWrap');
    const head    = document.getElementById('reportHead');
    const body    = document.getElementById('reportBody');
    const pagination = document.getElementById('reportPagination');
    const payload = _reportPayload || { rows: _reportData, columns: [] };
    const columns = (payload.columns || []).filter(c => c.hidden !== true);

    if (_reportData.length === 0) {
        table.style.display = 'none';
        if (pagination) pagination.style.display = 'none';
        const graphCard = document.getElementById('sensorGraphCard');
        if (graphCard) graphCard.style.display = 'none';
        const truncBanner = document.getElementById('reportTruncationBanner');
        if (truncBanner) truncBanner.style.display = 'none';
        noData.style.display = '';
        sumBar.style.display = 'none';
        expWrap.style.display = 'none';
        closeExportMenus();
        return;
    }

    await _nextFrame();
    if (token !== _reportRenderToken) return;

    const sort = _sortCol ? { key: _sortCol, dir: _sortDir } : (payload.default_sort || {});
    const rows = _sortedRowsBy(_reportData, sort.key || columns[0]?.key, sort.dir || 1);
    _tripRows = rows;

    _renderSummaryCards(payload.summary || []);
    head.innerHTML = `<tr>${columns.map(c => _th(c.key, c.label)).join('')}</tr>`;
    body.innerHTML = '';
    table.style.display = '';
    noData.style.display = 'none';
    expWrap.style.display = 'inline-flex';

    if (payload.type === 'sensor_graphs') {
        _renderSensorChart(payload);
    } else {
        const graphCard = document.getElementById('sensorGraphCard');
        if (graphCard) graphCard.style.display = 'none';
    }
    _applySensorViewVisibility();

    const totalRows = rows.length;
    const truncBanner = document.getElementById('reportTruncationBanner');
    const truncText = document.getElementById('reportTruncationBannerText');
    if (truncBanner && truncText) {
        if (totalRows > 3000) {
            truncText.innerHTML = `This report contains <strong>${totalRows.toLocaleString()}</strong> rows. The <strong>CSV export</strong> includes all ${totalRows.toLocaleString()} rows and data points. PDF export is formatted for the first 3,000 rows.`;
            truncBanner.style.display = 'flex';
        } else {
            truncBanner.style.display = 'none';
        }
    }
    const isAll = _reportPageSize === 'all' || _reportPageSize === -1;
    const pageSize = isAll ? totalRows : (parseInt(_reportPageSize, 10) || 50);
    const totalPages = isAll ? 1 : (Math.ceil(totalRows / pageSize) || 1);
    if (_reportPage > totalPages) _reportPage = totalPages;
    if (_reportPage < 1) _reportPage = 1;

    const startIdx = isAll ? 0 : (_reportPage - 1) * pageSize;
    const endIdx = isAll ? totalRows : Math.min(startIdx + pageSize, totalRows);
    const pageRows = rows.slice(startIdx, endIdx);

    if (pageRows.length > 500) {
        const chunkSize = 200;
        for (let start = 0; start < pageRows.length; start += chunkSize) {
            if (token !== _reportRenderToken) return;
            body.insertAdjacentHTML(
                'beforeend',
                pageRows.slice(start, start + chunkSize)
                    .map((row, offset) => _renderGenericRow(row, columns, payload.row_action, startIdx + start + offset))
                    .join('')
            );
            await _nextFrame();
        }
    } else {
        body.innerHTML = pageRows
            .map((row, offset) => _renderGenericRow(row, columns, payload.row_action, startIdx + offset))
            .join('');
    }

    if (token !== _reportRenderToken) return;
    if (payload.total_row) body.insertAdjacentHTML('beforeend', _renderTotalRow(payload.total_row, columns));

    _renderPaginationControls(totalRows);
    if (typeof RoutarioTables !== 'undefined' && RoutarioTables.syncCardLabels) {
        RoutarioTables.syncCardLabels(table);
    }
}

function _renderPaginationControls(totalRows) {
    const pagEl = document.getElementById('reportPagination');
    if (!pagEl) return;

    if (!totalRows || totalRows === 0) {
        pagEl.style.display = 'none';
        pagEl.innerHTML = '';
        return;
    }

    const isAll = _reportPageSize === 'all' || _reportPageSize === -1;
    const pageSize = isAll ? totalRows : (parseInt(_reportPageSize, 10) || 50);
    const totalPages = isAll ? 1 : (Math.ceil(totalRows / pageSize) || 1);

    if (_reportPage > totalPages) _reportPage = totalPages;
    if (_reportPage < 1) _reportPage = 1;

    const startItem = isAll ? 1 : Math.min((_reportPage - 1) * pageSize + 1, totalRows);
    const endItem = isAll ? totalRows : Math.min(_reportPage * pageSize, totalRows);

    pagEl.style.display = 'flex';

    let pageButtonsHtml = '';
    if (totalPages > 1) {
        const pages = _getPageNumbers(_reportPage, totalPages);
        pageButtonsHtml = `
            <div class="report-page-btn-group">
                <button type="button" class="report-page-btn" onclick="setReportPage(${_reportPage - 1})" ${ _reportPage === 1 ? 'disabled' : '' } title="Previous Page">
                    <i class="mdi mdi-chevron-left"></i>
                </button>
                ${pages.map(p => {
                    if (p === '...') return `<span class="report-page-ellipsis">…</span>`;
                    return `<button type="button" class="report-page-btn ${p === _reportPage ? 'active' : ''}" onclick="setReportPage(${p})">${p}</button>`;
                }).join('')}
                <button type="button" class="report-page-btn" onclick="setReportPage(${_reportPage + 1})" ${ _reportPage === totalPages ? 'disabled' : '' } title="Next Page">
                    <i class="mdi mdi-chevron-right"></i>
                </button>
            </div>
        `;
    }

    pagEl.innerHTML = `
        <div class="report-pagination-info">
            Showing <strong style="color:var(--text-primary);">${startItem.toLocaleString()}</strong>–<strong style="color:var(--text-primary);">${endItem.toLocaleString()}</strong> of <strong style="color:var(--text-primary);">${totalRows.toLocaleString()}</strong> results
        </div>
        <div class="report-pagination-controls">
            <div class="report-page-size-wrap">
                <span>Per page:</span>
                <select class="report-page-size-select" onchange="changeReportPageSize(this.value)">
                    <option value="25" ${pageSize === 25 ? 'selected' : ''}>25</option>
                    <option value="50" ${pageSize === 50 && !isAll ? 'selected' : ''}>50</option>
                    <option value="100" ${pageSize === 100 ? 'selected' : ''}>100</option>
                    <option value="250" ${pageSize === 250 ? 'selected' : ''}>250</option>
                    <option value="all" ${isAll ? 'selected' : ''}>All</option>
                </select>
            </div>
            ${pageButtonsHtml}
        </div>
    `;
}

function _getPageNumbers(current, total) {
    const isSmall = window.innerWidth < 650;

    if (isSmall) {
        if (total <= 5) {
            return Array.from({ length: total }, (_, i) => i + 1);
        }
        const pages = [];
        if (current <= 3) {
            for (let i = 1; i <= Math.min(3, total); i++) pages.push(i);
            if (total > 4) pages.push('...');
            pages.push(total);
        } else if (current >= total - 2) {
            pages.push(1);
            if (total > 4) pages.push('...');
            for (let i = Math.max(1, total - 2); i <= total; i++) pages.push(i);
        } else {
            pages.push(1);
            pages.push('...');
            pages.push(current);
            pages.push('...');
            pages.push(total);
        }
        return pages;
    }

    // Desktop / larger screens: rich page button set
    if (total <= 9) {
        return Array.from({ length: total }, (_, i) => i + 1);
    }
    const pages = [];
    if (current <= 5) {
        for (let i = 1; i <= 6; i++) pages.push(i);
        pages.push('...');
        pages.push(total);
    } else if (current >= total - 4) {
        pages.push(1);
        pages.push('...');
        for (let i = total - 5; i <= total; i++) pages.push(i);
    } else {
        pages.push(1);
        pages.push('...');
        pages.push(current - 2);
        pages.push(current - 1);
        pages.push(current);
        pages.push(current + 1);
        pages.push(current + 2);
        pages.push('...');
        pages.push(total);
    }
    return pages;
}

let _paginationResizeTimer = null;
window.addEventListener('resize', () => {
    if (_paginationResizeTimer) clearTimeout(_paginationResizeTimer);
    _paginationResizeTimer = setTimeout(() => {
        const pagEl = document.getElementById('reportPagination');
        if (pagEl && pagEl.style.display !== 'none' && _reportData && _reportData.length) {
            _renderPaginationControls(_reportData.length);
        }
    }, 150);
});

function setReportPage(page) {
    _reportPage = page;
    _renderReport();
    const tableWrap = document.getElementById('reportTableWrap');
    if (tableWrap) {
        const nav = document.querySelector('.settings-nav, .header');
        const navHeight = nav ? nav.offsetHeight : 0;
        const rect = tableWrap.getBoundingClientRect();
        if (rect.top < navHeight + 16) {
            const targetTop = window.pageYOffset + rect.top - navHeight - 16;
            window.scrollTo({ top: Math.max(0, targetTop), behavior: 'auto' });
        }
    }
}

function changeReportPageSize(size) {
    _reportPageSize = size === 'all' ? 'all' : (parseInt(size, 10) || 50);
    _reportPage = 1;
    _renderReport();
    const tableWrap = document.getElementById('reportTableWrap');
    if (tableWrap) {
        const nav = document.querySelector('.settings-nav, .header');
        const navHeight = nav ? nav.offsetHeight : 0;
        const rect = tableWrap.getBoundingClientRect();
        if (rect.top < navHeight + 16) {
            const targetTop = window.pageYOffset + rect.top - navHeight - 16;
            window.scrollTo({ top: Math.max(0, targetTop), behavior: 'auto' });
        }
    }
}

function toggleExportMenu(e, menuId) {
    e.stopPropagation();
    const menu = document.getElementById(menuId);
    if (!menu) return;
    const wasOpen = menu.classList.contains('open');
    closeExportMenus();
    if (!wasOpen) menu.classList.add('open');
}

function closeExportMenus() {
    document.querySelectorAll('.export-menu.open').forEach(menu => menu.classList.remove('open'));
}
function sortReport(col) {
    ({ col: _sortCol, dir: _sortDir } = RoutarioTables.toggleNumericSort(_sortCol, _sortDir, col));
    _renderReport();
}

function _th(col, label) {
    return RoutarioTables.sortHeader({
        key: col,
        label,
        activeKey: _sortCol,
        direction: _sortDir,
        onClick: 'sortReport',
    });
}

function _sortedRowsBy(data, col, dir = 1) {
    if (!col) return [...data];
    return [...data].sort((a, b) => {
        const av = a[col] ?? '', bv = b[col] ?? '';
        return typeof av === 'number' ? (av - bv) * dir : String(av).localeCompare(String(bv)) * dir;
    });
}

function _renderSummaryCards(cards) {
    const sumBar = document.getElementById('summaryBar');
    if (!cards.length) {
        sumBar.style.display = 'none';
        return;
    }
    const toneColor = { warning: 'var(--accent-warning,#eab308)', danger: 'var(--accent-danger)', success: 'var(--accent-success)' };
    sumBar.innerHTML = cards.map(card => `<div class="summary-card"><div class="val" style="${card.tone ? `color:${toneColor[card.tone] || card.tone};` : ''}">${_esc(card.value)}</div><div class="lbl">${_esc(card.label)}</div></div>`).join('');
    sumBar.style.display = '';
}

function _renderGenericRow(row, columns, action, idx) {
    let cls = '';
    let title = '';
    let onclick = '';

    if (action?.type === 'trip_map') {
        cls = 'table-row';
        title = action.label || 'Click to view trip route on map';
        onclick = `showTripMap(${idx})`;
    } else if (action?.type === 'billing_detail') {
        cls = 'table-row';
        const key = `${row.company_id || ''}-${row.period_key || ''}`;
        if (key && key === _selectedBillingKey) cls += ' selected';
        title = action.label || 'Click to view billing details';
        onclick = `showBillingDetail(${idx})`;
    } else if (action?.type === 'eco_detail') {
        cls = 'table-row';
        title = action.label || 'Click to view driver safety scorecard & driving events';
        onclick = `showEcoDriverDetail(${idx})`;
    }

    const attrs = cls ? ` class="${cls}"${title ? ` title="${_esc(title)}"` : ''}${onclick ? ` onclick="${onclick}"` : ''}` : '';
    return `<tr${attrs}>${columns.map(col => _renderCell(row, col)).join('')}</tr>`;
}

function _renderTotalRow(row, columns) {
    return `<tr class="total-row">${columns.map((col, idx) => `<td>${idx === 0 ? _esc(row[col.key] ?? 'Total') : _formatValue(row[col.key], col)}</td>`).join('')}</tr>`;
}

function _renderCell(row, col) {
    const rawVal = col.title_key ? row[col.title_key] : row[col.key];
    const titleText = rawVal !== null && rawVal !== undefined && rawVal !== '' ? String(rawVal) : '';
    const title = titleText ? ` title="${_esc(titleText)}"` : '';
    const style = [
        col.max_width ? `max-width:${col.max_width}px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;` : '',
        ['datetime', 'datetime_split'].includes(col.type) ? 'white-space:nowrap;' : '',
    ].join('');
    const detail = col.detail_key && row[col.detail_key] ? `<br><span style="color:var(--text-muted);font-size:0.75rem;">${_formatValue(row[col.detail_key], { type: col.detail_type || 'text' }, row)}</span>` : '';
    return `<td${title} style="${style}">${_formatValue(row[col.key], col, row)}${detail}</td>`;
}

function _formatValue(value, col = {}, row = {}) {
    if (value === null || value === undefined || value === '' || value === '-' || value === '—' || value === 'N/A') {
        const empty = col.empty || '—';
        return col.empty_tone ? `<span style="color:var(--accent-${col.empty_tone},#eab308);">${_esc(empty)}</span>` : _esc(empty);
    }
    if (col.key === 'driver_name' || col.key === 'current_driver_name') {
        const driverObj = Array.isArray(_allDrivers) ? _allDrivers.find(d => (row.driver_id && d.id === row.driver_id) || d.name === value) : null;
        const avatar = row.driver_avatar_url || driverObj?.avatar_url || '/icons/default-driver.svg';
        return `<span style="display:inline-flex;align-items:center;gap:6px;"><img src="${avatar}" style="width:16px;height:16px;border-radius:50%;object-fit:cover;flex-shrink:0;" onerror="this.src='/icons/default-driver.svg'"><span>${_esc(value)}</span></span>`;
    }
    if (col.type === 'datetime' || col.type === 'datetime_split') return _fmtDatetimeSplit(value);
    if (col.type === 'date' || col.key === 'expiry_date') return _esc(formatDateValue(value));
    if (col.type === 'duration_minutes') return _fmtDuration(Number(value));
    if (col.type === 'duration_seconds') {
        const sec = Number(value);
        if (isNaN(sec) || value === null || value === undefined) return '<span style="color:var(--text-muted);">—</span>';
        const absSec = Math.round(sec);
        let text = '';
        if (absSec < 60) {
            text = `${absSec}s`;
        } else if (absSec < 3600) {
            const m = Math.floor(absSec / 60);
            const s = absSec % 60;
            text = `${m}m ${s}s`;
        } else {
            const h = Math.floor(absSec / 3600);
            const m = Math.round((absSec % 3600) / 60);
            text = `${h}h ${m}m`;
        }
        return `<span style="font-family:var(--font-mono);font-weight:600;color:var(--text-primary);">${_esc(text)}</span>`;
    }
    if (col.type === 'time_diff') {
        const sec = Number(value);
        if (isNaN(sec)) return _esc(value || '—');
        const absSec = Math.abs(sec);
        const sign = sec > 0 ? '+' : (sec < 0 ? '-' : '');
        let text = '';
        if (absSec < 60) {
            text = `${sign}${absSec.toFixed(absSec % 1 === 0 ? 0 : 1)}s`;
        } else if (absSec < 3600) {
            const m = Math.floor(absSec / 60);
            const s = Math.round(absSec % 60);
            text = `${sign}${m}m ${s}s`;
        } else {
            const h = Math.floor(absSec / 3600);
            const m = Math.round((absSec % 3600) / 60);
            text = `${sign}${h}h ${m}m`;
        }
        const color = absSec > 300 ? 'var(--accent-danger, #ef4444)' : (absSec > 60 ? 'var(--accent-warning, #f59e0b)' : 'var(--text-primary)');
        return `<span style="font-family:var(--font-mono);font-weight:600;color:${color};">${_esc(text)}</span>`;
    }
    if (col.type === 'currency_cents') {
        const currency = col.currency_key ? row[col.currency_key] : col.currency;
        return _fmtMoneyCents(value, currency || 'EUR');
    }
    if (col.key === 'balance' || col.type === 'currency' || col.type === 'sim_balance') {
        const cur = col.currency_key ? row[col.currency_key] : (row.currency || col.currency || 'EUR');
        const num = Number(value);
        if (isNaN(num)) return _esc(value || '—');
        const color = num > 0 ? 'var(--color-success, #22c55e)' : (num < 0 ? 'var(--color-danger, #ef4444)' : 'var(--text-muted)');
        return `<span style="font-family:var(--font-mono);font-weight:600;color:${color};">${num.toFixed(col.decimals ?? 2)} ${_esc(cur)}</span>`;
    }
    if (col.key === 'remaining_data_mb') {
        const num = Number(value);
        if (isNaN(num)) return _esc(value || '—');
        return `<span style="font-family:var(--font-mono);font-weight:600;color:var(--text-primary);">${num.toFixed(col.decimals ?? 2)} MB</span>`;
    }
    if (col.type === 'number') return `${Number(value).toFixed(col.decimals ?? 1)}${col.suffix || ''}`;
    if (col.type === 'integer') return String(parseInt(value, 10));
    if (col.type === 'bool_on') return `<span style="color:${value ? 'var(--accent-success)' : 'var(--text-muted)'};">${value ? 'On' : 'Off'}</span>`;
    if (col.type === 'bool_active') return `<span style="color:${value ? 'var(--accent-success)' : 'var(--text-muted)'};font-weight:${value ? '600' : '400'};">${value ? 'Active' : 'Missing'}</span>`;
    if (col.type === 'read_status') return value ? '<span style="color:var(--text-muted);">Read</span>' : '<span style="color:var(--accent-primary);font-weight:600;">Unread</span>';
    if (col.type === 'channel_status') {
        if (!value || !Array.isArray(value) || value.length === 0) {
            return '<span style="color:var(--text-muted);font-size:0.78rem;">—</span>';
        }
        return value.map(ch => {
            const isOk = ch.status === 'sent' || ch.status === 'delivered' || ch.status === 'success';
            const icon = isOk ? 'mdi-check-circle' : 'mdi-alert-circle';
            const color = isOk ? 'var(--accent-success, #10b981)' : 'var(--accent-danger, #ef4444)';
            const titleText = ch.error ? `${ch.name}: Failed (${ch.error})` : `${ch.name}: ${ch.status}`;
            return `<span title="${_esc(titleText)}" style="display:inline-flex;align-items:center;gap:0.25rem;font-size:0.72rem;padding:0.12rem 0.4rem;border-radius:4px;background:rgba(255,255,255,0.06);color:${color};margin:0.1rem;font-weight:600;"><i class="mdi ${icon}"></i>${_esc(ch.name)}</span>`;
        }).join(' ');
    }
    if (col.type === 'eco_score' || col.key === 'eco_score') {
        if (value === null || value === undefined || value === '') return '<span style="color:var(--text-muted);">—</span>';
        const num = Number(value);
        if (isNaN(num)) return _esc(value);
        let bg = 'rgba(34, 197, 94, 0.12)', color = '#16a34a', border = 'rgba(34, 197, 94, 0.28)';
        let grade = 'A';
        if (num < 55) {
            bg = 'rgba(239, 68, 68, 0.12)'; color = '#dc2626'; border = 'rgba(239, 68, 68, 0.28)'; grade = 'F';
        } else if (num < 70) {
            bg = 'rgba(249, 115, 22, 0.12)'; color = '#ea580c'; border = 'rgba(249, 115, 22, 0.28)'; grade = 'D';
        } else if (num < 80) {
            bg = 'rgba(234, 179, 8, 0.12)'; color = '#ca8a04'; border = 'rgba(234, 179, 8, 0.28)'; grade = 'C';
        } else if (num < 90) {
            bg = 'rgba(14, 165, 233, 0.12)'; color = '#0284c7'; border = 'rgba(14, 165, 233, 0.28)'; grade = 'B';
        }
        return `<span class="badge" style="background:${bg};color:${color};border:1px solid ${border};font-weight:700;font-size:0.75rem;padding:0.18rem 0.55rem;border-radius:6px;display:inline-flex;align-items:center;gap:0.35rem;"><span style="font-size:0.85rem;font-weight:800;">${grade}</span> · ${num.toFixed(0)}%</span>`;
    }
    if (col.type === 'status' || col.key === 'status') {
        const s = String(value).trim().toLowerCase();
        let bg = 'rgba(148, 163, 184, 0.12)';
        let color = 'var(--text-muted)';
        let border = 'rgba(148, 163, 184, 0.28)';

        if (s === 'active' || s === 'completed' || s === 'answered' || s === 'ok' || s === 'passed' || s === 'full tank' || s === 'acked') {
            bg = 'rgba(34, 197, 94, 0.12)';
            color = '#16a34a';
            border = 'rgba(34, 197, 94, 0.28)';
        } else if (s === 'overdue') {
            bg = 'rgba(225, 29, 72, 0.15)';
            color = '#e11d48';
            border = 'rgba(225, 29, 72, 0.35)';
        } else if (s.includes('error') || s === 'failed' || s === 'blocked' || s === 'suspended' || s === 'expired' || s === 'terminated' || s === 'due') {
            bg = 'rgba(239, 68, 68, 0.12)';
            color = '#dc2626';
            border = 'rgba(239, 68, 68, 0.28)';
        } else if (s.includes('waiting') || s === 'pending' || s === 'no_answer' || s === 'no answer' || s === 'busy' || s === 'rejected' || s === 'not active' || s === 'not-active' || s === 'inactive' || s === 'due soon' || s === 'low balance') {
            bg = 'rgba(249, 115, 22, 0.12)';
            color = '#ea580c';
            border = 'rgba(249, 115, 22, 0.28)';
        } else if (s === 'upcoming' || s === 'service entry' || s === 'info') {
            bg = 'rgba(59, 130, 246, 0.12)';
            color = '#3b82f6';
            border = 'rgba(59, 130, 246, 0.28)';
        } else if (s === 'sent') {
            bg = 'rgba(99, 102, 241, 0.12)';
            color = '#6366f1';
            border = 'rgba(99, 102, 241, 0.28)';
        } else if (s === 'missing credentials') {
            bg = 'rgba(249, 115, 22, 0.12)';
            color = '#ea580c';
            border = 'rgba(249, 115, 22, 0.28)';
        } else if (s === 'manual' || s === 'partial') {
            bg = 'rgba(148, 163, 184, 0.12)';
            color = 'var(--text-muted)';
            border = 'rgba(148, 163, 184, 0.28)';
        }

        const errText = row.status_error || row.error || (col.error_key ? row[col.error_key] : null);
        const titleAttr = errText ? ` title="${_esc(errText)}"` : '';
        const cursorStyle = errText ? 'cursor:help;' : '';
        const iconHtml = (s.includes('error') || s === 'missing credentials' || s === 'connection error' || Boolean(errText))
            ? (errText ? '<i class="mdi mdi-information-outline" style="margin-right:0.28rem;font-size:0.88rem;vertical-align:middle;"></i>' : '')
            : '';

        return `<span class="badge"${titleAttr} style="background:${bg};color:${color};border:1px solid ${border};font-size:0.75rem;padding:0.15rem 0.5rem;border-radius:6px;font-weight:600;display:inline-flex;align-items:center;${cursorStyle}">${iconHtml}${_esc(value)}</span>`;
    }
    if (col.type === 'provider' || (col.key === 'provider' && (_reportPayload?.report_key === 'sim_cards' || _currentReportKey === 'sim_cards'))) {
        const p = String(value).trim().toLowerCase();
        if (p === 'iotsim_gr' || p === 'iotsim.gr' || p === 'iotsim') {
            return `<span class="badge" style="background:rgba(14, 165, 233, 0.12);color:#0284c7;border:1px solid rgba(14, 165, 233, 0.28);font-size:0.75rem;padding:0.15rem 0.5rem;border-radius:6px;font-weight:600;">IoTSim.gr</span>`;
        }
        if (p === 'thingsmobile' || p === 'things mobile') {
            return `<span class="badge" style="background:rgba(249, 115, 22, 0.12);color:#ea580c;border:1px solid rgba(249, 115, 22, 0.28);font-size:0.75rem;padding:0.15rem 0.5rem;border-radius:6px;font-weight:600;">Things Mobile</span>`;
        }
        if (p === '1nce' || p === 'once') {
            return `<span class="badge" style="background:rgba(99, 102, 241, 0.12);color:#4f46e5;border:1px solid rgba(99, 102, 241, 0.28);font-size:0.75rem;padding:0.15rem 0.5rem;border-radius:6px;font-weight:600;">1NCE</span>`;
        }
        if (p === 'manual' || p === '-' || p === 'none' || !p) {
            return `<span class="badge" style="background:rgba(148, 163, 184, 0.12);color:var(--text-muted);border:1px solid rgba(148, 163, 184, 0.28);font-size:0.75rem;padding:0.15rem 0.5rem;border-radius:6px;font-weight:500;">Manual</span>`;
        }
        return `<span class="badge" style="background:rgba(99, 102, 241, 0.12);color:#6366f1;border:1px solid rgba(99, 102, 241, 0.28);font-size:0.75rem;padding:0.15rem 0.5rem;border-radius:6px;font-weight:600;">${_esc(value)}</span>`;
    }
    if (col.type === 'severity') {
        const colors = { critical: '#ef4444', high: '#f97316', medium: '#eab308', low: '#3b82f6', info: 'var(--text-muted)' };
        return `<span style="color:${colors[value] || 'var(--text-muted)'};font-weight:600;text-transform:capitalize;">${_esc(value)}</span>`;
    }
    if (Array.isArray(value)) return _esc(value.join(', '));
    const tone = col.tone_if_positive && Number(value) > 0 ? col.tone_if_positive : null;
    return tone ? `<span style="color:var(--accent-${tone});">${_esc(value)}</span>` : _esc(value);
}

function _fmtMoneyCents(cents, currency = 'EUR') {
    return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency,
    }).format((Number(cents) || 0) / 100);
}

function _setExportingState(isExporting, format = 'CSV') {
    const btns = [
        document.getElementById('exportBtn'),
        document.getElementById('runExportBtn')
    ].filter(Boolean);

    btns.forEach(btn => {
        if (isExporting) {
            if (!btn.dataset.originalHtml) {
                btn.dataset.originalHtml = btn.innerHTML;
            }
            btn.disabled = true;
            btn.innerHTML = `<i class="mdi mdi-loading mdi-spin"></i> Exporting ${format}...`;
        } else {
            if (btn.dataset.originalHtml) {
                btn.innerHTML = btn.dataset.originalHtml;
                delete btn.dataset.originalHtml;
            }
            btn.disabled = false;
        }
    });
}

async function exportCsv() {
    if (!_reportPayload) return;
    await _exportPayloadCsv(_reportPayload, _reportData);
}

async function _exportPayloadCsv(payload, data) {
    _setExportingState(true, 'CSV');
    showAlert('Preparing CSV export...', 'info', 2500);
    // Yield to the browser so the button spinner renders before serializing
    await new Promise(r => setTimeout(r, 60));
    try {
        const columns = (payload.columns || []).filter(c => c.csv !== false && c.hidden !== true);
        const headers = columns.map(c => c.label);
        const sort = _sortCol ? { key: _sortCol, dir: _sortDir } : (payload.default_sort || {});
        const rows = _sortedRowsBy(data || [], sort.key || columns[0]?.key, sort.dir || 1);
        _downloadCsv(headers, rows, r => columns.map(c => _plainValue(r[c.key], c)), payload.csv_filename || 'report.csv');
        showAlert('CSV export downloaded.', 'success', 3000);
    } catch (err) {
        console.error(err);
        showAlert('Failed to export CSV: ' + (err.message || err), 'error');
    } finally {
        _setExportingState(false);
    }
}

function exportPdf() {
    if (!_reportPayload) return;
    const rowCount = (_reportData || []).length;
    if (rowCount > 500) {
        const modal = document.getElementById('pdfExportModal');
        const msgEl = document.getElementById('pdfExportRowCountMsg');
        if (modal && msgEl) {
            msgEl.innerHTML = `This report contains <strong>${rowCount.toLocaleString()}</strong> rows.<br><span style="display:inline-block;margin-top:0.4rem;color:var(--text-muted);font-size:0.85rem;"><i class="mdi mdi-information-outline"></i> PDF exports are formatted for the first 3,000 rows. The CSV export contains all <strong>${rowCount.toLocaleString()}</strong> rows.</span>`;
            modal.classList.add('active');
            return;
        }
        const exportAll = confirm(`This report contains ${rowCount.toLocaleString()} rows.\n\nClick OK to export PDF (up to 3,000 rows).\nClick Cancel to export the first 500 rows only.\n\nNote: The CSV export contains all ${rowCount.toLocaleString()} rows and data points.`);
        _performPdfExport(exportAll);
        return;
    }
    _performPdfExport(false);
}

function closePdfExportModal() {
    const modal = document.getElementById('pdfExportModal');
    if (modal) modal.classList.remove('active');
}

function _getUserTimezone() {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
        return 'UTC';
    }
}

function confirmPdfExport(allRows) {
    closePdfExportModal();
    _performPdfExport(allRows);
}

async function _performPdfExport(allRows = false) {
    const tz = _getUserTimezone();
    _setExportingState(true, 'PDF');
    showAlert('Generating PDF report...', 'info', 6000);
    try {
        if (_viewingRunData) {
            await _exportPayloadPdf(_reportPayload, _reportData, _reportDefMap[_reportPayload.type]?.label || 'Report', allRows, tz);
            return;
        }
        if (!_lastReportPdfUrl) {
            showAlert('Generate the report again before exporting PDF.', 'warning');
            return;
        }
        const sep = _lastReportPdfUrl.includes('?') ? '&' : '?';
        let url = `${_lastReportPdfUrl}${sep}timezone=${encodeURIComponent(tz)}`;
        if (allRows) url += '&all_rows=true';
        await _downloadStyledReportPdf(url);
    } catch (err) {
        console.error(err);
        showAlert(err.message || 'Failed to export PDF', 'error');
    } finally {
        _setExportingState(false);
    }
}

async function _downloadStyledReportPdf(url) {
    try {
        const res = await apiFetch(url);
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || 'Failed to export PDF');
        }
        const blob = await res.blob();
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="?([^"]+)"?/i);
        _downloadBlob(blob, match?.[1] || 'report.pdf');
        showAlert('PDF export downloaded.', 'success', 3000);
    } catch (error) {
        console.error(error);
        showAlert(error.message || 'Failed to export PDF', 'error');
        throw error;
    }
}

async function _exportPayloadPdf(payload, data, title = 'Report', allRows = false, timezone = 'UTC') {
    const columns = (payload.columns || []).filter(c => c.csv !== false && c.hidden !== true);
    const sort = _sortCol ? { key: _sortCol, dir: _sortDir } : (payload.default_sort || {});
    const rows = _sortedRowsBy(data || [], sort.key || columns[0]?.key, sort.dir || 1);
    try {
        const res = await apiFetch(`${API_BASE}/reports/export/pdf`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                title,
                report_type: payload.type || 'report',
                payload: { ...payload, rows },
                all_rows: allRows,
                timezone: timezone || _getUserTimezone(),
            }),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || 'Failed to export PDF');
        }
        const blob = await res.blob();
        const disposition = res.headers.get('Content-Disposition') || '';
        const match = disposition.match(/filename="?([^"]+)"?/i);
        _downloadBlob(blob, match?.[1] || 'report.pdf');
        showAlert('PDF export downloaded.', 'success', 3000);
    } catch (error) {
        console.error(error);
        showAlert(error.message || 'Failed to export PDF', 'error');
        throw error;
    }
}

function _plainValue(value, col = {}) {
    if (value === null || value === undefined) return '';
    if (col.type === 'datetime' || col.type === 'datetime_split') return _fmtDatetime(value);
    if (col.type === 'duration_minutes') return String(value);
    if (col.type === 'duration_seconds') {
        const sec = Number(value);
        if (isNaN(sec) || value === null || value === undefined) return '';
        const absSec = Math.round(sec);
        if (absSec < 60) return `${absSec}s`;
        if (absSec < 3600) return `${Math.floor(absSec / 60)}m ${absSec % 60}s`;
        return `${Math.floor(absSec / 3600)}h ${Math.round((absSec % 3600) / 60)}m`;
    }
    if (col.type === 'time_diff') {
        const sec = Number(value);
        if (isNaN(sec)) return String(value || '');
        const absSec = Math.abs(sec);
        const sign = sec > 0 ? '+' : (sec < 0 ? '-' : '');
        if (absSec < 60) return `${sign}${absSec.toFixed(absSec % 1 === 0 ? 0 : 1)}s`;
        if (absSec < 3600) return `${sign}${Math.floor(absSec / 60)}m ${Math.round(absSec % 60)}s`;
        return `${sign}${Math.floor(absSec / 3600)}h ${Math.round((absSec % 3600) / 60)}m`;
    }
    if (col.type === 'currency_cents') return String((Number(value) || 0) / 100);
    if (col.type === 'bool_on') return value ? 'On' : 'Off';
    if (col.type === 'bool_active') return value ? 'Active' : 'Missing';
    if (col.type === 'read_status') return value ? 'Read' : 'Unread';
    if (col.type === 'channel_status') {
        if (!value || !Array.isArray(value) || value.length === 0) return '—';
        return value.map(ch => `${ch.name}: ${ch.status}`).join('; ');
    }
    if (Array.isArray(value)) return value.join('; ');
    let valStr = String(value);
    if (valStr.length >= 16 && valStr.includes('T') && /^\d{4}-\d{2}-\d{2}/.test(valStr)) {
        valStr = valStr.replace('T', ' ');
    }
    return valStr;
}

function _downloadCsv(headers, rows, rowFn, filename) {
    const lines = [headers.join(','), ...rows.map(r => rowFn(r).map(v => `"${String(v).replace(/"/g,'""')}"`).join(','))];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    _downloadBlob(blob, filename);
}

function _downloadBlob(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
}


// ── Helpers ───────────────────────────────────────────────────────

function _fmtDate(d) { return d.toISOString().split('T')[0]; }

function _parseUtcDate(val) {
    return _parseDate(val);
}

function _localDateToUtcIso(dateStr, isEndOfDay = false) {
    if (!dateStr) return '';
    const parts = dateStr.split('-').map(Number);
    const d = isEndOfDay
        ? new Date(parts[0], parts[1] - 1, parts[2], 23, 59, 59, 999)
        : new Date(parts[0], parts[1] - 1, parts[2], 0, 0, 0, 0);
    return d.toISOString();
}

function _fmtDatetime(iso) {
    if (!iso) return '—';
    const d = _parseUtcDate(iso);
    if (!d) return String(iso).replace('T', ' ');
    if (typeof formatDateTimeValue === 'function') {
        return formatDateTimeValue(d, { withSeconds: true });
    }
    return d.toLocaleString(undefined, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    }).replace('T', ' ');
}

function _fmtDatetimeSplit(iso) {
    if (!iso) return '—';
    const d = _parseUtcDate(iso);
    if (!d) {
        const parts = String(iso).replace('T', ' ').split(' ');
        return `<span style="display:block;">${_esc(parts[0])}</span><span style="display:block;color:var(--text-muted);">${_esc(parts[1] || '')}</span>`;
    }
    const date = typeof formatDateValue === 'function' ? formatDateValue(d) : d.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
    const time = typeof formatTimeValue === 'function' ? formatTimeValue(d, { withSeconds: true }) : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return `<span style="display:block;">${date}</span><span style="display:block;color:var(--text-muted);">${time}</span>`;
}

function _fmtDuration(minutes) {
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

// ══════════════════════════════════════════════════════════════════════════════
// Tab management
// ══════════════════════════════════════════════════════════════════════════════

let _activeTab = 'reports';

function _validReportTab(tab) {
    return ['reports', 'schedules', 'health', 'logs'].includes(tab);
}

function switchTab(tab, pushState = true) {
    if (tab === 'reports' && !hasPermission('view_reports')) tab = 'health';
    if (tab === 'schedules' && !hasPermission('view_reports')) tab = 'health';
    if (tab === 'health' && !hasPermission('view_health')) tab = 'reports';
    if (tab === 'logs' && !_CAN_SEE_LOGS) tab = hasPermission('view_reports') ? 'reports' : 'health';
    _activeTab = tab;
    RoutarioTabs.activate(_REPORT_TABS, tab);
    _injectNavScheduleAction();
    if (pushState !== false) RoutarioTabs.replaceHash(tab);
    if (tab === 'schedules') _loadSchedules();
    if (tab === 'health') loadHealth();
    if (tab === 'logs') initRuntimeLogs();
}

// ══════════════════════════════════════════════════════════════════════════════
// Run viewer
// ══════════════════════════════════════════════════════════════════════════════

let _viewingRunData = null;

