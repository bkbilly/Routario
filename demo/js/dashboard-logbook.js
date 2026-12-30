/**
 * dashboard-logbook.js
 * Logbook modal — Entries / Fuel / Maintenance tabs per vehicle.
 */

// ── State ─────────────────────────────────────────────────────────────────────
let _logbookDeviceId  = null;
let _logbookEntries   = [];
let _editingEntryId   = null;

let _fuelLogs         = [];
let _editingFuelLogId = null;

function _lbMoney(amount, digits = 2) {
    return typeof fmtMoney === 'function' ? fmtMoney(amount, userCurrency(), digits) : `€${Number(amount || 0).toFixed(digits)}`;
}

function _lbMoneySnapshot(amount, record, digits = 2) {
    return typeof fmtMoneyAtRate === 'function'
        ? fmtMoneyAtRate(amount, record?.currency || userCurrency(), record?.exchange_rate || 1, digits)
        : _lbMoney(amount, digits);
}

function _lbMoneyInput(amount, digits = 2) {
    return typeof currencyInputValue === 'function' ? currencyInputValue(amount, digits) : (amount ?? '');
}

function _lbMoneyFromInput(id) {
    const value = document.getElementById(id)?.value;
    return typeof currencyInputToBase === 'function' ? currencyInputToBase(value) : (value === '' ? null : Number(value));
}

function _lbCurrentOdometer(device, fallback = '') {
    const value = device?.state?.total_odometer ?? device?.total_odometer ?? fallback;
    if (value === '' || value == null) return fallback;
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
}

function _lbDeviceFuelType() {
    const dev = devices.find(d => d.id === _logbookDeviceId);
    const ft = dev?.fuel_type || 'fuel';
    return ['fuel', 'ev', 'hybrid', 'none'].includes(ft) ? ft : 'fuel';
}

function _lbModalEnergyType() {
    const ft = _lbDeviceFuelType();
    if (ft === 'ev') return 'ev';
    if (ft === 'hybrid') {
        const val = document.getElementById('lbFuelEnergyType')?.value;
        return val === 'ev' ? 'ev' : 'fuel';
    }
    return 'fuel';
}

function _lbApplyFuelTabLabels() {
    const ft = _lbDeviceFuelType();
    const tFn = (k, fb) => (typeof t === 'function' ? t(k, fb) : fb);
    const iconEl = document.getElementById('lbTabFuelIcon');
    const tabLbl = document.getElementById('lbTabFuelLabel');
    const btnLbl = document.getElementById('lbAddFuelBtnLabel');
    const amtHdr = document.getElementById('lbFuelAmountHeader');
    const prcHdr = document.getElementById('lbFuelPriceHeader');
    const conHdr = document.getElementById('lbFuelConsHeader');

    if (ft === 'ev') {
        if (iconEl) iconEl.className = 'mdi mdi-ev-station';
        if (tabLbl) tabLbl.textContent = tFn('dashboard.logbook.charging', 'Charging');
        if (btnLbl) btnLbl.textContent = tFn('dashboard.logbook.addCharge', 'Add Charge');
        if (amtHdr) amtHdr.textContent = tFn('dashboard.logbook.kwh', 'kWh');
        if (prcHdr) prcHdr.textContent = tFn('dashboard.logbook.pricePerKwhShort', 'Price/kWh');
        if (conHdr) conHdr.textContent = 'kWh/100km';
    } else if (ft === 'hybrid') {
        if (iconEl) iconEl.className = 'mdi mdi-ev-plug-type2';
        if (tabLbl) tabLbl.textContent = tFn('dashboard.logbook.fuelAndCharging', 'Fuel & Charging');
        if (btnLbl) btnLbl.textContent = tFn('dashboard.logbook.addEnergyLog', 'Add Log');
        if (amtHdr) amtHdr.textContent = tFn('dashboard.logbook.amount', 'Amount');
        if (prcHdr) prcHdr.textContent = tFn('dashboard.logbook.unitPrice', 'Unit Price');
        if (conHdr) conHdr.textContent = tFn('dashboard.logbook.consumption', 'Consumption');
    } else {
        if (iconEl) iconEl.className = 'mdi mdi-gas-station';
        if (tabLbl) tabLbl.textContent = tFn('dashboard.logbook.fuel', 'Fuel');
        if (btnLbl) btnLbl.textContent = tFn('dashboard.logbook.addFillUp', 'Add Fill-up');
        if (amtHdr) amtHdr.textContent = tFn('dashboard.logbook.litres', 'Litres');
        if (prcHdr) prcHdr.textContent = tFn('dashboard.logbook.pricePerL', 'Price/L');
        if (conHdr) conHdr.textContent = 'L/100km';
    }
}

function _syncFuelModalLabels() {
    const isEv = _lbModalEnergyType() === 'ev';
    const isNew = !document.getElementById('lbFuelLogId')?.value;
    const tFn = (k, fb) => (typeof t === 'function' ? t(k, fb) : fb);
    const titleEl = document.getElementById('lbFuelModalTitle');
    const amtLbl = document.getElementById('lbFuelAmountLabel');
    if (titleEl) {
        titleEl.textContent = isEv
            ? (isNew ? tFn('dashboard.logbook.addCharge', 'Add Charge') : tFn('dashboard.logbook.editCharge', 'Edit Charge'))
            : (isNew ? tFn('dashboard.logbook.addFillUp', 'Add Fill-up') : tFn('dashboard.logbook.editFillUp', 'Edit Fill-up'));
    }
    if (amtLbl) {
        amtLbl.textContent = isEv
            ? tFn('dashboard.logbook.kwhRequired', 'Energy (kWh) *')
            : tFn('dashboard.logbook.litresRequired', 'Litres *');
    }
    _lbApplyCurrencyLabels();
    _calcFuelModalLive();
}

function _lbApplyCurrencyLabels() {
    const cur = typeof userCurrency === 'function' ? userCurrency() : 'EUR';
    const entryLabel = document.getElementById('lbEntryPriceLabel');
    const fuelLabel = document.getElementById('lbFuelPriceLabel');
    const isEv = _lbModalEnergyType() === 'ev';
    const tFn = (k, fb) => (typeof t === 'function' ? t(k, fb) : fb);
    if (entryLabel) entryLabel.textContent = `Price (${cur})`;
    if (fuelLabel) {
        const base = isEv
            ? tFn('dashboard.logbook.pricePerKwh', 'Price per kWh')
            : tFn('dashboard.logbook.pricePerLitre', 'Price per litre');
        fuelLabel.textContent = `${base} (${cur})`;
    }
}

window.addEventListener('routario:currencychange', () => {
    _lbApplyCurrencyLabels();
    if (document.getElementById('logbookModal')?.classList.contains('active')) {
        if (_logbookEntries.length) _renderLogbookTable();
        if (_fuelLogs.length) _renderFuelTable();
    }
    if (document.getElementById('lbEntryModal')?.classList.contains('active')) {
        const entry = _editingEntryId ? _logbookEntries.find(e => e.id === _editingEntryId) : null;
        if (entry?.price != null) document.getElementById('lbEntryPrice').value = _lbMoneyInput(entry.price);
    }
    if (document.getElementById('lbFuelModal')?.classList.contains('active')) {
        const log = _editingFuelLogId ? _fuelLogs.find(l => l.id === _editingFuelLogId) : null;
        if (log?.price_per_liter != null) document.getElementById('lbFuelPrice').value = _lbMoneyInput(log.price_per_liter, 2);
    }
});

document.addEventListener('DOMContentLoaded', () => {
    const tabs = document.querySelector('.lb-tabs-scroll');
    if (!tabs) return;

    tabs.addEventListener('wheel', (event) => {
        if (tabs.scrollWidth <= tabs.clientWidth) return;

        const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
            ? event.deltaX
            : event.deltaY;
        if (!delta) return;

        const maxScroll = tabs.scrollWidth - tabs.clientWidth;
        const canScrollLeft = tabs.scrollLeft > 0;
        const canScrollRight = tabs.scrollLeft < maxScroll;
        if ((delta < 0 && !canScrollLeft) || (delta > 0 && !canScrollRight)) return;

        event.preventDefault();
        tabs.scrollLeft += delta;
    }, { passive: false });
});

// ── Open / Close ──────────────────────────────────────────────────────────────
function openLogbookModal(deviceId) {
    _logbookDeviceId = deviceId;
    _editingEntryId  = null;

    const device = devices.find(d => d.id === deviceId);
    const icon   = device ? (VEHICLE_ICONS[device.vehicle_type] || VEHICLE_ICONS['other']).emoji : '🚗';
    const name   = device ? device.name : `Device ${deviceId}`;

    document.getElementById('logbookModalTitle').textContent = `${icon} ${name}`;
    _lbApplyFuelTabLabels();
    _lbApplyCurrencyLabels();
    closeEntryModal();
    document.getElementById('logbookModal').classList.add('active');

    // Show/hide tabs based on permissions
    const entriesTabBtn = document.getElementById('lbTabEntries');
    const fuelTabBtn    = document.getElementById('lbTabFuel');
    const maintTabBtn   = document.getElementById('lbTabMaintenance');
    const hasFuel = hasPermission('manage_fuel') && _lbDeviceFuelType() !== 'none';
    if (entriesTabBtn) entriesTabBtn.style.display = hasPermission('manage_logbook')     ? '' : 'none';
    if (fuelTabBtn)    fuelTabBtn.style.display    = hasFuel                             ? '' : 'none';
    if (maintTabBtn)   maintTabBtn.style.display   = hasPermission('manage_maintenance') ? '' : 'none';

    const config    = device?.config || {};
    const alertRows = Array.isArray(config.alert_rows) ? config.alert_rows : [];
    const hasMaint  = alertRows.some(r => r.alertKey === 'maintenance_alert');

    // Open to the first available tab
    const firstTab = hasPermission('manage_logbook') ? 'entries'
                   : hasFuel                         ? 'fuel'
                   : (hasPermission('manage_maintenance') && hasMaint) ? 'maintenance'
                   : null;
    if (firstTab) {
        switchLbTab(firstTab);
    }
    _lbUpdateMaintenanceTabVisibility(device);
}

function closeLogbookModal() {
    document.getElementById('logbookModal').classList.remove('active');
    _logbookDeviceId = null;
    _editingEntryId  = null;
}

// ── Tab switching ─────────────────────────────────────────────────────────────
function switchLbTab(tabId, btn) {
    document.querySelectorAll('.lb-tab').forEach(el => el.classList.remove('active'));
    (btn || document.getElementById(`lbTab${tabId.charAt(0).toUpperCase() + tabId.slice(1)}`))?.classList.add('active');

    const entriesPanel = document.getElementById('lbPanelEntries') || document.getElementById('lbEntriesTable');
    const fuelPanel    = document.getElementById('lbPanelFuel');
    const maintPanel   = document.getElementById('lbPanelMaintenance');

    if (entriesPanel) entriesPanel.style.display = tabId === 'entries' ? '' : 'none';
    if (fuelPanel)    fuelPanel.style.display    = tabId === 'fuel' ? '' : 'none';
    if (maintPanel)   maintPanel.style.display   = tabId === 'maintenance' ? '' : 'none';

    document.getElementById('lbToggleFormBtn').style.display = tabId === 'entries' ? '' : 'none';
    document.getElementById('lbAddFuelBtn').style.display    = tabId === 'fuel' ? '' : 'none';

    if (tabId === 'entries')     _loadLogbookEntries();
    if (tabId === 'fuel')        _loadFuelLogs();
    if (tabId === 'maintenance') _renderMaintenanceStatus();
}

function _lbUpdateMaintenanceTabVisibility(device) {
    const config    = device?.config || {};
    const alertRows = Array.isArray(config.alert_rows) ? config.alert_rows : [];
    const hasMaint  = alertRows.some(r => r.alertKey === 'maintenance_alert');
    const btn = document.getElementById('lbTabMaintenance');
    if (btn) btn.style.display = (hasPermission('manage_maintenance') && hasMaint) ? '' : 'none';
}

// ── Entry modal ───────────────────────────────────────────────────────────────

function openEntryModal(logId = null) {
    _editingEntryId = logId || null;
    const entry = logId ? _logbookEntries.find(e => e.id === logId) : null;
    const isNew = !entry;

    document.getElementById('lbEntryModalTitle').textContent = isNew ? 'New Entry' : 'Edit Entry';
    document.getElementById('lbEntryError').textContent = '';

    if (isNew) {
        const now = new Date();
        const localIso = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        document.getElementById('lbEntryDate').value        = localIso;
        document.getElementById('lbEntryDescription').value = '';
        document.getElementById('lbEntryPrice').value       = '';
        document.getElementById('lbEntryFiles').value       = '';

        const device = devices.find(d => d.id === _logbookDeviceId);
        const odo = _lbCurrentOdometer(device);
        document.getElementById('lbEntryOdometer').value = odo !== '' ? parseFloat(odo).toFixed(1) : '';
    } else {
        document.getElementById('lbEntryDescription').value = entry.description;
        const localIso = new Date(new Date(entry.date).getTime()
            - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
        document.getElementById('lbEntryDate').value      = localIso;
        document.getElementById('lbEntryOdometer').value  = entry.odometer ?? '';
        document.getElementById('lbEntryPrice').value     = entry.price != null ? _lbMoneyInput(entry.price) : '';
        document.getElementById('lbEntryFiles').value     = '';
    }

    const saveBtn = document.getElementById('lbEntrySaveBtn');
    saveBtn.disabled = false;
    saveBtn.innerHTML = isNew
        ? '<i class="mdi mdi-plus"></i> Add'
        : '<i class="mdi mdi-content-save"></i> Save';

    document.getElementById('lbEntryDeleteBtn').style.display = isNew ? 'none' : 'inline-flex';
    document.getElementById('lbEntryModal').classList.add('active');
    setTimeout(() => document.getElementById('lbEntryDescription').focus(), 50);
}

function closeEntryModal() {
    document.getElementById('lbEntryModal')?.classList.remove('active');
    _editingEntryId = null;
}

async function _lbEntryDelete() {
    if (!_editingEntryId || !confirm('Delete this logbook entry?')) return;
    const id = _editingEntryId;
    try {
        const res = await apiFetch(
            `${API_BASE}/devices/${_logbookDeviceId}/logbook/${id}`,
            { method: 'DELETE' }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        closeEntryModal();
        _loadLogbookEntries();
    } catch (e) {
        document.getElementById('lbEntryError').textContent = 'Failed to delete: ' + e.message;
    }
}

// ── Entries tab ───────────────────────────────────────────────────────────────

async function _loadLogbookEntries() {
    const tbody = document.getElementById('logbookTableBody');
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--text-muted);">Loading…</td></tr>`;

    try {
        const res = await apiFetch(`${API_BASE}/devices/${_logbookDeviceId}/logbook`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        _logbookEntries = await res.json();
        _renderLogbookTable();
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--accent-danger);">Failed to load: ${e.message}</td></tr>`;
    }
}

function _renderLogbookTable() {
    const tbody = document.getElementById('logbookTableBody');

    if (!_logbookEntries.length) {
        tbody.innerHTML = `<tr class="table-state-row"><td colspan="6" style="text-align:center;padding:2.5rem;color:var(--text-muted);">
            <div style="font-size:2.5rem;margin-bottom:0.5rem;"><i class="mdi mdi-clipboard-list"></i></div>
            No logbook entries yet. Click <strong>New Entry</strong> to add one.
        </td></tr>`;
        return;
    }

    tbody.innerHTML = _logbookEntries.map(e => {
        const dt      = new Date(e.date);
        const date    = typeof formatDateValue === 'function' ? formatDateValue(dt) : dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
        const time    = typeof formatTimeValue === 'function' ? formatTimeValue(dt) : dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        const odo     = e.odometer != null ? `${parseFloat(e.odometer).toLocaleString()} km` : '—';
        const price   = e.price    != null ? _lbMoneySnapshot(e.price, e) : '—';
        const docHtml = (e.documents || []).length
            ? e.documents.map(d => {
                const raw  = d.split('/').pop();
                const dot  = raw.lastIndexOf('.');
                const ext  = dot !== -1 ? raw.slice(dot) : '';
                const base = dot !== -1 ? raw.slice(0, dot) : raw;
                const label = base.length > 16 ? base.slice(0, 5) + '…' + ext : raw;
                return `<a href="${d}" target="_blank" class="lb-doc-badge" title="${_esc(raw)}"><i class="mdi mdi-paperclip"></i> ${_esc(label)}</a>`;
              }).join('')
            : '—';

        return `<tr class="lb-row" ondblclick="openEntryModal(${e.id})">
            <td class="lb-datetime-col"><span class="lb-date-val">${date}</span><span class="lb-time-val">${time}</span></td>
            <td><span class="lb-row-name">${_esc(e.description)}</span></td>
            <td style="font-family:var(--font-mono);white-space:nowrap;color:var(--text-secondary);">${odo}</td>
            <td style="white-space:nowrap;color:var(--text-secondary);">${price}</td>
            <td class="lb-docs-cell"><span class="lb-docs-wrap">${docHtml}</span></td>
            <td class="card-actions-cell" style="white-space:nowrap;text-align:right;">
                <button class="btn btn-secondary lb-tbl-btn" onclick="openEntryModal(${e.id})"><i class="mdi mdi-pencil"></i> Edit</button>
            </td>
        </tr>`;
    }).join('');

    if (typeof RoutarioTables !== 'undefined' && RoutarioTables.syncCardLabels) {
        RoutarioTables.syncCardLabels(document.getElementById('lbEntriesTable'));
    }
}

async function submitLogbookEntry() {
    const errEl = document.getElementById('lbEntryError');
    errEl.textContent = '';

    const description = document.getElementById('lbEntryDescription').value.trim();
    const dateVal     = document.getElementById('lbEntryDate').value;
    const odoVal      = document.getElementById('lbEntryOdometer').value;
    const priceVal    = document.getElementById('lbEntryPrice').value;
    const filesInput  = document.getElementById('lbEntryFiles');

    if (!description) { errEl.textContent = 'Description is required.'; return; }
    if (!dateVal)      { errEl.textContent = 'Date is required.'; return; }

    const fd = new FormData();
    fd.append('description', description);
    fd.append('date', new Date(dateVal).toISOString());
    if (odoVal)   fd.append('odometer', parseFloat(odoVal));
    const priceBase = _lbMoneyFromInput('lbEntryPrice');
    if (priceVal && priceBase != null) fd.append('price', priceBase);
    for (const file of filesInput.files) fd.append('documents', file);

    const btn = document.getElementById('lbEntrySaveBtn');
    btn.disabled = true;
    btn.innerHTML = '<i class="mdi mdi-loading mdi-spin"></i> Saving…';

    try {
        const url    = _editingEntryId
            ? `${API_BASE}/devices/${_logbookDeviceId}/logbook/${_editingEntryId}`
            : `${API_BASE}/devices/${_logbookDeviceId}/logbook`;
        const method = _editingEntryId ? 'PUT' : 'POST';

        const token = localStorage.getItem('auth_token');
        const res = await fetch(url, {
            method,
            headers: { 'Authorization': `Bearer ${token}` },
            body: fd,
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || `HTTP ${res.status}`);
        }

        closeEntryModal();
        _loadLogbookEntries();
    } catch (e) {
        errEl.textContent = e.message;
    } finally {
        btn.disabled = false;
        btn.innerHTML = _editingEntryId
            ? '<i class="mdi mdi-content-save"></i> Save'
            : '<i class="mdi mdi-plus"></i> Add';
    }
}

async function deleteLogbookEntry(entryId) {
    if (!confirm('Delete this logbook entry?')) return;
    try {
        const res = await apiFetch(
            `${API_BASE}/devices/${_logbookDeviceId}/logbook/${entryId}`,
            { method: 'DELETE' }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        _loadLogbookEntries();
    } catch (e) {
        showAlert('Failed to delete: ' + e.message, 'error');
    }
}

// ── Fuel tab ──────────────────────────────────────────────────────────────────

async function _loadFuelLogs() {
    const tbody = document.getElementById('lbFuelBody');
    tbody.innerHTML = `<tr class="table-state-row"><td colspan="7" style="text-align:center;padding:2rem;color:var(--text-muted);">Loading…</td></tr>`;
    try {
        const res = await apiFetch(`${API_BASE}/devices/${_logbookDeviceId}/fuel`);
        _fuelLogs = res.ok ? await res.json() : [];
    } catch { _fuelLogs = []; }
    _renderFuelTable();
}

let _fuelPrevOdometer = null;

function _renderFuelTable() {
    const tbody   = document.getElementById('lbFuelBody');
    const summary = document.getElementById('lbFuelSummary');
    if (!tbody) return;

    const ft = _lbDeviceFuelType();

    if (_fuelLogs.length === 0) {
        const emptyMsg = ft === 'ev'
            ? 'No charges recorded. Click <strong>Add Charge</strong> to start.'
            : ft === 'hybrid'
                ? 'No fuel or charging logs recorded. Click <strong>Add Log</strong> to start.'
                : 'No fill-ups recorded. Click <strong>Add Fill-up</strong> to start.';
        tbody.innerHTML = `<tr class="table-state-row"><td colspan="7" style="padding:2rem;text-align:center;color:var(--text-muted);">${emptyMsg}</td></tr>`;
        if (summary) summary.textContent = '';
        return;
    }

    // Consumption & distance between consecutive logs
    const sorted = [..._fuelLogs].sort((a, b) => new Date(a.date) - new Date(b.date));
    const consumption = {};
    const distances = {};
    let prevLog = null;
    let totalDist = 0;

    for (const log of sorted) {
        let dist = log.trip_distance_km;
        if ((dist == null || dist <= 0) && prevLog && prevLog.odometer_km != null && log.odometer_km != null) {
            const d = log.odometer_km - prevLog.odometer_km;
            if (d > 0) dist = d;
        }

        if (dist != null && dist > 0) {
            distances[log.id] = dist;
            totalDist += dist;
            if (log.liters > 0) {
                consumption[log.id] = (log.liters / dist * 100).toFixed(1);
            }
        }
        prevLog = log;
    }

    const fuelLogsOnly = sorted.filter(l => (l.energy_type || 'fuel') !== 'ev');
    const evLogsOnly   = sorted.filter(l => l.energy_type === 'ev');
    const totalFuel    = fuelLogsOnly.reduce((s, l) => s + l.liters, 0);
    const totalKwh     = evLogsOnly.reduce((s, l) => s + l.liters, 0);
    const totalCost    = sorted.reduce((s, l) => s + (l.liters * (l.price_per_liter || 0)), 0);

    const fuelAvgVals = fuelLogsOnly.map(l => Number(consumption[l.id])).filter(Boolean);
    const evAvgVals   = evLogsOnly.map(l => Number(consumption[l.id])).filter(Boolean);
    const avgFuelCons = fuelAvgVals.length ? (fuelAvgVals.reduce((a, b) => a + b) / fuelAvgVals.length).toFixed(1) : null;
    const avgEvCons   = evAvgVals.length ? (evAvgVals.reduce((a, b) => a + b) / evAvgVals.length).toFixed(1) : null;

    if (summary) {
        const parts = [];
        if (ft === 'ev') {
            parts.push(`<strong>${totalKwh.toFixed(1)} kWh</strong> total`);
        } else if (ft === 'hybrid') {
            if (totalFuel > 0) parts.push(`<strong>${totalFuel.toFixed(1)} L</strong> fuel`);
            if (totalKwh > 0) parts.push(`<strong>${totalKwh.toFixed(1)} kWh</strong> EV`);
            if (!parts.length) parts.push(`<strong>0.0</strong> total`);
        } else {
            parts.push(`<strong>${totalFuel.toFixed(1)} L</strong> total`);
        }
        if (totalCost > 0) parts.push(`<strong>${_lbMoney(totalCost)}</strong> total cost`);
        if (totalDist > 0) parts.push(`<strong>${Math.round(totalDist).toLocaleString()} km</strong> distance`);
        if (avgFuelCons && ft !== 'ev') parts.push(`<strong>${avgFuelCons} L/100km</strong> avg fuel`);
        if (avgEvCons && ft !== 'fuel') parts.push(`<strong>${avgEvCons} kWh/100km</strong> avg EV`);
        summary.innerHTML = parts.join(' · ');
    }

    tbody.innerHTML = [..._fuelLogs]
        .sort((a, b) => new Date(b.date) - new Date(a.date))
        .map(log => {
            const isEv     = (log.energy_type || (ft === 'ev' ? 'ev' : 'fuel')) === 'ev';
            const dtObj    = new Date(log.date);
            const date     = typeof formatDateValue === 'function' ? formatDateValue(dtObj) : dtObj.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
            const time     = typeof formatTimeValue === 'function' ? formatTimeValue(dtObj) : dtObj.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
            const unitSuffix = ft === 'hybrid' ? (isEv ? ' kWh' : ' L') : '';
            const consUnit   = ft === 'hybrid' ? (isEv ? ' kWh/100km' : ' L/100km') : '';
            const cons     = consumption[log.id] ? `${consumption[log.id]}${consUnit}` : '—';
            const distStr  = distances[log.id] ? `+${Math.round(distances[log.id]).toLocaleString()} km` : '—';
            const total    = log.price_per_liter ? _lbMoneySnapshot(log.liters * log.price_per_liter, log) : '—';
            const typeBadge = ft === 'hybrid' ? `<span style="margin-right:0.3rem;">${isEv ? '⚡' : '⛽'}</span>` : '';
            return `<tr class="lb-row" ondblclick="openFuelLogModal(${log.id})">
                <td class="lb-datetime-col"><span class="lb-date-val">${date}</span><span class="lb-time-val">${time}</span></td>
                <td style="text-align:right;font-family:var(--font-mono);">${typeBadge}${log.liters.toFixed(2)}${unitSuffix}</td>
                <td style="text-align:right;font-family:var(--font-mono);color:var(--accent-primary);">${distStr}</td>
                <td style="text-align:right;color:var(--text-secondary);">${log.price_per_liter != null ? _lbMoneySnapshot(log.price_per_liter, log, 2) : '—'}</td>
                <td style="text-align:right;color:var(--text-secondary);">${total}</td>
                <td style="text-align:right;font-family:var(--font-mono);">${cons}</td>
                <td class="card-actions-cell" style="text-align:right;">
                    <button class="btn btn-secondary lb-tbl-btn" onclick="openFuelLogModal(${log.id})"><i class="mdi mdi-pencil"></i> Edit</button>
                </td>
            </tr>`;
        }).join('');

    if (typeof RoutarioTables !== 'undefined' && RoutarioTables.syncCardLabels) {
        RoutarioTables.syncCardLabels(document.getElementById('lbFuelTable') || tbody.closest('table'));
    }
}

function openFuelLogModal(logId = null) {
    _editingFuelLogId = logId || null;
    const log = logId ? _fuelLogs.find(l => l.id === logId) : null;
    const isNew = !log;
    const ft = _lbDeviceFuelType();

    const typeGroup = document.getElementById('lbFuelTypeGroup');
    const typeSelect = document.getElementById('lbFuelEnergyType');
    if (typeGroup) typeGroup.style.display = ft === 'hybrid' ? '' : 'none';
    if (typeSelect) {
        typeSelect.value = log?.energy_type || (ft === 'ev' ? 'ev' : 'fuel');
    }

    document.getElementById('lbFuelLogId').value        = log?.id || '';
    document.getElementById('lbFuelLiters').value       = log?.liters ?? '';
    document.getElementById('lbFuelPrice').value        = log?.price_per_liter != null ? _lbMoneyInput(log.price_per_liter, 2) : '';
    document.getElementById('lbFuelTripDistance').value = log?.trip_distance_km ?? '';
    document.getElementById('lbFuelNotes').value        = log?.notes || '';

    const dt = log?.date
        ? new Date(log.date).toISOString().slice(0, 16)
        : new Date(new Date().getTime() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    document.getElementById('lbFuelDate').value = dt;

    document.getElementById('lbFuelDeleteBtn').style.display = isNew ? 'none' : 'inline-flex';
    _syncFuelModalLabels();
    document.getElementById('lbFuelModal').classList.add('active');
}

function _calcFuelModalLive() {
    const litres = parseFloat(document.getElementById('lbFuelLiters').value);
    const tripDist = parseFloat(document.getElementById('lbFuelTripDistance').value);
    const previewEl = document.getElementById('lbFuelCalcPreview');
    if (!previewEl) return;

    if (litres > 0 && tripDist > 0) {
        const cons = ((litres / tripDist) * 100).toFixed(1);
        const unit = _lbModalEnergyType() === 'ev' ? 'kWh/100km' : 'L/100km';
        previewEl.textContent = `⚡ ~${cons} ${unit}`;
    } else {
        previewEl.textContent = '';
    }
}

function closeFuelLogModal() {
    document.getElementById('lbFuelModal').classList.remove('active');
    _editingFuelLogId = null;
}

async function saveFuelLog() {
    const liters = parseFloat(document.getElementById('lbFuelLiters').value);
    if (!liters || liters <= 0) { document.getElementById('lbFuelLiters').focus(); return; }

    const dateVal = document.getElementById('lbFuelDate').value;
    if (!dateVal) { document.getElementById('lbFuelDate').focus(); return; }

    const tripDistVal = parseFloat(document.getElementById('lbFuelTripDistance').value);

    const payload = {
        date:             new Date(dateVal).toISOString(),
        energy_type:      _lbModalEnergyType(),
        liters,
        trip_distance_km: !isNaN(tripDistVal) && tripDistVal > 0 ? tripDistVal : null,
        price_per_liter:  _lbMoneyFromInput('lbFuelPrice'),
        notes:            document.getElementById('lbFuelNotes').value.trim() || null,
    };

    try {
        const logId = document.getElementById('lbFuelLogId').value;
        const url   = logId
            ? `${API_BASE}/devices/${_logbookDeviceId}/fuel/${logId}`
            : `${API_BASE}/devices/${_logbookDeviceId}/fuel`;
        const res = await apiFetch(url, {
            method:  logId ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify(payload),
        });
        if (!res.ok) throw new Error((await res.json()).detail || 'Save failed');
        closeFuelLogModal();
        await _loadFuelLogs();
    } catch (e) { showAlert(e.message, 'error'); }
}

async function deleteFuelLog() {
    const logId = document.getElementById('lbFuelLogId').value;
    if (!logId || !confirm('Delete this fill-up?')) return;
    try {
        await apiFetch(`${API_BASE}/devices/${_logbookDeviceId}/fuel/${logId}`, { method: 'DELETE' });
        closeFuelLogModal();
        await _loadFuelLogs();
    } catch { showAlert('Delete failed', 'error'); }
}

// ── Maintenance tab ───────────────────────────────────────────────────────────

function _renderMaintenanceStatus() {
    const device    = devices.find(d => d.id === _logbookDeviceId);
    const odometer  = _lbCurrentOdometer(device, 0);
    const config    = device?.config || {};
    const alertRows = Array.isArray(config.alert_rows) ? config.alert_rows : [];
    const maintRows = alertRows.filter(r => r.alertKey === 'maintenance_alert');
    const container = document.getElementById('lbMaintenanceList');
    if (!container) return;

    if (maintRows.length === 0) {
        container.innerHTML = `<p style="color:var(--text-muted);font-size:0.875rem;">
            No maintenance alerts configured. Add one from Device Management → Alerts.</p>`;
        return;
    }

    container.innerHTML = maintRows.map(row => {
        const p     = row.params || {};
        const label = p.custom_label || (p.maintenance_type || 'service').replace(/_/g, ' ')
                        .replace(/\b\w/g, c => c.toUpperCase());
        const mode  = p.tracking_mode || 'km';
        const parts = [];
        const humanDays = d => d === 1 ? '1 day' : d < 7 ? `${d} days` : d < 30 ? (w => w === 1 ? '1 week' : `${w} weeks`)(Math.round(d / 7)) : (m => m === 1 ? '1 month' : `${m} months`)(Math.round(d / 30));

        if (mode === 'km' || mode === 'both') {
            const nextKm    = parseFloat(p.next_service_km || 0);
            const remaining = nextKm - odometer;
            const status    = remaining <= 0 ? 'due' : remaining <= parseFloat(p.warning_km || 500) ? 'warn' : 'ok';
            const colour    = status === 'due' ? 'var(--accent-danger)' : status === 'warn' ? '#f59e0b' : 'var(--accent-success)';
            const roundedRemaining = Math.round(remaining);
            const kmText    = roundedRemaining < 0
                ? `${Math.abs(roundedRemaining).toLocaleString()} km overdue`
                : roundedRemaining === 0
                    ? 'due now'
                    : `${roundedRemaining.toLocaleString()} km remaining`;
            parts.push(`<span style="color:${colour};font-weight:600;">
                ${kmText}
            </span> <span style="color:var(--text-muted);font-size:0.8rem;">(due at ${Math.round(nextKm).toLocaleString()} km)</span>`);
        }

        if (mode === 'days' || mode === 'both') {
            const nextDate = p.next_service_date ? new Date(p.next_service_date) : null;
            if (nextDate) {
                const daysLeft = Math.round((nextDate - new Date()) / 86400000);
                const status   = daysLeft <= 0 ? 'due' : daysLeft <= parseInt(p.warning_days || 14) ? 'warn' : 'ok';
                const colour   = status === 'due' ? 'var(--accent-danger)' : status === 'warn' ? '#f59e0b' : 'var(--accent-success)';
                const dayText  = daysLeft < 0
                    ? `${humanDays(Math.abs(daysLeft))} overdue`
                    : daysLeft === 0
                        ? 'due today'
                        : `${humanDays(daysLeft)} remaining`;
                parts.push(`<span style="color:${colour};font-weight:600;">
                    ${dayText}
                </span> <span style="color:var(--text-muted);font-size:0.8rem;">(due ${typeof formatDateValue === 'function' ? formatDateValue(nextDate) : nextDate.toLocaleDateString()})</span>`);
            }
        }

        return `
        <div class="lb-maint-card">
            <div class="lb-maint-body">
                <i class="mdi mdi-wrench" style="font-size:1.4rem;color:var(--text-muted);flex-shrink:0;"></i>
                <div style="flex:1;min-width:0;">
                    <div style="font-weight:600;margin-bottom:0.25rem;">${_esc(label)}</div>
                    <div style="font-size:0.85rem;">${parts.join('<br>')}</div>
                </div>
            </div>
            <button type="button" class="btn btn-secondary" style="font-size:0.8rem;white-space:nowrap;"
                onclick="lbLogMaintenanceService(${JSON.stringify(row.uid || row.alertKey)}, ${device.id})">
                <i class="mdi mdi-check"></i> Log Service
            </button>
        </div>`;
    }).join('');
}

async function lbLogMaintenanceService(uid, deviceId) {
    const device = devices.find(d => d.id === deviceId);
    if (!device) return;

    const config    = device.config || {};
    const alertRows = Array.isArray(config.alert_rows) ? config.alert_rows : [];
    const row       = alertRows.find(r => (r.uid || r.alertKey) == uid);
    if (!row) return;

    const odometer     = _lbCurrentOdometer(device, 0);
    const intervalKm   = parseFloat(row.params?.interval_km   || 5000);
    const intervalDays = parseInt(row.params?.interval_days   || 180);
    const mode         = row.params?.tracking_mode || 'km';

    if (mode === 'km' || mode === 'both')
        row.params.next_service_km = Math.round(odometer + intervalKm);

    if (mode === 'days' || mode === 'both') {
        const d = new Date(); d.setDate(d.getDate() + intervalDays);
        row.params.next_service_date = d.toISOString().split('T')[0];
    }

    try {
        const payload = {
            imei:              device.imei,
            name:              device.name,
            protocol:          device.protocol,
            vehicle_type:      device.vehicle_type,
            fuel_type:         device.fuel_type ?? 'fuel',
            license_plate:     device.license_plate,
            custom_attributes: device.custom_attributes,
            company_id:        device.company_id,
            is_active:         device.is_active ?? true,
            config,
        };
        const res = await apiFetch(`${API_BASE}/devices/${deviceId}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error('Save failed');

        // Also record a completed service entry in the vehicle's logbook
        try {
            const mType = row.params?.maintenance_type || 'service';
            const mLabel = row.params?.custom_label || String(mType).replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
            const fd = new FormData();
            fd.append('description', mLabel);
            fd.append('date', new Date().toISOString());
            if (odometer > 0) fd.append('odometer', String(Math.round(odometer)));
            await apiFetch(`${API_BASE}/devices/${deviceId}/logbook`, {
                method: 'POST',
                body: fd,
            });
            if (typeof _lbLoadEntries === 'function') _lbLoadEntries(deviceId);
        } catch (logErr) {
            console.warn('Could not append logbook entry for logged service:', logErr);
        }

        if (typeof loadDevices === 'function') loadDevices();
        showAlert('Service logged and saved.', 'success');
    } catch (e) {
        showAlert('Failed to save: ' + e.message, 'error');
    }

    _renderMaintenanceStatus();
}
