/* ================================================================
   Device Parameters Tab (Teltonika getparam / setparam)
================================================================ */

let _paramsDeviceId      = null;
let _paramsData          = null;   // { model, firmware, available_models, schema, values, pending, pending_reads, has_pending_reads }
let _paramsDataSig       = null;
let _paramsDrafts        = {};     // { [paramId]: string }
let _paramsSearch        = '';
let _paramsOnlyChanged   = false;
let _paramsOnlyPending   = false;
let _paramsExpandedCats  = new Set();
let _paramsPollTimer     = null;
let _paramsSearchTimer   = null;
let _paramsListReadStart = {};     // { [listId]: nextStartOffset }
let _paramsTransport     = 'gprs'; // 'gprs' | 'sms'
let _paramsSmsAuth       = {};
let _paramsShowSmsPw     = false;
let _paramsConnectionLost = false;

function stopDeviceParametersPolling() {
    if (_paramsPollTimer) {
        clearInterval(_paramsPollTimer);
        _paramsPollTimer = null;
    }
}

function _syncLocalDeviceConfig(deviceId, data) {
    if (!data || typeof devices === 'undefined' || !Array.isArray(devices)) return;
    const dev = devices.find(x => (typeof _sameId === 'function' ? _sameId(x.id, deviceId) : x.id == deviceId));
    if (!dev) return;
    dev.config = dev.config || {};
    if (data.model !== undefined) dev.config.model = data.model;
    if (data.firmware !== undefined) dev.config.teltonika_firmware = data.firmware;
    if (data.values !== undefined) dev.config.teltonika_params = data.values;
    if (data.sms_auth && typeof data.sms_auth === 'object') {
        Object.assign(dev.config, data.sms_auth);
    }
}

async function loadDeviceParameters(deviceId, { silent = false } = {}) {
    if (!deviceId) return;
    _paramsDeviceId = deviceId;
    const container = document.getElementById('deviceParamsBody');
    if (!container) return;

    if (!silent) {
        _paramsDrafts = {};
        _paramsSearch = '';
        _paramsOnlyChanged = false;
        _paramsOnlyPending = false;
        _paramsExpandedCats = new Set();
        _paramsListReadStart = {};
        _paramsTransport = 'gprs';
        _paramsShowSmsPw = false;
        _paramsConnectionLost = false;
        _paramsDataSig = null;
        container.innerHTML = '<div class="dp-state-msg"><span class="loading"></span> Loading device parameters…</div>';
    }

    try {
        const res = await apiFetch(`${API_BASE}/devices/${deviceId}/parameters`);
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || 'Failed to load parameters');
        }
        const nextData = await res.json();
        const wasOffline = _paramsConnectionLost;
        _paramsConnectionLost = false;
        const nextSig = JSON.stringify({
            model: nextData.model,
            firmware: nextData.firmware,
            values: nextData.values,
            pending: nextData.pending,
            pending_reads: nextData.pending_reads,
            pending_detect_command_id: nextData.pending_detect_command_id,
            has_pending_reads: nextData.has_pending_reads,
            sms_available: nextData.sms_available,
            sim_phone_number: nextData.sim_phone_number,
            sms_auth_fields: nextData.sms_auth_fields,
        });
        const changed = !silent || wasOffline || nextSig !== _paramsDataSig;
        _paramsData = nextData;
        _paramsDataSig = nextSig;
        if (!silent) {
            _paramsSmsAuth = { ...(nextData.sms_auth || {}) };
            if (!nextData.sms_available) _paramsTransport = 'gprs';
        }
        _syncLocalDeviceConfig(deviceId, _paramsData);
        if (changed) {
            renderDeviceParameters();
        }

        const hasPending = Boolean(_paramsData.has_pending_reads)
            || Object.keys(_paramsData.pending || {}).length > 0
            || Object.keys(_paramsData.pending_reads || {}).length > 0;
        if (hasPending && !_paramsPollTimer) {
            _paramsPollTimer = setInterval(() => {
                if (document.hidden) return;
                const tab = document.getElementById('tab-parameters');
                if (tab && tab.classList.contains('active') && _paramsDeviceId === deviceId) {
                    loadDeviceParameters(deviceId, { silent: true });
                } else {
                    stopDeviceParametersPolling();
                }
            }, 3000);
        } else if (!hasPending) {
            stopDeviceParametersPolling();
        }
    } catch (e) {
        if (silent && _paramsData) {
            if (!_paramsConnectionLost) {
                _paramsConnectionLost = true;
                renderDeviceParameters();
            }
            return;
        }
        stopDeviceParametersPolling();
        container.innerHTML = `<div class="dp-state-msg dp-error">${_esc(e.message)}</div>`;
    }
}

if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
        const tab = document.getElementById('tab-parameters');
        if (_paramsDeviceId && tab && tab.classList.contains('active')) {
            loadDeviceParameters(_paramsDeviceId, { silent: true });
        }
    });
}

async function onParamModelChange(modelId) {
    if (!_paramsDeviceId) return;
    try {
        const res = await apiFetch(`${API_BASE}/devices/${_paramsDeviceId}/parameters/model`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model: modelId || null }),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || 'Failed to update model');
        }
        _paramsDrafts = {};
        await loadDeviceParameters(_paramsDeviceId, { silent: true });
        showAlert('Device model updated', 'success');
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

async function reparseDeviceParameters() {
    if (!_paramsDeviceId) return;
    try {
        const res = await apiFetch(`${API_BASE}/devices/${_paramsDeviceId}/parameters/reparse`, {
            method: 'POST',
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to re-parse parameters');
        showAlert(`Re-parsed ${data.parsed_count || 0} parameter(s) from command history`, 'success');
        await loadDeviceParameters(_paramsDeviceId, { silent: true });
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

function triggerImportCfgFile() {
    const input = document.getElementById('paramsCfgFileInput');
    if (input) {
        input.value = '';
        input.click();
    }
}

async function handleImportCfgFile(file) {
    if (!_paramsDeviceId || !file) return;
    const formData = new FormData();
    formData.append('file', file);
    try {
        const res = await apiFetch(`${API_BASE}/devices/${_paramsDeviceId}/parameters/import-cfg`, {
            method: 'POST',
            body: formData,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to import .cfg file');

        if (data.model && !_paramsData?.model) {
            await onParamModelChange(data.model);
        }

        const imported = data.params || {};
        let stagedCount = 0;
        Object.entries(imported).forEach(([pid, val]) => {
            const valStr = val === null || val === undefined ? '' : String(val);
            const confirmed = _paramsData?.values?.[String(pid)]?.value;
            if (confirmed !== undefined && _normalizeDecimalStr(confirmed) === _normalizeDecimalStr(valStr)) {
                delete _paramsDrafts[String(pid)];
            } else if (valStr !== '' || confirmed !== undefined) {
                _paramsDrafts[String(pid)] = valStr;
                stagedCount++;
            }
        });
        renderDeviceParameters();
        showAlert(`Loaded ${data.matched_count || 0} parameter(s) from ${file.name} (${stagedCount} staged as changes)`, 'success');
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

function _getSmsPrefix() {
    const login = (_paramsSmsAuth.sms_login || '').trim();
    const pw = (_paramsSmsAuth.sms_password || '').trim();
    if (login && pw) return `${login} ${pw} `;
    if (pw) return ` ${pw} `;
    if (login) return `${login}  `;
    return '  ';
}

function _getParamTransportBody() {
    if (_paramsTransport === 'sms' && _paramsData?.sms_available) {
        return {
            transport: 'sms',
            sms_auth: { ..._paramsSmsAuth },
        };
    }
    return { transport: 'gprs' };
}

async function saveParamSmsAuth() {
    if (!_paramsDeviceId) return;
    try {
        const res = await apiFetch(`${API_BASE}/devices/${_paramsDeviceId}/parameters/sms-auth`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sms_auth: { ..._paramsSmsAuth } }),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || 'Failed to save SMS credentials');
        }
        _syncLocalDeviceConfig(_paramsDeviceId, { sms_auth: { ..._paramsSmsAuth } });
        showAlert('SMS credentials saved', 'success');
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

function _formatApiError(detail, fallback) {
    if (!detail) return fallback;
    if (typeof detail === 'string') return detail;
    if (Array.isArray(detail)) {
        const msgs = detail.map(d => (d && typeof d === 'object' ? (d.msg || JSON.stringify(d)) : String(d))).filter(Boolean);
        return msgs.length ? msgs.join('; ') : fallback;
    }
    if (typeof detail === 'object') return detail.msg || detail.message || JSON.stringify(detail);
    return String(detail);
}

async function autoDetectParamModel() {
    if (!_paramsDeviceId) return;
    try {
        const res = await apiFetch(`${API_BASE}/devices/${_paramsDeviceId}/parameters/detect`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(_getParamTransportBody()),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(_formatApiError(err.detail, 'Failed to queue detection command'));
        }
        showAlert(
            _paramsTransport === 'sms'
                ? `Sent getver via SMS to ${_paramsData?.sim_phone_number || 'SIM'}`
                : 'Queued getver command. Waiting for device reply…',
            'info'
        );
        await loadDeviceParameters(_paramsDeviceId, { silent: true });
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

async function readParamIds(paramIds, label = 'parameters') {
    if (!_paramsDeviceId || !paramIds || paramIds.length === 0) return;
    try {
        const res = await apiFetch(`${API_BASE}/devices/${_paramsDeviceId}/parameters/read`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ param_ids: paramIds, ..._getParamTransportBody() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(_formatApiError(data.detail, 'Failed to queue read'));
        showAlert(
            data.transport === 'sms'
                ? `Sent ${data.queued_commands || 1} getparam SMS(s) for ${label}`
                : `Queued ${data.queued_commands || 1} getparam command(s) for ${label}`,
            'info'
        );
        await loadDeviceParameters(_paramsDeviceId, { silent: true });
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

function _buildSetparamPreview(changes, maxLen = 140) {
    const pairs = Object.entries(changes)
        .filter(([pid]) => /^\d+$/.test(String(pid).trim()))
        .map(([pid, val]) => `${String(pid).trim()}:${val == null ? '' : String(val).replace(/;/g, ',')}`);
    if (pairs.length === 0) return [];
    const cmds = [];
    const prefix = 'setparam ';
    let cur = [];
    let curLen = prefix.length;
    for (const pair of pairs) {
        const addLen = pair.length + (cur.length ? 1 : 0);
        if (cur.length && curLen + addLen > maxLen) {
            cmds.push(prefix + cur.join(';'));
            cur = [pair];
            curLen = prefix.length + pair.length;
        } else {
            cur.push(pair);
            curLen += addLen;
        }
    }
    if (cur.length) cmds.push(prefix + cur.join(';'));
    return cmds;
}

async function cancelPendingParamCommand(commandId, label = 'Pending command') {
    if (!_paramsDeviceId || !commandId) return;
    try {
        const res = await apiFetch(`${API_BASE}/devices/${_paramsDeviceId}/commands/${commandId}`, {
            method: 'DELETE',
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to cancel pending command');
        showAlert(`${label} cancelled`, 'info');
        await loadDeviceParameters(_paramsDeviceId, { silent: true });
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

async function cancelPendingParamCommands(commandIds, label = 'Pending read') {
    if (!_paramsDeviceId || !Array.isArray(commandIds) || commandIds.length === 0) return;
    const uniqueIds = [...new Set(commandIds.filter(Boolean))];
    if (uniqueIds.length === 0) return;
    try {
        const results = await Promise.all(
            uniqueIds.map(cid => apiFetch(`${API_BASE}/devices/${_paramsDeviceId}/commands/${cid}`, { method: 'DELETE' }))
        );
        if (results.some(r => !r.ok)) {
            throw new Error('Failed to cancel one or more pending commands');
        }
        showAlert(`${label} cancelled`, 'info');
        await loadDeviceParameters(_paramsDeviceId, { silent: true });
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

function toggleParamsOnlyPending() {
    _paramsOnlyPending = !_paramsOnlyPending;
    renderDeviceParameters();
}

async function applyParamDrafts() {
    if (!_paramsDeviceId) return;
    const keys = Object.keys(_paramsDrafts);
    if (keys.length === 0) return;

    const isSms = _paramsTransport === 'sms' && _paramsData?.sms_available;
    const smsPrefix = isSms ? _getSmsPrefix() : '';
    const maxLen = isSms ? Math.max(40, Math.min(140, 160 - smsPrefix.length)) : 140;
    const previewCmds = _buildSetparamPreview(_paramsDrafts, maxLen).map(c => isSms ? `${smsPrefix}${c}` : c);
    const schema = _paramsData?.schema || [];
    const hasCritical = keys.some(pid => {
        const meta = schema.find(p => String(p.id) === String(pid));
        return meta?.critical;
    });
    const warnLine = hasCritical
        ? '\n\n⚠️ Warning: You are modifying critical GPRS/Server connectivity parameters. A wrong value can disconnect the device.'
        : '';
    const targetDesc = isSms
        ? `SMS to ${_paramsData?.sim_phone_number || 'assigned SIM'}`
        : 'GPRS command queue';
    const msgText = `The following command(s) will be sent via ${targetDesc}:\n\n${previewCmds.join('\n')}${warnLine}\n\nProceed?`;
    if (!confirm(msgText)) {
        return;
    }

    try {
        const res = await apiFetch(`${API_BASE}/devices/${_paramsDeviceId}/parameters/write`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ changes: _paramsDrafts, ..._getParamTransportBody() }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(_formatApiError(data.detail, 'Failed to queue parameter changes'));
        _paramsDrafts = {};
        showAlert(
            data.transport === 'sms'
                ? `Sent ${data.queued_commands || 1} setparam SMS(s)`
                : `Queued ${data.queued_commands || 1} setparam command(s)`,
            'success'
        );
        await loadDeviceParameters(_paramsDeviceId, { silent: true });
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

function discardParamDrafts() {
    _paramsDrafts = {};
    _paramsOnlyChanged = false;
    renderDeviceParameters();
}

function _normalizeDecimalStr(val) {
    const s = val === null || val === undefined ? '' : String(val);
    if (/^-?\d+\.\d+$/.test(s)) {
        return s.replace(/(\.\d*?[1-9])0+$/, '$1').replace(/\.0+$/, '');
    }
    return s;
}

function setParamDraft(paramId, value) {
    const pid = String(paramId);
    const confirmed = _paramsData?.values?.[pid]?.value;
    const valStr = value === null || value === undefined ? '' : String(value);
    if (confirmed !== undefined && _normalizeDecimalStr(confirmed) === _normalizeDecimalStr(valStr)) {
        delete _paramsDrafts[pid];
    } else {
        _paramsDrafts[pid] = valStr;
    }
    if (Object.keys(_paramsDrafts).length === 0) {
        _paramsOnlyChanged = false;
    }
    _updateParamsActionBar();
    _updateParamsChangedFilterBtn();
}

function _updateParamsChangedFilterBtn() {
    const btn = document.getElementById('paramsChangedFilterBtn');
    if (!btn) return;
    const count = Object.keys(_paramsDrafts).length;
    btn.style.display = count > 0 ? '' : 'none';
    btn.className = `btn btn-sm dp-tool-btn ${_paramsOnlyChanged ? 'btn-primary' : 'btn-secondary'}`;
    btn.innerHTML = `<i class="mdi mdi-filter-outline"></i> Changes (${count})`;
}

function toggleParamsOnlyChanged() {
    _paramsOnlyChanged = !_paramsOnlyChanged;
    renderDeviceParameters();
}

function _updateParamsActionBar() {
    const count = Object.keys(_paramsDrafts).length;
    const floatingEl = document.getElementById('paramsFloatingApply');
    const countEl = document.getElementById('paramsFloatingCount');
    if (floatingEl) {
        floatingEl.style.display = count > 0 ? 'flex' : 'none';
    }
    if (countEl) {
        countEl.textContent = `${count} change${count === 1 ? '' : 's'}`;
    }
}

function _getConfirmedEntry(pid) {
    return _paramsData?.values?.[String(pid)] || null;
}

function _getConfirmedValue(pid) {
    return _getConfirmedEntry(pid)?.value;
}

function _formatParamTimestamp(isoStr) {
    if (!isoStr) return '';
    try {
        if (typeof formatDateTimeValue === 'function') {
            return formatDateTimeValue(isoStr, { withSeconds: true });
        }
        const d = new Date(isoStr);
        return Number.isNaN(d.getTime()) ? isoStr : d.toLocaleString();
    } catch (_) {
        return isoStr;
    }
}

function _getPendingEntry(pid) {
    return _paramsData?.pending?.[String(pid)] || null;
}

function _getEffectiveValue(pid) {
    const key = String(pid);
    if (Object.prototype.hasOwnProperty.call(_paramsDrafts, key)) return _paramsDrafts[key];
    const pend = _getPendingEntry(key);
    if (pend) return pend.value;
    const conf = _getConfirmedValue(key);
    return conf !== undefined ? String(conf) : '';
}

function _getPendingReadEntry(pid) {
    return _paramsData?.pending_reads?.[String(pid)] || null;
}

function _renderPendingReadBadge(pid) {
    const readEntry = _getPendingReadEntry(pid);
    if (!readEntry) return '';
    const isSent = readEntry.status === 'sent';
    const cls = isSent ? 'dp-badge dp-badge-sent' : 'dp-badge dp-badge-reading';
    const label = isSent ? 'Reading (Sent)…' : 'Reading (Pending)…';
    return `<span class="${cls}"><i class="mdi mdi-sync mdi-spin"></i> ${label}</span>`;
}

function _renderPendingBadge(pid) {
    const pend = _getPendingEntry(pid);
    if (!pend) return '';
    const isSent = pend.status === 'sent';
    const cls = isSent ? 'dp-badge dp-badge-sent' : 'dp-badge dp-badge-pending';
    const label = isSent ? 'Sent →' : 'Pending →';
    const valDisp = pend.value === '' ? '(clear)' : pend.value;
    return `<span class="${cls}">${label} ${_esc(valDisp)} <button type="button" class="dp-badge-cancel" onclick="cancelPendingParamCommand(${pend.command_id}, 'Pending write')" title="Cancel pending write command"><i class="mdi mdi-close"></i></button></span>`;
}

function _checkParamDependency(param) {
    const dep = param.depends_on;
    if (!dep) return { met: true, reason: '' };
    const parentVal = _getEffectiveValue(dep.id);
    if (parentVal === '') return { met: true, reason: '' };
    if (dep.eq !== undefined && parentVal !== String(dep.eq)) {
        return { met: false, reason: dep.reason || `Requires #${dep.id} = ${dep.eq}` };
    }
    if (dep.neq !== undefined && parentVal === String(dep.neq)) {
        return { met: false, reason: dep.reason || `Requires #${dep.id} ≠ ${dep.neq}` };
    }
    if (Array.isArray(dep.in) && !dep.in.map(String).includes(parentVal)) {
        return { met: false, reason: dep.reason || `Requires #${dep.id} in [${dep.in.join(', ')}]` };
    }
    return { met: true, reason: '' };
}

function _renderScalarInput(param, disabled = false) {
    const pid = String(param.id);
    const val = _getEffectiveValue(pid);
    const isDirty = Object.prototype.hasOwnProperty.call(_paramsDrafts, pid);
    const dirtyCls = isDirty ? ' dp-input-dirty' : '';
    const disAttr = disabled ? ' disabled' : '';

    if (param.type === 'bool') {
        const checked = val === '1' || val.toLowerCase() === 'true';
        return `
            <div class="dp-bool-wrap">
                <label class="toggle-switch" title="${checked ? 'Enabled (1)' : 'Disabled (0)'}">
                    <input type="checkbox" ${checked ? 'checked' : ''}${disAttr} onchange="setParamDraft('${pid}', this.checked ? '1' : '0'); renderDeviceParameters();">
                    <span class="toggle-slider"></span>
                </label>
                <span class="dp-bool-label${checked ? ' is-on' : ''}">${checked ? 'ON' : 'OFF'}</span>
            </div>
        `;
    }

    if (param.type === 'enum') {
        const optionList = param.options || [];
        const hasMatch = val !== '' && optionList.some(o => String(o.value) === String(val));
        const opts = optionList.map(o =>
            `<option value="${_esc(o.value)}"${String(val) === String(o.value) ? ' selected' : ''}>${_esc(o.label)}</option>`
        ).join('');
        const extraOpt = (val !== '' && !hasMatch)
            ? `<option value="${_esc(val)}" selected>${_esc(val)} (Device value)</option>`
            : '';
        const placeholder = val === '' ? '<option value="">— Unknown / Select —</option>' : '';
        return `
            <select class="form-input dp-input dp-input-enum${dirtyCls}"${disAttr} onchange="setParamDraft('${pid}', this.value); renderDeviceParameters();">
                ${placeholder}${opts}${extraOpt}
            </select>
        `;
    }

    if (param.type === 'int' || param.type === 'float') {
        const minAttr = param.min !== undefined ? `min="${param.min}"` : '';
        const maxAttr = param.max !== undefined ? `max="${param.max}"` : '';
        const stepAttr = param.type === 'float' ? 'step="any"' : '';
        const unit = param.unit ? `<span class="dp-unit">${_esc(param.unit)}</span>` : '';
        return `
            <div class="dp-row-actions">
                <input type="number" data-param-focus="${pid}" class="form-input dp-input dp-input-int${dirtyCls}" value="${_esc(val)}" ${minAttr} ${maxAttr} ${stepAttr}${disAttr} placeholder="—" oninput="setParamDraft('${pid}', this.value)">
                ${unit}
            </div>
        `;
    }

    return `<input type="text" data-param-focus="${pid}" class="form-input dp-input dp-input-str${dirtyCls}" value="${_esc(val)}"${disAttr} placeholder="—" oninput="setParamDraft('${pid}', this.value)">`;
}

function _getListSlots(param) {
    const startId = Number(param.start_id);
    const count = Number(param.count || 0);
    const slots = [];
    for (let i = 0; i < count; i++) {
        const pid = String(startId + i);
        const conf = _getConfirmedValue(pid);
        const pend = _getPendingEntry(pid);
        const hasDraft = Object.prototype.hasOwnProperty.call(_paramsDrafts, pid);
        const eff = _getEffectiveValue(pid);
        if ((conf !== undefined && conf !== '') || pend || hasDraft) {
            slots.push({ idx: i, pid, conf, pend, eff, hasDraft });
        }
    }
    return slots;
}

function addListParamSlot(listId) {
    const param = (_paramsData?.schema || []).find(p => p.id === listId);
    if (!param) return;
    const startId = Number(param.start_id);
    const count = Number(param.count || 0);
    for (let i = 0; i < count; i++) {
        const pid = String(startId + i);
        if (_getEffectiveValue(pid) === '' && !Object.prototype.hasOwnProperty.call(_paramsDrafts, pid)) {
            _paramsDrafts[pid] = '';
            renderDeviceParameters();
            const el = document.querySelector(`#deviceParamsBody [data-param-focus="${CSS.escape(pid)}"]`);
            if (el) el.focus();
            return;
        }
    }
    showAlert(`All ${count} slots for ${param.label} are in use`, 'warning');
}

function readNextListBatch(listId, batchSize = 10) {
    const param = (_paramsData?.schema || []).find(p => p.id === listId);
    if (!param) return;
    const startId = Number(param.start_id);
    const count = Number(param.count || 0);
    const offset = _paramsListReadStart[listId] || 0;
    const ids = [];
    for (let i = offset; i < Math.min(offset + batchSize, count); i++) {
        ids.push(String(startId + i));
    }
    _paramsListReadStart[listId] = (offset + batchSize) >= count ? 0 : offset + batchSize;
    if (ids.length > 0) {
        readParamIds(ids, `${param.label} (slots ${offset + 1}–${offset + ids.length})`);
    }
}

function _renderListParam(param) {
    const slots = _getListSlots(param);
    const batchOffset = _paramsListReadStart[param.id] || 0;
    const batchEnd = Math.min(batchOffset + 10, Number(param.count || 0));
    const isSmsMode = _paramsTransport === 'sms' && Boolean(_paramsData?.sms_available);
    const dep = _checkParamDependency(param);
    const readSlotBtnHtml = isSmsMode
        ? ''
        : `<button type="button" class="btn btn-sm btn-secondary" onclick="readNextListBatch('${_esc(param.id)}', 10)"><i class="mdi mdi-download-outline"></i> Read Slots ${batchOffset + 1}–${batchEnd}</button>`;
    const depBadge = !dep.met
        ? `<span class="dp-dep-badge"><i class="mdi mdi-lock-outline"></i> ${_esc(dep.reason)}</span>`
        : '';

    const rowsHtml = slots.length === 0
        ? `<div class="dp-list-empty">No populated entries cached. Click "Read Slots" to fetch from device or "+ Add" to configure one.</div>`
        : slots.map(s => {
            const dirtyCls = s.hasDraft ? ' dp-input-dirty' : '';
            const confEntry = _getConfirmedEntry(s.pid);
            const confTitle = confEntry?.updated_at ? ` title="Updated: ${_esc(_formatParamTimestamp(confEntry.updated_at))}"` : '';
            const confText = s.conf !== undefined && s.conf !== '' ? `<span class="dp-confirmed-text"${confTitle}>Current: <code>${_esc(s.conf)}</code></span>` : '';
            const readEntry = _getPendingReadEntry(s.pid);
            const isReading = Boolean(readEntry);
            const isSmsSlot = _paramsTransport === 'sms' && Boolean(_paramsData?.sms_available);
            const slotReadBtn = isSmsSlot
                ? ''
                : `<button type="button" class="btn btn-sm btn-secondary dp-icon-btn" title="${isReading ? 'Click to cancel pending read' : `Read slot ${s.pid}`}" onclick="${isReading ? `cancelPendingParamCommand(${readEntry.command_id}, 'Pending read')` : `readParamIds(['${s.pid}'], 'slot ${s.pid}')`}"><i class="mdi ${isReading ? 'mdi-loading mdi-spin' : 'mdi-refresh'}"></i></button>`;
            return `
                <div class="dp-list-slot">
                    <span class="dp-slot-id">#${s.idx + 1} (${s.pid})</span>
                    <input type="text" data-param-focus="${s.pid}" class="form-input dp-input dp-input-slot${dirtyCls}" value="${_esc(s.eff)}" ${!dep.met ? 'disabled' : ''} placeholder="${_esc(param.placeholder || '')}" oninput="setParamDraft('${s.pid}', this.value)">
                    ${confText}
                    ${_renderPendingReadBadge(s.pid)}
                    ${_renderPendingBadge(s.pid)}
                    ${slotReadBtn}
                    <button type="button" class="btn btn-sm btn-danger dp-icon-btn" ${!dep.met ? 'disabled' : ''} title="Clear slot ${s.pid}" onclick="setParamDraft('${s.pid}', ''); renderDeviceParameters();"><i class="mdi mdi-close"></i></button>
                </div>
            `;
        }).join('');

    return `
        <div class="dp-list-card${!dep.met ? ' dp-row-disabled' : ''}">
            <div class="dp-list-header">
                <div>
                    <div class="dp-list-title">${_esc(param.label)} <span class="dp-list-range">(${param.start_id}–${param.start_id + param.count - 1})</span></div>
                    <div class="dp-row-desc">${_esc(param.description || '')}</div>
                    ${depBadge ? `<div class="dp-row-meta">${depBadge}</div>` : ''}
                </div>
                <div class="dp-row-actions">
                    ${readSlotBtnHtml}
                    <button type="button" class="btn btn-sm btn-primary" ${!dep.met ? 'disabled' : ''} onclick="addListParamSlot('${_esc(param.id)}')">
                        <i class="mdi mdi-plus"></i> Add
                    </button>
                </div>
            </div>
            ${rowsHtml}
        </div>
    `;
}

function readCustomParamId() {
    const idEl = document.getElementById('customParamIdInput');
    const pid = (idEl?.value || '').trim();
    if (!/^\d+$/.test(pid)) {
        showAlert('Enter a numeric Parameter ID', 'error');
        return;
    }
    readParamIds([pid], `#${pid}`);
}

function stageCustomParamValue() {
    const idEl = document.getElementById('customParamIdInput');
    const valEl = document.getElementById('customParamValInput');
    const pid = (idEl?.value || '').trim();
    if (!/^\d+$/.test(pid)) {
        showAlert('Enter a numeric Parameter ID', 'error');
        return;
    }
    _paramsDrafts[pid] = valEl?.value ?? '';
    _updateParamsActionBar();
    showAlert(`Staged #${pid} = "${_paramsDrafts[pid]}" (click Apply Changes to send)`, 'info');
}

function onParamsSearchInput(val) {
    _paramsSearch = val;
    clearTimeout(_paramsSearchTimer);
    _paramsSearchTimer = setTimeout(() => {
        renderDeviceParameters();
    }, 150);
}

function toggleParamCategory(cat) {
    if (_paramsExpandedCats.has(cat)) {
        _paramsExpandedCats.delete(cat);
    } else {
        _paramsExpandedCats.add(cat);
    }
    renderDeviceParameters();
}

function renderDeviceParameters() {
    const container = document.getElementById('deviceParamsBody');
    if (!container || !_paramsData) return;

    // Preserve scroll position & focus across re-renders
    const scroller = container.closest('.modal-scrollable');
    const prevScrollTop = scroller ? scroller.scrollTop : null;
    const activeEl = document.activeElement;
    const focusKey = activeEl && container.contains(activeEl) ? activeEl.getAttribute('data-param-focus') : null;
    const selStart = focusKey && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
    const selEnd = focusKey && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;

    const { model, firmware, available_models = [], schema = [], has_pending_reads, pending_detect_command_id } = _paramsData;

    const modelOpts = '<option value="">— Select Teltonika Model —</option>' +
        available_models.map(m =>
            `<option value="${_esc(m.id)}"${model === m.id ? ' selected' : ''}>${_esc(m.label)}</option>`
        ).join('');

    const fwBadge = firmware
        ? `<div class="dp-fw-badge" title="${_esc(firmware)}"><i class="mdi mdi-chip"></i> ${_esc(firmware)}</div>`
        : '';

    const offlineBanner = _paramsConnectionLost
        ? `<div class="dp-pending-banner" style="background:rgba(245,158,11,0.14);color:#f59e0b;"><span class="loading"></span> Connection lost — retrying automatically…</div>`
        : '';

    const pendingBanner = (has_pending_reads || Object.keys(_paramsData.pending || {}).length > 0 || Object.keys(_paramsData.pending_reads || {}).length > 0)
        ? `<div class="dp-pending-banner"><span class="loading"></span> Waiting for device command acknowledgement… (auto-refreshing)</div>`
        : '';

    const isSmsMode = _paramsTransport === 'sms' && Boolean(_paramsData.sms_available);
    const detectBtnHtml = isSmsMode
        ? ''
        : (pending_detect_command_id
            ? `<button type="button" class="btn btn-sm btn-danger dp-tool-btn" onclick="cancelPendingParamCommand(${pending_detect_command_id}, 'Auto-detect')" title="Cancel pending getver auto-detect"><i class="mdi mdi-loading mdi-spin"></i> Cancel Detect</button>`
            : `<button type="button" class="btn btn-sm btn-secondary dp-tool-btn" onclick="autoDetectParamModel()" title="Send getver to detect firmware/model"><i class="mdi mdi-auto-fix"></i> Auto-detect</button>`);
    const reparseBtnHtml = isSmsMode
        ? ''
        : `<button type="button" class="btn btn-sm btn-secondary dp-tool-btn" onclick="reparseDeviceParameters()" title="Re-parse already received getparam/setparam responses from command history"><i class="mdi mdi-history"></i> Re-parse</button>`;

    const draftCount = Object.keys(_paramsDrafts).length;
    if (draftCount === 0) _paramsOnlyChanged = false;
    const pendingCount = new Set([
        ...Object.keys(_paramsData.pending || {}),
        ...Object.keys(_paramsData.pending_reads || {}),
    ]).size;
    if (pendingCount === 0) _paramsOnlyPending = false;

    const schemaIdSet = new Set();
    schema.forEach(p => {
        if (p.type === 'list') {
            const sId = Number(p.start_id);
            const cnt = Number(p.count || 0);
            for (let i = 0; i < cnt; i++) schemaIdSet.add(String(sId + i));
        } else {
            schemaIdSet.add(String(p.id));
        }
    });

    const extraIds = new Set([
        ...Object.keys(_paramsData.values || {}),
        ...Object.keys(_paramsData.pending || {}),
        ...Object.keys(_paramsData.pending_reads || {}),
        ...Object.keys(_paramsDrafts || {}),
    ]);
    const customSchemaItems = Array.from(extraIds)
        .filter(pid => /^\d+$/.test(pid) && !schemaIdSet.has(pid))
        .sort((a, b) => Number(a) - Number(b))
        .map(pid => ({
            id: pid,
            category: 'Custom Parameters',
            label: `Custom Parameter #${pid}`,
            type: 'string',
            description: 'Custom Parameter ID outside the default model catalog.',
        }));
    const fullSchema = [...schema, ...customSchemaItems];

    const changedFilterBtnHtml = `<button type="button" id="paramsChangedFilterBtn" class="btn btn-sm dp-tool-btn ${_paramsOnlyChanged ? 'btn-primary' : 'btn-secondary'}" style="display:${draftCount > 0 ? '' : 'none'};" onclick="toggleParamsOnlyChanged()"><i class="mdi mdi-filter-outline"></i> Changes (${draftCount})</button>`;
    const pendingFilterBtnHtml = pendingCount > 0
        ? `<button type="button" id="paramsPendingFilterBtn" class="btn btn-sm dp-tool-btn ${_paramsOnlyPending ? 'btn-primary' : 'btn-secondary'}" onclick="toggleParamsOnlyPending()"><i class="mdi mdi-clock-outline"></i> Pending (${pendingCount})</button>`
        : '';

    const subToolbarHtml = (model && fullSchema.length > 0) ? `
        <div class="dp-toolbar-sub">
            <div class="dp-search-wrap">
                <i class="mdi mdi-magnify"></i>
                <input type="search" data-param-focus="__search__" class="form-input dp-input dp-input-search" placeholder="Search ID or name…" value="${_esc(_paramsSearch)}" oninput="onParamsSearchInput(this.value)">
            </div>
            ${changedFilterBtnHtml}
            ${pendingFilterBtnHtml}
        </div>
    ` : '';

    const smsAuthFields = _paramsData.sms_auth_fields || [];
    const hasPwField = smsAuthFields.some(f => f.type === 'password');
    const smsAuthInputsHtml = smsAuthFields.map(f => {
        const val = _paramsSmsAuth[f.key] || '';
        const inputType = f.type === 'password' ? (_paramsShowSmsPw ? 'text' : 'password') : 'text';
        const width = f.type === 'password' ? '130px' : '120px';
        const autoAttr = f.type === 'password' ? 'new-password' : 'off';
        return `<input type="${inputType}" name="device_${_esc(f.key)}" autocomplete="${autoAttr}" data-lpignore="true" data-1p-ignore="true" data-bwignore="true" readonly onfocus="this.removeAttribute('readonly')" data-param-focus="__sms_${_esc(f.key)}__" class="form-input dp-input" style="width:${width};" placeholder="${_esc(f.placeholder || f.label)}" value="${_esc(val)}" oninput="_paramsSmsAuth['${_esc(f.key)}']=this.value">`;
    }).join('');
    const smsPwToggleHtml = hasPwField
        ? `<button type="button" class="btn btn-sm btn-secondary dp-icon-btn" onclick="_paramsShowSmsPw=!_paramsShowSmsPw; renderDeviceParameters();" title="${_paramsShowSmsPw ? 'Hide password' : 'Show password'}"><i class="mdi ${_paramsShowSmsPw ? 'mdi-eye-off-outline' : 'mdi-eye-outline'}"></i></button>`
        : '';
    const smsSaveBtnHtml = smsAuthFields.length > 0
        ? `<button type="button" class="btn btn-sm btn-secondary dp-tool-btn" onclick="saveParamSmsAuth()" title="Save SMS credentials for this device"><i class="mdi mdi-content-save-outline"></i> Save</button>`
        : '';

    const smsToggleHtml = _paramsData.sms_available ? `
        <div class="dp-toolbar-sub">
            <span class="dp-toolbar-label">Send via:</span>
            <button type="button" class="btn btn-sm dp-tool-btn ${_paramsTransport === 'gprs' ? 'btn-primary' : 'btn-secondary'}" onclick="_paramsTransport='gprs'; renderDeviceParameters();">
                <i class="mdi mdi-lan-connect"></i> GPRS
            </button>
            <button type="button" class="btn btn-sm dp-tool-btn ${_paramsTransport === 'sms' ? 'btn-primary' : 'btn-secondary'}" onclick="_paramsTransport='sms'; renderDeviceParameters();" title="Send commands via SMS to ${_esc(_paramsData.sim_phone_number || '')}">
                <i class="mdi mdi-message-text-outline"></i> SMS (${_esc(_paramsData.sim_phone_number || 'SIM')})
            </button>
            ${_paramsTransport === 'sms' ? `${smsAuthInputsHtml}${smsPwToggleHtml}${smsSaveBtnHtml}` : ''}
        </div>
    ` : '';

    const headerHtml = `
        <div class="dp-toolbar">
            <div class="dp-toolbar-row">
                <div class="dp-toolbar-group">
                    <label class="dp-toolbar-label">Model</label>
                    <select class="form-input dp-input dp-input-model" style="height:32px;" onchange="onParamModelChange(this.value)">
                        ${modelOpts}
                    </select>
                </div>
                <div class="dp-toolbar-actions">
                    ${detectBtnHtml}
                    ${reparseBtnHtml}
                    <button type="button" class="btn btn-sm btn-secondary dp-tool-btn" onclick="triggerImportCfgFile()" title="Import values from a Teltonika .cfg file">
                        <i class="mdi mdi-file-upload-outline"></i> Import .cfg
                    </button>
                    <input type="file" id="paramsCfgFileInput" accept=".cfg,.txt,.gz" style="display:none;" onchange="handleImportCfgFile(this.files?.[0])">
                </div>
            </div>
            ${fwBadge}
            ${smsToggleHtml}
            ${subToolbarHtml}
        </div>
        ${offlineBanner}
        ${pendingBanner}
    `;

    if (!model || schema.length === 0) {
        container.innerHTML = headerHtml + `
            <div class="dp-empty-box">
                <i class="mdi mdi-tune-variant"></i>
                Select a Teltonika model above (or click <strong>Auto-detect</strong>) to load its parameter list.
            </div>
        `;
        _updateParamsActionBar();
        return;
    }

    const q = _paramsSearch.trim().toLowerCase();

    const filtered = fullSchema.filter(p => {
        if (_paramsOnlyChanged) {
            if (p.type === 'list') {
                const startId = Number(p.start_id);
                const count = Number(p.count || 0);
                let hasListDraft = false;
                for (let i = 0; i < count; i++) {
                    if (Object.prototype.hasOwnProperty.call(_paramsDrafts, String(startId + i))) {
                        hasListDraft = true;
                        break;
                    }
                }
                if (!hasListDraft) return false;
            } else if (!Object.prototype.hasOwnProperty.call(_paramsDrafts, String(p.id))) {
                return false;
            }
        }
        if (_paramsOnlyPending) {
            if (p.type === 'list') {
                const startId = Number(p.start_id);
                const count = Number(p.count || 0);
                let hasListPending = false;
                for (let i = 0; i < count; i++) {
                    const pidStr = String(startId + i);
                    if (_getPendingEntry(pidStr) || _getPendingReadEntry(pidStr)) {
                        hasListPending = true;
                        break;
                    }
                }
                if (!hasListPending) return false;
            } else {
                const pidStr = String(p.id);
                if (!_getPendingEntry(pidStr) && !_getPendingReadEntry(pidStr)) return false;
            }
        }
        if (!q) return true;
        return String(p.id).toLowerCase().includes(q)
            || (p.label || '').toLowerCase().includes(q)
            || (p.description || '').toLowerCase().includes(q);
    });

    // Group filtered items by category
    const byCat = {};
    filtered.forEach(p => {
        (byCat[p.category] = byCat[p.category] || []).push(p);
    });

    const forceExpand = Boolean(q || _paramsOnlyChanged || _paramsOnlyPending);

    const sectionsHtml = Object.entries(byCat).map(([cat, items]) => {
        const isExpanded = forceExpand || _paramsExpandedCats.has(cat);
        const categoryIds = [];
        items.forEach(p => {
            if (p.type === 'list') {
                const startId = Number(p.start_id);
                const firstBatch = Math.min(10, Number(p.count || 0));
                for (let i = 0; i < firstBatch; i++) {
                    categoryIds.push(String(startId + i));
                }
            } else {
                categoryIds.push(String(p.id));
            }
        });
        const pendingCatCmdIds = [...new Set(
            categoryIds
                .map(pid => _getPendingReadEntry(pid)?.command_id)
                .filter(Boolean)
        )];
        const readCatBtn = (!isSmsMode && categoryIds.length > 0)
            ? (pendingCatCmdIds.length > 0
                ? `<button type="button" class="btn btn-sm btn-danger dp-cat-read-btn" title="Click to cancel pending category read" onclick='event.stopPropagation(); cancelPendingParamCommands(${JSON.stringify(pendingCatCmdIds)}, ${JSON.stringify(cat + " read")})'><i class="mdi mdi-loading mdi-spin"></i> Cancel Read</button>`
                : `<button type="button" class="btn btn-sm btn-secondary dp-cat-read-btn" onclick='event.stopPropagation(); readParamIds(${JSON.stringify(categoryIds)}, ${JSON.stringify(cat)})'><i class="mdi mdi-download-outline"></i> Read Category</button>`)
            : '';

        const listItems = isExpanded ? items.filter(p => p.type === 'list').map(_renderListParam).join('') : '';
        const scalarRows = isExpanded ? items.filter(p => p.type !== 'list').map(p => {
            const pid = String(p.id);
            const confEntry = _getConfirmedEntry(pid);
            const conf = confEntry?.value;
            const confTitle = confEntry?.updated_at ? ` title="Updated: ${_esc(_formatParamTimestamp(confEntry.updated_at))}"` : '';
            const confHtml = conf !== undefined
                ? `<span class="dp-confirmed-text"${confTitle}>Confirmed: <code>${_esc(conf === '' ? '(empty)' : conf)}</code></span>`
                : `<span class="dp-confirmed-text">Not read yet</span>`;
            const critBadge = p.critical
                ? `<span title="Connectivity-critical parameter" class="dp-crit-icon"><i class="mdi mdi-alert-outline"></i></span>`
                : '';
            const readEntry = _getPendingReadEntry(pid);
            const isReading = Boolean(readEntry);
            const dep = _checkParamDependency(p);
            const depBadge = !dep.met
                ? `<span class="dp-dep-badge"><i class="mdi mdi-lock-outline"></i> ${_esc(dep.reason)}</span>`
                : '';
            return `
                <div class="dp-row${!dep.met ? ' dp-row-disabled' : ''}">
                    <div class="dp-row-info">
                        <div class="dp-row-title">
                            <span class="dp-param-id">#${_esc(pid)}</span>
                            ${_esc(p.label)}${critBadge}
                        </div>
                        <div class="dp-row-desc">${_esc(p.description || '')}</div>
                        <div class="dp-row-meta">
                            ${confHtml}
                            ${depBadge}
                            ${_renderPendingReadBadge(pid)}
                            ${_renderPendingBadge(pid)}
                        </div>
                    </div>
                    <div class="dp-row-actions">
                        ${_renderScalarInput(p, !dep.met)}
                        ${isSmsMode ? '' : `<button type="button" class="btn btn-sm btn-secondary dp-icon-btn" title="${isReading ? 'Click to cancel pending read' : `Read parameter ${pid}`}" onclick="${isReading ? `cancelPendingParamCommand(${readEntry.command_id}, 'Pending read')` : `readParamIds(['${pid}'], '#${pid}')`}">
                            <i class="mdi ${isReading ? 'mdi-loading mdi-spin' : 'mdi-refresh'}"></i>
                        </button>`}
                    </div>
                </div>
            `;
        }).join('') : '';

        return `
            <div class="dp-cat-card">
                <div class="dp-cat-header" onclick="toggleParamCategory('${_esc(cat)}')">
                    <div class="dp-cat-title">
                        <i class="mdi ${isExpanded ? 'mdi-chevron-down' : 'mdi-chevron-right'}"></i>
                        <h4>${_esc(cat)}</h4>
                        <span class="dp-cat-count">(${items.length})</span>
                    </div>
                    ${readCatBtn}
                </div>
                ${isExpanded ? `<div class="${listItems && !scalarRows ? 'dp-cat-list-pad' : ''}">${listItems}${scalarRows}</div>` : ''}
            </div>
        `;
    }).join('');

    const customParamBarHtml = `
        <div class="dp-custom-bar">
            <span class="dp-toolbar-label">Custom ID:</span>
            <input type="text" id="customParamIdInput" data-param-focus="__custom_id__" class="form-input dp-input dp-input-custom-id" placeholder="e.g. 108">
            ${isSmsMode ? '' : `<button type="button" class="btn btn-sm btn-secondary" onclick="readCustomParamId()"><i class="mdi mdi-download-outline"></i> Read ID</button>`}
            <input type="text" id="customParamValInput" data-param-focus="__custom_val__" class="form-input dp-input dp-input-custom-val" placeholder="New value (optional)">
            <button type="button" class="btn btn-sm btn-secondary" onclick="stageCustomParamValue()"><i class="mdi mdi-plus"></i> Stage</button>
        </div>
    `;

    const floatingApplyHtml = `
        <div class="dp-floating-apply" id="paramsFloatingApply" style="display:${draftCount > 0 ? 'flex' : 'none'};">
            <div class="dp-floating-apply-inner">
                <span class="dp-floating-count" id="paramsFloatingCount">${draftCount} change${draftCount === 1 ? '' : 's'}</span>
                <button type="button" class="btn btn-sm btn-secondary dp-tool-btn" onclick="discardParamDrafts()" title="Discard staged parameter changes">
                    <i class="mdi mdi-close"></i> Discard
                </button>
                <button type="button" class="btn btn-sm btn-primary dp-tool-btn" onclick="applyParamDrafts()" title="Send setparam command(s)">
                    <i class="mdi mdi-send"></i> Apply Changes
                </button>
            </div>
        </div>
    `;

    container.innerHTML = headerHtml + (sectionsHtml || '<div class="dp-state-msg">No matching parameters</div>') + customParamBarHtml + floatingApplyHtml;
    _updateParamsActionBar();

    if (scroller && prevScrollTop !== null) {
        scroller.scrollTop = prevScrollTop;
    }

    if (focusKey) {
        const restored = container.querySelector(`[data-param-focus="${CSS.escape(focusKey)}"]`);
        if (restored) {
            restored.focus();
            if (selStart !== null && typeof restored.setSelectionRange === 'function') {
                try { restored.setSelectionRange(selStart, selEnd ?? selStart); } catch (_) {}
            }
        }
    }
}
