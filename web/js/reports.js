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

    document.addEventListener('keydown', e => {
        if (e.key !== 'Escape') return;
        if (document.getElementById('pdfExportModal')?.classList.contains('active')) {
            closePdfExportModal();
            return;
        }
        if (document.getElementById('schedModal')?.classList.contains('active')) {
            closeScheduleModal();
            return;
        }
        if (document.getElementById('tripMapModal')?.classList.contains('active')) {
            closeTripMap();
            return;
        }
        if (document.getElementById('billingDetailModal')?.classList.contains('active')) {
            closeBillingDetail();
            return;
        }
        if (document.getElementById('ecoDetailModal')?.classList.contains('active')) {
            closeEcoDetail();
            return;
        }
    });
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
    sensors:       '🔌',
    sensor_graphs: '📈',
    logbook:       '📋',
    geofences:     '📍',
    sim_cards:     '📶',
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

function _populateReportSelect(id, defs) {
    const select = document.getElementById(id);
    if (!select) return;
    const current = select.value;
    if (!defs || !defs.length) {
        select.innerHTML = '<option value="">No reports available</option>';
        return;
    }

    const categoryMap = {
        'Fleet & Vehicles': ['summary', 'sensors', 'sensor_graphs', 'trips', 'daily', 'drivers', 'eco_driving', 'sim_cards', 'logbook', 'geofences'],
        'System & Management': ['alerts', 'sip_calls', 'users', 'billing', 'audit'],
        'AI & Analytics': ['ai_custom'],
    };

    const defMap = Object.fromEntries(defs.map(d => [d.key, d]));
    const assignedKeys = new Set();
    const groups = [];

    for (const [catName, keys] of Object.entries(categoryMap)) {
        const catDefs = keys.map(k => defMap[k]).filter(Boolean);
        if (catDefs.length) {
            catDefs.forEach(d => assignedKeys.add(d.key));
            groups.push({ label: catName, defs: catDefs });
        }
    }

    const remainingDefs = defs.filter(d => !assignedKeys.has(d.key));
    if (remainingDefs.length) {
        groups.push({ label: 'Other Reports', defs: remainingDefs });
    }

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

function toggleDriverDropdown(e) {
    e.stopPropagation();
    document.getElementById('driverSelectWrap').classList.toggle('open');
}

function onDriverCheck(cb) {
    const id = parseInt(cb.dataset.id);
    if (cb.checked) _selectedDriverIds.add(id);
    else _selectedDriverIds.delete(id);
    _syncAllDriverCheck();
    _updateDriverLabel();
    if (_isDailyDriverMode() && _reportData.length) _renderReport();
}

function toggleAllDrivers(cb) {
    _selectedDriverIds.clear();
    document.querySelectorAll('#driverOptsList input[type=checkbox]').forEach(el => { el.checked = false; });
    cb.checked = true;
    _updateDriverLabel();
    if (_isDailyDriverMode() && _reportData.length) _renderReport();
}

function _syncAllDriverCheck() {
    const checked = document.querySelectorAll('#driverOptsList input[type=checkbox]:checked');
    const allChk = document.getElementById('allDriverCheck');
    if (allChk) allChk.checked = checked.length === 0;
}

function _updateDriverLabel() {
    const label = document.getElementById('driverSelectLabel');
    if (!label) return;
    if (_selectedDriverIds.size === 0) {
        label.textContent = 'All drivers';
    } else if (_selectedDriverIds.size === 1) {
        const d = _allDrivers.find(d => _selectedDriverIds.has(d.id));
        label.textContent = d ? d.name : '1 driver';
    } else {
        label.textContent = `${_selectedDriverIds.size} drivers`;
    }
}

function toggleUserDropdown(e) {
    e.stopPropagation();
    document.getElementById('userSelectWrap').classList.toggle('open');
}

function onUserCheck(cb) {
    const id = parseInt(cb.dataset.id);
    if (cb.checked) _selectedUserIds.add(id);
    else _selectedUserIds.delete(id);
    _syncAllUserCheck();
    _updateUserLabel();
}

function toggleAllUsers(cb) {
    _selectedUserIds.clear();
    document.querySelectorAll('#userOptsList input[type=checkbox]').forEach(el => { el.checked = false; });
    cb.checked = true;
    _updateUserLabel();
}

function _syncAllUserCheck() {
    const checked = document.querySelectorAll('#userOptsList input[type=checkbox]:checked');
    document.getElementById('allUserCheck').checked = checked.length === 0;
}

function _updateUserLabel() {
    const label = document.getElementById('userSelectLabel');
    if (_selectedUserIds.size === 0) {
        label.textContent = 'All users';
    } else if (_selectedUserIds.size === 1) {
        const u = _allUsers.find(u => _selectedUserIds.has(u.id));
        label.textContent = u ? u.username : '1 user';
    } else {
        label.textContent = `${_selectedUserIds.size} users`;
    }
}

function toggleVehDropdown(e) {
    e.stopPropagation();
    document.getElementById('vehSelectWrap').classList.toggle('open');
}

function onVehCheck(cb) {
    const id = parseInt(cb.dataset.id);
    const isSensorGraphs = document.getElementById('reportType')?.value === 'sensor_graphs';
    if (cb.checked) {
        if (isSensorGraphs && _selectedIds.size >= 5) {
            cb.checked = false;
            showAlert('Maximum 5 vehicles can be selected for Sensor Graphs.', 'warning');
            return;
        }
        _selectedIds.add(id);
    } else {
        _selectedIds.delete(id);
    }
    _syncAllCheck();
    _updateVehLabel();
    if (isSensorGraphs) _fetchAvailableSensors();
}

function toggleAllVehicles(cb) {
    const isSensorGraphs = document.getElementById('reportType')?.value === 'sensor_graphs';
    _selectedIds.clear();
    if (isSensorGraphs) {
        cb.checked = false;
        document.querySelectorAll('#vehOptsList input[type=checkbox]').forEach(el => { el.checked = false; });
        showAlert('Please select up to 5 individual vehicles for Sensor Graphs.', 'info');
    } else {
        document.querySelectorAll('#vehOptsList input[type=checkbox]').forEach(el => { el.checked = false; });
        cb.checked = true;
    }
    _updateVehLabel();
    if (isSensorGraphs) _fetchAvailableSensors();
}

function _syncAllCheck() {
    const isSensorGraphs = document.getElementById('reportType')?.value === 'sensor_graphs';
    const checked = document.querySelectorAll('#vehOptsList input[type=checkbox]:checked');
    const allChk  = document.getElementById('allVehCheck');
    if (allChk) {
        allChk.checked = isSensorGraphs ? false : (checked.length === 0);
    }
}

function _updateVehLabel() {
    const label = document.getElementById('vehSelectLabel');
    if (!label) return;
    const isSensorGraphs = document.getElementById('reportType')?.value === 'sensor_graphs';
    if (_selectedIds.size === 0) {
        label.textContent = isSensorGraphs ? 'Select vehicles (max 5)' : 'All vehicles';
    } else if (_selectedIds.size === 1) {
        const d = _allDevices.find(d => _selectedIds.has(d.id));
        label.textContent = d ? d.name : '1 vehicle';
    } else {
        label.textContent = `${_selectedIds.size} vehicles`;
    }
}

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

function onSensorViewModeChange() {
    _sensorViewMode = document.getElementById('sensorViewMode')?.value || 'both';
    _applySensorViewVisibility();
}

function _applySensorViewVisibility() {
    const isSensorGraphs = document.getElementById('reportType')?.value === 'sensor_graphs';
    const graphCard = document.getElementById('sensorGraphCard');
    const tableWrap = document.getElementById('reportTableWrap');
    const table = document.getElementById('reportTable');
    const mode = document.getElementById('sensorViewMode')?.value || _sensorViewMode || 'both';

    if (!isSensorGraphs || !_reportPayload || _reportPayload.type !== 'sensor_graphs' || !_reportData.length) {
        if (graphCard) graphCard.style.display = 'none';
        if (tableWrap) tableWrap.style.display = '';
        return;
    }

    if (graphCard) {
        graphCard.style.display = (mode === 'both' || mode === 'graph') ? '' : 'none';
    }
    if (tableWrap) {
        tableWrap.style.display = (mode === 'both' || mode === 'table') ? '' : 'none';
    }
    if (table) {
        table.style.display = (mode === 'both' || mode === 'table') ? '' : 'none';
    }
}

async function _fetchAvailableSensors() {
    const type = document.getElementById('reportType')?.value;
    if (type !== 'sensor_graphs') return;

    const container = document.getElementById('sensorPillsList');
    if (_selectedIds.size === 0) {
        _availableSensors = [];
        _selectedSensors.clear();
        if (container) container.innerHTML = '<span style="font-size:0.8rem;color:var(--text-muted);">Please select at least 1 vehicle above to view available sensors.</span>';
        return;
    }

    const start = getReportInputIso('startDate');
    const end = getReportInputIso('endDate');
    const params = new URLSearchParams();
    params.set('device_ids', [..._selectedIds].join(','));
    if (start) params.set('start_date', _localDateToUtcIso(start, false));
    if (end) params.set('end_date', _localDateToUtcIso(end, true));

    try {
        const res = await apiFetch(`${API_BASE}/reports/sensor-keys?${params}`);
        if (res.ok) {
            const data = await res.json();
            _availableSensors = data.sensors || [];
            // Prune any selected keys that are no longer available in the new list
            const validKeys = new Set(_availableSensors.map(s => s.key));
            for (const key of _selectedSensors) {
                if (!validKeys.has(key)) _selectedSensors.delete(key);
            }
            _renderSensorPills();
        }
    } catch (e) {
        console.error('Error fetching sensor keys:', e);
    }
}

function _renderSensorPills() {
    const container = document.getElementById('sensorPillsList');
    if (!container) return;

    if (!_availableSensors.length) {
        container.innerHTML = '<span style="font-size:0.8rem;color:var(--text-muted);">No sensor readings found for selected vehicles/dates.</span>';
        return;
    }

    container.innerHTML = _availableSensors.map(s => {
        const isChecked = _selectedSensors.has(s.key);
        const label = s.label + (s.unit ? ` (${s.unit})` : '');
        return `
            <div class="sensor-pill ${isChecked ? 'active' : ''}" data-sensor-key="${_esc(s.key)}" onclick="toggleSensorPill('${_esc(s.key)}')">
                <i class="mdi ${isChecked ? 'mdi-check-circle' : 'mdi-circle-outline'}" style="font-size:0.9rem;"></i>
                <span>${_esc(label)}</span>
            </div>
        `;
    }).join('');
}

function toggleSensorPill(key) {
    if (_selectedSensors.has(key)) {
        _selectedSensors.delete(key);
    } else {
        _selectedSensors.add(key);
    }
    _renderSensorPills();
}

function selectAllSensors(selectAll) {
    if (selectAll) {
        _selectedSensors = new Set(_availableSensors.map(s => s.key));
    } else {
        _selectedSensors.clear();
    }
    _renderSensorPills();
}

let _rawSensorSeries = [];
let _rawActiveSensors = [];
let _sensorDataMinTime = null;
let _sensorDataMaxTime = null;
const _sensorPalette = [
    '#3b82f6', // Blue
    '#10b981', // Emerald
    '#f59e0b', // Amber
    '#8b5cf6', // Violet
    '#ec4899', // Pink
    '#06b6d4', // Cyan
    '#ef4444', // Red
    '#14b8a6', // Teal
    '#f97316', // Orange
    '#6366f1', // Indigo
    '#84cc16', // Lime
    '#a855f7', // Fuchsia
    '#0ea5e9', // Sky Blue
    '#e11d48', // Ruby
    '#d97706', // Ochre
];

function _lttbDownsample(data, target) {
    if (!data || data.length <= target || target < 3) return data;
    const bucketSize = (data.length - 2) / (target - 2);
    const sampled = [data[0]];
    let a = 0;
    for (let i = 0; i < target - 2; i++) {
        let avgX = 0, avgY = 0;
        const start = Math.floor((i + 1) * bucketSize) + 1;
        const end = Math.min(Math.floor((i + 2) * bucketSize) + 1, data.length);
        const len = Math.max(1, end - start);
        for (let j = start; j < end; j++) {
            avgX += data[j].x;
            avgY += data[j].y;
        }
        avgX /= len;
        avgY /= len;

        const rangeStart = Math.floor(i * bucketSize) + 1;
        const rangeEnd = Math.floor((i + 1) * bucketSize) + 1;
        const pAx = data[a].x;
        const pAy = data[a].y;
        let maxArea = -1;
        let maxIdx = rangeStart;
        for (let j = rangeStart; j < rangeEnd; j++) {
            const area = Math.abs(
                (pAx - avgX) * (data[j].y - pAy) - (pAx - data[j].x) * (avgY - pAy)
            ) * 0.5;
            if (area > maxArea) {
                maxArea = area;
                maxIdx = j;
            }
        }
        sampled.push(data[maxIdx]);
        a = maxIdx;
    }
    sampled.push(data[data.length - 1]);
    return sampled;
}

function _buildSensorDatasets(minX, maxX) {
    let colorIdx = 0;
    const datasets = [];
    const targetSamples = 1200; // Optimal points per dataset for smooth 60fps canvas rendering

    _rawSensorSeries.forEach((veh) => {
        _rawActiveSensors.forEach((sensor) => {
            const color = _sensorPalette[colorIdx % _sensorPalette.length];
            colorIdx++;

            if (!veh._parsedPoints) {
                veh._parsedPoints = (veh.points || [])
                    .map(pt => {
                        const d = _parseUtcDate(pt.gps_time || pt.time || pt.device_time);
                        return d ? { t: d.getTime(), raw: pt } : null;
                    })
                    .filter(Boolean);
            }

            let filtered = veh._parsedPoints;
            if (minX != null && maxX != null) {
                filtered = filtered.filter(p => p.t >= minX && p.t <= maxX);
            }

            const rawDataPoints = [];
            for (let i = 0; i < filtered.length; i++) {
                const val = filtered[i].raw[sensor.key];
                if (val !== undefined && val !== null) {
                    rawDataPoints.push({ x: filtered[i].t, y: Number(val) });
                }
            }

            const isDense = rawDataPoints.length > targetSamples;
            const displayPoints = isDense ? _lttbDownsample(rawDataPoints, targetSamples) : rawDataPoints;

            datasets.push({
                label: `${veh.name} - ${sensor.label}${sensor.unit ? ` (${sensor.unit})` : ''}`,
                data: displayPoints,
                borderColor: color,
                backgroundColor: color,
                pointBackgroundColor: color,
                borderWidth: 2,
                pointStyle: 'circle',
                pointRadius: rawDataPoints.length > 80 ? 0 : 2.5,
                pointHoverRadius: 5,
                hitRadius: 6,
                tension: 0,
                normalized: true,
                spanGaps: true,
                fill: false,
            });
        });
    });

    return datasets;
}

function _renderSensorChart(payload) {
    const canvas = document.getElementById('sensorGraphCanvas');
    if (!canvas) return;

    if (_sensorChart) {
        _sensorChart.destroy();
        _sensorChart = null;
    }

    const seriesList = payload.series || [];
    const activeSensors = (payload.available_sensors || _availableSensors).filter(s => _selectedSensors.has(s.key));
    if (!activeSensors.length) return;

    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const gridColor = isLight ? '#e2e8f0' : '#374151';
    const textMuted = isLight ? '#64748b' : '#9ca3af';
    const tickColor = isLight ? '#64748b' : '#6b7280';
    const tooltipBg = isLight ? '#ffffff' : '#131825';
    const tooltipBorder = isLight ? '#cbd5e1' : '#374151';
    const tooltipTitle = isLight ? '#0f172a' : '#e5e7eb';
    const tooltipBody = isLight ? '#475569' : '#9ca3af';

    _rawSensorSeries = seriesList;
    _rawActiveSensors = activeSensors;
    _rawSensorSeries.forEach(v => { delete v._parsedPoints; });

    const datasets = _buildSensorDatasets();
    const totalRawPoints = seriesList.reduce((acc, v) => acc + (v.points || []).length, 0);

    const titleEl = document.getElementById('sensorGraphTitleText');
    if (titleEl) {
        titleEl.textContent = `Sensor Graphs (${seriesList.length} vehicle${seriesList.length === 1 ? '' : 's'})`;
    }
    const metaEl = document.getElementById('sensorGraphMeta');
    if (metaEl) {
        metaEl.textContent = `${datasets.length} series • ${totalRawPoints.toLocaleString()} data points`;
    }

    const resetBtn = document.getElementById('sensorResetZoomBtn');
    if (resetBtn) resetBtn.style.display = 'none';

    let dataMin = null;
    let dataMax = null;

    if (payload.start_date) {
        const sd = _parseUtcDate(payload.start_date);
        if (sd) dataMin = sd.getTime();
    }
    if (payload.end_date) {
        const ed = _parseUtcDate(payload.end_date);
        if (ed) dataMax = ed.getTime();
    }

    seriesList.forEach(veh => {
        (veh.points || []).forEach(pt => {
            const d = _parseUtcDate(pt.gps_time || pt.time || pt.device_time);
            if (d) {
                const t = d.getTime();
                if (dataMin == null || t < dataMin) dataMin = t;
                if (dataMax == null || t > dataMax) dataMax = t;
            }
        });
    });

    _sensorDataMinTime = dataMin;
    _sensorDataMaxTime = dataMax;

    const hasDateAdapter = typeof Chart !== 'undefined' && Chart._adapters && Chart._adapters._date;
    const xScaleConfig = hasDateAdapter
        ? {
            type: 'time',
            min: _sensorDataMinTime != null ? _sensorDataMinTime : undefined,
            max: _sensorDataMaxTime != null ? _sensorDataMaxTime : undefined,
            title: {
                display: true,
                text: 'GPS Time',
                color: textMuted,
                font: { family: 'Outfit, sans-serif', size: 11, weight: '600' },
            },
            time: {
                tooltipFormat: 'yyyy-MM-dd HH:mm:ss',
                displayFormats: {
                    millisecond: 'HH:mm:ss.SSS',
                    second: 'HH:mm:ss',
                    minute: 'HH:mm',
                    hour: 'EEE, HH:mm',
                    day: 'EEE, MMM d',
                    week: 'MMM d',
                    month: 'MMM yyyy',
                }
            },
            ticks: {
                color: tickColor,
                font: { family: 'Outfit, sans-serif', size: 11 },
                maxRotation: 0,
                autoSkip: true,
                maxTicksLimit: 10,
            },
            grid: {
                color: (ctx) => {
                    if (ctx.tick && ctx.tick.value) {
                        const d = new Date(ctx.tick.value);
                        if (d.getHours() === 0 && d.getMinutes() === 0) {
                            return isLight ? 'rgba(99, 102, 241, 0.45)' : 'rgba(129, 140, 248, 0.4)';
                        }
                    }
                    return gridColor;
                },
                lineWidth: (ctx) => {
                    if (ctx.tick && ctx.tick.value) {
                        const d = new Date(ctx.tick.value);
                        if (d.getHours() === 0 && d.getMinutes() === 0) return 1.75;
                    }
                    return 1;
                }
            }
        }
        : {
            type: 'linear',
            min: _sensorDataMinTime != null ? _sensorDataMinTime : undefined,
            max: _sensorDataMaxTime != null ? _sensorDataMaxTime : undefined,
            title: {
                display: true,
                text: 'GPS Time',
                color: textMuted,
                font: { family: 'Outfit, sans-serif', size: 11, weight: '600' },
            },
            ticks: {
                color: tickColor,
                font: { family: 'Outfit, sans-serif', size: 11 },
                maxRotation: 0,
                maxTicksLimit: 10,
                callback: function(val) {
                    const d = new Date(val);
                    if (isNaN(d.getTime())) return '';
                    return typeof formatDateTimeValue === 'function'
                        ? formatDateTimeValue(d)
                        : (d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })
                            + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
                }
            },
            grid: {
                color: (ctx) => {
                    if (ctx.tick && ctx.tick.value) {
                        const d = new Date(ctx.tick.value);
                        if (d.getHours() === 0) {
                            return isLight ? 'rgba(99, 102, 241, 0.45)' : 'rgba(129, 140, 248, 0.4)';
                        }
                    }
                    return gridColor;
                },
                lineWidth: (ctx) => {
                    if (ctx.tick && ctx.tick.value) {
                        const d = new Date(ctx.tick.value);
                        if (d.getHours() === 0) return 1.75;
                    }
                    return 1;
                }
            }
        };

    _sensorChart = new Chart(canvas, {
        type: 'line',
        data: { datasets },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'nearest', axis: 'x', intersect: false },
            plugins: {
                zoom: {
                    limits: {
                        x: {
                            min: _sensorDataMinTime != null ? _sensorDataMinTime : 'original',
                            max: _sensorDataMaxTime != null ? _sensorDataMaxTime : 'original',
                            minRange: 1000 * 30, // 30 seconds minimum zoom level
                        }
                    },
                    pan: {
                        enabled: true,
                        mode: 'x',
                        onPan: _checkSensorGraphZoomState,
                        onPanComplete: _checkSensorGraphZoomState,
                    },
                    zoom: {
                        wheel: {
                            enabled: true,
                            speed: 0.1,
                        },
                        pinch: {
                            enabled: true,
                        },
                        mode: 'x',
                        onZoom: _checkSensorGraphZoomState,
                        onZoomComplete: _checkSensorGraphZoomState,
                    },
                },
                legend: {
                    display: true,
                    labels: {
                        color: textMuted,
                        font: { family: 'Outfit, sans-serif', size: 11 },
                        boxWidth: 14,
                        padding: 10,
                        usePointStyle: true,
                    }
                },
                tooltip: {
                    backgroundColor: tooltipBg,
                    borderColor: tooltipBorder,
                    borderWidth: 1,
                    titleColor: tooltipTitle,
                    bodyColor: tooltipBody,
                    titleFont: { family: 'Outfit, sans-serif', size: 12, weight: 'bold' },
                    bodyFont: { family: 'JetBrains Mono, monospace', size: 11 },
                    padding: 10,
                    callbacks: {
                        title: function(items) {
                            if (!items.length) return '';
                            const xVal = items[0].parsed.x;
                            const d = new Date(xVal);
                            if (isNaN(d.getTime())) return items[0].label || '';
                            const dtStr = typeof formatDateTimeValue === 'function'
                                ? formatDateTimeValue(d, { withSeconds: true })
                                : (d.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'short', day: 'numeric' })
                                    + '  •  ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
                            return `GPS Time: ${dtStr}`;
                        },
                        label: function(item) {
                            const label = item.dataset.label || '';
                            const val = item.parsed.y;
                            return `  ${label}: ${val}`;
                        }
                    }
                }
            },
            scales: {
                x: xScaleConfig,
                y: {
                    ticks: { color: tickColor, font: { family: 'JetBrains Mono, monospace', size: 10 } },
                    grid: { color: gridColor }
                }
            }
        }
    });

    _checkSensorGraphZoomState();
}

function sensorGraphPan(direction) {
    if (!_sensorChart) return;
    const xScale = _sensorChart.scales ? _sensorChart.scales.x : null;
    if (xScale && _sensorDataMinTime != null && _sensorDataMaxTime != null) {
        if (direction === 'left' && xScale.min <= _sensorDataMinTime) return;
        if (direction === 'right' && xScale.max >= _sensorDataMaxTime) return;
    }
    if (typeof _sensorChart.pan === 'function') {
        const delta = direction === 'left' ? 80 : -80;
        _sensorChart.pan({ x: delta }, undefined, 'default');
    }
    _checkSensorGraphZoomState();
}

function sensorGraphZoom(factor) {
    if (!_sensorChart) return;
    const xScale = _sensorChart.scales ? _sensorChart.scales.x : null;
    if (factor < 1 && xScale && _sensorDataMinTime != null && _sensorDataMaxTime != null) {
        if (xScale.min <= _sensorDataMinTime && xScale.max >= _sensorDataMaxTime) {
            return;
        }
    }
    if (typeof _sensorChart.zoom === 'function') {
        _sensorChart.zoom(factor);
    }
    _checkSensorGraphZoomState();
}

function _checkSensorGraphZoomState() {
    if (!_sensorChart) return;
    const xScale = _sensorChart.scales ? _sensorChart.scales.x : null;
    let clamped = false;
    if (xScale && _sensorDataMinTime != null && _sensorDataMaxTime != null) {
        if (xScale.min < _sensorDataMinTime) {
            xScale.min = _sensorDataMinTime;
            clamped = true;
        }
        if (xScale.max > _sensorDataMaxTime) {
            xScale.max = _sensorDataMaxTime;
            clamped = true;
        }
    }

    const isZoomed = xScale && _sensorDataMinTime != null && _sensorDataMaxTime != null
        ? (xScale.min > _sensorDataMinTime + 1000 || xScale.max < _sensorDataMaxTime - 1000)
        : (typeof _sensorChart.isZoomedOrPanned === 'function' ? _sensorChart.isZoomedOrPanned() : false);

    ['sensorPanLeftBtn', 'sensorPanRightBtn', 'sensorZoomOutBtn', 'sensorResetZoomBtn'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = isZoomed ? 'inline-flex' : 'none';
    });

    if (isZoomed && xScale) {
        const { min, max } = xScale;
        const newDatasets = _buildSensorDatasets(min, max);
        if (_sensorChart.data && _sensorChart.data.datasets) {
            _sensorChart.data.datasets.forEach((ds, i) => {
                if (newDatasets[i]) {
                    ds.data = newDatasets[i].data;
                    ds.pointRadius = newDatasets[i].pointRadius;
                }
            });
            _sensorChart.update('none');
        }
    } else if (clamped) {
        _sensorChart.update('none');
    }
}

function resetSensorGraphZoom() {
    if (_sensorChart && typeof _sensorChart.resetZoom === 'function') {
        _sensorChart.resetZoom();
    }
    if (_sensorChart && _sensorChart.scales && _sensorChart.scales.x && _sensorDataMinTime != null && _sensorDataMaxTime != null) {
        _sensorChart.scales.x.min = _sensorDataMinTime;
        _sensorChart.scales.x.max = _sensorDataMaxTime;
    }
    const newDatasets = _buildSensorDatasets();
    if (_sensorChart && _sensorChart.data && _sensorChart.data.datasets) {
        _sensorChart.data.datasets.forEach((ds, i) => {
            if (newDatasets[i]) {
                ds.data = newDatasets[i].data;
                ds.pointRadius = newDatasets[i].pointRadius;
            }
        });
        _sensorChart.update('none');
    }
    _checkSensorGraphZoomState();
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

        if (s === 'active' || s === 'completed' || s === 'answered' || s === 'ok' || s === 'passed' || s === 'full tank') {
            bg = 'rgba(34, 197, 94, 0.12)';
            color = '#16a34a';
            border = 'rgba(34, 197, 94, 0.28)';
        } else if (s.includes('waiting') || s === 'pending' || s === 'no_answer' || s === 'no answer' || s === 'busy' || s === 'rejected' || s === 'not active' || s === 'not-active' || s === 'inactive' || s === 'due soon' || s === 'low balance') {
            bg = 'rgba(249, 115, 22, 0.12)';
            color = '#ea580c';
            border = 'rgba(249, 115, 22, 0.28)';
        } else if (s.includes('error') || s === 'failed' || s === 'blocked' || s === 'suspended' || s === 'expired' || s === 'terminated' || s === 'due') {
            bg = 'rgba(239, 68, 68, 0.12)';
            color = '#dc2626';
            border = 'rgba(239, 68, 68, 0.28)';
        } else if (s === 'missing credentials') {
            bg = 'rgba(249, 115, 22, 0.12)';
            color = '#ea580c';
            border = 'rgba(249, 115, 22, 0.28)';
        } else if (s === 'manual' || s === 'partial') {
            bg = 'rgba(148, 163, 184, 0.12)';
            color = 'var(--text-muted)';
            border = 'rgba(148, 163, 184, 0.28)';
        } else if (s === 'service entry' || s === 'info') {
            bg = 'rgba(59, 130, 246, 0.12)';
            color = '#2563eb';
            border = 'rgba(59, 130, 246, 0.28)';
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

// ── Billing Detail Modal ─────────────────────────────────────────

async function showBillingDetail(arg1, arg2, arg3) {
    let companyId, period, rowKey;
    if (typeof arg1 === 'object' && arg1 !== null) {
        const row = arg1;
        companyId = row.company_id;
        period = row.period_key || _selectedPeriod || 'this_month';
        rowKey = `${row.company_id || ''}-${row.period_key || ''}`;
    } else if (typeof arg1 === 'number' && (arg2 === undefined || typeof arg2 !== 'string')) {
        const row = _reportData[arg1] || _tripRows[arg1] || _reportPayload?.rows?.[arg1];
        if (row) {
            companyId = row.company_id;
            period = row.period_key || _selectedPeriod || 'this_month';
            rowKey = `${row.company_id || ''}-${row.period_key || ''}`;
        } else {
            companyId = arg1;
            period = arg2 || _selectedPeriod || 'this_month';
            rowKey = arg3 || `${companyId}-${period}`;
        }
    } else {
        companyId = arg1;
        period = arg2 || _selectedPeriod || 'this_month';
        rowKey = arg3 || `${companyId}-${period}`;
    }

    if (!companyId) return;
    _selectedBillingKey = rowKey;

    const modal = document.getElementById('billingDetailModal');
    const title = document.getElementById('billingDetailTitle');
    const body = document.getElementById('billingDetailBody');
    const pdfBtn = document.getElementById('billingPdfBtn');
    if (!modal || !body) return;

    title.textContent = 'Billing Details';
    body.innerHTML = '<div class="billing-detail-muted" style="padding:2.5rem;text-align:center;"><i class="mdi mdi-loading mdi-spin" style="font-size:1.6rem;display:block;margin-bottom:0.5rem;color:var(--accent-primary);"></i>Loading billing details…</div>';
    _billingDetailPdfUrl = null;
    if (pdfBtn) pdfBtn.disabled = true;
    modal.classList.add('active');

    try {
        const periodParam = period || 'this_month';
        const params = new URLSearchParams({ company_id: String(companyId), period: periodParam });
        const res = await apiFetch(`${API_BASE}/reports/billing/details?${params}`);
        if (!res.ok) throw new Error(`Request failed (${res.status})`);
        _billingDetail = await res.json();
        _billingDetailPdfUrl = `${API_BASE}/reports/billing/details/pdf?${params}`;
        title.textContent = `${_billingDetail.company?.name || 'Company'} - ${_billingDetail.period?.label || 'Billing'}`;
        body.innerHTML = _billingDetailHtml(_billingDetail);
        if (pdfBtn) pdfBtn.disabled = false;
    } catch (e) {
        console.error('Failed to load billing detail:', e);
        _billingDetail = null;
        body.innerHTML = '<div style="color:var(--accent-danger);padding:2rem;text-align:center;"><i class="mdi mdi-alert-circle" style="font-size:1.6rem;display:block;margin-bottom:0.5rem;"></i>Failed to load billing details.</div>';
    }
}

function closeBillingDetail() {
    document.getElementById('billingDetailModal')?.classList.remove('active');
}

async function exportBillingDetailPdf() {
    if (!_billingDetailPdfUrl) return;
    const btn = document.getElementById('billingPdfBtn');
    const original = btn?.innerHTML;
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="mdi mdi-loading mdi-spin"></i> Exporting PDF...';
    }
    showAlert('Generating billing PDF...', 'info', 5000);
    try {
        await _downloadStyledReportPdf(_billingDetailPdfUrl);
    } catch (err) {
        // Error toast already displayed in _downloadStyledReportPdf
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = original;
        }
    }
}

function _billingDetailHtml(detail, pdf = false) {
    const currency = detail.currency || 'EUR';
    const company = detail.company || {};
    const plan = detail.plan;
    const usage = detail.usage || {};
    return `
        <div class="billing-detail-grid">
            ${_billingCard('Period', detail.period?.label || '-')}
            ${_billingCard('Billing Email', company.billing_email || '-')}
            ${_billingCard('Billing Status', company.billing_status || '-')}
            ${_billingCard('Draft Total', _fmtMoneyCents(detail.total_display_cents, currency))}
        </div>

        <div>
            <div class="billing-section-title">${pdf ? '<h2>Plan</h2>' : 'Plan'}</div>
            ${plan ? `<div class="billing-detail-grid">
                ${_billingCard('Plan Name', plan.name)}
                ${_billingCard('Base Price', _fmtMoneyCents(plan.base_price_display_cents, currency))}
                ${_billingCard('Included Devices', _fmtInt(plan.included_devices))}
                ${_billingCard('Included Positions', _fmtInt(plan.included_positions))}
                ${_billingCard('Included API Calls', _fmtInt(plan.included_api_calls))}
                ${_billingCard('Included VoIP Calls', _fmtInt(plan.included_voip_calls))}
                ${_billingCard('Extra Device', _fmtMoneyCents(plan.price_per_device_display_cents, currency))}
                ${_billingCard('Extra 1,000 Positions', _fmtMoneyCents(plan.price_per_1000_positions_display_cents, currency))}
                ${_billingCard('Extra 1,000 API Calls', _fmtMoneyCents(plan.price_per_1000_api_calls_display_cents, currency))}
                ${_billingCard('Extra VoIP Call', _fmtMoneyCents(plan.price_per_voip_call_display_cents, currency))}
            </div>` : '<div class="billing-detail-muted">No billing plan is assigned to this company.</div>'}
        </div>

        <div>
            <div class="billing-section-title">${pdf ? '<h2>Usage</h2>' : 'Usage'}</div>
            <div class="billing-detail-grid">
                ${_billingCard('Active Devices', _fmtInt(usage.active_devices))}
                ${_billingCard('Positions', _fmtInt(usage.positions))}
                ${_billingCard('API Calls', _fmtInt(usage.api_calls))}
                ${_billingCard('VoIP Calls', _fmtInt(usage.voip_calls || 0))}
                ${_billingCard('Usage Events', _fmtInt(Object.keys(usage.events || {}).length))}
            </div>
            ${_billingEventsTable(usage.events || {})}
        </div>

        <div>
            <div class="billing-section-title">${pdf ? '<h2>Draft Billing Lines</h2>' : 'Draft Billing Lines'}</div>
            ${_billingLinesTable(detail.line_items || [], currency)}
        </div>

        <div>
            <div class="billing-section-title">${pdf ? `<h2>${_esc(_billingBreakdownTitle(detail))}</h2>` : _billingBreakdownTitle(detail)}</div>
            ${_billingBreakdownHtml(detail.breakdown || detail.monthly || [], detail.breakdown_grain || 'monthly', currency)}
        </div>`;
}

function _billingCard(label, value) {
    return `<div class="billing-detail-card"><div class="k">${_esc(label)}</div><div class="v">${_esc(value)}</div></div>`;
}

function _billingEventsTable(events) {
    const rows = Object.entries(events);
    if (!rows.length) return '<div class="billing-detail-muted" style="margin-top:0.75rem;">No additional usage events recorded.</div>';
    return `<div style="overflow-x:auto;margin-top:0.75rem;"><table class="devices-table billing-detail-table">
        <thead><tr><th>Metric</th><th>Quantity</th></tr></thead>
        <tbody>${rows.map(([metric, qty]) => `<tr><td>${_esc(metric)}</td><td>${_fmtInt(qty)}</td></tr>`).join('')}</tbody>
    </table></div>`;
}

function _billingLinesTable(lines, currency) {
    if (!lines.length) return '<div class="billing-detail-muted">No draft billing lines for this period.</div>';
    return `<div style="overflow-x:auto;"><table class="devices-table billing-detail-table">
        <thead><tr><th>Description</th><th>Quantity</th><th>Unit</th><th>Billable Units</th><th>Amount</th></tr></thead>
        <tbody>${lines.map(line => `<tr>
            <td>${_esc(line.label || '-')}</td>
            <td>${_fmtInt(line.quantity || 0)}</td>
            <td>${_esc(line.unit || '-')}</td>
            <td>${line.billable_units ? _fmtInt(line.billable_units) : '-'}</td>
            <td>${_fmtMoneyCents(line.amount_display_cents, currency)}</td>
        </tr>`).join('')}</tbody>
    </table></div>`;
}

function _billingBreakdownTitle(detail) {
    return detail.breakdown_grain === 'daily' ? 'Daily Usage' : 'Monthly Breakdown';
}

function _billingBreakdownHtml(items, grain, currency) {
    if (!items.length) return `<div class="billing-detail-muted">No ${grain === 'daily' ? 'daily' : 'monthly'} usage found.</div>`;
    const billingCols = grain === 'daily' ? '' : '<th>Draft Total</th><th>Billing Lines</th>';
    return `<div style="overflow-x:auto;"><table class="devices-table billing-detail-table">
        <thead>
            <tr>
                <th>${grain === 'daily' ? 'Day' : 'Month'}</th>
                <th>Active Devices</th>
                <th>Positions</th>
                <th>API Calls</th>
                ${billingCols}
            </tr>
        </thead>
        <tbody>${items.map(item => `<tr>
            <td><strong>${_esc(item.label || '-')}</strong></td>
            <td>${_fmtInt(item.usage?.active_devices)}</td>
            <td>${_fmtInt(item.usage?.positions)}</td>
            <td>${_fmtInt(item.usage?.api_calls)}</td>
            ${grain === 'daily' ? '' : `<td>${_fmtMoneyCents(item.amount_display_cents, currency)}</td><td>${_billingLineSummary(item.line_items || [], currency)}</td>`}
        </tr>`).join('')}</tbody>
    </table></div>`;
}

function _billingLineSummary(lines, currency) {
    if (!lines.length) return '<span class="billing-detail-muted">No billing lines</span>';
    return lines.map(line => {
        const qty = line.quantity ? ` × ${_fmtInt(line.quantity)}` : '';
        return `<div>${_esc(line.label || '-')}${qty} <span class="billing-detail-muted">(${_fmtMoneyCents(line.amount_display_cents, currency)})</span></div>`;
    }).join('');
}

function _fmtInt(value) {
    return new Intl.NumberFormat().format(Number(value) || 0);
}

// ── Eco Driving Detail Modal ───────────────────────────────────────

let _currentEcoRow = null;
let _currentEcoRowIdx = null;
let _currentEcoTab = 'events';
let _currentEcoFilter = 'all';
let _currentEcoAllEvents = [];
let _currentEcoTrips = [];

function showEcoDriverDetail(idx) {
    const row = (typeof idx === 'object' && idx !== null) ? idx : (_tripRows[idx] || _reportData[idx] || _reportPayload?.rows?.[idx]);
    if (!row) return;

    _currentEcoRow = row;
    _currentEcoRowIdx = typeof idx === 'number' ? idx : null;
    _currentEcoTab = 'events';
    _currentEcoFilter = 'all';

    const modal = document.getElementById('ecoDetailModal');
    const title = document.getElementById('ecoDetailTitle');
    if (!modal) return;

    const driverName = row.driver_name || row.device_name || 'Driver';
    const plate = row.license_plate ? ` (${row.license_plate})` : '';
    const driverObj = Array.isArray(_allDrivers) ? _allDrivers.find(d => (row.driver_id && d.id === row.driver_id) || (row.driver_name && d.name === row.driver_name)) : null;
    const dAvatar = row.driver_avatar_url || driverObj?.avatar_url || '/icons/default-driver.svg';
    title.innerHTML = `<img src="${dAvatar}" style="width:20px;height:20px;border-radius:50%;object-fit:cover;vertical-align:middle;margin-right:6px;" onerror="this.src='/icons/default-driver.svg'"><i class="mdi mdi-shield-car"></i> Safety Scorecard — ${_esc(driverName)}${_esc(plate)}`;

    _renderEcoModalContent();
    modal.classList.add('active');
}

function closeEcoDetail() {
    document.getElementById('ecoDetailModal')?.classList.remove('active');
}

function _switchEcoTab(tab) {
    _currentEcoTab = tab;
    _renderEcoModalContent();
}

function _setEcoEventFilter(filter) {
    _currentEcoFilter = filter;
    _renderEcoModalContent();
}

function _renderEcoModalContent() {
    const body = document.getElementById('ecoDetailBody');
    if (!body || !_currentEcoRow) return;

    const row = _currentEcoRow;
    const dist = Number(row.distance_km || 0);
    const score = Number(row.eco_score || 100);
    const grade = row.grade || (score >= 90 ? 'A' : (score >= 80 ? 'B' : (score >= 70 ? 'C' : (score >= 60 ? 'D' : 'E'))));
    const accels = Number(row.harsh_accel_count || 0);
    const brakes = Number(row.harsh_brake_count || 0);
    const corners = Number(row.harsh_corner_count || 0);
    const speeding = Number(row.speeding_duration_minutes || 0);
    const idling = Number(row.idling_duration_minutes || 0);

    // Sort trips latest-first (descending)
    const rawTrips = row.trips || [];
    const trips = [...rawTrips].sort((a, b) => {
        const tA = a.start_time ? new Date(a.start_time).getTime() : 0;
        const tB = b.start_time ? new Date(b.start_time).getTime() : 0;
        return tB - tA;
    });
    _currentEcoTrips = trips;

    const accelPer100 = dist > 0 ? ((accels / dist) * 100).toFixed(1) : '0.0';
    const brakePer100 = dist > 0 ? ((brakes / dist) * 100).toFixed(1) : '0.0';
    const cornerPer100 = dist > 0 ? ((corners / dist) * 100).toFixed(1) : '0.0';

    // Collect all events and sort latest-first (descending)
    const rawEvents = (row.events && row.events.length) ? row.events : trips.flatMap(t => t.events || []);
    const allEvents = [...rawEvents].sort((a, b) => {
        const tA = a.time ? new Date(a.time).getTime() : 0;
        const tB = b.time ? new Date(b.time).getTime() : 0;
        return tB - tA;
    });
    _currentEcoAllEvents = allEvents;

    const accelEvents = allEvents.filter(e => e.type === 'harsh_accel');
    const brakeEvents = allEvents.filter(e => e.type === 'harsh_brake');
    const cornerEvents = allEvents.filter(e => e.type === 'harsh_corner');
    const speedingEvents = allEvents.filter(e => e.type === 'speeding');
    const fatigueEvents = allEvents.filter(e => e.type === 'fatigue');

    let filteredEvents = allEvents;
    if (_currentEcoFilter === 'accel') filteredEvents = accelEvents;
    else if (_currentEcoFilter === 'brake') filteredEvents = brakeEvents;
    else if (_currentEcoFilter === 'corner') filteredEvents = cornerEvents;
    else if (_currentEcoFilter === 'speeding') filteredEvents = speedingEvents;
    else if (_currentEcoFilter === 'fatigue') filteredEvents = fatigueEvents;

    // Coaching advice
    let coachingAdvice = 'Driver demonstrates balanced, safe driving habits across all monitored criteria.';
    let coachIcon = 'mdi-check-decagram';
    let coachColor = '#22c55e';
    const severeSpeedingMins = Number(row.speeding_severe_minutes || 0);
    const hasFatigue = row.fatigue_risk === 'high' || fatigueEvents.length > 0;

    if (hasFatigue) {
        coachColor = '#ef4444';
        coachIcon = 'mdi-sleep';
        coachingAdvice = '<b>Fatigue Risk Alert:</b> Driver exceeded 4.5 hours of continuous driving without required rest pauses. Enforce mandatory 45-minute breaks to maintain safety and compliance.';
    } else if (severeSpeedingMins > 2) {
        coachColor = '#ef4444';
        coachIcon = 'mdi-speedometer-slow';
        coachingAdvice = `<b>Severe Speeding Detected:</b> Driver accumulated ${severeSpeedingMins.toFixed(0)} min of severe speeding (>20 km/h over limit). Immediate speed awareness coaching advised.`;
    } else if (score < 85) {
        coachColor = '#f97316';
        coachIcon = 'mdi-lightbulb-on';
        if (brakes >= accels && brakes >= corners && brakes > 0) {
            coachingAdvice = '<b>High Harsh Braking Rate:</b> Advise the driver to increase following distance and anticipate upcoming traffic stops earlier.';
        } else if (accels >= brakes && accels >= corners && accels > 0) {
            coachingAdvice = '<b>Frequent Rapid Acceleration:</b> Encourage smoother throttle application when starting from stops to reduce fuel consumption and wear.';
        } else if (corners > 0 && corners >= accels) {
            coachingAdvice = '<b>Sharp Cornering Detected:</b> Recommend reducing speed prior to turns and roundabouts to minimize rollover risk and tire strain.';
        } else if (speeding > 10) {
            coachingAdvice = '<b>Sustained Speeding:</b> Ensure the driver observes posted road speed limits to prevent safety violations and citations.';
        } else if (idling > 15) {
            coachingAdvice = '<b>Excessive Idling:</b> Remind driver to shut off engine during stationary waits exceeding 2-3 minutes to conserve fuel.';
        }
    }

    // Events Tab Content
    const eventsTabHtml = `
        <div class="eco-tab-pane" style="margin-top:0.5rem;width:100%;max-width:100%;min-width:0;box-sizing:border-box;">
            <div style="display:flex;align-items:center;gap:0.35rem;flex-wrap:wrap;margin-bottom:0.5rem;width:100%;max-width:100%;min-width:0;box-sizing:border-box;">
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'all' ? 'active' : ''}" onclick="_setEcoEventFilter('all')">
                    <i class="mdi mdi-format-list-bulleted"></i> All (${allEvents.length})
                </button>
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'accel' ? 'active' : ''}" onclick="_setEcoEventFilter('accel')">
                    <i class="mdi mdi-lightning-bolt" style="color:#f97316;"></i> Acceleration (${accelEvents.length})
                </button>
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'brake' ? 'active' : ''}" onclick="_setEcoEventFilter('brake')">
                    <i class="mdi mdi-alert-octagon" style="color:#ef4444;"></i> Braking (${brakeEvents.length})
                </button>
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'corner' ? 'active' : ''}" onclick="_setEcoEventFilter('corner')">
                    <i class="mdi mdi-arrow-u-down-right" style="color:#eab308;"></i> Cornering (${cornerEvents.length})
                </button>
                <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'speeding' ? 'active' : ''}" onclick="_setEcoEventFilter('speeding')">
                    <i class="mdi mdi-speedometer"></i> Speeding (${speedingEvents.length})
                </button>
                ${fatigueEvents.length ? `
                    <button type="button" class="eco-filter-chip ${_currentEcoFilter === 'fatigue' ? 'active' : ''}" onclick="_setEcoEventFilter('fatigue')">
                        <i class="mdi mdi-sleep" style="color:#a855f7;"></i> Fatigue (${fatigueEvents.length})
                    </button>
                ` : ''}
            </div>

            ${filteredEvents.length ? `
                <div class="eco-table-wrap">
                    <table class="devices-table eco-scorecard-table">
                        <thead>
                            <tr>
                                <th>Timestamp</th>
                                <th>Event Type</th>
                                <th>Speed</th>
                                <th>Intensity / Metric</th>
                                <th>Vehicle</th>
                                <th>Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${filteredEvents.map((ev) => {
                                const globalIdx = allEvents.indexOf(ev);
                                let badgeHtml = '';
                                let metricHtml = '—';
                                if (ev.type === 'harsh_accel') {
                                    const aVal = Number(ev.acceleration_ms2 || 0);
                                    let sev = ev.severity || (aVal > 4.2 ? 'severe' : (aVal > 3.4 ? 'moderate' : 'minor'));
                                    const sevColor = sev === 'severe' ? '#ef4444' : (sev === 'moderate' ? '#f97316' : '#eab308');
                                    const sevTitle = sev === 'severe' ? 'Severe Accel' : (sev === 'moderate' ? 'Harsh Accel' : 'Moderate Accel');
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-lightning-bolt"></i> ${sevTitle}</span>`;
                                    metricHtml = aVal ? `<span style="font-family:var(--font-mono);font-weight:600;color:${sevColor};">+${aVal.toFixed(2)} m/s²</span>` : '—';
                                } else if (ev.type === 'harsh_brake') {
                                    const bVal = Number(ev.acceleration_ms2 || 0);
                                    let sev = ev.severity || (bVal < -4.6 ? 'severe' : (bVal < -3.8 ? 'moderate' : 'minor'));
                                    const sevColor = sev === 'severe' ? '#ef4444' : (sev === 'moderate' ? '#f97316' : '#eab308');
                                    const sevTitle = sev === 'severe' ? 'Severe Brake' : (sev === 'moderate' ? 'Harsh Brake' : 'Hard Brake');
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-alert-octagon"></i> ${sevTitle}</span>`;
                                    metricHtml = bVal ? `<span style="font-family:var(--font-mono);font-weight:600;color:${sevColor};">${bVal.toFixed(2)} m/s²</span>` : '—';
                                } else if (ev.type === 'harsh_corner') {
                                    const cVal = Number(ev.turn_rate_deg_s || 0);
                                    let sev = ev.severity || (cVal >= 50.0 ? 'severe' : (cVal >= 40.0 ? 'moderate' : 'minor'));
                                    const sevColor = sev === 'severe' ? '#ef4444' : (sev === 'moderate' ? '#f97316' : '#eab308');
                                    const sevTitle = sev === 'severe' ? 'Aggressive Turn' : (sev === 'moderate' ? 'Sharp Turn' : 'Moderate Turn');
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-arrow-u-down-right"></i> ${sevTitle}</span>`;
                                    metricHtml = cVal ? `<span style="font-family:var(--font-mono);font-weight:600;color:${sevColor};">${cVal.toFixed(1)} °/s</span>` : '—';
                                } else if (ev.type === 'speeding') {
                                    const overspeed = (ev.overspeed_kmh != null) ? Number(ev.overspeed_kmh) : ((ev.speed != null && ev.speed_limit != null) ? (Number(ev.speed) - Number(ev.speed_limit)) : 0);
                                    let sev = ev.severity;
                                    if (!sev) {
                                        if (overspeed > 20 || (ev.speed_limit && ev.speed_limit <= 60 && overspeed > 15)) {
                                            sev = 'severe';
                                        } else if (overspeed > 10) {
                                            sev = 'moderate';
                                        } else {
                                            sev = 'minor';
                                        }
                                    }
                                    const isSevere = sev === 'severe';
                                    const isMod = sev === 'moderate';
                                    const sevColor = isSevere ? '#ef4444' : (isMod ? '#f97316' : '#eab308');
                                    const sevTitle = isSevere ? 'Severe Speeding' : (isMod ? 'Speeding' : 'Minor Speeding');
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-speedometer"></i> ${sevTitle}</span>`;
                                    const limitTxt = ev.speed_limit ? ` <span style="font-size:0.75rem;color:var(--text-muted);font-weight:normal;">(limit ${Math.round(ev.speed_limit)})</span>` : '';
                                    const diffTxt = (overspeed > 0) ? `+${Math.round(overspeed)} km/h` : `${ev.speed ? Math.round(ev.speed) : '—'} km/h`;
                                    metricHtml = `<span style="font-family:var(--font-mono);color:${sevColor};font-weight:600;">${diffTxt}</span>${limitTxt}`;
                                } else if (ev.type === 'fatigue') {
                                    const isSevere = ev.severity === 'severe';
                                    const fatColor = isSevere ? '#ef4444' : '#a855f7';
                                    badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${fatColor};font-weight:600;"><i class="mdi mdi-sleep"></i> ${isSevere ? 'Fatigue Risk' : 'Fatigue Warning'}</span>`;
                                    metricHtml = `<span style="font-family:var(--font-mono);color:${fatColor};font-weight:600;">${ev.duration_minutes ? _fmtDuration(ev.duration_minutes) : '>4.5h'} continuous</span>`;
                                } else {
                                    badgeHtml = `<span style="color:var(--text-muted);">${_esc(ev.label || ev.type || 'Event')}</span>`;
                                }

                                const spd = ev.speed != null ? `${Number(ev.speed).toFixed(0)} km/h` : '—';
                                const veh = ev.device_name || row.device_name || '—';
                                const plate = ev.license_plate || row.license_plate ? ` (${_esc(ev.license_plate || row.license_plate)})` : '';

                                return `
                                    <tr>
                                        <td style="white-space:nowrap;font-family:var(--font-mono);font-size:0.75rem;line-height:1.3;">${_fmtDatetimeSplit(ev.time)}</td>
                                        <td style="white-space:nowrap;">${badgeHtml}</td>
                                        <td style="font-family:var(--font-mono);">${spd}</td>
                                        <td>${metricHtml}</td>
                                        <td style="white-space:nowrap;">${_esc(veh)}${plate}</td>
                                        <td>
                                            <button class="btn btn-sm btn-secondary" style="padding:0.2rem 0.5rem;font-size:0.75rem;" onclick="_showEcoEventOnMap(${globalIdx})">
                                                <i class="mdi mdi-map-marker"></i> Map
                                            </button>
                                        </td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                </div>
            ` : '<div style="color:var(--text-muted);font-size:0.85rem;text-align:center;padding:2rem;"><i class="mdi mdi-check-circle-outline" style="font-size:1.6rem;display:block;margin-bottom:0.3rem;color:#22c55e;"></i>No driving events recorded in this category.</div>'}
        </div>
    `;

    // Trips Tab Content
    const tripsTabHtml = `
        <div class="eco-tab-pane" style="margin-top:0.5rem;width:100%;max-width:100%;min-width:0;box-sizing:border-box;">
            ${trips.length ? `
                <div class="eco-table-wrap">
                    <table class="devices-table eco-scorecard-table">
                        <thead>
                            <tr>
                                <th>Start Date</th>
                                <th>From / To</th>
                                <th>Distance</th>
                                <th>Duration</th>
                                <th>Safety Score</th>
                                <th>Events</th>
                                <th>Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${trips.map((t, tIdx) => {
                                const tripEvents = t.events || [];
                                const tripSpeedingEvs = tripEvents.filter(e => e.type === 'speeding');
                                const tripSpeedingMins = Number(t.speeding_duration_minutes || (tripSpeedingEvs.length * 0.3));
                                const hasSevereSpeeding = t.speeding_severe_minutes > 0 || tripSpeedingEvs.some(e => e.severity === 'severe');
                                const hasModSpeeding = t.speeding_moderate_minutes > 0 || tripSpeedingEvs.some(e => e.severity === 'moderate');
                                const spdBadgeColor = hasSevereSpeeding ? '#ef4444' : (hasModSpeeding ? '#f97316' : '#eab308');
                                const tripFatigueEvs = tripEvents.filter(e => e.type === 'fatigue');
                                const isTripFatigue = t.fatigue_risk === 'high' || tripFatigueEvs.length > 0;

                                return `
                                <tr>
                                    <td style="white-space:nowrap;font-family:var(--font-mono);font-size:0.75rem;line-height:1.3;">${_fmtDatetimeSplit(t.start_time)}</td>
                                    <td style="max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${_esc((t.start_address || '—') + ' → ' + (t.end_address || '—'))}">
                                        ${_esc(t.start_address || '—')} → ${_esc(t.end_address || '—')}
                                    </td>
                                    <td style="font-family:var(--font-mono);">${Number(t.distance_km || 0).toFixed(1)} km</td>
                                    <td>${_fmtDuration(t.duration_minutes || 0)}</td>
                                    <td>${_formatValue(t.eco_score, { type: 'eco_score' })}</td>
                                    <td style="white-space:nowrap;">
                                        ${t.harsh_accel_count ? `<span title="${t.harsh_accel_count} Harsh Accel" style="color:#f97316;font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-lightning-bolt"></i>${t.harsh_accel_count}</span>` : ''}
                                        ${t.harsh_brake_count ? `<span title="${t.harsh_brake_count} Harsh Brake" style="color:#ef4444;font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-alert-octagon"></i>${t.harsh_brake_count}</span>` : ''}
                                        ${t.harsh_corner_count ? `<span title="${t.harsh_corner_count} Sharp Turn" style="color:#eab308;font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-arrow-u-down-right"></i>${t.harsh_corner_count}</span>` : ''}
                                        ${(tripSpeedingMins > 0 || tripSpeedingEvs.length > 0) ? `<span title="Speeding: ${tripSpeedingMins > 0 ? tripSpeedingMins.toFixed(1) + ' min' : tripSpeedingEvs.length + ' events'}" style="color:${spdBadgeColor};font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-speedometer"></i>${tripSpeedingEvs.length ? tripSpeedingEvs.length : Math.round(tripSpeedingMins) + 'm'}</span>` : ''}
                                        ${isTripFatigue ? `<span title="Fatigue Alert: >4.5h Drive" style="color:#a855f7;font-weight:600;margin-right:0.35rem;"><i class="mdi mdi-sleep"></i></span>` : ''}
                                        ${!t.harsh_accel_count && !t.harsh_brake_count && !t.harsh_corner_count && !tripSpeedingMins && !tripSpeedingEvs.length && !isTripFatigue ? '<span style="color:var(--text-muted);">Smooth</span>' : ''}
                                    </td>
                                    <td>
                                        <button class="btn btn-sm btn-secondary" style="padding:0.2rem 0.5rem;font-size:0.75rem;" onclick="showEcoTripMap(${tIdx})">
                                            <i class="mdi mdi-map"></i> Map
                                        </button>
                                    </td>
                                </tr>
                            `;}).join('')}
                        </tbody>
                    </table>
                </div>
            ` : '<div style="color:var(--text-muted);font-size:0.85rem;text-align:center;padding:2rem;">No individual trips recorded in this period.</div>'}
        </div>
    `;

    body.innerHTML = `
        <div class="eco-detail-grid">
            <div class="eco-detail-card" style="border-left:4px solid ${score >= 85 ? '#22c55e' : (score >= 70 ? '#eab308' : '#ef4444')};">
                <div class="k">Safety Score</div>
                <div class="v">${score.toFixed(0)}%</div>
                <div class="sub">Grade ${grade}</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Distance</div>
                <div class="v">${dist.toFixed(1)} km</div>
                <div class="sub">${row.trip_count || 0} trips</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Drive Time</div>
                <div class="v">${_fmtDuration(row.duration_minutes || 0)}</div>
                <div class="sub">${idling.toFixed(0)}m idle</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Harsh Accel</div>
                <div class="v" style="color:#f97316;"><i class="mdi mdi-lightning-bolt"></i> ${accels}</div>
                <div class="sub">${accelPer100} / 100km</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Harsh Brake</div>
                <div class="v" style="color:#ef4444;"><i class="mdi mdi-alert-octagon"></i> ${brakes}</div>
                <div class="sub">${brakePer100} / 100km</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Sharp Turn</div>
                <div class="v" style="color:#eab308;"><i class="mdi mdi-arrow-u-down-right"></i> ${corners}</div>
                <div class="sub">${cornerPer100} / 100km</div>
            </div>
        </div>

        <div class="eco-coach-box">
            <i class="mdi ${coachIcon}" style="font-size:1.3rem;color:${coachColor};flex-shrink:0;"></i>
            <div>${coachingAdvice}</div>
        </div>

        <div class="eco-sub-tabs">
            <button type="button" class="eco-sub-tab ${_currentEcoTab === 'events' ? 'active' : ''}" onclick="_switchEcoTab('events')">
                <i class="mdi mdi-lightning-bolt tab-icon" style="color:#f97316;"></i>
                <span class="tab-text">
                    <strong>Driving Events</strong>
                    <small>${allEvents.length} recorded</small>
                </span>
            </button>
            <button type="button" class="eco-sub-tab ${_currentEcoTab === 'trips' ? 'active' : ''}" onclick="_switchEcoTab('trips')">
                <i class="mdi mdi-routes tab-icon" style="color:#3b82f6;"></i>
                <span class="tab-text">
                    <strong>Trips Breakdown</strong>
                    <small>${trips.length} trips</small>
                </span>
            </button>
        </div>

        ${_currentEcoTab === 'events' ? eventsTabHtml : tripsTabHtml}
    `;
}

function _showEcoEventOnMap(evIdx) {
    const row = _currentEcoRow;
    if (!row) return;
    const ev = _currentEcoAllEvents?.[evIdx] || (row.events || [])[evIdx];
    if (!ev) return;

    let trip = null;
    if (ev.trip_id && row.trips) {
        trip = row.trips.find(t => t.id === ev.trip_id);
    }
    if (!trip && row.trips && row.trips.length) {
        const evT = new Date(ev.time).getTime();
        trip = row.trips.find(t => {
            const st = new Date(t.start_time).getTime();
            const et = t.end_time ? new Date(t.end_time).getTime() : st + (t.duration_minutes || 0) * 60000;
            return evT >= st - 60000 && evT <= et + 60000;
        }) || row.trips[0];
    }

    if (trip) {
        showTripMap(trip, { targetLat: ev.latitude, targetLng: ev.longitude, eventLabel: ev.label || ev.type });
    } else {
        showTripMap({
            device_id: row.device_id || ev.device_id,
            device_name: row.device_name || ev.device_name || 'Vehicle',
            start_time: ev.time,
            end_time: ev.time,
            start_address: `${ev.latitude.toFixed(5)}, ${ev.longitude.toFixed(5)}`,
            end_address: `${ev.latitude.toFixed(5)}, ${ev.longitude.toFixed(5)}`,
        }, { targetLat: ev.latitude, targetLng: ev.longitude, eventLabel: ev.label || ev.type });
    }
}

function showEcoTripMap(rowIdx, tripIdx) {
    let trip = null;
    if (tripIdx === undefined && typeof rowIdx === 'number') {
        trip = _currentEcoTrips?.[rowIdx] || _currentEcoRow?.trips?.[rowIdx];
    } else {
        const row = (typeof rowIdx === 'object' && rowIdx !== null) ? rowIdx : (_tripRows[rowIdx] || _reportData[rowIdx] || _reportPayload?.rows?.[rowIdx]);
        trip = row?.trips?.[tripIdx];
    }
    if (!trip) return;
    showTripMap(trip);
}

// ── Trip Map Modal ────────────────────────────────────────────────

const _TRIP_TILES = {
    openstreetmap_dark: { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19, filter: 'invert(100%) hue-rotate(180deg)' },
    openstreetmap:      { url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', maxZoom: 19 },
    stadia_dark:        { url: 'https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}{r}.png', maxZoom: 20 },
    google_streets:     { url: 'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', maxZoom: 21 },
    google_satellite:   { url: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}', maxZoom: 21 },
    google_hybrid:      { url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', maxZoom: 21 },
};

let _tripMapInst   = null; // Leaflet map instance
let _tripMapLayers = [];   // layers added for the current trip
let _currentTripEvents = [];

function toggleTripAddress(type) {
    const el = document.getElementById(type === 'start' ? 'tripMetaStart' : 'tripMetaEnd');
    if (el) el.classList.toggle('expanded');
}

function _focusTripEvent(idxOrLat, lng, label) {
    let lat, lon, lbl;
    if (typeof idxOrLat === 'number' && lng === undefined) {
        const ev = _currentTripEvents[idxOrLat];
        if (!ev) return;
        lat = ev.lat;
        lon = ev.lng;
        lbl = ev.label;
    } else {
        lat = idxOrLat;
        lon = lng;
        lbl = label;
    }
    if (!_tripMapInst || isNaN(lat) || isNaN(lon)) return;
    _tripMapInst.flyTo([lat, lon], 17, { animate: true, duration: 0.8 });
    L.popup({ offset: [0, -10] })
        .setLatLng([lat, lon])
        .setContent(`<b>${_esc(lbl || 'Driving Event')}</b><br><span style="font-size:0.75rem;color:var(--text-muted);">${lat.toFixed(5)}, ${lon.toFixed(5)}</span>`)
        .openOn(_tripMapInst);
}

async function showTripMap(idx, focusOptions = null) {
    const r = (typeof idx === 'object' && idx !== null) ? idx : _tripRows[idx];
    if (!r) return;

    const modal   = document.getElementById('tripMapModal');
    const spinner = document.getElementById('tripMapSpinner');
    const title   = document.getElementById('tripMapTitle');
    const meta    = document.getElementById('tripMapMeta');
    const eventsBar = document.getElementById('tripMapEventsBar');

    const device   = _allDevices.find(d => d.id === r.device_id);
    const emoji    = (VEHICLE_ICONS[device?.vehicle_type] || VEHICLE_ICONS['other']).emoji;
    const duration = r.duration_minutes ? _fmtDuration(r.duration_minutes) : null;
    title.textContent = `${emoji} ${r.device_name || 'Trip'} — ${_fmtDatetime(r.start_time)}${duration ? `  ·  ${duration}` : ''}`;

    const startAddr = r.start_address || '—';
    const endAddr = r.end_address || '—';
    const isStartCoords = /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(startAddr.trim());
    const isEndCoords = /^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(endAddr.trim());

    const ecoHtml = r.eco_score != null ? `
        <div style="margin-top:0.6rem;display:flex;align-items:center;gap:0.6rem;flex-wrap:wrap;font-size:0.8rem;">
            ${_formatValue(r.eco_score, { type: 'eco_score' })}
            ${r.harsh_accel_count ? `<span style="color:#f97316;font-size:0.75rem;font-weight:600;"><i class="mdi mdi-lightning-bolt"></i> ${r.harsh_accel_count} Accel</span>` : ''}
            ${r.harsh_brake_count ? `<span style="color:#ef4444;font-size:0.75rem;font-weight:600;"><i class="mdi mdi-alert-octagon"></i> ${r.harsh_brake_count} Brake</span>` : ''}
            ${r.harsh_corner_count ? `<span style="color:#eab308;font-size:0.75rem;font-weight:600;"><i class="mdi mdi-arrow-u-down-right"></i> ${r.harsh_corner_count} Turn</span>` : ''}
        </div>
    ` : '';

    meta.innerHTML = `
        <div class="trip-meta-route">
            <div class="trip-meta-loc trip-meta-start" id="tripMetaStart" onclick="toggleTripAddress('start')" title="Click to expand/collapse full address">
                <span class="trip-meta-tag from" title="Departure point"><i class="mdi ${isStartCoords ? 'mdi-crosshairs-gps' : 'mdi-map-marker-outline'}"></i></span>
                <span class="trip-meta-address${isStartCoords ? ' trip-meta-coords' : ''}">${_esc(startAddr)}</span>
            </div>
            <div class="trip-meta-divider">
                <i class="mdi mdi-arrow-right"></i>
            </div>
            <div class="trip-meta-loc trip-meta-end" id="tripMetaEnd" onclick="toggleTripAddress('end')" title="Click to expand/collapse full address">
                <span class="trip-meta-tag to" title="Destination"><i class="mdi ${isEndCoords ? 'mdi-crosshairs-gps' : 'mdi-flag-checkered'}"></i></span>
                <span class="trip-meta-address${isEndCoords ? ' trip-meta-coords' : ''}">${_esc(endAddr)}</span>
            </div>
        </div>
        ${ecoHtml}
    `;

    _currentTripEvents = [];
    if (eventsBar) {
        eventsBar.style.display = 'none';
        eventsBar.innerHTML = '';
    }

    // Show modal with spinner overlay; map container stays visible so Leaflet can measure it
    spinner.style.display = 'flex';
    modal.classList.add('active');

    // Wait one frame so the browser has painted the modal before Leaflet reads dimensions
    await new Promise(r => requestAnimationFrame(r));

    // Init map once (container is now visible and properly sized)
    if (!_tripMapInst) {
        const tileKey   = localStorage.getItem('mapTileLayer') || 'openstreetmap_dark';
        const tile      = _TRIP_TILES[tileKey] || _TRIP_TILES['openstreetmap_dark'];
        _tripMapInst    = L.map('tripMapContainer', { zoomControl: true, wheelPxPerZoomLevel: 120, preferCanvas: true });
        const tileLayer = L.tileLayer(tile.url, { maxZoom: tile.maxZoom, attribution: '© OpenStreetMap contributors', crossOrigin: true });
        tileLayer.addTo(_tripMapInst);
        if (tile.filter) {
            const pane = _tripMapInst.getPanes().tilePane;
            if (pane) pane.style.filter = tile.filter;
        }
    }

    // Clear previous trip layers
    _tripMapLayers.forEach(l => _tripMapInst.removeLayer(l));
    _tripMapLayers = [];

    try {
        const res = await apiFetch(`${API_BASE}/positions/history`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                device_id:  r.device_id,
                start_time: r.start_time,
                end_time:   r.end_time || r.start_time,
                max_points: 5000,
            }),
        });
        if (!res.ok) throw new Error('Failed to load positions');
        const data     = await res.json();
        const features = data.features || [];

        spinner.style.display = 'none';
        _tripMapInst.invalidateSize();

        if (!features.length) {
            spinner.style.display = 'flex';
            spinner.innerHTML = '<span style="color:var(--text-muted);">No position data for this trip.</span>';
            return;
        }

        const coords = features.map(f => [f.geometry.coordinates[1], f.geometry.coordinates[0]]);

        const line = L.polyline.antPath(coords, {
            color:      '#3b82f6',
            weight:     4,
            opacity:    0.85,
            delay:      2000,
            dashArray:  [5, 80],
            pulseColor: '#ffffff',
        });
        line.addTo(_tripMapInst);
        _tripMapLayers.push(line);

        // Plot harsh driving events along the route
        const detectedEvents = [];
        let lastEventEpoch = 0;
        for (let i = 1; i < features.length; i++) {
            const curr = features[i];
            const prev = features[i - 1];
            const pCoord = [curr.geometry.coordinates[1], curr.geometry.coordinates[0]];
            const tCurr = new Date(curr.properties?.device_time || curr.properties?.timestamp || 0).getTime();
            const tPrev = new Date(prev.properties?.device_time || prev.properties?.timestamp || 0).getTime();
            const dt = (tCurr - tPrev) / 1000.0;
            const spd1 = Number(prev.properties?.speed || 0);
            const spd2 = Number(curr.properties?.speed || 0);
            const sensors = curr.properties?.sensors || {};

            const gdType = sensors.green_driving_type || sensors.green_driving || sensors.io253;
            let isAccel = gdType === 1 || gdType === '1' || Boolean(sensors.harsh_accel || sensors.harsh_acceleration || sensors.rapid_accel);
            let isBrake = gdType === 2 || gdType === '2' || Boolean(sensors.harsh_brake || sensors.harsh_braking || sensors.sudden_brake);
            let isTurn = gdType === 3 || gdType === '3' || Boolean(sensors.harsh_corner || sensors.harsh_cornering || sensors.sharp_turn);

            if (dt >= 0.5 && dt <= 15.0) {
                const a = ((spd2 - spd1) / 3.6) / dt;
                if (!isAccel && a >= 2.8) isAccel = true;
                if (!isBrake && a <= -3.2) isBrake = true;
            }

            if (tCurr - lastEventEpoch > 4000) {
                if (isBrake) {
                    lastEventEpoch = tCurr;
                    const evObj = {
                        lat: pCoord[0],
                        lng: pCoord[1],
                        speed: spd2.toFixed(0),
                        time: curr.properties?.device_time || curr.properties?.timestamp,
                        type: 'brake',
                        label: `🛑 Harsh Brake (${spd2.toFixed(0)} km/h)`,
                        color: '#ef4444',
                        icon: '🛑',
                    };
                    detectedEvents.push(evObj);
                    const dot = L.circleMarker(pCoord, {
                        radius: 6,
                        color: '#ef4444',
                        fillColor: '#ef4444',
                        fillOpacity: 0.95,
                        weight: 2
                    }).bindTooltip(evObj.label, { direction: 'top' });
                    dot.addTo(_tripMapInst);
                    _tripMapLayers.push(dot);
                } else if (isAccel) {
                    lastEventEpoch = tCurr;
                    const evObj = {
                        lat: pCoord[0],
                        lng: pCoord[1],
                        speed: spd2.toFixed(0),
                        time: curr.properties?.device_time || curr.properties?.timestamp,
                        type: 'accel',
                        label: `⚡ Harsh Accel (${spd2.toFixed(0)} km/h)`,
                        color: '#f97316',
                        icon: '⚡',
                    };
                    detectedEvents.push(evObj);
                    const dot = L.circleMarker(pCoord, {
                        radius: 6,
                        color: '#f97316',
                        fillColor: '#f97316',
                        fillOpacity: 0.95,
                        weight: 2
                    }).bindTooltip(evObj.label, { direction: 'top' });
                    dot.addTo(_tripMapInst);
                    _tripMapLayers.push(dot);
                } else if (isTurn) {
                    lastEventEpoch = tCurr;
                    const evObj = {
                        lat: pCoord[0],
                        lng: pCoord[1],
                        speed: spd2.toFixed(0),
                        time: curr.properties?.device_time || curr.properties?.timestamp,
                        type: 'turn',
                        label: `↩ Sharp Turn (${spd2.toFixed(0)} km/h)`,
                        color: '#eab308',
                        icon: '↩',
                    };
                    detectedEvents.push(evObj);
                    const dot = L.circleMarker(pCoord, {
                        radius: 6,
                        color: '#eab308',
                        fillColor: '#eab308',
                        fillOpacity: 0.95,
                        weight: 2
                    }).bindTooltip(evObj.label, { direction: 'top' });
                    dot.addTo(_tripMapInst);
                    _tripMapLayers.push(dot);
                }
            }
        }

        _currentTripEvents = detectedEvents;

        // Render detected harsh events bar if any
        if (eventsBar && detectedEvents.length > 0) {
            eventsBar.style.display = 'flex';
            eventsBar.style.alignItems = 'center';
            eventsBar.style.gap = '0.5rem';
            eventsBar.innerHTML = `
                <div style="font-size:0.75rem;font-weight:600;color:var(--text-muted);display:flex;align-items:center;gap:0.35rem;white-space:nowrap;margin-right:0.25rem;">
                    <i class="mdi mdi-alert-circle-outline"></i> Events (${detectedEvents.length}):
                </div>
                ${detectedEvents.map((ev, i) => `
                    <button type="button" class="eco-filter-chip" style="display:inline-flex;align-items:center;gap:0.35rem;white-space:nowrap;" onclick="_focusTripEvent(${i})">
                        <span>${ev.icon}</span>
                        <span>${_esc(ev.label)}</span>
                    </button>
                `).join('')}
            `;
        }

        const startDot = L.circleMarker(coords[0], { radius: 7, color: '#22c55e', fillColor: '#22c55e', fillOpacity: 1, weight: 2 })
            .bindTooltip('Start', { permanent: false });
        startDot.addTo(_tripMapInst);
        _tripMapLayers.push(startDot);

        const endDot = L.circleMarker(coords[coords.length - 1], { radius: 7, color: '#ef4444', fillColor: '#ef4444', fillOpacity: 1, weight: 2 })
            .bindTooltip('End', { permanent: false });
        endDot.addTo(_tripMapInst);
        _tripMapLayers.push(endDot);

        if (focusOptions?.targetLat && focusOptions?.targetLng && !isNaN(focusOptions.targetLat) && !isNaN(focusOptions.targetLng)) {
            _tripMapInst.setView([focusOptions.targetLat, focusOptions.targetLng], 17);
            L.popup({ offset: [0, -10] })
                .setLatLng([focusOptions.targetLat, focusOptions.targetLng])
                .setContent(`<b>${_esc(focusOptions.eventLabel || 'Driving Event')}</b><br><span style="font-size:0.75rem;color:var(--text-muted);">${focusOptions.targetLat.toFixed(5)}, ${focusOptions.targetLng.toFixed(5)}</span>`)
                .openOn(_tripMapInst);
        } else {
            _tripMapInst.fitBounds(L.featureGroup(_tripMapLayers).getBounds(), { padding: [24, 24] });
        }
    } catch (e) {
        spinner.innerHTML = '<span style="color:var(--text-muted);">Failed to load trip data.</span>';
        spinner.style.display = 'flex';
        console.error(e);
    }
}

function closeTripMap() {
    document.getElementById('tripMapModal').classList.remove('active');
}

// ── Helpers ───────────────────────────────────────────────────────

function _fmtDate(d) { return d.toISOString().split('T')[0]; }

function _parseUtcDate(val) {
    if (!val) return null;
    if (val instanceof Date) return val;
    let s = String(val).trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const parts = s.split('-').map(Number);
        return new Date(parts[0], parts[1] - 1, parts[2]);
    }
    s = s.replace(' ', 'T');
    if (!s.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(s)) {
        s += 'Z';
    }
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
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

function _esc(s) {
    return RoutarioUI.escapeHtml(s);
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

async function viewRun(schedId, runId, scheduleName, reportType, runAt) {
    try {
        const res = await apiFetch(`${API_BASE}/report-schedules/${schedId}/runs/${runId}`);
        if (!res.ok) { showAlert('Failed to load run data.', 'error'); return; }
        const run = await res.json();
        if (!run.data) { showAlert('No data stored for this run.', 'warning'); return; }

        _viewingRunData = { schedId, runId, scheduleName, reportType, runAt, data: run.data };

        // Show view banner, hide live controls
        document.getElementById('runViewBanner').style.display = 'flex';
        document.getElementById('liveControls').style.display  = 'none';
        document.getElementById('exportMenuWrap').style.display  = 'none';
        document.getElementById('runViewLabel').textContent =
            `Viewing: ${_esc(scheduleName)}  ·  ${_fmtDatetime(runAt)}`;

        switchTab('reports');
        _renderRunData(reportType, run.data);
    } catch (e) { console.error(e); showAlert('Error loading run.', 'error'); }
}

function exitRunView() {
    _viewingRunData = null;
    document.getElementById('runViewBanner').style.display = 'none';
    document.getElementById('liveControls').style.display  = '';
    document.getElementById('reportTable').style.display   = 'none';
    const pagEl = document.getElementById('reportPagination');
    if (pagEl) pagEl.style.display = 'none';
    document.getElementById('summaryBar').style.display    = 'none';
    document.getElementById('noData').style.display        = 'none';
    document.getElementById('exportMenuWrap').style.display  = 'none';
    closeExportMenus();
    _reportData = [];
    _reportPage = 1;
    switchTab('schedules');
}

function _renderRunData(reportType, data) {
    _reportPayload = data || { rows: [], columns: [] };
    _reportData = data.rows || [];
    _sortCol    = _reportPayload.default_sort?.key || null;
    _sortDir    = _reportPayload.default_sort?.dir || 1;
    _reportPage = 1;
    _renderReport();
}

function exportCsvFromRun() {
    if (!_viewingRunData) return;
    exportCsv();
}

function exportPdfFromRun() {
    if (!_viewingRunData) return;
    exportPdf();
}

// ══════════════════════════════════════════════════════════════════════════════
// Schedules list
// ══════════════════════════════════════════════════════════════════════════════

const _RANGE_LABELS = { last_day: 'Last day', last_7_days: 'Last 7 days', last_14_days: 'Last 14 days', last_30_days: 'Last 30 days', last_calendar_month: 'Last calendar month', last_quarter: 'Last quarter', last_year: 'Last year' };
const _DOW          = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function _reportLabel(type) {
    const lbl = _reportDefMap[type]?.label || type;
    const icon = _reportIcon(type);
    return String(lbl).startsWith(icon) ? lbl : `${icon} ${lbl}`;
}

function _freqLabel(s) {
    if ((s.trigger_type || 'time') !== 'time') {
        const triggerKey = s.trigger_options?.alert_key;
        const def = triggerKey ? _scheduleTriggerMap[triggerKey] : _scheduleTriggerDefs.find(d => d.alert_type === s.trigger_type);
        return def ? `${def.icon || ''} ${def.label}`.trim() : s.trigger_type;
    }
    if (s.frequency === 'daily')   return `Daily at ${s.run_time}`;
    if (s.frequency === 'weekly')  return `Weekly (${_DOW[s.day_of_week]}) at ${s.run_time}`;
    if (s.frequency === 'monthly') return `Monthly (day ${s.day_of_month}) at ${s.run_time}`;
    return s.frequency;
}

let _schedules          = [];
let _expandedScheduleId = null;
let _schedSortCol       = 'name';
let _schedSortDir       = 1;

async function _loadSchedules() {
    try {
        const res = await apiFetch(`${API_BASE}/report-schedules`);
        if (!res.ok) return;
        _schedules = await res.json();
        _renderScheduleList();
    } catch (e) { console.error(e); }
}

function filterSchedules() {
    const q = (document.getElementById('schedSearch')?.value || '').toLowerCase().trim();
    const filtered = q
        ? _schedules.filter(s =>
            s.name.toLowerCase().includes(q) ||
            _reportLabel(s.report_type).toLowerCase().includes(q) ||
            _freqLabel(s).toLowerCase().includes(q)
          )
        : _schedules;
    _renderScheduleList(filtered);
}

function _schedTh(col, label) {
    return RoutarioTables.sortHeader({
        key: col,
        label,
        activeKey: _schedSortCol,
        direction: _schedSortDir,
        onClick: 'sortSchedules',
    });
}

function sortSchedules(col) {
    ({ col: _schedSortCol, dir: _schedSortDir } = RoutarioTables.toggleNumericSort(_schedSortCol, _schedSortDir, col));
    filterSchedules();
}

function _renderScheduleList(list = _schedules) {
    const head   = document.getElementById('schedHead');
    const tbody  = document.getElementById('schedBody');
    const noData = document.getElementById('schedNoData');
    const count  = document.getElementById('schedCount');
    if (count) count.textContent = `${list.length} schedule${list.length !== 1 ? 's' : ''}`;

    // Sort
    const col = _schedSortCol;
    const dir = _schedSortDir;
    const sorted = [...list].sort((a, b) => {
        let av, bv;
        if      (col === 'name')      { av = a.name;                              bv = b.name; }
        else if (col === 'type')      { av = _reportLabel(a.report_type);         bv = _reportLabel(b.report_type); }
        else if (col === 'frequency') { av = _freqLabel(a);                       bv = _freqLabel(b); }
        else if (col === 'next_run')  { av = a.next_run || '';                    bv = b.next_run || ''; }
        else if (col === 'runs')      { av = a.run_count;                         bv = b.run_count; }
        else if (col === 'status')    { av = a.is_active ? 1 : 0;                 bv = b.is_active ? 1 : 0; }
        else                          { av = ''; bv = ''; }
        return typeof av === 'number' ? (av - bv) * dir : String(av).localeCompare(String(bv)) * dir;
    });

    const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
    head.innerHTML = `<tr>
        ${_schedTh('name',      _tr('common.name', 'Name'))}
        ${_schedTh('type',      _tr('dashboard.geofence.type', 'Type'))}
        ${_schedTh('frequency', _tr('reports.schedules.frequency', 'Frequency'))}
        ${_schedTh('next_run',  _tr('reports.schedules.nextRun', 'Next Run'))}
        ${_schedTh('runs',      _tr('reports.schedules.runs', 'Runs'))}
        ${_schedTh('status',    _tr('common.status', 'Status'))}
        <th>${_tr('common.actions', 'Actions')}</th>
    </tr>`;

    if (!sorted.length) {
        tbody.innerHTML = '';
        const q = (document.getElementById('schedSearch')?.value || '').trim();
        noData.textContent = q
            ? _tr('reports.schedules.noMatch', 'No schedules match your search.')
            : _tr('reports.schedules.noData', 'No schedules yet. Use the gear menu to create one.');
        noData.style.display = '';
        return;
    }
    noData.style.display = 'none';

    tbody.innerHTML = sorted.map(s => {
        const badge   = s.is_active
            ? `<span class="sched-badge sched-badge-active">${_tr('reports.schedules.active', 'Active')}</span>`
            : `<span class="sched-badge sched-badge-inactive">${_tr('reports.schedules.paused', 'Paused')}</span>`;
        const typeStr = _reportLabel(s.report_type);
        const next    = s.next_run ? _fmtDatetimeSplit(s.next_run) : '—';
        const runs    = `${s.run_count} / ${s.keep_runs}`;
        const isExpanded = _expandedScheduleId === s.id;
        const expandIcon = `<i class="mdi mdi-chevron-right sched-expand-icon ${isExpanded ? 'expanded' : ''}"></i>`;

        return `<tr class="table-row${isExpanded ? ' expanded' : ''}" onclick="toggleRunHistory(${s.id}, this)" id="sr-${s.id}">
            <td>
                <div class="sched-name-wrap">
                    <span class="sched-name-val"><strong>${_esc(s.name)}</strong></span>
                    ${expandIcon}
                </div>
            </td>
            <td>${_esc(typeStr)}</td>
            <td style="white-space:nowrap;font-size:0.82rem;">${_esc(_freqLabel(s))}</td>
            <td style="font-size:0.82rem;font-family:var(--font-mono);">${next}</td>
            <td style="font-family:var(--font-mono);font-size:0.82rem;">${runs}</td>
            <td>${badge}</td>
            <td onclick="event.stopPropagation();">
                <button class="btn btn-secondary" style="padding:0.3rem 0.65rem;font-size:0.78rem;" onclick="openScheduleModal(${s.id})">
                    <i class="mdi mdi-pencil"></i>
                </button>
            </td>
        </tr>
        <tr id="rh-${s.id}" class="run-history-row${isExpanded ? '' : ' is-hidden'}" style="display:${isExpanded ? '' : 'none'};">
            <td colspan="7"><div class="run-history-inner" id="rhi-${s.id}">
                <div style="text-align:center;color:var(--text-muted);padding:0.5rem;">Loading…</div>
            </div></td>
        </tr>`;
    }).join('');

    if (_expandedScheduleId) _fetchAndShowRuns(_expandedScheduleId);
    if (typeof RoutarioTables !== 'undefined' && RoutarioTables.syncCardLabels) {
        RoutarioTables.syncCardLabels(document.getElementById('schedTable'));
    }
}

async function toggleRunHistory(schedId, rowEl) {
    const row = rowEl || document.getElementById(`sr-${schedId}`);
    const icon = row?.querySelector('.sched-expand-icon');
    if (_expandedScheduleId === schedId) {
        _expandedScheduleId = null;
        const tray = document.getElementById(`rh-${schedId}`);
        if (tray) {
            tray.style.display = 'none';
            tray.classList.add('is-hidden');
        }
        if (row) row.classList.remove('expanded');
        if (icon) icon.classList.remove('expanded');
        return;
    }
    _expandedScheduleId = schedId;
    document.querySelectorAll('.run-history-row').forEach(r => {
        r.style.display = 'none';
        r.classList.add('is-hidden');
    });
    document.querySelectorAll('.schedules-table tbody tr:not(.run-history-row)').forEach(r => {
        r.classList.remove('expanded');
        r.querySelector('.sched-expand-icon')?.classList.remove('expanded');
    });
    if (row) row.classList.add('expanded');
    if (icon) icon.classList.add('expanded');
    const tray = document.getElementById(`rh-${schedId}`);
    if (tray) {
        tray.style.display = '';
        tray.classList.remove('is-hidden');
    }
    await _fetchAndShowRuns(schedId);
}

async function _fetchAndShowRuns(schedId) {
    const container = document.getElementById(`rhi-${schedId}`);
    if (!container) return;
    container.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:0.5rem;">Loading…</div>';
    try {
        const res = await apiFetch(`${API_BASE}/report-schedules/${schedId}/runs`);
        if (!res.ok) { container.innerHTML = '<div style="color:var(--accent-danger);padding:0.5rem;">Failed to load runs.</div>'; return; }
        const runs = await res.json();
        const sched = _schedules.find(s => s.id === schedId);

        if (!runs.length) {
            container.innerHTML = '<div style="text-align:center;color:var(--text-muted);padding:0.5rem;">No runs yet.</div>';
            return;
        }

        container.innerHTML = `
            <div class="run-history-desktop">
                <table class="devices-table run-table">
                    <thead><tr><th>Date / Time</th><th>Status</th><th>Actions</th></tr></thead>
                    <tbody>
                    ${runs.map(r => {
                        const statusHtml = r.status === 'success'
                            ? '<span class="run-status-ok"><i class="mdi mdi-check-circle"></i> Success</span>'
                            : `<span class="run-status-err" title="${_esc(r.error_message || '')}"><i class="mdi mdi-alert-circle"></i> Failed</span>`;
                        const actions = (r.has_data || r.row_count > 0 || (r.has_data === undefined && r.status === 'success'))
                            ? `<button class="btn btn-secondary" style="padding:0.25rem 0.6rem;font-size:0.75rem;" onclick="viewRun(${schedId},${r.id},'${_esc(sched?.name || '')}','${sched?.report_type || ''}','${r.run_at}')">
                                   <i class="mdi mdi-eye"></i> View
                               </button>`
                            : '—';
                        return `<tr>
                            <td style="white-space:nowrap;">${_fmtDatetimeSplit(r.run_at)}</td>
                            <td>${statusHtml}</td>
                            <td>${actions}</td>
                        </tr>`;
                    }).join('')}
                    </tbody>
                </table>
            </div>
            <div class="run-history-mobile">
                <div class="run-history-tray">
                    <div class="run-history-header">
                        <span class="run-history-title"><i class="mdi mdi-history"></i> Run History (${runs.length})</span>
                    </div>
                    <div class="run-history-list">
                        ${runs.map((r, idx) => {
                            const isSuccess = r.status === 'success';
                            const statusHtml = isSuccess
                                ? '<span class="run-status-ok"><i class="mdi mdi-check-circle"></i> Success</span>'
                                : `<span class="run-status-err" title="${_esc(r.error_message || '')}"><i class="mdi mdi-alert-circle"></i> Failed</span>`;
                            const actions = (r.has_data || r.row_count > 0 || (r.has_data === undefined && r.status === 'success'))
                                ? `<button class="btn btn-secondary run-view-btn" onclick="viewRun(${schedId},${r.id},'${_esc(sched?.name || '')}','${sched?.report_type || ''}','${r.run_at}')">
                                       <i class="mdi mdi-eye"></i> View
                                   </button>`
                                : '<span style="color:var(--text-muted);font-size:0.75rem;">No data</span>';
                            return `
                                <div class="run-history-item">
                                    <div class="run-history-item-left">
                                        <span class="run-history-dot ${isSuccess ? 'ok' : 'err'}"></span>
                                        <span class="run-history-ts">${_fmtDatetimeSplit(r.run_at)}</span>
                                        ${idx === 0 ? '<span class="run-history-tag">Latest</span>' : ''}
                                    </div>
                                    <div class="run-history-item-right">
                                        ${statusHtml}
                                        ${actions}
                                    </div>
                                </div>
                            `;
                        }).join('')}
                    </div>
                </div>
            </div>`;
    } catch (e) {
        console.error(e);
        container.innerHTML = '<div style="color:var(--accent-danger);padding:0.5rem;">Error loading runs.</div>';
    }
}

async function deleteSchedule(id, name) {
    if (!confirm(`Delete schedule "${name}"? This will also delete all stored runs.`)) return;
    try {
        const res = await apiFetch(`${API_BASE}/report-schedules/${id}`, { method: 'DELETE' });
        if (res.ok || res.status === 204) {
            _schedules = _schedules.filter(s => s.id !== id);
            if (_expandedScheduleId === id) _expandedScheduleId = null;
            filterSchedules();
        } else {
            showAlert('Failed to delete schedule.', 'error');
        }
    } catch (e) { console.error(e); }
}

async function deleteScheduleFromModal() {
    if (!_editingScheduleId) return;
    const schedule = _schedules.find(s => s.id === _editingScheduleId);
    const name = schedule?.name || 'this schedule';
    closeScheduleModal();
    await deleteSchedule(_editingScheduleId, name);
}

// ══════════════════════════════════════════════════════════════════════════════
// Schedule create / edit modal
// ══════════════════════════════════════════════════════════════════════════════

let _sfSelectedVehIds  = new Set();
let _sfSelectedUserIds = new Set();
let _editingScheduleId = null;

let _runtimeLogDebugMode = false;

async function fetchRuntimeLogDebugMode() {
    try {
        const res = await apiFetch(`${API_BASE}/runtime-logs/debug-mode`);
        if (res.ok) {
            const data = await res.json();
            _runtimeLogDebugMode = !!data.enabled;
            if (_activeTab === 'logs') _injectNavScheduleAction();
        }
    } catch (e) {
        console.warn('Failed to fetch debug mode status', e);
    }
}

async function toggleRuntimeLogDebugMode() {
    const nextState = !_runtimeLogDebugMode;
    try {
        const res = await apiFetch(`${API_BASE}/runtime-logs/debug-mode`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: nextState })
        });
        if (res.ok) {
            const data = await res.json();
            _runtimeLogDebugMode = !!data.enabled;
            showAlert(`Debug mode ${_runtimeLogDebugMode ? 'enabled' : 'disabled'}`, 'info');
            _injectNavScheduleAction();
            await refreshRuntimeLogs();
        } else {
            const err = await res.json().catch(() => ({}));
            showAlert(err.detail || 'Failed to toggle debug mode', 'error');
        }
    } catch (e) {
        showAlert('Failed to toggle debug mode', 'error');
    }
}

window.addEventListener('settingsnav:ready', () => {
    _injectNavScheduleAction();
});

function _injectNavScheduleAction() {
    const el = document.getElementById('snAddAction');
    if (!el) return;
    const closeMenu = "document.getElementById('snDropdown').classList.remove('open');document.getElementById('snGearBtn').classList.remove('active');";
    if (_activeTab === 'health') {
        el.innerHTML = `<button class="header-menu-item" onclick="loadHealth();${closeMenu}">
            <span class="header-menu-item-icon"><i class="mdi mdi-refresh" style="font-size:15px;"></i></span>
            <span>Refresh</span>
        </button>`;
        return;
    }
    if (_activeTab === 'logs') {
        const debugLabel = _runtimeLogDebugMode ? 'Disable Debug Mode' : 'Enable Debug Mode';
        const debugIcon = _runtimeLogDebugMode ? 'mdi-bug' : 'mdi-bug-outline';
        const groupIcon = _runtimeLogGroupDuplicates ? 'mdi-checkbox-marked-outline' : 'mdi-checkbox-blank-outline';
        el.innerHTML = `
            <button class="header-menu-item" onclick="toggleRuntimeLogGrouping();${closeMenu}">
                <span class="header-menu-item-icon"><i class="mdi ${groupIcon}" style="font-size:15px;"></i></span>
                <span>Group Duplicates</span>
            </button>
            <button class="header-menu-item" onclick="toggleRuntimeLogDebugMode();${closeMenu}">
                <span class="header-menu-item-icon"><i class="mdi ${debugIcon}" style="font-size:15px;"></i></span>
                <span>${debugLabel}</span>
            </button>
            <button class="header-menu-item" onclick="clearRuntimeLogs();${closeMenu}" style="color:var(--accent-danger,#ef4444);">
                <span class="header-menu-item-icon"><i class="mdi mdi-delete-sweep-outline" style="font-size:15px;"></i></span>
                <span>Clear Current Logs</span>
            </button>
        `;
        return;
    }
    el.innerHTML = hasPermission('view_reports') ? `<button class="header-menu-item" onclick="openScheduleModal(null);${closeMenu}">
        <span class="header-menu-item-icon"><i class="mdi mdi-calendar-plus" style="font-size:15px;"></i></span>
        <span>New Schedule</span>
    </button>` : '';
}

async function initRuntimeLogs() {
    if (!_CAN_SEE_LOGS) return;
    await fetchRuntimeLogDebugMode();
    await refreshRuntimeLogs();
    connectRuntimeLogWebSocket();
}

async function refreshRuntimeLogs() {
    const body = document.getElementById('runtimeLogTableBody');
    if (body) body.innerHTML = RoutarioTables.stateRow('Loading runtime logs...', 4);
    try {
        const res = await apiFetch(`${API_BASE}/runtime-logs?limit=1000`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        _runtimeLogRows = data.records || [];
        _runtimeLogCounts = data.counts || {};
        renderRuntimeLogs();
    } catch (e) {
        if (body) body.innerHTML = RoutarioTables.stateRow(_esc(e.message), 4);
    }
}

function connectRuntimeLogWebSocket() {
    if (!_CAN_SEE_LOGS) return;
    if (_runtimeLogWs && (_runtimeLogWs.readyState === WebSocket.OPEN || _runtimeLogWs.readyState === WebSocket.CONNECTING)) return;
    if (_runtimeLogReconnect) {
        clearTimeout(_runtimeLogReconnect);
        _runtimeLogReconnect = null;
    }
    const token = localStorage.getItem('auth_token');
    if (!token) return;
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    _runtimeLogWs = new WebSocket(`${proto}://${location.host}/api/runtime-logs/ws?token=${encodeURIComponent(token)}&limit=1000`);
    _runtimeLogWs.onmessage = event => {
        try {
            const data = JSON.parse(event.data);
            if (data.type === 'runtime_log_snapshot') {
                _runtimeLogRows = data.records || [];
                _runtimeLogCounts = data.counts || {};
            } else if (data.type === 'runtime_log' && data.record) {
                _runtimeLogRows.push(data.record);
                if (_runtimeLogRows.length > 1000) _runtimeLogRows = _runtimeLogRows.slice(-1000);
                _runtimeLogCounts = data.counts || _runtimeLogCounts;
            }
            renderRuntimeLogs();
        } catch (e) {
            console.warn('Runtime log WS parse failed', e);
        }
    };
    _runtimeLogWs.onclose = () => {
        if (_activeTab !== 'logs') return;
        _runtimeLogReconnect = setTimeout(connectRuntimeLogWebSocket, 3000);
    };
}

function _logGroupKey(row) {
    const raw = `${row.level || ''}:::${row.logger || ''}:::${row.module || ''}:::${row.function || ''}:::${row.line || ''}:::${row.message || ''}:::${row.exception || ''}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < raw.length; i++) {
        h ^= raw.charCodeAt(i);
        h = (h * 0x01000193) >>> 0;
    }
    return 'grp_' + h.toString(36);
}

function _logTimeAgo(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const diffSec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (diffSec < 5) return 'just now';
    if (diffSec < 60) return `${diffSec}s ago`;
    const diffMin = Math.round(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m ago`;
    const diffHr = Math.round(diffMin / 60);
    if (diffHr < 24) return `${diffHr}h ago`;
    const diffDays = Math.round(diffHr / 24);
    return `${diffDays}d ago`;
}

function toggleRuntimeLogGrouping(enabled) {
    if (enabled === undefined) {
        _runtimeLogGroupDuplicates = !_runtimeLogGroupDuplicates;
    } else {
        _runtimeLogGroupDuplicates = !!enabled;
    }
    localStorage.setItem('runtime_log_group_duplicates', _runtimeLogGroupDuplicates ? 'true' : 'false');
    _injectNavScheduleAction();
    renderRuntimeLogs();
}

function toggleLogGroupExpansion(groupKey) {
    if (_expandedLogGroups.has(groupKey)) {
        _expandedLogGroups.delete(groupKey);
    } else {
        _expandedLogGroups.add(groupKey);
    }
    renderRuntimeLogs();
}

async function clearRuntimeLogs() {
    if (!confirm('Are you sure you want to clear current runtime logs?')) return;
    try {
        const res = await apiFetch(`${API_BASE}/runtime-logs`, { method: 'DELETE' });
        if (res.ok) {
            _runtimeLogRows = [];
            _runtimeLogCounts = { total: 0, debug: 0, info: 0, warning: 0, error: 0, critical: 0 };
            _expandedLogGroups.clear();
            renderRuntimeLogs();
            showAlert('Runtime logs cleared', 'info');
        } else {
            const err = await res.json().catch(() => ({}));
            showAlert(err.detail || 'Failed to clear runtime logs', 'error');
        }
    } catch (e) {
        showAlert('Failed to clear runtime logs', 'error');
    }
}

function renderRuntimeLogs() {
    renderRuntimeLogSummary();
    const body = document.getElementById('runtimeLogTableBody');
    if (!body) return;
    const q = (document.getElementById('runtimeLogSearch')?.value || '').toLowerCase().trim();
    const level = _runtimeLogLevelFilter;
    const filtered = _runtimeLogRows
        .filter(row => !level || row.level === level)
        .filter(row => {
            if (!q) return true;
            return [row.timestamp, row.level, row.logger, row.module, row.function, row.message, row.exception]
                .some(value => String(value || '').toLowerCase().includes(q));
        });

    const countEl = document.getElementById('runtimeLogCount');

    if (!_runtimeLogGroupDuplicates) {
        const rows = filtered.slice().reverse();
        if (countEl) {
            const levelLabel = _runtimeLogLevelLabel(level);
            countEl.textContent = `${rows.length} ${levelLabel ? `${levelLabel} ` : ''}log${rows.length === 1 ? '' : 's'}`;
        }
        body.innerHTML = rows.length ? rows.map(row => `
            <tr>
                <td style="white-space:nowrap;"><div class="log-time-wrap"><span class="log-time-val">${_logTime(row.timestamp)}</span></div></td>
                <td><span class="proto-badge health-status ${_logLevelClass(row.level)}">${_esc(row.level || '-')}</span></td>
                <td>
                    <div style="font-weight:700;color:var(--text-primary);">${_esc(row.logger || '-')}</div>
                    <div style="color:var(--text-muted);font-size:0.75rem;">${_esc([row.module, row.function, row.line].filter(Boolean).join(':'))}</div>
                </td>
                <td>
                    <div class="runtime-log-message">${_esc(row.message || '')}</div>
                    ${row.exception ? `<div class="runtime-log-exception">${_esc(row.exception)}</div>` : ''}
                </td>
            </tr>
        `).join('') : RoutarioTables.stateRow('No runtime logs match.', 4);
        return;
    }

    // Grouping mode:
    const groupsMap = new Map();
    for (const row of filtered) {
        const key = _logGroupKey(row);
        let g = groupsMap.get(key);
        if (!g) {
            g = {
                key,
                latestRecord: row,
                count: 0,
                timestamps: [],
            };
            groupsMap.set(key, g);
        }
        g.count++;
        g.latestRecord = row;
        g.timestamps.push(row.timestamp);
    }

    const groups = Array.from(groupsMap.values()).sort((a, b) => {
        const ta = new Date(a.latestRecord.timestamp).getTime() || 0;
        const tb = new Date(b.latestRecord.timestamp).getTime() || 0;
        return tb - ta;
    });

    if (countEl) {
        const levelLabel = _runtimeLogLevelLabel(level);
        countEl.textContent = `${groups.length} unique (${filtered.length} total) ${levelLabel ? `${levelLabel} ` : ''}log${filtered.length === 1 ? '' : 's'}`;
    }

    if (!groups.length) {
        body.innerHTML = RoutarioTables.stateRow('No runtime logs match.', 4);
        return;
    }

    body.innerHTML = groups.map(g => {
        const row = g.latestRecord;
        const isExpanded = _expandedLogGroups.has(g.key);
        const countBadge = g.count > 1 ? `<span class="log-count-badge" onclick="event.stopPropagation(); toggleLogGroupExpansion('${g.key}')" title="Repeated ${g.count} times. Click to view all timestamps."><i class="mdi mdi-history"></i> ×${g.count}</span>` : '';
        const expandIcon = g.count > 1 ? `<i class="mdi mdi-chevron-right log-expand-icon ${isExpanded ? 'expanded' : ''}"></i>` : '';

        const historyTray = (g.count > 1 && isExpanded) ? `
            <tr class="log-history-row">
                <td colspan="4">
                    <div class="log-history-tray" onclick="event.stopPropagation()">
                        <div class="log-history-header">
                            <span class="log-history-title"><i class="mdi mdi-history"></i> Occurrence History (${g.count})</span>
                        </div>
                        <div class="log-history-list">
                            ${g.timestamps.slice().reverse().map((ts, idx) => `
                                <div class="log-history-item" title="${_esc(ts)}">
                                    <div class="log-history-item-left">
                                        <span class="log-history-dot ${idx === 0 ? 'latest' : ''}"></span>
                                        <span class="log-history-ts">${_logTime(ts)}</span>
                                        ${idx === 0 ? '<span class="log-history-tag">Latest</span>' : ''}
                                    </div>
                                    <span class="log-history-rel">${_logTimeAgo(ts)}</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                </td>
            </tr>
        ` : '';

        return `
            <tr class="${g.count > 1 ? 'log-group-row' : ''} ${isExpanded ? 'is-expanded' : ''}" ${g.count > 1 ? `onclick="toggleLogGroupExpansion('${g.key}')"` : ''}>
                <td style="white-space:nowrap;">
                    <div class="log-time-wrap">
                        <span class="log-time-val">${_logTime(row.timestamp)}</span>
                        ${g.count > 1 ? `<span class="log-group-meta">${countBadge}${expandIcon}</span>` : ''}
                    </div>
                </td>
                <td><span class="proto-badge health-status ${_logLevelClass(row.level)}">${_esc(row.level || '-')}</span></td>
                <td>
                    <div style="font-weight:700;color:var(--text-primary);">${_esc(row.logger || '-')}</div>
                    <div style="color:var(--text-muted);font-size:0.75rem;">${_esc([row.module, row.function, row.line].filter(Boolean).join(':'))}</div>
                </td>
                <td>
                    <div class="runtime-log-message">${_esc(row.message || '')}</div>
                    ${row.exception ? `<div class="runtime-log-exception">${_esc(row.exception)}</div>` : ''}
                </td>
            </tr>
            ${historyTray}
        `;
    }).join('');
}

function setRuntimeLogLevelFilter(level) {
    _runtimeLogLevelFilter = level || '';
    renderRuntimeLogs();
}

function _updateRuntimeLogCountsFromRows() {
    const counts = { total: _runtimeLogRows.length, debug: 0, info: 0, warning: 0, error: 0, critical: 0 };
    for (const r of _runtimeLogRows) {
        const lvl = (r.level || '').toLowerCase();
        if (lvl in counts) counts[lvl]++;
    }
    _runtimeLogCounts = counts;
}

function renderRuntimeLogSummary() {
    const el = document.getElementById('runtimeLogSummary');
    if (!el) return;
    _updateRuntimeLogCountsFromRows();
    const items = [
        ['total', 'Total'],
        ['debug', 'Debug'],
        ['info', 'Info'],
        ['warning', 'Warnings'],
        ['error', 'Errors'],
        ['critical', 'Critical'],
    ];
    el.innerHTML = items.map(([key, label]) => `
        <button type="button"
                class="log-summary-card log-tone-${_esc(key)} ${Number(_runtimeLogCounts[key] || 0) > 0 ? 'has-logs' : ''} ${(_runtimeLogLevelFilter || 'total') === key ? 'active' : ''}"
                onclick="setRuntimeLogLevelFilter('${key === 'total' ? '' : _esc(key)}')">
            <div class="val">${Number(_runtimeLogCounts[key] || 0)}</div>
            <div class="lbl">${_esc(label)}</div>
        </button>
    `).join('');
}

function _logTime(value) {
    if (!value) return '-';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '-' : _fmtDatetimeSplit(value);
}

function _logLevelClass(level) {
    if (level === 'critical' || level === 'error') return 'health-status-fail';
    if (level === 'warning') return 'health-status-degraded';
    if (level === 'info') return 'health-status-ok';
    if (level === 'debug') return 'log-level-debug';
    return 'health-status-optional';
}

function _runtimeLogLevelLabel(level) {
    const labels = {
        debug: 'debug',
        info: 'info',
        warning: 'warning',
        error: 'error',
        critical: 'critical',
    };
    return labels[level] || '';
}

async function loadHealth() {
    const body = document.getElementById('healthTableBody');
    if (!body) return;
    body.innerHTML = RoutarioTables.stateRow('Loading health checks...', 3);
    try {
        const res = await fetch('/health/ready');
        const data = await res.json();
        _healthRows = Object.entries(data.checks || {}).map(([name, check]) => ({ name, ...check }));
        renderHealthTable();
    } catch (e) {
        body.innerHTML = RoutarioTables.stateRow(_esc(e.message), 3);
    }
}

function renderHealthTable() {
    const body = document.getElementById('healthTableBody');
    if (!body) return;
    const q = (document.getElementById('healthSearch')?.value || '').toLowerCase();
    const rows = _healthRows.filter(row => JSON.stringify(row).toLowerCase().includes(q));
    rows.sort((a, b) => _compareValues(_healthValue(a, _healthSort.col), _healthValue(b, _healthSort.col), _healthSort.dir));
    const count = document.getElementById('healthCount');
    if (count) count.textContent = `${rows.length} check${rows.length !== 1 ? 's' : ''}`;
    _updateSortHeaders('panelHealth', _healthSort);
    body.innerHTML = rows.length ? rows.map(row => `
        <tr>
            <td>${_esc(row.name)}</td>
            <td><span class="proto-badge health-status health-status-${_healthStatus(row)}">${_healthStatus(row)}</span></td>
            <td>${_healthDetails(row)}</td>
        </tr>
    `).join('') : RoutarioTables.stateRow('No health checks match.', 3);
}

function _listenerLabel(listener) {
    if (!listener) return '';
    const transport = listener.protocol_type || listener.type || '';
    const port = listener.port ? `:${listener.port}` : '';
    return [listener.protocol, transport].filter(Boolean).join('/') + port;
}

function _healthDetails(row) {
    if (row.name === 'database') {
        const metrics = [..._latencyMetrics(row), ['DB', row.database_type || '-'], ['Storage', row.storage_human || '-'], ['Pool', row.pool_class || '-'], ['Pool size', row.pool_size ?? row.size ?? '-'], ['In pool', row.connections_in_pool ?? row.checkedin ?? '-'], ['Checked out', row.current_checked_out ?? row.checkedout ?? '-'], ['Overflow', row.current_overflow ?? row.overflow ?? '-']];
        return _healthBox(metrics, row.error ? [['Error', row.error]] : [], row.error ? 'danger' : '');
    }
    if (row.name === 'disk') {
        const worst = Math.max(...(row.paths || []).map(p => Number(p.used_percent) || 0), 0);
        const metrics = [
            ['Writable', row.ok ? 'yes' : 'no', row.ok ? 'ok' : 'danger'],
            ['Uploads size', row.uploads_size_human || '-'],
            ['Worst usage', `${worst}%`, worst >= 95 ? 'danger' : worst >= 85 ? 'warn' : 'ok'],
        ];
        const lines = (row.paths || []).map(p => {
            const used = p.used_percent == null ? '?' : `${p.used_percent}%`;
            const free = p.free_bytes == null ? '-' : _formatBytes(p.free_bytes);
            const folderSize = p.dir_size_human ? `, size ${p.dir_size_human}` : '';
            const state = p.ok ? (p.degraded ? 'degraded' : 'ok') : 'critical';
            const error = p.error ? `; ${p.error}` : '';
            return [p.label || p.path, `${state}${folderSize}, used ${used}, free ${free}${error}`];
        });
        if (row.error) lines.unshift(['Error', row.error]);
        return _healthBox(metrics, lines, row.error ? 'danger' : '');
    }
    if (row.name === 'redis') {
        const metrics = [..._latencyMetrics(row), ['Reachable', row.ok ? 'yes' : 'no', row.ok ? 'ok' : 'info'], ['Pub/sub', row.available ? 'redis' : (row.mode || 'fallback'), row.available ? 'ok' : 'info']];
        const lines = [];
        if (row.error) lines.push(['Ping', row.error]);
        if (row.pubsub_error && row.pubsub_error !== row.error) lines.push(['Pub/sub', row.pubsub_error]);
        return _healthBox(metrics, lines);
    }
    if (row.name === 'valhalla') {
        const enabled = row.enabled !== false && row.optional !== true;
        const metrics = [['Enabled', enabled ? 'yes' : 'no', enabled ? 'ok' : 'info'], ['Reachable', row.available || row.ok ? 'yes' : 'no', row.available || row.ok ? 'ok' : (enabled ? 'danger' : 'info')]];
        const lines = [['URL', row.url || '-'], ['State', row.message || (row.ok ? 'available' : enabled ? 'unreachable' : 'disabled')]];
        if (row.error) lines.push(['Error', row.error]);
        return _healthBox(metrics, lines, row.degraded ? 'warn' : '');
    }
    if (row.name === 'geocoding') {
        const enabled = row.enabled !== false;
        const metrics = [['Enabled', enabled ? 'yes' : 'no', enabled ? 'ok' : 'info'], ['Provider', row.provider || 'nominatim', 'info'], ['Active', row.initialized ? 'yes' : 'no', row.initialized ? 'ok' : 'danger']];
        const lines = [['State', row.message || (enabled ? 'active' : 'disabled')]];
        return _healthBox(metrics, lines);
    }
    if (row.error) return _healthBox([], [['Error', row.error]], 'danger');
    if (row.name === 'protocol_listeners') {
        const metrics = [['Active', row.active_protocols?.length || 0], ['Expected', row.expected_listeners?.length || 0], ['Running', row.running_listeners?.filter(l => l.running)?.length || 0]];
        const lines = [];
        if (row.unknown_protocols?.length) lines.push(['Unknown', row.unknown_protocols.join(', ')]);
        if (row.missing_listeners?.length) lines.push(['Missing', row.missing_listeners.map(_listenerLabel).join(', ')]);
        if (row.unhealthy_listeners?.length) lines.push(['Stopped', row.unhealthy_listeners.map(_listenerLabel).join(', ')]);
        if (row.unexpected_listeners?.length) lines.push(['Unexpected', row.unexpected_listeners.map(_listenerLabel).join(', ')]);
        if (row.integration_protocols?.length) lines.push(['Integration-only', row.integration_protocols.join(', ')]);
        if (!lines.length) lines.push(['Listeners', row.running_listeners?.length ? row.running_listeners.map(_listenerLabel).join(', ') : 'none']);
        return _healthBox(metrics, lines);
    }
    if (row.name === 'background_tasks' && row.tasks) {
        const tasks = Object.entries(row.tasks);
        const metrics = [['Running', tasks.filter(([, task]) => task.running).length], ['Total', tasks.length]];
        const lines = tasks.map(([name, task]) => [name, `${task.ok ? 'ok' : 'fail'}, ${task.last_success_age_seconds == null ? 'no successful loop yet' : `${task.last_success_age_seconds}s since success`}${task.last_error ? `; ${task.last_error}` : ''}`]);
        return _healthBox(metrics, lines);
    }
    if (row.name === 'ingestion') {
        return _healthBox([
            ['Active', row.active_devices ?? 0],
            ['Online', row.online_devices ?? 0],
            ['With positions', row.devices_with_positions ?? 0],
            ['Stale >15m', row.stale_over_15m_count ?? 0, row.stale_over_15m_count ? 'warn' : 'ok'],
            ['Never seen', row.never_seen_count ?? 0, row.never_seen_count ? 'warn' : 'ok'],
        ], [['Latest position', row.latest_position_age_seconds == null ? 'none' : `${row.latest_position_age_seconds}s ago`]]);
    }
    if (row.name === 'integration_accounts') {
        if (!row.accounts?.length) return _healthBox([['Accounts', 0]], [['Integrations', 'No active integration accounts']]);
        const errored = row.accounts.filter(a => a.last_error);
        const sample = (errored.length ? errored : row.accounts).slice(0, 5).map(a => [`${a.provider_id}/${a.account_label || 'default'}`, `${a.active_device_count ?? 0} device${a.active_device_count === 1 ? '' : 's'}, ${a.last_auth_at ? `auth ${typeof formatDateTimeValue === 'function' ? formatDateTimeValue(a.last_auth_at, { withSeconds: true }) : new Date(a.last_auth_at).toLocaleString()}` : 'not authenticated yet'}${a.last_error ? `; ${a.last_error}` : ''}`]);
        return _healthBox([['Accounts', row.active_accounts ?? 0], ['Errors', row.accounts_with_errors ?? 0, row.accounts_with_errors ? 'danger' : 'ok']], sample);
    }
    if (row.name === 'runtime') {
        const isAdmin = localStorage.getItem('is_admin') === 'true';
        const actionHtml = isAdmin
            ? `<div style="margin-top:0.65rem;"><button type="button" class="btn btn-secondary btn-small" onclick="openSystemUpdateModal()"><i class="mdi mdi-arrow-up-bold-circle-outline"></i> Check for Updates</button></div>`
            : '';
        return _healthBox([['Version', row.app_version || '-'], ['Commit', row.git_commit || '-'], ['Uptime', `${row.uptime_seconds ?? 0}s`], ['Python', row.python_version || '-'], ['DB', row.database_type || '-']], [['Platform', row.platform || '-']]) + actionHtml;
    }
    if (row.degraded) return _healthBox([], [['State', 'degraded']], 'warn');
    return '';
}

function _latencyMetrics(row) {
    return row.latency_ms == null ? [] : [['Latency', `${row.latency_ms} ms`]];
}

function _healthBox(metrics = [], lines = [], tone = '') {
    const metricHtml = metrics.length ? `<div class="health-metrics">${metrics.map(([label, value, metricTone]) => _healthMetric(label, value, metricTone)).join('')}</div>` : '';
    const lineHtml = lines.length ? `<div class="health-lines">${lines.map(([label, value]) => `<div class="health-line"><span class="health-line-label">${_esc(label)}</span><span class="health-line-value">${_esc(value)}</span></div>`).join('')}</div>` : '';
    return `<div class="health-details${tone ? ` health-details-${tone}` : ''}">${metricHtml}${lineHtml}</div>`;
}

function _healthMetric(label, value, tone = '') {
    return `<span class="health-metric${tone ? ` health-chip-${tone}` : ''}"><span>${_esc(label)}</span><strong>${_esc(value)}</strong></span>`;
}

function _formatBytes(bytes) {
    const value = Number(bytes);
    if (!Number.isFinite(value)) return '-';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let size = value;
    let unit = 0;
    while (size >= 1024 && unit < units.length - 1) {
        size /= 1024;
        unit += 1;
    }
    return `${size.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

function _healthValue(row, col) {
    const status = _healthStatus(row);
    return { name: row.name, status, latency: Number(row.latency_ms) || 0, details: row.error || (row.degraded ? 'degraded' : JSON.stringify(row)) }[col];
}

function _healthStatus(row) {
    if (row.enabled === false) return 'disabled';
    if (row.degraded) return 'degraded';
    if (row.ok) return 'ok';
    if (row.optional) return 'optional';
    return 'fail';
}

function sortHealth(col) {
    _healthSort = RoutarioTables.toggleTextSort(_healthSort, col);
    renderHealthTable();
}

function _compareValues(a, b, dir = 'asc') {
    const av = a ?? '';
    const bv = b ?? '';
    let result;
    if (typeof av === 'number' && typeof bv === 'number') result = av - bv;
    else result = String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' });
    return dir === 'desc' ? -result : result;
}

function _updateSortHeaders(panelId, sortState) {
    RoutarioTables.updateSortHeaders(panelId, sortState);
}

function _defaultScheduleReportType() {
    const currentType = document.getElementById('reportType')?.value || '';
    const currentDef = _reportDefMap[currentType];
    if (currentDef && currentDef.schedule_supported !== false) return currentType;
    return _reportDefs.find(d => d.schedule_supported !== false)?.key || '';
}

async function openScheduleModal(scheduleIdOrObj) {
    let schedule = null;
    if (scheduleIdOrObj !== null && scheduleIdOrObj !== undefined) {
        if (typeof scheduleIdOrObj === 'object') {
            schedule = scheduleIdOrObj;
        } else {
            schedule = _schedules.find(s => s.id === scheduleIdOrObj) || null;
        }
    }

    _editingScheduleId = schedule ? schedule.id : null;
    document.getElementById('schedModalTitle').textContent = schedule ? 'Edit Schedule' : 'New Schedule';
    document.getElementById('sfDeleteBtn').style.display   = schedule ? '' : 'none';

    _sfSelectedVehIds.clear();
    _sfSelectedUserIds.clear();
    _sfControlValues = schedule?.options || {};
    _sfTriggerOptions = schedule?.trigger_options || {};
    _lastScheduleTrigger = schedule?.trigger_type || 'time';
    _renderSfChannels(schedule?.notification_channels || []);

    if (schedule) {
        document.getElementById('sfName').value        = schedule.name;
        document.getElementById('sfType').value        = schedule.report_type;
        document.getElementById('sfHistorical').checked = schedule.sensors_historical;
        document.getElementById('sfDateRange').value   = schedule.date_range || 'last_30_days';
        document.getElementById('sfTriggerType').value  = _scheduleTriggerValue(schedule);
        document.getElementById('sfFreq').value        = schedule.frequency;
        document.getElementById('sfTime').value        = schedule.run_time;
        document.getElementById('sfDow').value         = schedule.day_of_week ?? 0;
        document.getElementById('sfDom').value         = schedule.day_of_month ?? 1;
        document.getElementById('sfKeep').value        = schedule.keep_runs;
        document.getElementById('sfActive').checked    = schedule.is_active;
        (schedule.filter_device_ids || []).forEach(id => _sfSelectedVehIds.add(id));
        (schedule.filter_user_ids   || []).forEach(id => _sfSelectedUserIds.add(id));
    } else {
        document.getElementById('sfName').value        = '';
        document.getElementById('sfType').value        = _defaultScheduleReportType();
        document.getElementById('sfHistorical').checked = false;
        document.getElementById('sfDateRange').value   = 'last_30_days';
        document.getElementById('sfTriggerType').value  = 'time';
        document.getElementById('sfFreq').value        = 'daily';
        document.getElementById('sfTime').value        = '07:00';
        document.getElementById('sfDow').value         = '0';
        document.getElementById('sfDom').value         = '1';
        document.getElementById('sfKeep').value        = '10';
        document.getElementById('sfActive').checked    = true;
    }

    _buildSfVehList();
    _buildSfUserList();
    onSchedTypeChange();
    await onSchedTriggerChange();
    onSchedFreqChange();

    document.getElementById('schedModal').classList.add('active');
}

function closeScheduleModal() {
    document.getElementById('schedModal').classList.remove('active');
}

function _buildSfVehList() {
    const list = document.getElementById('sfVehList');
    list.innerHTML = '';
    _allDevices.forEach(d => {
        const label = document.createElement('label');
        label.className = 'veh-opt';
        label.innerHTML = `<input type="checkbox" data-id="${d.id}" ${_sfSelectedVehIds.has(d.id) ? 'checked' : ''} onchange="onSfVehCheck(this)">
            <span>${_esc(d.name)}${d.license_plate ? ` <span style="color:var(--text-muted);font-size:0.8rem;">(${_esc(d.license_plate)})</span>` : ''}</span>`;
        list.appendChild(label);
    });
    document.getElementById('sfAllVeh').checked = _sfSelectedVehIds.size === 0;
    _updateSfVehLabel();
}

function _buildSfUserList() {
    const list = document.getElementById('sfUserList');
    list.innerHTML = '';
    _allUsers.forEach(u => {
        const label = document.createElement('label');
        label.className = 'veh-opt';
        label.innerHTML = `<input type="checkbox" data-id="${u.id}" ${_sfSelectedUserIds.has(u.id) ? 'checked' : ''} onchange="onSfUserCheck(this)">
            <span>${_esc(u.username)}${u.email ? ` <span style="color:var(--text-muted);font-size:0.8rem;">(${_esc(u.email)})</span>` : ''}</span>`;
        list.appendChild(label);
    });
    document.getElementById('sfAllUser').checked = _sfSelectedUserIds.size === 0;
    _updateSfUserLabel();
}

window.addEventListener('routario:notification-channels-updated', (evt) => {
    if (Array.isArray(evt.detail)) {
        _notificationChannels = evt.detail;
        if (typeof _renderSfChannels === 'function') {
            const selected = typeof _getSelectedScheduleChannels === 'function' ? _getSelectedScheduleChannels() : [];
            _renderSfChannels(selected);
        }
    }
});

function _renderSfChannels(selected = []) {
    const list = document.getElementById('sfChannelList');
    if (!list) return;
    if (!_notificationChannels.length) {
        list.innerHTML = '<span style="color:var(--text-muted);font-size:0.85rem;">No notification channels configured.</span>';
        return;
    }
    const selectedSet = new Set(selected || []);
    list.innerHTML = _notificationChannels.map(channel => {
        const key = channel.id || channel.name;
        const isChecked = selectedSet.has(key) || selectedSet.has(channel.name);
        return `
        <label class="channel-pill${isChecked ? ' active' : ''}">
            <input type="checkbox" class="sf-channel-cb" value="${_esc(key)}" ${isChecked ? 'checked' : ''} onchange="onSfChannelChange(this)">
            <span>${_esc(channel.name)}</span>
        </label>
    `;
    }).join('');
}

function onSfChannelChange(cb) {
    cb.closest('.channel-pill')?.classList.toggle('active', cb.checked);
}

function _getSelectedScheduleChannels() {
    return [...document.querySelectorAll('.sf-channel-cb:checked')].map(cb => cb.value);
}

function onSchedTypeChange() {
    const t      = document.getElementById('sfType').value;
    const def    = _reportDefMap[t] || {};
    const isSens = def.supports_historical_toggle;
    const current = { ..._sfControlValues, ..._getScheduleControlValues() };

    document.getElementById('sfHistGroup').style.display  = isSens ? '' : 'none';
    document.getElementById('sfUserGroup').style.display  = (def.schedule_uses_user_filter && _CAN_SEE_USERS) ? '' : 'none';
    _updateScheduleVehicleVisibility(def);
    _renderScheduleControls(def.schedule_controls?.length ? def.schedule_controls : (def.controls || []), current);

    // Date range: hidden for sensors when not in historical mode
    const needsRange = def.needs_date_range !== false || document.getElementById('sfHistorical').checked;
    document.getElementById('sfDateRangeGroup').style.display = needsRange ? '' : 'none';
}

function _isScheduleEventTrigger() {
    return (document.getElementById('sfTriggerType')?.value || 'time') !== 'time';
}

function _updateScheduleVehicleVisibility(def = null) {
    const reportDef = def || _reportDefMap[document.getElementById('sfType')?.value] || {};
    const group = document.getElementById('sfVehWrap')?.closest('.form-group');
    if (!group) return;
    group.style.display = _isScheduleEventTrigger() || reportDef.schedule_uses_device_filter !== false ? '' : 'none';
}

function onSchedHistChange() {
    onSchedTypeChange();
}

function onScheduleControlChange() {
    _sfControlValues = _getScheduleControlValues();
}

function _renderScheduleControls(controls, current = _sfControlValues) {
    const wrap = document.getElementById('sfControlsGroup');
    if (!wrap) return;
    wrap.innerHTML = _renderControlInputs(controls, current, 'schedule-control', 'onScheduleControlChange()');
    _sfControlValues = _getScheduleControlValues();
}

function onSchedFreqChange() {
    const trigger = document.getElementById('sfTriggerType')?.value || 'time';
    const f = document.getElementById('sfFreq').value;
    document.getElementById('sfDowGroup').style.display = trigger === 'time' && f === 'weekly'  ? '' : 'none';
    document.getElementById('sfDomGroup').style.display = trigger === 'time' && f === 'monthly' ? '' : 'none';
}

async function onSchedTriggerChange() {
    const trigger = document.getElementById('sfTriggerType')?.value || 'time';
    if (_lastScheduleTrigger !== null && _lastScheduleTrigger !== trigger) {
        _sfTriggerOptions = {};
    }
    _lastScheduleTrigger = trigger;
    const isTime = trigger === 'time';
    document.querySelectorAll('.sf-time-field').forEach(el => { el.style.display = isTime ? '' : 'none'; });
    await _renderScheduleTriggerOptions(trigger);
    _updateScheduleVehicleVisibility();
    _updateSfVehLabel();
    onSchedFreqChange();
}

function _clearScheduleValidation() {
    const error = document.getElementById('schedFormError');
    if (error) {
        error.style.display = 'none';
        error.innerHTML = '';
    }
    document.querySelectorAll('#schedModal .invalid').forEach(el => el.classList.remove('invalid'));
}

function _showScheduleValidation(message, input = null) {
    const error = document.getElementById('schedFormError');
    if (error) {
        error.innerHTML = `<i class="mdi mdi-alert-circle" style="font-size:1rem;line-height:1.2;"></i><span>${_esc(message)}</span>`;
        error.style.display = 'flex';
        error.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    if (input) {
        input.classList.add('invalid');
        input.focus?.();
    }
    showAlert(message, 'warning');
}

function _selectedScheduleTrigger() {
    const trigger = document.getElementById('sfTriggerType')?.value || 'time';
    return _scheduleTriggerMap[trigger] || null;
}

function _selectedScheduleAlertDef() {
    const trigger = _selectedScheduleTrigger();
    return trigger?.source === 'alert' ? trigger : null;
}

async function _loadScheduleGeofenceOptions() {
    if (_scheduleGeofenceOptions) return _scheduleGeofenceOptions;
    try {
        const res = await apiFetch(`${API_BASE}/geofences`);
        _scheduleGeofenceOptions = res.ok
            ? (await res.json()).map(g => ({ value: String(g.id), label: g.name }))
            : [];
    } catch {
        _scheduleGeofenceOptions = [];
    }
    return _scheduleGeofenceOptions;
}

async function _patchScheduleAlertDef(def) {
    if (!def) return null;
    let fields = def.fields || [];
    if (fields.some(f => f.key === 'geofence_id')) {
        const geofenceOptions = await _loadScheduleGeofenceOptions();
        fields = fields.map(f => f.key === 'geofence_id' ? { ...f, options: geofenceOptions } : f);
    }
    if (fields.some(f => f.field_type === 'driver_select')) {
        const driverOptions = _allDrivers.map(d => ({ value: String(d.id), label: d.name }));
        fields = fields.map(f => f.field_type === 'driver_select' ? { ...f, field_type: 'select', options: driverOptions } : f);
    }
    return { ...def, fields };
}

async function _renderScheduleTriggerOptions(trigger) {
    const wrap = document.getElementById('sfTriggerOptionsGroup');
    if (!wrap) return;
    const renderToken = ++_scheduleTriggerRenderToken;
    wrap.innerHTML = '';
    const triggerDef = _scheduleTriggerMap[trigger];
    if (!triggerDef || triggerDef.source !== 'alert') {
        _sfTriggerOptions = {};
        return;
    }

    _sfTriggerOptions.alert_key = triggerDef.key || triggerDef.value;
    const def = await _patchScheduleAlertDef(triggerDef);
    if (
        renderToken !== _scheduleTriggerRenderToken ||
        (document.getElementById('sfTriggerType')?.value || 'time') !== trigger
    ) {
        return;
    }

    wrap.innerHTML = `
        ${def?.description ? `<p class="sched-trigger-description">${_esc(def.description)}</p>` : ''}
        ${_renderScheduleTriggerFields(def)}
    `;
    _bindScheduleTriggerFieldBehavior();
}

function _defaultTriggerValue(trigger, field) {
    const params = _sfTriggerOptions.params || {};
    if (params[field.key] !== undefined) return params[field.key];
    if (field.key === 'event_type' && trigger === 'geofence_enter') return 'enter';
    if (field.key === 'event_type' && trigger === 'geofence_exit') return 'exit';
    return field.default;
}

function _renderScheduleTriggerFields(def) {
    if (!def?.fields?.length) return '';
    const trigger = document.getElementById('sfTriggerType')?.value || 'time';
    return def.fields.map(f => {
        const fieldType = f.field_type || 'number';
        const v = _defaultTriggerValue(trigger, f);
        const requiredAttr = f.required ? ' required' : '';
        const metaAttrs = ` data-param-label="${_esc(f.label)}" data-param-required="${f.required ? '1' : '0'}"`;
        let input = '';
        if (fieldType === 'number') {
            const isSpeedField = f.unit === 'km/h';
            const isDistField = f.unit === 'km';
            const displayVal = v == null ? '' : isSpeedField ? toDisplaySpeed(v) : isDistField ? toDisplayDist(v) : v;
            const displayUnit = isSpeedField ? speedUnit() : isDistField ? distUnit() : (f.unit || '');
            const unitAttr = isSpeedField ? 'data-unit-type="speed"' : isDistField ? 'data-unit-type="dist"' : '';
            input = `<div style="display:flex;align-items:center;gap:0.75rem;">
                <input type="number" class="form-input schedule-trigger-param" data-param-key="${_esc(f.key)}" ${metaAttrs} ${unitAttr}${requiredAttr}
                       value="${_esc(displayVal ?? '')}"
                       ${f.min_value != null ? `min="${_esc(f.min_value)}"` : ''}
                       ${f.max_value != null ? `max="${_esc(f.max_value)}"` : ''}
                       style="max-width:140px;">
                ${displayUnit ? `<span style="color:var(--text-muted);">${_esc(displayUnit)}</span>` : ''}
            </div>`;
        } else if (fieldType === 'text') {
            input = `<input type="text" class="form-input schedule-trigger-param" data-param-key="${_esc(f.key)}" ${metaAttrs}${requiredAttr} value="${_esc(v ?? '')}">`;
        } else if (fieldType === 'checkbox') {
            input = `<label style="display:flex;align-items:center;gap:0.5rem;cursor:pointer;">
                <input type="checkbox" class="schedule-trigger-param" data-param-key="${_esc(f.key)}" ${metaAttrs}${requiredAttr} ${v ? 'checked' : ''} style="width:auto;">
                <span style="font-size:0.875rem;">${_esc(f.label)}${f.required ? '<span class="sched-required-mark">*</span>' : ''}</span>
            </label>`;
        } else if (fieldType === 'select') {
            const opts = (f.options || []).map(o => {
                const preset = o.threshold != null ? ` data-threshold="${_esc(o.threshold)}"` : '';
                return `<option value="${_esc(o.value)}"${String(o.value) === String(v) ? ' selected' : ''}${preset}>${_esc(o.label)}</option>`;
            }).join('');
            const placeholder = f.required && (v === undefined || v === null || v === '')
                ? `<option value="" selected disabled>Select ${_esc(f.label.toLowerCase())}</option>`
                : '';
            const updatesAttr = f.updates_field ? ` data-updates-field="${_esc(f.updates_field)}"` : '';
            input = `<select class="form-input schedule-trigger-param" data-param-key="${_esc(f.key)}" ${metaAttrs}${requiredAttr}${updatesAttr}>${placeholder}${opts}</select>`;
        } else if (fieldType === 'date') {
            input = `<input type="date" class="form-input schedule-trigger-param" data-param-key="${_esc(f.key)}" ${metaAttrs}${requiredAttr} value="${_esc(v || '')}">`;
        } else {
            return '';
        }

        const showIfAttr = f.show_if
            ? ` data-show-if-key="${_esc(f.show_if.key)}" ` + (
                f.show_if.values
                    ? `data-show-if-vals='${JSON.stringify(f.show_if.values)}'`
                    : `data-show-if-val="${_esc(String(f.show_if.value))}"`)
            : '';
        const groupStyle = _scheduleTriggerFieldVisible(def, f) ? '' : ' style="display:none;"';
        return fieldType === 'checkbox'
            ? `<div class="form-group"${showIfAttr}${groupStyle}>${input}</div>`
            : `<div class="form-group"${showIfAttr}${groupStyle}>
                <label class="form-label">${_esc(f.label)}${f.required ? '<span class="sched-required-mark">*</span>' : ''}</label>
                ${input}
                ${f.help_text ? `<div class="form-help">${_esc(f.help_text)}</div>` : ''}
            </div>`;
    }).join('');
}

function _scheduleTriggerFieldVisible(def, field) {
    if (!field.show_if) return true;
    const source = def?.fields?.find(f => f.key === field.show_if.key);
    const params = _sfTriggerOptions.params || {};
    const current = String(params[field.show_if.key] ?? source?.default ?? '');
    if (field.show_if.values) return field.show_if.values.map(String).includes(current);
    return current === String(field.show_if.value);
}

function _bindScheduleTriggerFieldBehavior() {
    const applyShowIf = () => {
        document.querySelectorAll('#sfTriggerOptionsGroup .form-group[data-show-if-key]').forEach(group => {
            const ctrl = document.querySelector(`#sfTriggerOptionsGroup .schedule-trigger-param[data-param-key="${group.dataset.showIfKey}"]`);
            let show = true;
            if (group.dataset.showIfVals) show = ctrl && JSON.parse(group.dataset.showIfVals).map(String).includes(String(ctrl.value));
            else if (group.dataset.showIfVal !== undefined) show = ctrl && String(ctrl.value) === group.dataset.showIfVal;
            group.style.display = show ? '' : 'none';
        });
    };
    document.querySelectorAll('#sfTriggerOptionsGroup .schedule-trigger-param').forEach(input => {
        const clearInvalid = () => input.classList.remove('invalid');
        input.addEventListener('input', clearInvalid);
        input.addEventListener('change', () => {
            clearInvalid();
            if (input.dataset.updatesField) {
                const preset = input.options?.[input.selectedIndex]?.dataset?.threshold;
                const target = document.querySelector(`#sfTriggerOptionsGroup .schedule-trigger-param[data-param-key="${input.dataset.updatesField}"]`);
                if (preset != null && target) target.value = preset;
            }
            applyShowIf();
        });
    });
    applyShowIf();
}

function _validateScheduleTriggerRequiredFields() {
    const trigger = document.getElementById('sfTriggerType')?.value || 'time';
    if (trigger === 'time') return true;

    for (const input of document.querySelectorAll('#sfTriggerOptionsGroup .schedule-trigger-param[data-param-required="1"]')) {
        const group = input.closest('.form-group');
        if (group && group.style.display === 'none') continue;

        const value = input.type === 'checkbox' ? input.checked : String(input.value ?? '').trim();
        const missing = input.type === 'checkbox' ? !value : value === '';
        if (!missing) continue;

        _showScheduleValidation(`${input.dataset.paramLabel || 'This field'} is required.`, input);
        return false;
    }

    return true;
}

function _getScheduleTriggerOptions() {
    const trigger = document.getElementById('sfTriggerType')?.value || 'time';
    if (trigger === 'time') return {};
    const def = _selectedScheduleAlertDef();
    const params = {};
    document.querySelectorAll('#sfTriggerOptionsGroup .schedule-trigger-param').forEach(input => {
        const key = input.dataset.paramKey;
        if (!key) return;
        if (input.type === 'checkbox') {
            params[key] = input.checked;
        } else if (input.type === 'number') {
            const v = parseFloat(input.value);
            if (!isNaN(v)) {
                const unitType = input.dataset.unitType;
                params[key] = unitType === 'speed' ? fromDisplaySpeed(v)
                            : unitType === 'dist' ? fromDisplayDist(v)
                            : v;
            }
        } else {
            params[key] = input.value;
        }
    });
    return def ? { alert_key: def.key || def.value, params } : {};
}

function _scheduleTriggerValue(schedule) {
    if (!schedule || (schedule.trigger_type || 'time') === 'time') return 'time';
    const key = schedule.trigger_options?.alert_key;
    if (key && _scheduleTriggerMap[key]) return key;
    const match = _scheduleTriggerDefs.find(d => d.source === 'alert' && d.alert_type === schedule.trigger_type);
    return match?.value || 'time';
}

function toggleSfVeh(e) { e.stopPropagation(); document.getElementById('sfVehWrap').classList.toggle('open'); }
function toggleSfUser(e) { e.stopPropagation(); document.getElementById('sfUserWrap').classList.toggle('open'); }

function onSfVehCheck(cb) {
    const id = parseInt(cb.dataset.id);
    if (cb.checked) _sfSelectedVehIds.add(id); else _sfSelectedVehIds.delete(id);
    document.getElementById('sfAllVeh').checked = _sfSelectedVehIds.size === 0;
    _updateSfVehLabel();
}

function onSfUserCheck(cb) {
    const id = parseInt(cb.dataset.id);
    if (cb.checked) _sfSelectedUserIds.add(id); else _sfSelectedUserIds.delete(id);
    document.getElementById('sfAllUser').checked = _sfSelectedUserIds.size === 0;
    _updateSfUserLabel();
}

function toggleSfAllVeh(cb) {
    _sfSelectedVehIds.clear();
    document.querySelectorAll('#sfVehList input[type=checkbox]').forEach(el => el.checked = false);
    cb.checked = true;
    _updateSfVehLabel();
}

function toggleSfAllUser(cb) {
    _sfSelectedUserIds.clear();
    document.querySelectorAll('#sfUserList input[type=checkbox]').forEach(el => el.checked = false);
    cb.checked = true;
    _updateSfUserLabel();
}

function _updateSfVehLabel() {
    const lbl = document.getElementById('sfVehLabel');
    if (_sfSelectedVehIds.size === 0) {
        lbl.textContent = 'All vehicles';
        return;
    }
    if (_sfSelectedVehIds.size === 1) {
        const d = _allDevices.find(d => _sfSelectedVehIds.has(d.id));
        lbl.textContent = d ? d.name : '1 vehicle';
        return;
    }
    lbl.textContent = `${_sfSelectedVehIds.size} vehicles`;
}

function _updateSfUserLabel() {
    const lbl = document.getElementById('sfUserLabel');
    if (_sfSelectedUserIds.size === 0) { lbl.textContent = 'All users'; return; }
    if (_sfSelectedUserIds.size === 1) {
        const u = _allUsers.find(u => _sfSelectedUserIds.has(u.id));
        lbl.textContent = u ? u.username : '1 user';
        return;
    }
    lbl.textContent = `${_sfSelectedUserIds.size} users`;
}

async function saveSchedule() {
    _clearScheduleValidation();

    const nameInput = document.getElementById('sfName');
    const name = nameInput.value.trim();
    if (!name) {
        _showScheduleValidation('Schedule Name is required.', nameInput);
        return;
    }

    const rtype      = document.getElementById('sfType').value;
    const historical = document.getElementById('sfHistorical').checked;
    const dateRange  = document.getElementById('sfDateRange').value;
    const freq       = document.getElementById('sfFreq').value;
    const runTime    = document.getElementById('sfTime').value;
    const trigger    = document.getElementById('sfTriggerType').value || 'time';
    const keep       = parseInt(document.getElementById('sfKeep').value);

    if (!rtype) {
        _showScheduleValidation('Report Type is required.', document.getElementById('sfType'));
        return;
    }
    if (trigger === 'time' && !runTime) {
        _showScheduleValidation('Run Time is required.', document.getElementById('sfTime'));
        return;
    }
    if (!_scheduleTriggerMap[trigger]) {
        _showScheduleValidation('Trigger is required.', document.getElementById('sfTriggerType'));
        return;
    }
    if (!_validateScheduleTriggerRequiredFields()) return;
    if (isNaN(keep) || keep < 1 || keep > 100) {
        _showScheduleValidation('Keep Last N Runs must be between 1 and 100.', document.getElementById('sfKeep'));
        return;
    }

    const def = _reportDefMap[rtype] || {};
    const needsRange = def.needs_date_range !== false || historical;
    if (needsRange && !dateRange) {
        _showScheduleValidation('Date Range is required.', document.getElementById('sfDateRange'));
        return;
    }

    const body = {
        name,
        report_type:        rtype,
        filter_device_ids:  trigger === 'time' && def.schedule_uses_device_filter === false ? [] : [..._sfSelectedVehIds],
        filter_user_ids:    [..._sfSelectedUserIds],
        options:            _getScheduleControlValues(),
        notification_channels: _getSelectedScheduleChannels(),
        attach_results:     true,
        attach_documents:   true,
        sensors_historical: historical,
        date_range:         needsRange ? dateRange : null,
        trigger_type:       trigger === 'time' ? 'time' : _scheduleTriggerMap[trigger]?.alert_type,
        trigger_options:    _getScheduleTriggerOptions(),
        frequency:          freq,
        run_time:           runTime,
        day_of_week:        freq === 'weekly'  ? parseInt(document.getElementById('sfDow').value) : null,
        day_of_month:       freq === 'monthly' ? parseInt(document.getElementById('sfDom').value) : null,
        timezone:           Intl.DateTimeFormat().resolvedOptions().timeZone,
        keep_runs:          keep,
        is_active:          document.getElementById('sfActive').checked,
    };

    try {
        const url    = _editingScheduleId
            ? `${API_BASE}/report-schedules/${_editingScheduleId}`
            : `${API_BASE}/report-schedules`;
        const method = _editingScheduleId ? 'PUT' : 'POST';
        const res    = await apiFetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify(body),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            showAlert(err.detail || 'Failed to save schedule.', 'error');
            return;
        }
        closeScheduleModal();
        await _loadSchedules();
        if (_activeTab !== 'schedules') switchTab('schedules');
    } catch (e) { console.error(e); showAlert('Error saving schedule.', 'error'); }
}

// Close dropdowns in the schedule modal when clicking outside
document.addEventListener('click', e => {
    closeExportMenus();
    const vw = document.getElementById('sfVehWrap');
    if (vw && !vw.contains(e.target)) vw.classList.remove('open');
    const uw = document.getElementById('sfUserWrap');
    if (uw && !uw.contains(e.target)) uw.classList.remove('open');
});
