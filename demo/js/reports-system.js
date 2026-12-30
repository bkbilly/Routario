'use strict';

// Runtime Logs & System Health Tabs

let _runtimeLogDebugMode = false;
let _runtimeLogRawMode = false;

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

async function fetchRuntimeLogRawMode() {
    try {
        const res = await apiFetch(`${API_BASE}/runtime-logs/raw-logs`);
        if (res.ok) {
            const data = await res.json();
            _runtimeLogRawMode = !!data.enabled;
            if (_activeTab === 'logs') _injectNavScheduleAction();
        }
    } catch (e) {
        console.warn('Failed to fetch raw logs status', e);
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

async function toggleRuntimeLogRawMode() {
    const nextState = !_runtimeLogRawMode;
    try {
        const res = await apiFetch(`${API_BASE}/runtime-logs/raw-logs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled: nextState })
        });
        if (res.ok) {
            const data = await res.json();
            _runtimeLogRawMode = !!data.enabled;
            showAlert(`Raw logs ${_runtimeLogRawMode ? 'enabled' : 'disabled'}`, 'info');
            _injectNavScheduleAction();
            await refreshRuntimeLogs();
        } else {
            const err = await res.json().catch(() => ({}));
            showAlert(err.detail || 'Failed to toggle raw logs', 'error');
        }
    } catch (e) {
        showAlert('Failed to toggle raw logs', 'error');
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
        const rawLabel = _runtimeLogRawMode ? 'Disable Raw Logs' : 'Enable Raw Logs';
        const rawIcon = _runtimeLogRawMode ? 'mdi-code-tags-check' : 'mdi-code-tags';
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
            <button class="header-menu-item" onclick="toggleRuntimeLogRawMode();${closeMenu}">
                <span class="header-menu-item-icon"><i class="mdi ${rawIcon}" style="font-size:15px;"></i></span>
                <span>${rawLabel}</span>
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
    await Promise.all([fetchRuntimeLogDebugMode(), fetchRuntimeLogRawMode()]);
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
    return formatBytes(bytes, 1);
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

