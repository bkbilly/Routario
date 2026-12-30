'use strict';

// Scheduled Reports, Run History & Schedule Modal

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

const _sfVehMulti = RoutarioMultiSelect.create({
    wrapId: 'sfVehWrap', listId: 'sfVehList', allCheckId: 'sfAllVeh', labelId: 'sfVehLabel',
    selectedSet: _sfSelectedVehIds, getItems: () => _allDevices, getItemLabel: d => d.name,
    emptyLabel: 'All vehicles', singular: 'vehicle', plural: 'vehicles',
});
const _sfUserMulti = RoutarioMultiSelect.create({
    wrapId: 'sfUserWrap', listId: 'sfUserList', allCheckId: 'sfAllUser', labelId: 'sfUserLabel',
    selectedSet: _sfSelectedUserIds, getItems: () => _allUsers, getItemLabel: u => u.username,
    emptyLabel: 'All users', singular: 'user', plural: 'users',
});
function toggleSfVeh(e) { _sfVehMulti.toggle(e); }
function toggleSfUser(e) { _sfUserMulti.toggle(e); }
function onSfVehCheck(cb) { _sfVehMulti.onCheck(cb); }
function onSfUserCheck(cb) { _sfUserMulti.onCheck(cb); }
function toggleSfAllVeh(cb) { _sfVehMulti.toggleAll(cb); }
function toggleSfAllUser(cb) { _sfUserMulti.toggleAll(cb); }
function _updateSfVehLabel() { _sfVehMulti.updateLabel(); }
function _updateSfUserLabel() { _sfUserMulti.updateLabel(); }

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
