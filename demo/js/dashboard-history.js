/**
 * dashboard-history.js
 * History modal, playback controls, trip display, and point details.
 */

let historyLineMode = 'static'; // 'static' | 'ant'
let historyLineRenderMode = null; // temporary render override, e.g. static while zooming
let historyClips = [];
let historyEcoEvents = [];
let historyShowEcoEvents = false;
let _currentTripEcoData = null;
let _currentTripEcoFilter = 'all';
let _tripEcoAbortController = null;
let _historyZoomLineSwitchAttached = false;
let _historyZoomLineSwitchActive = false;
let _historyPopupGridScroll = 0;

function _resolveHistoricalCoordinates(features) {
    if (!Array.isArray(features)) return [];
    let lastValidCoords = null;
    let lastValidTime = null;
    let lastValidIndex = null;
    return features.map((f, idx) => {
        const p = f.properties || {};
        const coords = f.geometry?.coordinates || [0, 0];
        const isValid = p.gps_valid !== false && !(coords[0] === 0 && coords[1] === 0);
        if (isValid) {
            lastValidCoords = [coords[0], coords[1]];
            lastValidTime = p.time || null;
            lastValidIndex = idx;
            return f;
        }
        const resolvedCoords = lastValidCoords ? [lastValidCoords[0], lastValidCoords[1]] : null;
        return {
            ...f,
            geometry: {
                ...(f.geometry || { type: 'Point' }),
                coordinates: resolvedCoords || [coords[0], coords[1]],
            },
            properties: {
                ...p,
                coords_historical: true,
                coords_missing: !resolvedCoords,
                coords_raw_time: lastValidTime,
                coords_raw_index: lastValidIndex,
            },
        };
    });
}

function _format2LineDatetime(rawGpsTime) {
    if (!rawGpsTime) return '—';
    let raw = rawGpsTime;
    if (typeof raw === 'string' && !raw.endsWith('Z') && !raw.includes('+') && !raw.includes('-0') && !raw.includes('-1')) {
        raw = raw + 'Z';
    }
    const d = new Date(raw);
    if (isNaN(d.getTime())) return String(rawGpsTime);
    const dateStr = typeof formatDateValue === 'function'
        ? formatDateValue(d)
        : d.toLocaleDateString(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
    const timeStr = typeof formatTimeValue === 'function'
        ? formatTimeValue(d, { withSeconds: true })
        : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    return `<div style="text-align:right;"><div style="font-weight:600;color:var(--text-primary);">${dateStr}</div><div style="font-size:0.72rem;color:var(--text-muted);">${timeStr}</div></div>`;
}

const PLAYBACK_SPEEDS = [1, 2, 5, 10];
let playbackSpeedIdx = 0;

const tripColors = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#06b6d4', '#f97316', '#84cc16'];

async function syncPublicSystemSettings(signal = null) {
    try {
        const res = await apiFetch(`${API_BASE}/system-settings/public`, signal ? { signal } : {});
        if (res.ok) {
            const data = await res.json();
            window.smtpEnabled = data.smtp_enabled === true;
            if (data.history_batch_size && typeof data.history_batch_size === 'number') {
                HISTORY_BATCH_SIZE = data.history_batch_size;
            }
        }
    } catch (e) {
        if (e.name === 'AbortError') throw e;
        console.warn('Public settings sync skipped:', e);
    }
}

function pushModalState(modalName) {
    try {
        if (!window.history.state || window.history.state.routarioModal !== modalName) {
            window.history.pushState({ routarioModal: modalName }, '');
        }
    } catch (e) {
        console.warn('pushState failed:', e);
    }
}

function popModalState(modalName) {
    try {
        if (window.history.state && window.history.state.routarioModal === modalName) {
            window.history.back();
        }
    } catch (e) {
        console.warn('popState failed:', e);
    }
}

window.addEventListener('popstate', (e) => {
    // 1. History Filter Modal
    const historyModal = document.getElementById('historyModal');
    if (historyModal && historyModal.classList.contains('active')) {
        closeHistoryModal();
        return;
    }

    // 2. Trip Eco Scorecard Modal
    const ecoModal = document.getElementById('tripEcoModal');
    if (ecoModal && ecoModal.classList.contains('active')) {
        closeTripEcoModal(true);
        return;
    }

    // 3. AI Copilot Modal
    const aiModal = document.getElementById('aiCopilotModal');
    if (aiModal && aiModal.classList.contains('active')) {
        if (typeof closeAiCopilotModal === 'function') {
            closeAiCopilotModal(true);
            return;
        }
    }

    // 4. Any generic active modal
    const activeModal = document.querySelector('.modal.active');
    if (activeModal) {
        activeModal.classList.remove('active');
        return;
    }

    // 4. History Playback (only exit when navigating back away from history)
    const footer = document.getElementById('historyControls');
    if (footer && footer.style.display !== 'none') {
        if (typeof exitHistoryMode === 'function') {
            exitHistoryMode(true);
            return;
        }
    }
});

// --- HISTORY MODAL ---
function _populateHistoryCompareList(primaryDeviceId, preselectedIds = []) {
    const group = document.getElementById('historyCompareGroup');
    const list = document.getElementById('historyCompareList');
    if (!group || !list) return;
    const others = (devices || []).filter(d => d.id !== primaryDeviceId);
    if (others.length === 0) {
        group.style.display = 'none';
        list.innerHTML = '';
        return;
    }
    const selectedSet = new Set(preselectedIds.map(Number));
    list.innerHTML = others.map(d => {
        const icon = ((typeof VEHICLE_ICONS !== 'undefined' && VEHICLE_ICONS[d.vehicle_type]) || { emoji: '🚗' }).emoji;
        const checked = selectedSet.has(d.id) ? 'checked' : '';
        const safeName = typeof escapeHtml === 'function' ? escapeHtml(d.name) : d.name;
        return `<label style="display:flex; align-items:center; gap:0.5rem; cursor:pointer; font-size:0.9rem;">
            <input type="checkbox" class="history-compare-cb" value="${d.id}" ${checked}>
            <span>${icon} ${safeName}</span>
        </label>`;
    }).join('');
    group.style.display = 'block';
}

function openHistoryModal(deviceId) {
    if (typeof cancelGeofenceEdit === 'function') {
        cancelGeofenceEdit();
    }
    syncPublicSystemSettings();
    document.getElementById('historyModal').dataset.deviceId = String(deviceId);
    setHistoryModalLoading(false);

    const submitBtn = document.getElementById('historySubmitBtn');
    if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = 'Load History'; }

    // Reset all cycle buttons to their first option
    document.querySelectorAll('.history-quick-btn[data-group]').forEach(btn => {
        const steps = HISTORY_QUICK_GROUPS[btn.dataset.group];
        if (steps && steps.length) { btn.dataset.step = '0'; btn.textContent = steps[0].label; }
    });

    const device = devices.find(d => d.id === deviceId);
    const icon = device ? (VEHICLE_ICONS[device.vehicle_type] || VEHICLE_ICONS['other']).emoji : '🚗';
    const name = device ? device.name : `Device ${deviceId}`;
    document.getElementById('historyModalDeviceName').textContent = `${icon} ${name}`;

    initHistoryDateInputs();
    _populateHistoryCompareList(deviceId);
    document.getElementById('historyModal').classList.add('active');
    const defaultBtn = document.querySelector('.history-quick-btn[data-group="days"]');
    _setRangeHours(24);
    _setActiveQuickBtn(defaultBtn);
}

function openHistoryDateRangeModal() {
    if (!historyDeviceId) return;
    syncPublicSystemSettings();
    document.getElementById('historyModal').dataset.deviceId = String(historyDeviceId);
    setHistoryModalLoading(false);

    const submitBtn = document.getElementById('historySubmitBtn');
    if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = 'Load History'; }

    const device = devices.find(d => d.id === historyDeviceId);
    const icon = device ? (VEHICLE_ICONS[device.vehicle_type] || VEHICLE_ICONS['other']).emoji : '🚗';
    const name = device ? device.name : `Device ${historyDeviceId}`;
    document.getElementById('historyModalDeviceName').textContent = `${icon} ${name}`;

    initHistoryDateInputs();
    _populateHistoryCompareList(historyDeviceId, historyMultiDevices);
    if (historyStartTime) {
        setHistoryInputDateTime('historyStart', new Date(historyStartTime));
    }
    if (historyEndTime) {
        setHistoryInputDateTime('historyEnd', new Date(historyEndTime));
    }

    _setActiveQuickBtn(null);
    _validateHistoryRange();
    document.getElementById('historyModal').classList.add('active');
}

function closeHistoryModal() {
    const wasLoading = Boolean(_historyAbortController);
    if (_historyAbortController) {
        _historyAbortController.abort();
        _historyAbortController = null;
        _historyLoadRequestId++;
        showAlert({ title: 'History', message: 'History loading stopped.', type: 'info' });
    }
    setHistoryModalLoading(false);
    document.getElementById('historyModal').classList.remove('active');
    _setActiveQuickBtn(null);

    if (wasLoading && typeof _restoreLiveTracking === 'function') {
        _restoreLiveTracking();
    }
}

const toLocalISO = (date) => {
    const tzOffset = date.getTimezoneOffset() * 60000;
    return new Date(date.getTime() - tzOffset).toISOString().slice(0, 16);
};

function isDateTimeFormatDefault() {
    const tf = localStorage.getItem('time_format') || 'auto';
    const df = localStorage.getItem('date_format') || 'auto';
    return tf === 'auto' && df === 'auto';
}

function initHistoryDateInputs() {
    const isDef = isDateTimeFormatDefault();
    ['historyStart', 'historyEnd'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        const wrap = el.closest('.datetime-picker-wrap');
        if (isDef) {
            el.type = 'datetime-local';
            if (wrap) wrap.classList.add('is-native');
        } else {
            el.type = 'text';
            if (wrap) wrap.classList.remove('is-native');
        }
    });
}
window.initHistoryDateInputs = initHistoryDateInputs;

function setHistoryInputDateTime(inputId, date) {
    const el = document.getElementById(inputId);
    if (!el || !date) return;
    const d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) return;
    const iso = toLocalISO(d);
    el.dataset.iso = iso;
    const isDef = isDateTimeFormatDefault();
    const wrap = el.closest('.datetime-picker-wrap');
    if (isDef) {
        if (el.type !== 'datetime-local') el.type = 'datetime-local';
        if (wrap) wrap.classList.add('is-native');
        el.value = iso;
    } else {
        if (el.type !== 'text') el.type = 'text';
        if (wrap) wrap.classList.remove('is-native');
        el.value = typeof formatDateTimeValue === 'function' ? formatDateTimeValue(d) : iso;
        const picker = document.getElementById(inputId + 'Picker');
        if (picker) picker.value = iso;
    }
    _validateHistoryRange();
}

function getHistoryInputDate(inputId) {
    const el = document.getElementById(inputId);
    if (!el) return new Date();
    if (el.type === 'datetime-local' && el.value) {
        const d = new Date(el.value);
        if (!isNaN(d.getTime())) return d;
    }
    if (el.dataset.iso) {
        const d = new Date(el.dataset.iso);
        if (!isNaN(d.getTime())) return d;
    }
    const val = (el.value || '').trim();
    if (!val) return new Date();
    const parsed = typeof parseUserDateTime === 'function' ? parseUserDateTime(val) : new Date(val);
    return parsed && !isNaN(parsed.getTime()) ? parsed : new Date();
}

function openHistoryPicker(inputId) {
    const picker = document.getElementById(inputId + 'Picker');
    if (!picker) return;
    const current = getHistoryInputDate(inputId);
    picker.value = toLocalISO(current);
    if (typeof picker.showPicker === 'function') {
        try {
            picker.showPicker();
            return;
        } catch (_) {}
    }
    picker.focus();
    picker.click();
}
window.openHistoryPicker = openHistoryPicker;

function _setActiveQuickBtn(btn) {
    document.querySelectorAll('.history-quick-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
    _validateHistoryRange();
}

const HISTORY_QUICK_GROUPS = {
    'today-yesterday': [
        {
            labelKey: 'dashboard.history.today',
            label: 'Today',
            set() {
                const start = new Date(); start.setHours(0, 0, 0, 0);
                const end   = new Date(); end.setHours(23, 59, 59, 999);
                setHistoryInputDateTime('historyStart', start);
                setHistoryInputDateTime('historyEnd', end);
            }
        },
        {
            labelKey: 'dashboard.history.yesterday',
            label: 'Yesterday',
            set() {
                const start = new Date(); start.setDate(start.getDate() - 1); start.setHours(0, 0, 0, 0);
                const end   = new Date(); end.setDate(end.getDate() - 1);     end.setHours(23, 59, 59, 999);
                setHistoryInputDateTime('historyStart', start);
                setHistoryInputDateTime('historyEnd', end);
            }
        },
        {
            labelKey: 'dashboard.history.twoDaysAgo',
            label: '2 Days Ago',
            set() {
                const start = new Date(); start.setDate(start.getDate() - 2); start.setHours(0, 0, 0, 0);
                const end   = new Date(); end.setDate(end.getDate() - 2);     end.setHours(23, 59, 59, 999);
                setHistoryInputDateTime('historyStart', start);
                setHistoryInputDateTime('historyEnd', end);
            }
        },
    ],
    'hours': [
        { labelKey: 'dashboard.history.oneHour',  label: '1 Hour',  set() { _setRangeHours(1);  } },
        { labelKey: 'dashboard.history.twoHours', label: '2 Hours', set() { _setRangeHours(2);  } },
        { labelKey: 'dashboard.history.sixHours', label: '6 Hours', set() { _setRangeHours(6);  } },
    ],
    'days': [
        { labelKey: 'dashboard.history.oneDay',    label: '1 Day',  set() { _setRangeHours(24);  } },
        { labelKey: 'dashboard.history.twoDays',   label: '2 Days', set() { _setRangeHours(48);  } },
        { labelKey: 'dashboard.history.sevenDays', label: '7 Days', set() { _setRangeHours(168); } },
    ],
    'months': [], // populated in DOMContentLoaded
};

function _histLabel(stepObj) {
    if (!stepObj) return '';
    return (stepObj.labelKey && typeof t === 'function') ? t(stepObj.labelKey, stepObj.label) : stepObj.label;
}

function _setRangeHours(hours) {
    const now   = new Date();
    const end   = new Date(); end.setHours(23, 59, 59, 999);
    const start = new Date(now.getTime() - hours * 3600000);
    setHistoryInputDateTime('historyStart', start);
    setHistoryInputDateTime('historyEnd', end);
}

function cycleHistoryGroup(btn, groupKey) {
    const steps = HISTORY_QUICK_GROUPS[groupKey];
    if (!steps || !steps.length) return;
    const isActive = btn.classList.contains('active');
    const currentStep = parseInt(btn.dataset.step || '0');
    const step = isActive ? (currentStep + 1) % steps.length : currentStep;
    btn.dataset.step = step;
    btn.textContent  = _histLabel(steps[step]);
    steps[step].set();
    _setActiveQuickBtn(btn);
}

function _validateHistoryRange() {
    const start = getHistoryInputDate('historyStart');
    const end = getHistoryInputDate('historyEnd');
    const invalid = !start || !end || start.getTime() >= end.getTime();
    const submitBtn = document.getElementById('historySubmitBtn');
    if (submitBtn) submitBtn.disabled = invalid;
}

document.addEventListener('DOMContentLoaded', () => {
    initHistoryDateInputs();
    ['historyStart', 'historyEnd'].forEach(id => {
        const picker = document.getElementById(id + 'Picker');
        if (picker) {
            picker.addEventListener('change', () => {
                if (picker.value) {
                    setHistoryInputDateTime(id, new Date(picker.value));
                    _setActiveQuickBtn(null);
                }
            });
        }
        const input = document.getElementById(id);
        if (input) {
            input.addEventListener('input', () => {
                input.dataset.iso = '';
                _setActiveQuickBtn(null);
                _validateHistoryRange();
            });
            input.addEventListener('change', () => {
                const parsed = getHistoryInputDate(id);
                if (parsed && !isNaN(parsed.getTime())) {
                    setHistoryInputDateTime(id, parsed);
                }
            });
        }
    });

    HISTORY_QUICK_GROUPS.months = [
        {
            labelKey: 'dashboard.history.thisMonth',
            label: 'This Month',
            set() {
                const n = new Date();
                const start = new Date(n.getFullYear(), n.getMonth(), 1, 0, 0, 0, 0);
                const end   = new Date(n.getFullYear(), n.getMonth() + 1, 0, 23, 59, 59, 999);
                setHistoryInputDateTime('historyStart', start);
                setHistoryInputDateTime('historyEnd', end);
            }
        },
        {
            labelKey: 'dashboard.history.lastMonth',
            label: 'Last Month',
            set() {
                const n = new Date();
                const start = new Date(n.getFullYear(), n.getMonth() - 1, 1, 0, 0, 0, 0);
                const end   = new Date(n.getFullYear(), n.getMonth(), 0, 23, 59, 59, 999);
                setHistoryInputDateTime('historyStart', start);
                setHistoryInputDateTime('historyEnd', end);
            }
        },
        {
            labelKey: 'dashboard.history.twoMonthsAgo',
            label: '2 Months Ago',
            set() {
                const n = new Date();
                const start = new Date(n.getFullYear(), n.getMonth() - 2, 1, 0, 0, 0, 0);
                const end   = new Date(n.getFullYear(), n.getMonth() - 1, 0, 23, 59, 59, 999);
                setHistoryInputDateTime('historyStart', start);
                setHistoryInputDateTime('historyEnd', end);
            }
        },
    ];

    const monthsBtn = document.querySelector('.history-quick-btn[data-group="months"]');
    if (monthsBtn) monthsBtn.textContent = _histLabel(HISTORY_QUICK_GROUPS.months[0]);

    const historyModalEl = document.getElementById('historyModal');
    if (historyModalEl) {
        historyModalEl.addEventListener('click', (e) => {
            if (e.target === historyModalEl) {
                closeHistoryModal();
            }
        });
    }
});

async function handleHistorySubmit(e) {
    e.preventDefault();
    const modalDeviceId = parseInt(document.getElementById('historyModal').dataset.deviceId || '', 10);
    const extraIds = Array.from(document.querySelectorAll('.history-compare-cb:checked'))
        .map(cb => parseInt(cb.value, 10))
        .filter(id => Number.isFinite(id) && id !== modalDeviceId);
    const selectedIds = [modalDeviceId, ...extraIds];
    const start = getHistoryInputDate('historyStart');
    const end = getHistoryInputDate('historyEnd');

    setHistoryModalLoading(true, 'Fetching positions…');
    try {
        const ok = selectedIds.length > 1
            ? await loadMultiHistory(selectedIds, start, end)
            : await loadHistory(modalDeviceId, start, end);
        if (ok === true) {
            closeHistoryModal();
        }
    } catch (err) {
        console.error('Failed to load history:', err);
    } finally {
        setHistoryModalLoading(false);
    }
}

let _historyLoadRequestId = 0;
let _historyAbortController = null;

function _restoreLiveTracking() {
    if (!historyDeviceId) {
        if (typeof clusterGroup !== 'undefined' && clusterGroup && map && !map.hasLayer(clusterGroup)) {
            map.addLayer(clusterGroup);
        }
        if (typeof devices !== 'undefined' && Array.isArray(devices)) {
            devices.forEach(d => {
                if (accuracyCircles[d.id] && map && !map.hasLayer(accuracyCircles[d.id])) accuracyCircles[d.id].addTo(map);
            });
        }
        if (typeof updateAllBreadcrumbsVisibility === 'function') {
            updateAllBreadcrumbsVisibility();
        }
        const sidebar = document.querySelector('.sidebar');
        if (sidebar) sidebar.classList.remove('history-active');
        const devList = document.getElementById('sidebarDeviceList');
        if (devList) devList.style.display = '';
        const details = document.getElementById('sidebarHistoryDetails');
        if (details) details.style.display = 'none';
        const footer = document.getElementById('historyControls');
        if (footer) footer.style.display = 'none';
    }
}

function stopHistoryLoading() {
    if (_historyAbortController) {
        _historyAbortController.abort();
        _historyAbortController = null;
    }
    _historyLoadRequestId++;
    setHistoryModalLoading(false);
    showAlert({ title: 'History', message: 'History loading stopped.', type: 'info' });
    _restoreLiveTracking();
}

function setHistoryModalLoading(isLoading, subtitle = 'Fetching positions…') {
    const loadingEl  = document.getElementById('historyModalLoading');
    const actionsEl  = document.getElementById('historyModalActions');
    const titleEl    = document.getElementById('historyModalLoadingTitle');
    const subEl      = document.getElementById('historyModalLoadingSubtitle');
    const startInput = document.getElementById('historyStart');
    const endInput   = document.getElementById('historyEnd');
    const quickBtns  = document.querySelectorAll('#historyModal .history-quick-btn');
    const submitBtn  = document.getElementById('historySubmitBtn');

    if (isLoading) {
        let deviceName = '';
        const modalDevId = parseInt(document.getElementById('historyModal')?.dataset?.deviceId || '', 10) || historyDeviceId;
        if (modalDevId && typeof devices !== 'undefined' && Array.isArray(devices)) {
            const dev = devices.find(d => d.id === modalDevId);
            if (dev && dev.name) deviceName = dev.name;
        }
        if (titleEl) {
            titleEl.textContent = deviceName ? `Loading history for ${deviceName}…` : 'Loading history…';
        }
        if (subEl) {
            subEl.textContent = subtitle;
        }
        if (loadingEl) loadingEl.style.display = 'flex';
        if (actionsEl) actionsEl.style.display = 'none';
        if (startInput) startInput.disabled = true;
        if (endInput) endInput.disabled = true;
        quickBtns.forEach(b => { b.disabled = true; });
    } else {
        if (loadingEl) loadingEl.style.display = 'none';
        if (actionsEl) actionsEl.style.display = 'flex';
        if (startInput) startInput.disabled = false;
        if (endInput) endInput.disabled = false;
        quickBtns.forEach(b => { b.disabled = false; });
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = 'Load History';
        }
    }
}

function updateHistoryLoadingSubtitle(subtitle) {
    const subEl = document.getElementById('historyModalLoadingSubtitle');
    if (subEl) subEl.textContent = subtitle;
}

async function loadHistory(deviceId, startTime, endTime, batchOffset = 0, { preserveScroll = false } = {}) {
    const requestId = ++_historyLoadRequestId;
    if (_historyAbortController) {
        _historyAbortController.abort();
        _historyAbortController = null;
    }
    _historyAbortController = new AbortController();
    const signal = _historyAbortController.signal;

    const modal = document.getElementById('historyModal');
    if (modal && modal.classList.contains('active')) {
        setHistoryModalLoading(true, 'Fetching positions…');
    }

    const previousHistoryDeviceId = historyDeviceId;
    const previousHistoryStartTime = historyStartTime;
    const previousHistoryEndTime = historyEndTime;
    const detailsEl = document.getElementById('sidebarHistoryDetails');
    const sidebarEl = document.querySelector('.sidebar');
    const isSameSession = previousHistoryDeviceId === deviceId;
    const shouldPreserveScroll = preserveScroll || (isSameSession && (batchOffset > 0 || historyBatchOffset > 0));
    const savedDetailsScroll = shouldPreserveScroll && detailsEl ? detailsEl.scrollTop : 0;
    const savedSidebarScroll = shouldPreserveScroll && sidebarEl ? sidebarEl.scrollTop : 0;

    historyBatchOffset = batchOffset;
    historyLineRenderMode = null;
    _historyZoomLineSwitchActive = false;

    _clearMultiHistoryLayers();

    if (polylines['history']) {
        polylines['history'].eachLayer(l => map.removeLayer(l));
        delete polylines['history'];
    }
    if (markers['history_pos']) {
        map.removeLayer(markers['history_pos']);
        delete markers['history_pos'];
    }
    stopPlayback();
    _hideLiveMapLayersForHistory();

    try {
        await syncPublicSystemSettings(signal);
        if (requestId !== _historyLoadRequestId) return false;

        const batchSize = HISTORY_BATCH_SIZE || 2000;
        const response = await apiFetch(`${API_BASE}/positions/history`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ device_id: deviceId, start_time: startTime.toISOString(), end_time: endTime.toISOString(), max_points: batchSize, offset: historyBatchOffset }),
            signal,
        });
        if (requestId !== _historyLoadRequestId) return false;

        const data = await response.json();
        if (requestId !== _historyLoadRequestId) return false;

        historyHasNext = data.truncated;
        historyData = _resolveHistoricalCoordinates(data.features);
        historyIndex = 0;
        _historyPopupGridScroll = 0;
        if (historyData.length === 0) {
            showAlert({ title: 'History', message: 'No data found.', type: 'warning' });
            historyDeviceId = previousHistoryDeviceId;
            historyStartTime = previousHistoryStartTime;
            historyEndTime = previousHistoryEndTime;
            // Restore live markers since we're not entering history mode
            if (typeof clusterGroup !== 'undefined' && clusterGroup && map && !map.hasLayer(clusterGroup)) {
                map.addLayer(clusterGroup);
            }
            devices.forEach(d => {
                if (accuracyCircles[d.id] && map && !map.hasLayer(accuracyCircles[d.id])) accuracyCircles[d.id].addTo(map);
            });
            if (typeof updateAllBreadcrumbsVisibility === 'function') {
                updateAllBreadcrumbsVisibility();
            }
            return false;
        }
        historyDeviceId = deviceId;
        historyStartTime = startTime instanceof Date ? startTime : new Date(startTime);
        historyEndTime = endTime instanceof Date ? endTime : new Date(endTime);
        if (typeof hideDashboardRouteLayerForHistory === 'function') {
            hideDashboardRouteLayerForHistory();
        }
        document.getElementById('historySlider').max = historyData.length - 1;
        document.getElementById('historySlider').value = 0;

        _buildHistoryAttrIndex();

        if (!isSameSession) {
            tripColorMap = {}; // only reset when starting a new history session or new device
        }

        const device = devices.find(d => d.id === deviceId);
        const icon = device ? ((typeof VEHICLE_ICONS !== 'undefined' && VEHICLE_ICONS[device.vehicle_type]) || { emoji: '🚗' }).emoji : '🚗';
        const name = device ? device.name : 'History Details';
        document.getElementById('historyDeviceName').textContent = `${icon} ${name}`;

        // Load and populate trips and deterministic color map first
        updateHistoryLoadingSubtitle('Loading trips…');
        await loadTripsForHistory(deviceId, startTime, endTime, { preserveScroll: shouldPreserveScroll, signal });
        if (requestId !== _historyLoadRequestId) return false;

        // Build history map polylines using consistent tripColorMap
        updateHistoryLoadingSubtitle('Rendering track…');
        const allLayers = _buildHistoryLayers();
        polylines['history'] = L.featureGroup(allLayers);

        _updateLineModeBtn();
        _updateEcoEventsBtn();
        _loadHistoryClips(deviceId, startTime, endTime, signal);
        _loadHistoryEcoEvents(deviceId, startTime, endTime, signal);
        _activateHistoryUI(allLayers.length > 0 ? polylines['history'] : null);

        updatePlaybackUI();
        _updateBatchNav();

        if (shouldPreserveScroll) {
            if (detailsEl) detailsEl.scrollTop = savedDetailsScroll;
            if (sidebarEl) sidebarEl.scrollTop = savedSidebarScroll;
            requestAnimationFrame(() => {
                if (detailsEl) detailsEl.scrollTop = savedDetailsScroll;
                if (sidebarEl) sidebarEl.scrollTop = savedSidebarScroll;
            });
        }
        return true;
    } catch (error) {
        if (error.name === 'AbortError') {
            _restoreLiveTracking();
            return false;
        }
        if (requestId !== _historyLoadRequestId) {
            _restoreLiveTracking();
            return false;
        }
        console.log(error);
        showAlert({ title: 'Error', message: 'Failed to load history.', type: 'error' });
        historyDeviceId = previousHistoryDeviceId;
        historyStartTime = previousHistoryStartTime;
        historyEndTime = previousHistoryEndTime;
        // Restore live markers since history mode was not entered
        _restoreLiveTracking();
        return false;
    } finally {
        if (requestId === _historyLoadRequestId) {
            setHistoryModalLoading(false);
            _historyAbortController = null;
        }
    }
}

const _MULTI_HISTORY_COLORS = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#a855f7', '#06b6d4', '#ec4899', '#84cc16'];

function _clearMultiHistoryLayers() {
    Object.keys(polylines).forEach(key => {
        if (key.startsWith('history_multi_')) {
            try { polylines[key].eachLayer(l => map.removeLayer(l)); } catch (e) {}
            delete polylines[key];
        }
    });
    Object.keys(markers).forEach(key => {
        if (key.startsWith('history_multi_')) {
            try { map.removeLayer(markers[key]); } catch (e) {}
            delete markers[key];
        }
    });
    Object.keys(accuracyCircles).forEach(key => {
        if (key.startsWith('history_multi_')) {
            try { map.removeLayer(accuracyCircles[key]); } catch (e) {}
            delete accuracyCircles[key];
        }
    });
    historyMultiDevices = [];
    historyMultiTracks = {};
    historyMultiTimeline = [];
}

function _activateHistoryUI(boundsGroup) {
    const footer = document.getElementById('historyControls');
    if (footer) footer.style.display = 'flex';
    if (typeof syncHistoryControlsPlacement === 'function') syncHistoryControlsPlacement();
    if (typeof updateBottomBarMaxHeight === 'function') updateBottomBarMaxHeight();
    if (map && map.keyboard) map.keyboard.disable();
    pushModalState('history_playback');
    _updateSpeedBtn();
    _updateSliderGradient();
    requestAnimationFrame(applyHistoryControlsPadding);

    if (boundsGroup) {
        requestAnimationFrame(() => {
            const bottomPad = (footer?.offsetHeight ?? 0) + 48;
            const headerOffset = typeof getHeaderOffset === 'function' ? getHeaderOffset() : 70;
            map.fitBounds(boundsGroup.getBounds(), {
                paddingTopLeft: [getSidebarOffset() + 16, headerOffset + 16],
                paddingBottomRight: [16, bottomPad],
            });
        });
    }

    document.querySelector('.sidebar').classList.add('history-active');
    document.getElementById('sidebarDeviceList').style.display = 'none';
    document.getElementById('sidebarHistoryDetails').style.display = 'block';
}

function _upsertHistoryMarker(markerKey, pos, vType, ignOn, heading) {
    const icon = typeof _makeMarkerIcon === 'function'
        ? _makeMarkerIcon(vType, ignOn, heading)
        : L.divIcon({
            html: getMarkerHtml(vType, ignOn, heading),
            className: 'history-marker',
            iconSize: [32, 32],
            iconAnchor: [16, 16],
        });
    if (!markers[markerKey]) {
        markers[markerKey] = L.marker(pos, { icon, zIndexOffset: 2000 }).addTo(map);
        markers[markerKey].deviceId = markerKey;
    } else {
        if (!map.hasLayer(markers[markerKey])) markers[markerKey].addTo(map);
        markers[markerKey].setLatLng(pos).setIcon(icon);
        if (typeof applyMarkerHeading === 'function') {
            applyMarkerHeading(markers[markerKey], vType, heading);
        }
    }
    if (typeof markers[markerKey].setZIndexOffset === 'function') {
        markers[markerKey].setZIndexOffset(2000);
    }
    return markers[markerKey];
}

function _hideLiveMapLayersForHistory() {
    if (typeof cancelGeofenceEdit === 'function') cancelGeofenceEdit();
    if (typeof markerState !== 'undefined') {
        Object.keys(markerState).forEach(id => {
            if (markerState[id]?.animFrame) {
                cancelAnimationFrame(markerState[id].animFrame);
                markerState[id].animFrame = null;
            }
        });
    }
    if (typeof clusterGroup !== 'undefined' && clusterGroup && map && map.hasLayer(clusterGroup)) {
        map.removeLayer(clusterGroup);
    }
    devices.forEach(d => {
        if (accuracyCircles[d.id] && map && map.hasLayer(accuracyCircles[d.id])) map.removeLayer(accuracyCircles[d.id]);
    });
    if (typeof liveBreadcrumbLayers !== 'undefined') {
        Object.values(liveBreadcrumbLayers).forEach(layer => {
            if (layer && map && map.hasLayer(layer)) map.removeLayer(layer);
        });
    }
}

function _findIndexAtTime(times, targetMs) {
    let lo = 0, hi = times.length - 1, ans = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] <= targetMs) {
            ans = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    return ans;
}

async function loadMultiHistory(deviceIds, startTime, endTime, batchOffset = 0) {
    const requestId = ++_historyLoadRequestId;
    if (_historyAbortController) {
        _historyAbortController.abort();
        _historyAbortController = null;
    }
    _historyAbortController = new AbortController();
    const signal = _historyAbortController.signal;

    const modal = document.getElementById('historyModal');
    if (modal && modal.classList.contains('active')) {
        setHistoryModalLoading(true, `Fetching ${deviceIds.length} vehicles…`);
    }

    const savedMultiDevices = [...deviceIds];
    historyBatchOffset = batchOffset;
    _clearMultiHistoryLayers();
    if (polylines['history']) {
        polylines['history'].eachLayer(l => map.removeLayer(l));
        delete polylines['history'];
    }
    if (markers['history_pos']) {
        map.removeLayer(markers['history_pos']);
        delete markers['history_pos'];
    }
    stopPlayback();
    _hideLiveMapLayersForHistory();

    try {
        await syncPublicSystemSettings(signal);
        if (requestId !== _historyLoadRequestId) return false;

        const batchSize = HISTORY_BATCH_SIZE || 2000;
        const startIso = (startTime instanceof Date ? startTime : new Date(startTime)).toISOString();
        const endIso = (endTime instanceof Date ? endTime : new Date(endTime)).toISOString();

        const resp = await apiFetch(`${API_BASE}/positions/history`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                device_ids: savedMultiDevices,
                start_time: startIso,
                end_time: endIso,
                max_points: batchSize,
                offset: batchOffset,
            }),
            signal,
        });
        if (requestId !== _historyLoadRequestId) return false;

        const json = await resp.json();
        if (requestId !== _historyLoadRequestId) return false;

        historyHasNext = Boolean(json.truncated);
        const byDev = new Map(savedMultiDevices.map(id => [id, []]));
        (Array.isArray(json.features) ? json.features : []).forEach(f => {
            const did = f.properties?.device_id;
            if (byDev.has(did)) byDev.get(did).push(f);
        });
        const results = savedMultiDevices.map(id => ({ id, features: byDev.get(id) || [] }));

        const nonEmpty = results.filter(r => r.features.length > 0);
        if (nonEmpty.length === 0) {
            showAlert({ title: 'History', message: 'No data found for selected vehicles.', type: 'warning' });
            _restoreLiveTracking();
            return false;
        }

        historyMultiDevices = nonEmpty.map(r => r.id);
        historyMultiTracks = {};
        const allEpochSet = new Set();
        const boundsGroup = L.featureGroup();

        nonEmpty.forEach((r, idx) => {
            const dev = devices.find(d => d.id === r.id);
            r.features = _resolveHistoricalCoordinates(r.features);
            const color = _MULTI_HISTORY_COLORS[idx % _MULTI_HISTORY_COLORS.length];
            const times = r.features.map(f => new Date(f.properties.time).getTime());
            times.forEach(t => { if (Number.isFinite(t)) allEpochSet.add(t); });

            const coords = r.features
                .filter(f => !f.properties?.coords_missing)
                .map(f => [f.geometry.coordinates[1], f.geometry.coordinates[0]]);
            const layerGroup = L.layerGroup();
            const line = L.polyline(coords, { color, weight: 4, opacity: 0.85 });
            line.bindTooltip(dev ? dev.name : `Device ${r.id}`, { sticky: true });
            line.addTo(layerGroup);

            if (coords.length > 0) {
                L.circleMarker(coords[0], { radius: 5, color: '#fff', weight: 1.5, fillColor: color, fillOpacity: 1 })
                    .bindTooltip(`${dev ? dev.name : r.id} (Start)`)
                    .addTo(layerGroup);
                L.circleMarker(coords[coords.length - 1], { radius: 6, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 })
                    .bindTooltip(`${dev ? dev.name : r.id} (End)`)
                    .addTo(layerGroup);
            }

            layerGroup.addTo(map);
            polylines[`history_multi_${r.id}`] = layerGroup;
            boundsGroup.addLayer(line);

            historyMultiTracks[r.id] = { device: dev, color, data: r.features, times, layer: layerGroup, marker: null };
        });

        let sortedTimes = Array.from(allEpochSet).sort((a, b) => a - b);
        if (sortedTimes.length > 3000) {
            const step = Math.ceil(sortedTimes.length / 3000);
            sortedTimes = sortedTimes.filter((_, i) => i % step === 0 || i === sortedTimes.length - 1);
        }
        historyMultiTimeline = sortedTimes;
        historyDeviceId = historyMultiDevices[0];
        historyStartTime = new Date(startIso);
        historyEndTime = new Date(endIso);
        historyData = [];
        historyIndex = 0;

        if (typeof hideDashboardRouteLayerForHistory === 'function') hideDashboardRouteLayerForHistory();

        const slider = document.getElementById('historySlider');
        if (slider) {
            slider.min = 0;
            slider.max = Math.max(0, historyMultiTimeline.length - 1);
            slider.value = 0;
        }

        document.getElementById('historyDeviceName').textContent = `🚗 ${historyMultiDevices.length} Vehicles`;
        await _loadMultiHistoryTrips(historyMultiDevices, startIso, endIso, signal);

        _activateHistoryUI(boundsGroup);

        updatePlaybackUI();
        _updateBatchNav();
        return true;
    } catch (error) {
        if (error.name !== 'AbortError' && requestId === _historyLoadRequestId) {
            console.error(error);
            showAlert({ title: 'Error', message: 'Failed to load multi-vehicle history.', type: 'error' });
        }
        _clearMultiHistoryLayers();
        _restoreLiveTracking();
        return false;
    } finally {
        if (requestId === _historyLoadRequestId) {
            setHistoryModalLoading(false);
            _historyAbortController = null;
        }
    }
}

function _jumpMultiHistoryToTime(isoTime, deviceId = null) {
    if (!isoTime || !historyMultiTimeline.length) return;
    const targetMs = new Date(isoTime).getTime();
    if (!Number.isFinite(targetMs)) return;
    let idx = _findIndexAtTime(historyMultiTimeline, targetMs);
    if (idx < 0) idx = 0;
    stopPlayback();
    historyIndex = idx;
    updatePlaybackUI();
    if (deviceId != null) {
        const m = historyMultiTracks[deviceId]?.marker;
        if (m) map.panTo(m.getLatLng());
    }
}

async function _loadMultiHistoryTrips(deviceIds, startIso, endIso, signal) {
    const container = document.getElementById('tripListContent');
    if (!container) return;
    container.innerHTML = '<div class="history-trips-loading"><i class="mdi mdi-loading mdi-spin"></i><span>Loading trips…</span></div>';

    try {
        const allTrips = [];
        const tripIdsWithPoints = new Set();
        historyMultiDevices.forEach(id => {
            (historyMultiTracks[id]?.data || []).forEach(f => {
                if (f.properties?.trip_id != null) tripIdsWithPoints.add(f.properties.trip_id);
            });
        });

        await Promise.all(deviceIds.map(async (id) => {
            try {
                const res = await apiFetch(
                    `${API_BASE}/devices/${id}/trips?start_date=${encodeURIComponent(startIso)}&end_date=${encodeURIComponent(endIso)}`,
                    signal ? { signal } : {}
                );
                if (!res.ok) return;
                const rows = await res.json();
                const seenIds = new Set();
                const seenTimes = new Set();
                const tr = historyMultiTracks[id];
                rows.forEach(t => {
                    if (seenIds.has(t.id) || seenTimes.has(t.start_time)) return;
                    seenIds.add(t.id);
                    seenTimes.add(t.start_time);
                    if (!t.end_time && (t.distance_km == null || t.distance_km <= 0.05)) return;
                    if (tr && !(t.id in tripColorMap)) {
                        tripColorMap[t.id] = tr.color;
                    }
                    allTrips.push({ ...t, _deviceId: id });
                });
            } catch (e) {
                if (e.name === 'AbortError') throw e;
            }
        }));

        allTrips.sort((a, b) => new Date(b.start_time) - new Date(a.start_time));
        historyTrips = allTrips;
        if (allTrips.length === 0) {
            container.innerHTML = '<div style="color:var(--text-muted);font-size:0.8rem;padding:0.5rem 0;text-align:center;">No trips detected in this period</div>';
            return;
        }
        container.innerHTML = _renderTripSummaryAndCards(allTrips, tripIdsWithPoints, { multiVehicle: true });
    } catch (e) {
        if (e.name !== 'AbortError') {
            container.innerHTML = '<div style="color:var(--text-muted);font-size:0.8rem;padding:0.5rem 0;text-align:center;">Failed to load trips</div>';
        }
    }
}

function _updateMultiHistoryDetails(ts) {
    const content = document.getElementById('pointDetailsContent');
    if (!content) return;

    content.innerHTML = historyMultiDevices.map(id => {
        const tr = historyMultiTracks[id];
        if (!tr || !tr.data.length) return '';
        const idx = _findIndexAtTime(tr.times, ts);
        const emoji = (VEHICLE_ICONS[tr.device?.vehicle_type] || VEHICLE_ICONS['other']).emoji;
        const devName = tr.device ? _esc(tr.device.name) : `Device ${id}`;
        if (idx < 0) {
            return `<div style="padding:0.65rem; border-radius:8px; background:var(--bg-secondary); border-left:4px solid ${tr.color}; margin-bottom:0.65rem;">
                <div style="font-weight:600; font-size:0.9rem;">${emoji} ${devName}</div>
                <div style="font-size:0.8rem; color:var(--text-muted); margin-top:0.2rem;">No position yet at this time</div>
            </div>`;
        }
        const feat = tr.data[idx];
        return `
            <div style="padding:0.65rem 0.75rem; border-radius:8px; background:var(--bg-secondary); border-left:4px solid ${tr.color}; margin-bottom:0.75rem;">
                <div onclick="const m=historyMultiTracks[${id}]?.marker; if(m) map.panTo(m.getLatLng());" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.5rem; cursor:pointer;">
                    <span style="font-weight:600; font-size:0.92rem;">${emoji} ${devName}</span>
                    <span style="font-size:0.75rem; color:var(--text-muted);">${formatDateToLocal(feat.properties?.time)}</span>
                </div>
                ${_buildPointDetailsHtml(feat, { deviceId: id, useTimelineIndex: false })}
            </div>`;
    }).join('');
}

function _buildHistoryLayers() {
    const ant = (historyLineRenderMode || historyLineMode) === 'ant';
    const allLayers = [];
    let currentTripId = undefined;
    let currentSegment = [];

    const makeLine = (coords, color, isBridge) => {
        if (ant) {
            return L.polyline.antPath(coords, {
                color, weight: 4, opacity: 0.85,
                delay: 2000, dashArray: [5, 80], pulseColor: '#ffffff',
            }).addTo(map);
        }
        if (isBridge) {
            return L.polyline(coords, { color, weight: 2, opacity: 0.45, dashArray: '6 10' }).addTo(map);
        }
        return L.polyline(coords, { color, weight: 4, opacity: 0.85 }).addTo(map);
    };

    const flushSegment = () => {
        if (currentSegment.length < 2) { currentSegment = []; return; }
        let color;
        if (currentTripId) {
            if (!(currentTripId in tripColorMap)) {
                tripColorMap[currentTripId] = tripColors[Math.abs(currentTripId) % tripColors.length];
            }
            color = tripColorMap[currentTripId];
        } else {
            color = '#ef4444';
        }
        allLayers.push(makeLine(currentSegment, color, false));
        currentSegment = [];
    };

    historyData.forEach(f => {
        if (f.properties?.coords_missing) return;
        const tripId = f.properties?.trip_id ?? null;
        const latlng = [f.geometry.coordinates[1], f.geometry.coordinates[0]];
        if (tripId !== currentTripId) {
            const lastPoint = currentSegment.length > 0 ? currentSegment[currentSegment.length - 1] : null;
            flushSegment();
            currentTripId = tripId;
            if (lastPoint) allLayers.push(makeLine([lastPoint, latlng], '#ef4444', true));
        }
        currentSegment.push(latlng);
    });
    flushSegment();

    return allLayers;
}

function _redrawHistoryPolylines() {
    _clearMultiHistoryLayers();

    if (polylines['history']) {
        polylines['history'].eachLayer(l => map.removeLayer(l));
        delete polylines['history'];
    }
    polylines['history'] = L.featureGroup(_buildHistoryLayers());
    _updateLineModeBtn();
    _updateSliderGradient();
}

function toggleHistoryLineMode() {
    historyLineMode = historyLineMode === 'static' ? 'ant' : 'static';
    historyLineRenderMode = null;
    _historyZoomLineSwitchActive = false;
    if (historyData.length > 0) _redrawHistoryPolylines();
    else _updateLineModeBtn();
}

function initHistoryZoomLineModeSwitch() {
    if (_historyZoomLineSwitchAttached || !map) return;
    _historyZoomLineSwitchAttached = true;

    map.on('zoomstart', () => {
        if (historyLineMode !== 'ant' || !historyData.length || !polylines['history']) return;
        if (_historyZoomLineSwitchActive) return;
        historyLineRenderMode = 'static';
        _historyZoomLineSwitchActive = true;
        _redrawHistoryPolylines();
    });

    map.on('zoomend', () => {
        if (!_historyZoomLineSwitchActive) return;
        historyLineRenderMode = null;
        _historyZoomLineSwitchActive = false;
        if (historyLineMode === 'ant' && historyData.length && polylines['history']) _redrawHistoryPolylines();
    });
}

function _updateSliderGradient() {
    const slider = document.getElementById('historySlider');
    if (!slider) return;
    if (historyData.length < 2) { slider.style.removeProperty('--track-gradient'); return; }

    const total = historyData.length - 1;
    const stops = [];
    let i = 0;
    while (i < historyData.length) {
        const tripId = historyData[i].properties?.trip_id ?? null;
        const color = tripId ? (tripColorMap[tripId] || '#6b7280') : '#6b7280';
        let j = i + 1;
        while (j < historyData.length && (historyData[j].properties?.trip_id ?? null) === tripId) j++;
        const s = (i / total * 100).toFixed(1);
        const e = ((j - 1) / total * 100).toFixed(1);
        stops.push(`${color} ${s}%`, `${color} ${e}%`);
        i = j;
    }
    slider.style.setProperty('--track-gradient', `linear-gradient(to right, ${stops.join(', ')})`);
}

function _updateLineModeBtn() {
    const btn = document.getElementById('historyLineModeBtn');
    if (!btn) return;
    const isAnt = historyLineMode === 'ant';
    btn.classList.toggle('active', isAnt);
    btn.title = isAnt ? 'Switch to static lines' : 'Switch to animated lines';
}

function toggleHistoryEcoEvents() {
    historyShowEcoEvents = !historyShowEcoEvents;
    _updateEcoEventsBtn();
    if (markers['history_eco']) {
        if (historyShowEcoEvents) {
            if (map && !map.hasLayer(markers['history_eco'])) {
                map.addLayer(markers['history_eco']);
            }
        } else {
            if (map && map.hasLayer(markers['history_eco'])) {
                map.removeLayer(markers['history_eco']);
            }
        }
    }
}

function _updateEcoEventsBtn() {
    const btn = document.getElementById('historyEcoEventsToggleBtn');
    if (!btn) return;
    const hasEvents = Array.isArray(historyEcoEvents) && historyEcoEvents.length > 0;
    btn.style.display = hasEvents ? 'inline-flex' : 'none';
    btn.classList.toggle('active', historyShowEcoEvents);
    btn.title = historyShowEcoEvents ? 'Hide eco driving events on map' : 'Show eco driving events on map';
    btn.style.opacity = historyShowEcoEvents ? '1' : '0.55';
}

function exitHistoryMode(fromPopState = false) {
    try {
        if (_historyAbortController) {
            _historyAbortController.abort();
            _historyAbortController = null;
        }
        _historyLoadRequestId++;
        setHistoryModalLoading(false);
        stopPlayback();
        _clearAlertHighlight();
        _clearMultiHistoryLayers();
        historyDeviceId = null;
        historyStartTime = null;
        historyEndTime = null;
        historyData = [];
        historyIndex = 0;
        _historyPopupGridScroll = 0;
        _historyAttrTimeline = {};
        _historyAllAttrKeys = [];
        historyLineRenderMode = null;
        _historyZoomLineSwitchActive = false;
        tripColorMap = {};
        _clearMultiHistoryLayers();

    if (polylines['history']) {
            try {
                polylines['history'].eachLayer(l => map.removeLayer(l));
            } catch (e) {
                console.warn('Error removing history polylines:', e);
            }
            delete polylines['history'];
        }

        if (markers['history_pos']) {
            try {
                map.removeLayer(markers['history_pos']);
            } catch (e) {
                console.warn('Error removing history marker:', e);
            }
            delete markers['history_pos'];
        }

        if (markers['history_eco']) {
            try {
                map.removeLayer(markers['history_eco']);
            } catch (e) {
                console.warn('Error removing history eco markers:', e);
            }
            delete markers['history_eco'];
        }
        closeTripEcoModal();
        historyEcoEvents = [];
        historyShowEcoEvents = false;
        _updateEcoEventsBtn();

        currentHistoryTab = 'trips';
        switchHistoryTab('trips');

        // Remove history accuracy circle
        if (accuracyCircles['history_pos']) {
            try {
                map.removeLayer(accuracyCircles['history_pos']);
            } catch (e) {
                console.warn('Error removing history accuracy circle:', e);
            }
            delete accuracyCircles['history_pos'];
        }

        // Restore ALL live markers and accuracy circles when exiting history mode
        if (typeof clusterGroup !== 'undefined' && clusterGroup && map && !map.hasLayer(clusterGroup)) {
            map.addLayer(clusterGroup);
        }
        devices.forEach(d => {
            if (markers[d.id] && typeof clusterGroup !== 'undefined' && clusterGroup && !clusterGroup.hasLayer(markers[d.id])) {
                try {
                    clusterGroup.addLayer(markers[d.id]);
                } catch (e) {
                    console.warn('Error adding marker to cluster:', e);
                }
            }
            if (accuracyCircles[d.id] && map && !map.hasLayer(accuracyCircles[d.id])) {
                accuracyCircles[d.id].addTo(map);
            }
            if (d.last_latitude && d.last_longitude && typeof updateDeviceMarker === 'function') {
                try {
                    updateDeviceMarker(d.id, d);
                } catch (e) {
                    console.warn('Error updating device marker on history exit:', e);
                }
            }
        });
        if (typeof restoreDashboardRouteLayerAfterHistory === 'function') {
            try {
                restoreDashboardRouteLayerAfterHistory();
            } catch (e) {
                console.warn('Error restoring route layer:', e);
            }
        }
        if (typeof updateAllBreadcrumbsVisibility === 'function') {
            try {
                updateAllBreadcrumbsVisibility();
            } catch (e) {
                console.warn('Error updating breadcrumbs on history exit:', e);
            }
        }
    } catch (err) {
        console.error('Error during exitHistoryMode:', err);
    } finally {
        // Hide history footer
        const footer = document.getElementById('historyControls');
        if (footer) footer.style.display = 'none';
        const details = document.getElementById('sidebarHistoryDetails');
        if (details) details.style.paddingBottom = '';
        const sidebar = document.querySelector('.sidebar');
        if (sidebar) sidebar.classList.remove('history-active');
        if (typeof updateBottomBarMaxHeight === 'function') updateBottomBarMaxHeight();
        if (map && map.keyboard) map.keyboard.enable();

        document.getElementById('historySlider')?.style.removeProperty('--track-gradient');
        historyClips = [];
        try {
            _renderClipMarkers();
        } catch (e) {
            console.warn('Error clearing clip markers:', e);
        }
        historyTrips = [];
        historyBatchOffset = 0;
        historyHasNext = false;
        const batchNav = document.getElementById('historyBatchNav');
        if (batchNav) batchNav.style.display = 'none';
        const tripLabel = document.getElementById('historyTripLabel');
        if (tripLabel) {
            tripLabel.textContent = '';
            tripLabel.title = '';
        }
        const tripList = document.getElementById('tripListContent');
        if (tripList) tripList.innerHTML = '';
        const devList = document.getElementById('sidebarDeviceList');
        if (devList) devList.style.display = 'block';
        if (details) details.style.display = 'none';

        if (!fromPopState) {
            popModalState('history_playback');
        }
    }
}

function _updateBatchNav() {
    const hasPrev = historyBatchOffset > 0;
    const hasNext = historyHasNext;
    const nav     = document.getElementById('historyBatchNav');
    if (!nav) return;

    nav.style.display = (hasPrev || hasNext) ? 'flex' : 'none';
    const prevBtn = document.getElementById('historyPrevBatch');
    const nextBtn = document.getElementById('historyNextBatch');
    if (prevBtn) prevBtn.style.visibility = hasPrev ? 'visible' : 'hidden';
    if (nextBtn) nextBtn.style.visibility = hasNext ? 'visible' : 'hidden';

    const batchSize = HISTORY_BATCH_SIZE || 2000;
    const page = Math.floor(historyBatchOffset / batchSize) + 1;
    const labelEl = document.getElementById('historyBatchLabel');
    if (labelEl) labelEl.textContent = `Batch ${page}`;
}

async function loadHistoryBatch(direction) {
    const prevBtn = document.getElementById('historyPrevBatch');
    const nextBtn = document.getElementById('historyNextBatch');
    const clickedBtn = direction === -1 ? prevBtn : nextBtn;

    if (prevBtn?.disabled || nextBtn?.disabled) return;

    const detailsEl = document.getElementById('sidebarHistoryDetails');
    const sidebarEl = document.querySelector('.sidebar');
    const savedDetailsScroll = detailsEl ? detailsEl.scrollTop : 0;
    const savedSidebarScroll = sidebarEl ? sidebarEl.scrollTop : 0;

    if (prevBtn) prevBtn.disabled = true;
    if (nextBtn) nextBtn.disabled = true;

    if (clickedBtn) {
        clickedBtn.innerHTML = `<i class="mdi mdi-loading mdi-spin"></i> Loading...`;
    }

    try {
        const batchSize = HISTORY_BATCH_SIZE || 2000;
        const newOffset = historyBatchOffset + direction * batchSize;
        if (newOffset < 0) return;
        const start = historyStartTime || getHistoryInputDate('historyStart');
        const end   = historyEndTime   || getHistoryInputDate('historyEnd');
        if (historyMultiDevices.length > 1) {
            await loadMultiHistory(historyMultiDevices, start, end, newOffset);
        } else {
            await loadHistory(historyDeviceId, start, end, newOffset, { preserveScroll: true });
        }
    } finally {
        if (prevBtn) {
            prevBtn.disabled = false;
            prevBtn.innerHTML = '<i class="mdi mdi-chevron-left"></i> Prev';
        }
        if (nextBtn) {
            nextBtn.disabled = false;
            nextBtn.innerHTML = 'Next <i class="mdi mdi-chevron-right"></i>';
        }
        _updateBatchNav();

        if (detailsEl) detailsEl.scrollTop = savedDetailsScroll;
        if (sidebarEl) sidebarEl.scrollTop = savedSidebarScroll;
        requestAnimationFrame(() => {
            if (detailsEl) detailsEl.scrollTop = savedDetailsScroll;
            if (sidebarEl) sidebarEl.scrollTop = savedSidebarScroll;
        });
    }
}

function togglePlayback() { if (playbackInterval) stopPlayback(); else startPlayback(); }

function startPlayback() {
    const isMulti = historyMultiDevices.length > 1 && historyMultiTimeline.length > 0;
    if (!isMulti && historyData.length === 0) return;
    document.getElementById('playbackBtn').innerHTML = '<i class="mdi mdi-pause"></i>';
    if (!isMulti && !markers['history_pos']) createHistoryMarker();
    const maxIdx = isMulti ? historyMultiTimeline.length - 1 : historyData.length - 1;
    const interval = Math.round(100 / PLAYBACK_SPEEDS[playbackSpeedIdx]);
    playbackInterval = setInterval(() => {
        if (historyIndex >= maxIdx) { stopPlayback(); return; }
        historyIndex++;
        updatePlaybackUI();
    }, interval);
}

function cyclePlaybackSpeed() {
    playbackSpeedIdx = (playbackSpeedIdx + 1) % PLAYBACK_SPEEDS.length;
    _updateSpeedBtn();
    if (playbackInterval) { stopPlayback(); startPlayback(); }
}

function _updateSpeedBtn() {
    const btn = document.getElementById('historySpeedBtn');
    if (!btn) return;
    const speed = PLAYBACK_SPEEDS[playbackSpeedIdx];
    btn.textContent = `${speed}×`;
    btn.classList.toggle('active', speed > 1);
}

function stopPlayback() {
    if (playbackInterval) { clearInterval(playbackInterval); playbackInterval = null; document.getElementById('playbackBtn').innerHTML = '<i class="mdi mdi-play"></i>'; }
}

function seekHistory(value) { historyIndex = parseInt(value); stopPlayback(); updatePlaybackUI(); }

let _stepHoldTimer = null;
let _stepHoldInterval = null;

function _startStepHold(delta) {
    stepHistory(delta);
    _stepHoldTimer = setTimeout(() => {
        const interval = Math.round(100 / PLAYBACK_SPEEDS[playbackSpeedIdx]);
        _stepHoldInterval = setInterval(() => stepHistory(delta), interval);
    }, 350);
}

function _stopStepHold() {
    clearTimeout(_stepHoldTimer);
    clearInterval(_stepHoldInterval);
    _stepHoldTimer = null;
    _stepHoldInterval = null;
}

function stepHistory(delta) {
    stopPlayback();
    const maxIdx = (historyMultiDevices.length > 1 && historyMultiTimeline.length > 0)
        ? historyMultiTimeline.length - 1
        : historyData.length - 1;
    historyIndex = Math.max(0, Math.min(maxIdx, historyIndex + delta));
    updatePlaybackUI();
}

function _buildHistoryPopupHtml(device, feature, position, pinnedPopupRows = '') {
    const p = feature.properties || {};
    const time = formatDateToLocal(p.time);
    const vehicle = VEHICLE_ICONS[device?.vehicle_type] || VEHICLE_ICONS['other'];
    const ignColor = p.ignition === true ? '#10b981' : p.ignition === false ? '#ef4444' : '#6b7280';
    const ignText = p.ignition === true ? 'ON' : p.ignition === false ? 'OFF' : '—';
    const ignBadgeHtml = p.ignition != null
        ? `<span class="vp-ign-pill" title="Ignition: ${ignText}" style="color:${ignColor};border-color:${ignColor}40;background:${ignColor}18;"><i class="mdi mdi-engine"></i> ${ignText}</span>`
        : '';
    const speedDisplay = p.speed != null ? fmtSpeed(p.speed) : fmtSpeed(0);
    const speedGaugeHtml = typeof _buildSpeedGaugeSvg === 'function'
        ? _buildSpeedGaugeSvg(p.speed || 0, speedDisplay, p.course)
        : `<div class="vp-tile-val">${_esc(speedDisplay)}</div>`;
    const gaugeTitle = p.course != null ? `Heading: ${Number(p.course).toFixed(0)}°` : '';

    let shortTime = time;
    if (p.time) {
        const rawT = p.time.endsWith('Z') ? p.time : p.time + 'Z';
        const dt = new Date(rawT);
        if (!isNaN(dt.getTime())) {
            shortTime = typeof formatTimeValue === 'function'
                ? formatTimeValue(dt, { withSeconds: true })
                : dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        }
    }

    return `
        <div class="vp-popup">
            <div class="vp-header">
                <span class="vp-icon">${vehicle.emoji}</span>
                <div class="vp-title-wrap">
                    <span class="vp-name">${_esc(device?.name || 'History')}</span>
                    <span class="vp-subtitle" title="Recorded at: ${_esc(time)}"><i class="mdi mdi-clock-outline"></i> ${_esc(shortTime)}</span>
                </div>
                ${ignBadgeHtml}
            </div>
            <div class="vp-telemetry-hero">
                <div class="vp-gauge-card" ${gaugeTitle ? `title="${_esc(gaugeTitle)}"` : ''}>
                    ${speedGaugeHtml}
                </div>
                <div class="vp-stat-tiles">
                    <div class="vp-stat-tile">
                        <i class="mdi mdi-satellite-variant vp-tile-icon"></i>
                        <div class="vp-tile-body">
                            <span class="vp-tile-label">Satellites</span>
                            <span class="vp-tile-val">${p.satellites != null ? _esc(p.satellites) : '—'}</span>
                        </div>
                    </div>
                    <div class="vp-stat-tile">
                        <i class="mdi mdi-image-filter-hdr vp-tile-icon"></i>
                        <div class="vp-tile-body">
                            <span class="vp-tile-label">Altitude</span>
                            <span class="vp-tile-val">${_esc(fmtAlt(p.altitude || 0))}</span>
                        </div>
                    </div>
                    <div class="vp-stat-tile">
                        <i class="mdi mdi-crosshairs-gps vp-tile-icon"></i>
                        <div class="vp-tile-body">
                            <span class="vp-tile-label">Coords${p.coords_historical && !p.coords_missing ? ' <span class="attr-badge-mini hist" title="Carried over from last valid GPS fix">Historical</span>' : ''}</span>
                            <span class="vp-tile-val" style="font-size:0.64rem;">${p.coords_missing ? 'No GPS fix' : `${position[0].toFixed(4)}, ${position[1].toFixed(4)}`}</span>
                        </div>
                    </div>
                </div>
            </div>
            ${(p.driver_name || pinnedPopupRows) ? `
            <div class="vp-grid" onscroll="_historyPopupGridScroll = this.scrollTop" style="border-top:1px solid var(--border-color);padding-top:0.45rem;">
                ${p.driver_name ? `<span class="vp-label"><i class="mdi mdi-account" style="color:var(--accent-primary);margin-right:3px;"></i>Driver</span><span class="vp-value"><span style="display:inline-flex;align-items:center;gap:4px;"><img src="${p.driver_avatar_url || '/icons/default-driver.svg'}" style="width:14px;height:14px;border-radius:50%;object-fit:cover;vertical-align:middle;" onerror="this.src='/icons/default-driver.svg'"><span>${_esc(p.driver_name)}</span></span></span>` : ''}
                ${pinnedPopupRows}
            </div>` : ''}
        </div>
    `;
}

function _bindOrUpdateHistoryPopup(marker, popupHtml) {
    const isPopupOpen = marker && typeof marker.isPopupOpen === 'function' && marker.isPopupOpen();
    const existingPopup = marker.getPopup();
    let prevGridScroll = _historyPopupGridScroll;
    if (existingPopup && isPopupOpen) {
        const domGrid = existingPopup.getElement()?.querySelector('.vp-grid');
        if (domGrid && domGrid.scrollTop != null) {
            prevGridScroll = domGrid.scrollTop;
            _historyPopupGridScroll = prevGridScroll;
        }
    }
    if (existingPopup) {
        if (existingPopup.options) {
            existingPopup.options.autoPan = false;
            existingPopup.options.maxWidth = 380;
            existingPopup.options.minWidth = 240;
        }
        if (isPopupOpen) {
            existingPopup._content = popupHtml;
            const contentNode = existingPopup.getElement()?.querySelector('.leaflet-popup-content');
            if (contentNode) {
                contentNode.innerHTML = popupHtml;
                if (prevGridScroll) {
                    const newGrid = contentNode.querySelector('.vp-grid');
                    if (newGrid) newGrid.scrollTop = prevGridScroll;
                }
            } else {
                existingPopup.setContent(popupHtml);
            }
        } else {
            existingPopup.setContent(popupHtml);
        }
        if (typeof existingPopup.update === 'function') existingPopup.update();
    } else {
        marker.bindPopup(popupHtml, { autoPan: false, maxWidth: 380, minWidth: 240 });
        marker.on('popupopen', () => {
            if (_historyPopupGridScroll) {
                const grid = marker.getPopup()?.getElement()?.querySelector('.vp-grid');
                if (grid) grid.scrollTop = _historyPopupGridScroll;
            }
        });
    }
    return isPopupOpen;
}

function _updateHistoryTripLabel(isoTime) {
    const tripLabel = document.getElementById('historyTripLabel');
    if (!tripLabel) return;
    const currentTrip = getCurrentTripForPoint(isoTime);
    if (currentTrip) {
        const tripIndex = historyTrips.length - historyTrips.indexOf(currentTrip);
        const dist = currentTrip.distance_km != null ? ` · ${fmtDist(currentTrip.distance_km)}` : '';
        const dur = currentTrip.duration_minutes != null ? ` · ⏱ ${formatDuration(currentTrip.duration_minutes)}` : '';
        const color = tripColorMap[currentTrip.id] || tripColors[(tripIndex - 1) % tripColors.length];
        const devPrefix = currentTrip._deviceId && historyMultiTracks[currentTrip._deviceId]?.device
            ? `${_esc(historyMultiTracks[currentTrip._deviceId].device.name)} · `
            : '';

        let timeRange = '';
        if (currentTrip.start_time) {
            const sDate = new Date(currentTrip.start_time.endsWith('Z') ? currentTrip.start_time : currentTrip.start_time + 'Z');
            const sTimeStr = isNaN(sDate.getTime()) ? '' : (typeof formatTimeValue === 'function' ? formatTimeValue(sDate) : sDate.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
            let eTimeStr = 'Ongoing';
            if (currentTrip.end_time) {
                const eDate = new Date(currentTrip.end_time.endsWith('Z') ? currentTrip.end_time : currentTrip.end_time + 'Z');
                eTimeStr = isNaN(eDate.getTime()) ? '' : (typeof formatTimeValue === 'function' ? formatTimeValue(eDate) : eDate.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
            }
            if (sTimeStr) timeRange = ` (${sTimeStr} – ${eTimeStr})`;
        }

        tripLabel.innerHTML = `<span class="history-trip-title">${devPrefix}Trip ${tripIndex}${dist}</span>${dur ? `<span class="history-trip-dur">${dur}</span>` : ''}${timeRange ? `<span class="history-trip-timerange">${timeRange}</span>` : ''}`;
        tripLabel.title = `${devPrefix}Trip ${tripIndex}${dist}${dur}${timeRange}`;
        tripLabel.style.background = `color-mix(in srgb, ${color} 20%, transparent)`;
        tripLabel.style.borderColor = `color-mix(in srgb, ${color} 40%, transparent)`;
        tripLabel.style.color = color;
    } else if (historyTrips.length && !(Array.isArray(historyMultiDevices) && historyMultiDevices.length > 1) && isoTime) {
        const ptDate = _parseDate(isoTime);
        let prevTrip = null;
        let nextTrip = null;
        if (ptDate) {
            const ptMs = ptDate.getTime();
            for (const t of historyTrips) {
                const s = _parseDate(t.start_time)?.getTime();
                const e = _parseDate(t.end_time)?.getTime();
                if (e != null && e <= ptMs && (!prevTrip || e > _parseDate(prevTrip.end_time).getTime())) {
                    prevTrip = t;
                }
                if (s != null && s >= ptMs && (!nextTrip || s < _parseDate(nextTrip.start_time).getTime())) {
                    nextTrip = t;
                }
            }
        }
        if (prevTrip && nextTrip && prevTrip.id !== nextTrip.id) {
            const pEnd = _parseDate(prevTrip.end_time);
            const nStart = _parseDate(nextTrip.start_time);
            const gapMins = Math.max(0, (nStart - pEnd) / 60000);
            const hasCoords =
                Number.isFinite(prevTrip.end_latitude) && Number.isFinite(prevTrip.end_longitude) &&
                Number.isFinite(nextTrip.start_latitude) && Number.isFinite(nextTrip.start_longitude);
            const dist = hasCoords
                ? ` · ${fmtDist(_haversineKm(prevTrip.end_latitude, prevTrip.end_longitude, nextTrip.start_latitude, nextTrip.start_longitude))}`
                : '';
            const dur = ` · ⏱ ${formatDuration(gapMins)}`;
            const fmtT = d => (typeof formatTimeValue === 'function'
                ? formatTimeValue(d)
                : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
            const timeRange = ` (${fmtT(pEnd)} – ${fmtT(nStart)})`;
            tripLabel.innerHTML = `<span class="history-trip-title">Stopped${dist}</span><span class="history-trip-dur">${dur}</span><span class="history-trip-timerange">${timeRange}</span>`;
            tripLabel.title = `Stopped${dist}${dur}${timeRange}`;
        } else {
            tripLabel.textContent = 'Stopped';
            tripLabel.title = '';
        }
        tripLabel.style.background = '';
        tripLabel.style.borderColor = '';
        tripLabel.style.color = '';
    } else {
        tripLabel.textContent = historyTrips.length ? 'Stopped' : '';
        tripLabel.title = '';
        tripLabel.style.background = '';
        tripLabel.style.borderColor = '';
        tripLabel.style.color = '';
    }
    document.querySelectorAll('.trip-card').forEach((card, i) => {
        const isActive = currentTrip && historyTrips.indexOf(currentTrip) === i;
        card.classList.toggle('trip-card-active', Boolean(isActive));
    });
}

function _upsertHistoryAccuracyCircle(circleKey, pos, accuracyM) {
    if (accuracyM != null && accuracyM > 0) {
        if (accuracyCircles[circleKey]) {
            accuracyCircles[circleKey].setLatLng(pos).setRadius(accuracyM);
        } else {
            accuracyCircles[circleKey] = L.circle(pos, {
                radius: accuracyM,
                className: 'device-accuracy-circle',
                interactive: false,
            }).addTo(map);
            accuracyCircles[circleKey].bringToBack();
        }
    } else if (accuracyCircles[circleKey]) {
        map.removeLayer(accuracyCircles[circleKey]);
        delete accuracyCircles[circleKey];
    }
}

function updatePlaybackUI() {
    if (historyMultiDevices.length > 1 && historyMultiTimeline.length > 0) {
        const ts = historyMultiTimeline[historyIndex];
        const tsIso = new Date(ts).toISOString();
        document.getElementById('historySlider').value = historyIndex;
        document.getElementById('historyTimestamp').textContent = formatDateToLocal(tsIso);
        document.getElementById('historySliderCounter').textContent = `${historyIndex + 1} / ${historyMultiTimeline.length}`;

        historyMultiDevices.forEach(id => {
            const tr = historyMultiTracks[id];
            if (!tr || !tr.data.length) return;
            const circleKey = `history_multi_${id}`;
            const idx = _findIndexAtTime(tr.times, ts);
            if (idx < 0) {
                if (tr.marker && map.hasLayer(tr.marker)) map.removeLayer(tr.marker);
                _upsertHistoryAccuracyCircle(circleKey, null, null);
                return;
            }
            const feat = tr.data[idx];
            if (feat.properties?.coords_missing) {
                if (tr.marker && map.hasLayer(tr.marker)) map.removeLayer(tr.marker);
                _upsertHistoryAccuracyCircle(circleKey, null, null);
                return;
            }
            const pos = [feat.geometry.coordinates[1], feat.geometry.coordinates[0]];
            const vType = tr.device?.vehicle_type || 'other';
            const heading = feat.properties?.course ?? null;
            const ignOn = feat.properties?.ignition === true;
            tr.marker = _upsertHistoryMarker(circleKey, pos, vType, ignOn, heading);
            _upsertHistoryAccuracyCircle(circleKey, pos, feat.properties?.sensors?.accuracy ?? null);
            const popupHtml = _buildHistoryPopupHtml(tr.device, feat, pos);
            _bindOrUpdateHistoryPopup(tr.marker, popupHtml);
        });
        _updateMultiHistoryDetails(ts);
        _updateHistoryTripLabel(tsIso);
        if (typeof _updateSliderGradient === 'function') _updateSliderGradient();
        return;
    }
    if (historyData.length === 0) return;
    const feature = historyData[historyIndex];
    const p = feature.properties;
    const position = [feature.geometry.coordinates[1], feature.geometry.coordinates[0]];
    const time = formatDateToLocal(p.time);
    const heading = p.course ?? null;
    const device = devices.find(d => d.id === historyDeviceId);

    document.getElementById('historySlider').value = historyIndex;
    document.getElementById('historyTimestamp').textContent = time;
    document.getElementById('historySliderCounter').textContent = `${historyIndex + 1} / ${historyData.length}`;

    if (!markers['history_pos']) createHistoryMarker();
    if (markers['history_pos'] && typeof markers['history_pos'].setZIndexOffset === 'function') {
        markers['history_pos'].setZIndexOffset(2000);
    }

    let pinnedPopupRows = '';
    const pinnedAttrsForPopup = getPinnedHistoryAttrs(historyDeviceId);
    if (pinnedAttrsForPopup.length > 0) {
        pinnedPopupRows = pinnedAttrsForPopup.map(key => {
            const res = _resolveHistoryAttrAt(key, historyIndex);
            let valStr = '—';
            let tag = '';
            if (res.status === 'not_seen') {
                valStr = '<span style="color:var(--text-muted);font-style:italic;">Not yet recorded</span>';
                tag = ' <span class="attr-badge-mini" style="background:rgba(148,163,184,0.15);color:var(--text-muted);">Not seen</span>';
            } else {
                valStr = _formatHistorySensorDisplay(key, res.value);
                if (res.status === 'first_seen') tag = ' <span class="attr-badge-mini first">First seen</span>';
                else if (res.status === 'historical') tag = ` <span class="attr-badge-mini hist" title="Recorded at ${_formatHistoryAttrTime(res.rawTime)}">Historical</span>`;
                else tag = ' <span class="attr-badge-mini curr">Current</span>';
            }
            const iconCls = typeof _getSensorIcon === 'function' ? _getSensorIcon(key) : 'mdi-chip';
            return `<span class="vp-label" title="Pinned attribute: ${_esc(key)}"><i class="mdi ${iconCls}" style="color:var(--accent-primary);margin-right:3px;"></i>${_esc(key)}</span><span class="vp-value">${valStr}${tag}</span>`;
        }).join('');
    }

    if (p.coords_missing) {
        if (markers['history_pos'] && map.hasLayer(markers['history_pos'])) {
            map.removeLayer(markers['history_pos']);
        }
        if (accuracyCircles['history_pos']) {
            map.removeLayer(accuracyCircles['history_pos']);
            delete accuracyCircles['history_pos'];
        }
        updatePointDetails(feature);
        _updateHistoryTripLabel(p.time);
        return;
    }

    _upsertHistoryMarker('history_pos', position, device?.vehicle_type, p.ignition === true, heading);
    const historyPopup = _buildHistoryPopupHtml(device, feature, position, pinnedPopupRows);
    const isPopupOpen = _bindOrUpdateHistoryPopup(markers['history_pos'], historyPopup);

    if (isPopupOpen && typeof _ensurePopupInVisibleMap === 'function') {
        _ensurePopupInVisibleMap('history_pos', position);
    }

    // History accuracy circle
    _upsertHistoryAccuracyCircle('history_pos', position, p.sensors?.accuracy ?? null);

    updatePointDetails(feature);

    // Trip label in floating controls + active trip card highlight
    _updateHistoryTripLabel(p.time);
}

// ── Pinned Attributes in History ──────────────────────────────────────────────
let _historyAttrTimeline = {}; // { [key: string]: number[] (sorted point indices) }
let _historyAllAttrKeys = [];  // string[] sorted unique sensor keys across historyData

function _buildHistoryAttrIndex() {
    _historyAttrTimeline = {};
    const keysSet = new Set();
    if (Array.isArray(historyData)) {
        for (let i = 0; i < historyData.length; i++) {
            const sensors = historyData[i].properties?.sensors;
            if (sensors && typeof sensors === 'object') {
                for (const k of Object.keys(sensors)) {
                    if (sensors[k] !== undefined && sensors[k] !== null) {
                        keysSet.add(k);
                        if (!_historyAttrTimeline[k]) {
                            _historyAttrTimeline[k] = [i];
                        } else {
                            _historyAttrTimeline[k].push(i);
                        }
                    }
                }
            }
        }
    }
    _historyAllAttrKeys = Array.from(keysSet).sort((a, b) => a.localeCompare(b));
}

function getPinnedHistoryAttrs(deviceId) {
    if (!deviceId) return [];
    try {
        const raw = localStorage.getItem(`pinned_history_attrs_${deviceId}`);
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
        return [];
    }
}

function setPinnedHistoryAttrs(deviceId, attrs) {
    if (!deviceId) return;
    try {
        localStorage.setItem(`pinned_history_attrs_${deviceId}`, JSON.stringify(attrs));
    } catch (_) {}
}

function togglePinHistoryAttr(key) {
    if (!historyDeviceId || !key) return;
    const current = getPinnedHistoryAttrs(historyDeviceId);
    const idx = current.indexOf(key);
    if (idx >= 0) {
        current.splice(idx, 1);
    } else {
        current.push(key);
    }
    setPinnedHistoryAttrs(historyDeviceId, current);
    if (historyData && historyData[historyIndex]) {
        updatePointDetails(historyData[historyIndex]);
        if (markers['history_pos'] && typeof markers['history_pos'].isPopupOpen === 'function' && markers['history_pos'].isPopupOpen()) {
            updatePlaybackUI();
        }
    }
}
window.togglePinHistoryAttr = togglePinHistoryAttr;

function _resolveHistoryAttrAt(key, curIdx) {
    const timeline = _historyAttrTimeline[key];
    if (!timeline || timeline.length === 0) {
        return {
            status: 'not_seen',
            value: null,
            rawIndex: null,
            rawTime: null,
            firstIndex: null
        };
    }

    const firstIdx = timeline[0];

    // Binary search for greatest index in timeline <= curIdx
    let low = 0;
    let high = timeline.length - 1;
    let bestIdx = -1;

    while (low <= high) {
        const mid = (low + high) >> 1;
        if (timeline[mid] <= curIdx) {
            bestIdx = timeline[mid];
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    if (bestIdx === -1) {
        return {
            status: 'not_seen',
            value: null,
            rawIndex: null,
            rawTime: null,
            firstIndex: firstIdx,
            firstTime: historyData[firstIdx]?.properties?.time
        };
    }

    const feat = historyData[bestIdx];
    const val = feat.properties?.sensors?.[key];

    if (bestIdx === curIdx) {
        if (bestIdx === firstIdx) {
            return {
                status: 'first_seen',
                value: val,
                rawIndex: bestIdx,
                rawTime: feat.properties?.time,
                firstIndex: firstIdx
            };
        } else {
            return {
                status: 'current',
                value: val,
                rawIndex: bestIdx,
                rawTime: feat.properties?.time,
                firstIndex: firstIdx
            };
        }
    } else {
        return {
            status: 'historical',
            value: val,
            rawIndex: bestIdx,
            rawTime: feat.properties?.time,
            firstIndex: firstIdx
        };
    }
}

function _formatHistorySensorDisplay(key, v) {
    if (v === null || v === undefined) {
        return '<span class="text-muted">—</span>';
    }
    if (key === 'beacon_ids' && Array.isArray(v)) {
        return v.map(b => `${_esc(b.id)}${b.rssi !== undefined ? ` (${_esc(b.rssi)}dBm)` : ''}`).join('<br>');
    }
    if (Array.isArray(v) || (typeof v === 'object')) {
        return `<code style="font-size:0.72rem;white-space:pre-wrap;word-break:break-all;overflow-wrap:anywhere;">${_esc(JSON.stringify(v))}</code>`;
    }
    if (typeof v === 'boolean') {
        return v ? '<span style="color:var(--accent-success);font-weight:600;">true</span>' : '<span style="color:var(--accent-danger);font-weight:600;">false</span>';
    }
    return _esc(String(v));
}

function _formatHistoryAttrTime(timeStr) {
    if (!timeStr) return '';
    const raw = timeStr.endsWith('Z') ? timeStr : timeStr + 'Z';
    const d = new Date(raw);
    if (isNaN(d.getTime())) return timeStr;
    return typeof formatTimeValue === 'function'
        ? formatTimeValue(d, { withSeconds: true })
        : d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function _buildPointDetailsHtml(feature, { deviceId = historyDeviceId, useTimelineIndex = true } = {}) {
    const p = feature.properties || {};
    const di = (key, val, style = '') =>
        val != null ? `<div class="detail-item"><span class="detail-key">${key}</span><div class="detail-val"${style ? ` style="${style}"` : ''}>${val}</div></div>` : '';

    const ignStyle = p.ignition === true ? 'color:var(--accent-success)' : 'color:var(--accent-danger)';
    const ignVal   = p.ignition === true ? 'ON' : p.ignition === false ? 'OFF' : null;
    const coords   = feature.geometry?.coordinates || [];
    let coordsHtml = null;
    if (p.coords_missing) {
        coordsHtml = '<span class="text-muted" style="font-style:italic;">No GPS fix</span>';
    } else if (coords.length >= 2) {
        coordsHtml = `${coords[1].toFixed(5)}, ${coords[0].toFixed(5)}`;
        if (p.coords_historical) {
            const cTime = _formatHistoryAttrTime(p.coords_raw_time);
            const cTitle = cTime ? `Carried over from event #${p.coords_raw_index + 1} (${cTime})` : 'Carried over from last valid GPS fix';
            coordsHtml += ` <span class="attr-badge badge-historical" title="${_esc(cTitle)}"><i class="mdi mdi-history"></i> Historical</span>`;
        }
    }

    let html = `
        <div class="detail-grid">
            ${di('Lat/Lon',    coordsHtml)}
            ${di('Driver',     p.driver_name ? `<span style="display:inline-flex;align-items:center;gap:4px;"><img src="${p.driver_avatar_url || '/icons/default-driver.svg'}" style="width:14px;height:14px;border-radius:50%;object-fit:cover;vertical-align:middle;" onerror="this.src='/icons/default-driver.svg'"><span>${_esc(p.driver_name)}</span></span>` : null)}
            ${di('Speed',      p.speed      != null ? fmtSpeed(p.speed)        : null)}
            ${di('Heading',    p.course     != null ? p.course.toFixed(0) + '°': null)}
            ${di('Altitude',   p.altitude   != null ? fmtAlt(p.altitude)       : null)}
            ${di('Satellites', p.satellites != null ? p.satellites             : null)}
            ${di('Ignition',   ignVal, ignStyle)}
        </div>
    `;

    const pinnedKeys = useTimelineIndex ? getPinnedHistoryAttrs(deviceId) : [];
    const pointSensors = p.sensors || {};
    const unpinnedCurrentKeys = Object.keys(pointSensors).filter(k => !pinnedKeys.includes(k)).sort();
    const hasAttributes = pinnedKeys.length > 0 || Object.keys(pointSensors).length > 0;

    if (hasAttributes) {
        html += `
            <div class="attr-header-bar">
                <h4 class="attr-section-title"><i class="mdi mdi-tune"></i> Attributes</h4>
            </div>
        `;
        if (pinnedKeys.length > 0) {
            html += `
                <div class="pinned-attrs-section">
                    <div class="pinned-attrs-heading">
                        <i class="mdi mdi-pin"></i> Pinned Attributes
                    </div>
                    <table class="attr-table pinned-attrs-table" style="table-layout:fixed;"><tbody>
            `;
            pinnedKeys.forEach(key => {
                const res = _resolveHistoryAttrAt(key, historyIndex);
                let badgeHtml = '';
                let subTextHtml = '';
                let display = '—';

                if (res.status === 'first_seen') {
                    display = _formatHistorySensorDisplay(key, res.value);
                    const timeStr = _formatHistoryAttrTime(res.rawTime);
                    badgeHtml = `<span class="attr-badge badge-first-seen" title="First time recorded in this history timeline at ${timeStr}"><i class="mdi mdi-star"></i> First recorded</span>`;
                } else if (res.status === 'current') {
                    display = _formatHistorySensorDisplay(key, res.value);
                    const timeStr = _formatHistoryAttrTime(res.rawTime);
                    badgeHtml = `<span class="attr-badge badge-current" title="Recorded at this event (${timeStr})"><i class="mdi mdi-check-circle"></i> Current</span>`;
                } else if (res.status === 'historical') {
                    display = _formatHistorySensorDisplay(key, res.value);
                    const timeStr = _formatHistoryAttrTime(res.rawTime);
                    badgeHtml = `<span class="attr-badge badge-historical" title="Carried over from event #${res.rawIndex + 1} (${timeStr})"><i class="mdi mdi-history"></i> Historical</span>`;
                    subTextHtml = `<div class="attr-sub-time"><i class="mdi mdi-clock-outline"></i> Last recorded: ${timeStr} (#${res.rawIndex + 1})</div>`;
                } else {
                    display = '<span class="text-muted" style="font-style:italic;font-size:0.75rem;">Not yet recorded</span>';
                    badgeHtml = `<span class="attr-badge badge-not-seen" title="This attribute has not appeared yet in the timeline"><i class="mdi mdi-clock-outline"></i> Not yet seen</span>`;
                    if (res.firstTime) {
                        subTextHtml = `<div class="attr-sub-time"><i class="mdi mdi-arrow-right"></i> Appears at ${_formatHistoryAttrTime(res.firstTime)} (#${res.firstIndex + 1})</div>`;
                    }
                }

                html += `
                    <tr class="attr-row attr-row-pinned ${res.status}" onclick="togglePinHistoryAttr('${_esc(key)}')" title="Click to unpin ${_esc(key)}">
                        <td class="attr-key">
                            <div class="attr-key-wrap">
                                <i class="mdi mdi-pin attr-pinned-icon"></i>
                                <span class="attr-name" title="${_esc(key)}">${_esc(key)}</span>
                                ${badgeHtml}
                            </div>
                        </td>
                        <td class="attr-val">
                            <div class="attr-val-main">${display}</div>
                            ${subTextHtml}
                        </td>
                    </tr>
                `;
            });
            html += '</tbody></table></div>';
        }

        if (unpinnedCurrentKeys.length > 0) {
            if (pinnedKeys.length > 0) {
                html += '<div style="font-size:0.72rem;font-weight:700;text-transform:uppercase;letter-spacing:0.05em;color:var(--text-muted);margin:0.5rem 0 0.25rem;">Other Attributes</div>';
            }
            html += '<table class="attr-table" style="table-layout:fixed;"><tbody>';
            unpinnedCurrentKeys.forEach(key => {
                const display = _formatHistorySensorDisplay(key, pointSensors[key]);
                const pinAttr = useTimelineIndex
                    ? `class="attr-row attr-row-clickable" onclick="togglePinHistoryAttr('${_esc(key)}')" title="Click to pin ${_esc(key)}"`
                    : `class="attr-row"`;
                html += `
                    <tr ${pinAttr}>
                        <td class="attr-key">
                            <div class="attr-key-wrap">
                                <span class="attr-name" title="${_esc(key)}">${_esc(key)}</span>
                            </div>
                        </td>
                        <td class="attr-val">
                            <div class="attr-val-main">${display}</div>
                        </td>
                    </tr>
                `;
            });
            html += '</tbody></table>';
        } else if (pinnedKeys.length > 0 && Object.keys(pointSensors).length === 0) {
            html += '<div style="text-align: center; color: var(--text-muted); padding: 0.6rem; font-size: 0.78rem;">No additional attributes on this event</div>';
        }
    } else {
        html += '<div style="text-align: center; color: var(--text-muted); padding: 1rem; font-size: 0.875rem;">No additional attributes</div>';
    }
    return html;
}

function updatePointDetails(feature) {
    const content = document.getElementById('pointDetailsContent');
    if (!content) return;
    content.innerHTML = _buildPointDetailsHtml(feature, { deviceId: historyDeviceId, useTimelineIndex: true });
}

function createHistoryMarker() {
    const device = devices.find(d => d.id === historyDeviceId);
    const vehicleIcon = (VEHICLE_ICONS[device?.vehicle_type] || VEHICLE_ICONS['other']).emoji;
    const heading = historyData[historyIndex].properties.course ?? null;
    const rotationStyle = (device?.vehicle_type === 'arrow') && heading != null ?
        `transform: rotate(${heading}deg);` : '';

    const icon = L.divIcon({
        html: `<div style="font-size: 28px; ${rotationStyle}">${vehicleIcon}</div>`,
        className: 'history-marker',
        iconSize: [32, 32],
        iconAnchor: [16, 16]
    });
    const startPos = historyData[historyIndex].geometry.coordinates;
    markers['history_pos'] = L.marker([startPos[1], startPos[0]], { icon, zIndexOffset: 2000 }).addTo(map);
    markers['history_pos'].deviceId = 'history_pos';
}

function _haversineKm(lat1, lon1, lat2, lon2) {
    const toRad = d => (d * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function _renderTripSummaryAndCards(trips, tripIdsWithPoints, { multiVehicle = false } = {}) {
    const totalDistKm = trips.reduce((sum, t) => sum + (t.distance_km || 0), 0);
    const totalMinutes = trips.reduce((sum, t) => sum + (t.duration_minutes || 0), 0);
    const fmtTime = (mins) => {
        const h = Math.floor(mins / 60);
        const m = Math.round(mins % 60);
        if (h === 0) return `${m} min`;
        if (m === 0) return `${h}h`;
        return `${h}h ${m}m`;
    };

    const summaryHtml = `
        <div class="detail-grid" style="margin-bottom:1rem;">
            <div class="detail-item">
                <span class="detail-key">Distance</span>
                <div class="detail-val">${fmtDist(totalDistKm)}</div>
            </div>
            <div class="detail-item">
                <span class="detail-key">Time</span>
                <div class="detail-val">${fmtTime(totalMinutes)}</div>
            </div>
        </div>`;

    return summaryHtml + trips.map((trip, i) => {
        const start   = trip.start_time ? formatDateToLocal(trip.start_time) : '—';
        const end     = trip.end_time   ? formatDateToLocal(trip.end_time)   : 'Ongoing';
        const dist    = trip.distance_km != null ? fmtDist(trip.distance_km) : '—';
        const dur     = formatDuration(trip.duration_minutes);
        const label   = trips.length - i;
        const color   = tripColorMap[trip.id] || tripColors[(label - 1) % tripColors.length];
        const hasData = tripIdsWithPoints.has(trip.id);
        const dimStyle   = hasData ? '' : 'opacity:0.4;';
        const titleAttr  = hasData ? 'Click to jump to this trip' : 'No map data — outside the 2,000-point limit';
        const clickAttr  = hasData
            ? (multiVehicle ? `onclick="_jumpMultiHistoryToTime('${trip.start_time}', ${trip._deviceId})"` : `onclick="seekToTrip('${trip.start_time}')"`)
            : '';
        const devObj = multiVehicle && trip._deviceId ? historyMultiTracks[trip._deviceId]?.device : null;
        const devEmoji = devObj ? (VEHICLE_ICONS[devObj.vehicle_type] || VEHICLE_ICONS['other']).emoji : '';
        const devNameHtml = devObj
            ? `<span style="font-size:0.84rem; font-weight:600; color:var(--text-primary); text-transform:none; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${devEmoji} ${_esc(devObj.name)}</span>`
            : '';

        const ecoBadge = trip.eco_score != null ? (() => {
            const s = Number(trip.eco_score);
            let badgeColor = '#22c55e', badgeBg = 'rgba(34, 197, 94, 0.12)', borderCol = 'rgba(34, 197, 94, 0.3)';
            if (s < 55) { badgeColor = '#ef4444'; badgeBg = 'rgba(239, 68, 68, 0.12)'; borderCol = 'rgba(239, 68, 68, 0.3)'; }
            else if (s < 70) { badgeColor = '#f97316'; badgeBg = 'rgba(249, 115, 22, 0.12)'; borderCol = 'rgba(249, 115, 22, 0.3)'; }
            else if (s < 80) { badgeColor = '#eab308'; badgeBg = 'rgba(234, 179, 8, 0.12)'; borderCol = 'rgba(234, 179, 8, 0.3)'; }
            else if (s < 90) { badgeColor = '#0284c7'; badgeBg = 'rgba(14, 165, 233, 0.12)'; borderCol = 'rgba(14, 165, 233, 0.3)'; }
            return `<button type="button" class="trip-badge trip-eco-badge" onclick="event.stopPropagation(); openTripEcoModal(${trip.id});" title="Click to view Eco Score & driving safety scorecard" style="background:${badgeBg};color:${badgeColor};border:1px solid ${borderCol};cursor:pointer;font-weight:700;"><i class="mdi mdi-leaf"></i> ${s.toFixed(0)}%</button>`;
        })() : '';

        return `
        <div class="trip-card" ${clickAttr} title="${titleAttr}"
             style="border-left: 3px solid ${color}; ${dimStyle}${hasData ? 'cursor:pointer;' : 'cursor:default;'}">
            <div class="trip-card-header" style="display:flex; align-items:center; justify-content:space-between; gap:0.4rem;">
                ${devNameHtml}
                <span class="trip-index" style="color: ${color};">Trip ${label}</span>
            </div>
            <div class="trip-card-badges">
                <span class="trip-badge"><i class="mdi mdi-map-marker"></i> ${dist}</span>
                <span class="trip-badge">⏱ ${dur}</span>
                ${ecoBadge}
            </div>
            <div class="trip-card-body">
                ${trip.driver_name ? `<div class="trip-driver" title="${_esc(trip.driver_name)}" style="display:inline-flex;align-items:center;gap:4px;"><img src="${trip.driver_avatar_url || '/icons/default-driver.svg'}" style="width:14px;height:14px;border-radius:50%;object-fit:cover;flex-shrink:0;" onerror="this.src='/icons/default-driver.svg'"><span>${_esc(trip.driver_name)}</span></div>` : ''}
                <div class="trip-time trip-time-list">
                    <div class="trip-time-row trip-time-end" title="End: ${end}">
                        <i class="mdi ${trip.end_time ? 'mdi-flag-checkered' : 'mdi-progress-clock'}"></i>
                        <span>${end}</span>
                    </div>
                    <div class="trip-time-row trip-time-start" title="Start: ${start}">
                        <i class="mdi mdi-play-circle-outline"></i>
                        <span>${start}</span>
                    </div>
                </div>
            </div>
        </div>`;
    }).join('');
}

// Load Trips for History Modal
async function loadTripsForHistory(deviceId, startTime, endTime, { preserveScroll = false, signal = null } = {}) {
    const container = document.getElementById('tripListContent');
    if (!container) return;

    const detailsEl = document.getElementById('sidebarHistoryDetails');
    const sidebarEl = document.querySelector('.sidebar');
    const savedDetailsScroll = detailsEl ? detailsEl.scrollTop : 0;
    const savedSidebarScroll = sidebarEl ? sidebarEl.scrollTop : 0;

    if (!preserveScroll) {
        container.innerHTML = '<div class="history-trips-loading"><i class="mdi mdi-loading mdi-spin"></i><span>Loading trips…</span></div>';
    } else if (preserveScroll) {
        container.style.minHeight = `${container.offsetHeight}px`;
    }

    try {
        let trips;
        if (preserveScroll && historyTrips && historyTrips.length > 0) {
            trips = historyTrips;
        } else {
            const res = await apiFetch(
                `${API_BASE}/devices/${deviceId}/trips?start_date=${startTime.toISOString()}&end_date=${endTime.toISOString()}`,
                signal ? { signal } : {}
            );
            if (!res.ok) throw new Error('Failed to fetch trips');
            trips = await res.json();

            // Deduplicate by id — guards against DB rows with different IDs
            // but identical start_time/distance (rapid ignition toggle artifacts)
            const seenIds = new Set();
            trips = trips.filter(t => {
                if (seenIds.has(t.id)) return false;
                seenIds.add(t.id);
                return true;
            });

            // Also deduplicate by start_time — two trips starting at the exact same
            // second are always duplicates regardless of their DB ids
            const seenTimes = new Set();
            trips = trips.filter(t => {
                const key = t.start_time;
                if (seenTimes.has(key)) return false;
                seenTimes.add(key);
                return true;
            });

            // Drop phantom trips: closed immediately with no meaningful movement
            trips = trips.filter(t => t.end_time || (t.distance_km != null && t.distance_km > 0.05));
            historyTrips = trips;
        }

        // Populate deterministic color map for each trip based on chronological order
        // Oldest trip is Trip 1 (trips.length - i = 1) -> tripColors[0]
        // Next oldest is Trip 2 -> tripColors[1], etc.
        trips.forEach((trip, i) => {
            const label = trips.length - i;
            if (!(trip.id in tripColorMap)) {
                tripColorMap[trip.id] = tripColors[(label - 1) % tripColors.length];
            }
        });

        // Build the set of trip IDs that have at least one point in the returned data
        const tripIdsWithPoints = new Set(
            historyData.map(f => f.properties?.trip_id).filter(id => id != null)
        );

        if (!trips.length) {
            container.innerHTML = '<div style="color:var(--text-muted);font-size:0.8rem;padding:0.5rem 0;text-align:center;">No trips detected in this period</div>';
            switchHistoryTab('details');
            return;
        }

        container.innerHTML = _renderTripSummaryAndCards(trips, tripIdsWithPoints, { multiVehicle: false });

    } catch (e) {
        if (e.name === 'AbortError') return;
        historyTrips = [];
        container.innerHTML = '<div style="color:var(--accent-danger);font-size:0.8rem;padding:0.5rem 0;">Failed to load trips</div>';
    } finally {
        if (preserveScroll) {
            container.style.minHeight = '';
            if (detailsEl) detailsEl.scrollTop = savedDetailsScroll;
            if (sidebarEl) sidebarEl.scrollTop = savedSidebarScroll;
            requestAnimationFrame(() => {
                if (detailsEl) detailsEl.scrollTop = savedDetailsScroll;
                if (sidebarEl) sidebarEl.scrollTop = savedSidebarScroll;
            });
        }
    }
}

function seekToTrip(startTimeStr) {
    if (!historyData.length) return;
    const target = new Date(startTimeStr).getTime();
    let closest = 0;
    let closestDiff = Infinity;
    historyData.forEach((f, idx) => {
        const diff = Math.abs(new Date(f.properties.time).getTime() - target);
        if (diff < closestDiff) { closestDiff = diff; closest = idx; }
    });
    historyIndex = closest;
    stopPlayback();
    updatePlaybackUI();
    const pos = [
        historyData[closest].geometry.coordinates[1],
        historyData[closest].geometry.coordinates[0]
    ];
    if (markers['history_pos'] && markers['history_pos'].isPopupOpen() && typeof _ensurePopupInVisibleMap === 'function') {
        _ensurePopupInVisibleMap('history_pos', pos);
    } else {
        map.panTo(typeof applyLatLngOffset === 'function' ? applyLatLngOffset(pos, map.getZoom()) : pos);
    }
}

function seekToHistoryTime(isoTimeStr, { openPopup = true } = {}) {
    if (!historyData || !historyData.length) return false;
    const target = new Date(isoTimeStr).getTime();
    let closest = 0;
    let closestDiff = Infinity;
    historyData.forEach((f, idx) => {
        const diff = Math.abs(new Date(f.properties.time).getTime() - target);
        if (diff < closestDiff) { closestDiff = diff; closest = idx; }
    });
    historyIndex = closest;
    stopPlayback();
    updatePlaybackUI();
    const pos = [
        historyData[closest].geometry.coordinates[1],
        historyData[closest].geometry.coordinates[0]
    ];
    if (openPopup && markers['history_pos']) {
        markers['history_pos'].openPopup();
    }
    const targetZoom = Math.max(map.getZoom(), 16);
    if (markers['history_pos'] && markers['history_pos'].isPopupOpen() && typeof _ensurePopupInVisibleMap === 'function') {
        _ensurePopupInVisibleMap('history_pos', pos);
    } else {
        const centerPos = typeof applyLatLngOffset === 'function' ? applyLatLngOffset(pos, targetZoom) : pos;
        map.setView(centerPos, targetZoom, { animate: true });
    }
    return true;
}
window.seekToHistoryTime = seekToHistoryTime;
window.seekToTrip = seekToTrip;
window.loadHistory = loadHistory;

function getCurrentTripForPoint(isoTimeStr) {
    if (!historyTrips.length || !isoTimeStr) return null;
    const t = new Date(isoTimeStr).getTime();
    return historyTrips.find((trip, i) => {
        const start = new Date(trip.start_time).getTime();
        const end   = trip.end_time ? new Date(trip.end_time).getTime() : Infinity;
        return t >= start && t <= end;
    }) || null;
}

// ── Tab switcher ───────────────────────────────────────────────
function switchHistoryTab(tab) {
    currentHistoryTab = tab;
    const tabTrips = document.getElementById('tabTrips');
    const tabDetails = document.getElementById('tabDetails');
    const tabBtnTrips = document.getElementById('tabBtnTrips');
    const tabBtnDetails = document.getElementById('tabBtnDetails');
    if (tabTrips) tabTrips.style.display = tab === 'trips' ? 'block' : 'none';
    if (tabDetails) tabDetails.style.display = tab === 'details' ? 'block' : 'none';
    if (tabBtnTrips) tabBtnTrips.classList.toggle('active', tab === 'trips');
    if (tabBtnDetails) tabBtnDetails.classList.toggle('active', tab === 'details');
}

// --- KEYBOARD SHORTCUTS (history mode only) ---
document.addEventListener('keydown', (e) => {
    // Only active when history is loaded and no input/textarea is focused
    if (!historyData.length) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;

    if (e.key === 'ArrowLeft') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        stepHistory(-1);
    } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        stepHistory(1);
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
    } else if (e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        togglePlayback();
    }
}, true);

window.addEventListener('resize', () => {
    if (historyDeviceId) requestAnimationFrame(applyHistoryControlsPadding);
});

// In loadHistory, after: footer.style.display = 'flex';
function applyHistoryControlsPadding() {
    const footer = document.getElementById('historyControls');
    const details = document.getElementById('sidebarHistoryDetails');
    if (!footer || !details) return;
    if (typeof isSidebarBottomBar === 'function' && isSidebarBottomBar()) {
        details.style.paddingBottom = '0.75rem';
        return;
    }
    const height = footer.offsetHeight;
    const bottomOffset = parseInt(getComputedStyle(footer).bottom) || 16;
    details.style.paddingBottom = (height + bottomOffset + 8) + 'px';
}

// ── Dashcam clip markers ──────────────────────────────────────────────────────

async function _loadHistoryClips(deviceId, startTime, endTime, signal = null) {
    try {
        const res = await apiFetch(
            `${API_BASE}/dashcam/clips?device_id=${deviceId}&start=${startTime.toISOString()}&end=${endTime.toISOString()}`,
            signal ? { signal } : {}
        );
        if (!res.ok) return;
        historyClips = await res.json();
    } catch (e) {
        if (e.name === 'AbortError') return;
        historyClips = [];
    }
    _renderClipMarkers();
}

function _renderClipMarkers() {
    const row = document.querySelector('.history-slider-row');
    document.querySelectorAll('.history-clip-marker').forEach(el => el.remove());
    if (!row || !historyClips.length || historyData.length < 2) return;

    const total = historyData.length - 1;
    historyClips.forEach(clip => {
        const clipTs = new Date(clip.timestamp).getTime();
        // find nearest history point index
        let nearest = 0, minDiff = Infinity;
        historyData.forEach((f, i) => {
            const diff = Math.abs(new Date(f.properties.time).getTime() - clipTs);
            if (diff < minDiff) { minDiff = diff; nearest = i; }
        });
        const pct = (nearest / total) * 100;
        const btn = document.createElement('button');
        btn.className = 'history-clip-marker';
        btn.style.left = `${pct}%`;
        btn.title = `${clip.event_type.replace(/_/g, ' ')} · ${formatDateToLocal(clip.timestamp)}`;
        btn.innerHTML = '<i class="mdi mdi-video"></i>';
        btn.onclick = (e) => {
            e.stopPropagation();
            seekHistory(nearest);
            _openHistoryClipPlayer(clip);
        };
        row.appendChild(btn);
    });
}

function _openHistoryClipPlayer(clip) {
    let modal = document.getElementById('historyClipModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'historyClipModal';
        modal.className = 'modal';
        modal.style.zIndex = '3001';
        modal.innerHTML = `
            <div class="modal-content" style="max-width:640px;">
                <div class="modal-header">
                    <h2 class="modal-title" id="historyClipTitle">Video Clip</h2>
                    <button type="button" class="modal-close" onclick="document.getElementById('historyClipModal').style.display='none';document.getElementById('historyClipVideo').pause();"><i class="mdi mdi-close"></i></button>
                </div>
                <div style="padding:1rem;">
                    <video id="historyClipVideo" controls style="width:100%;border-radius:8px;background:#000;"></video>
                    <div id="historyClipMeta" style="margin-top:0.75rem;font-size:0.8rem;color:var(--text-muted);display:flex;gap:1rem;flex-wrap:wrap;"></div>
                </div>
            </div>`;
        document.body.appendChild(modal);
    }
    const ev = clip.event_type.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
    document.getElementById('historyClipTitle').textContent = ev;
    document.getElementById('historyClipVideo').src = `${API_BASE}/dashcam/clips/${clip.id}/video`;
    document.getElementById('historyClipMeta').innerHTML = [
        `<span><i class="mdi mdi-clock-outline"></i> ${formatDateToLocal(clip.timestamp)}</span>`,
        `<span><i class="mdi mdi-video"></i> ${clip.camera}</span>`,
        clip.speed != null ? `<span><i class="mdi mdi-speedometer"></i> ${Number(clip.speed).toFixed(0)} km/h</span>` : '',
    ].filter(Boolean).join('');
    modal.style.display = 'flex';
    document.getElementById('historyClipVideo').play().catch(() => {});
}

// ── Eco-Driving & Safety Scorecard Analytics ──────────────────────────────────

function _normalizeEcoSeverity(sev) {
    const s = String(sev || '').toLowerCase().trim();
    if (s === 'severe' || s === 'critical' || s === 'high' || s === 'danger') return 'severe';
    if (s === 'moderate' || s === 'warning' || s === 'medium') return 'moderate';
    return 'minor';
}

function _getEcoSeverityColor(sev) {
    const norm = _normalizeEcoSeverity(sev);
    if (norm === 'severe') return '#ef4444';
    if (norm === 'moderate') return '#f97316';
    return '#0284c7';
}

function _getEcoSeverityClass(sev) {
    const norm = _normalizeEcoSeverity(sev);
    return `pin-sev-${norm}`;
}

function _extractEcoEventsFromHistory(features) {
    if (!features || features.length < 2) return [];
    const events = [];
    const device = devices.find(d => d.id === historyDeviceId);
    const speedLimit = Number(device?.config?.speed_limit) || 120.0;
    const lastEventTime = { accel: 0, brake: 0, corner: 0, speeding: 0 };
    let continuousSecs = 0;
    let warnedFatigue = false;
    let violatedFatigue = false;

    for (let i = 0; i < features.length; i++) {
        const curr = features[i];
        const prev = i > 0 ? features[i - 1] : null;
        const coords = curr.geometry?.coordinates || [0, 0];
        const lng = coords[0], lat = coords[1];
        const pCurr = curr.properties || {};
        const pPrev = prev ? prev.properties : {};
        const speed2 = Number(pCurr.speed || 0);
        const tCurr = pCurr.time ? new Date(pCurr.time).getTime() : 0;
        const epoch = tCurr ? tCurr / 1000 : (i * 3);

        let dt = 3;
        if (prev && pPrev.time && pCurr.time) {
            const dtSec = (new Date(pCurr.time).getTime() - new Date(pPrev.time).getTime()) / 1000;
            if (dtSec >= 0.5 && dtSec <= 20) dt = dtSec;
        }

        if (prev && dt > 900) {
            continuousSecs = 0;
        } else {
            continuousSecs += dt;
        }

        const pointTripId = pCurr.trip_id ?? (typeof getCurrentTripForPoint === 'function' ? getCurrentTripForPoint(pCurr.time)?.id : null) ?? null;

        // Fatigue check
        if (continuousSecs >= 16200 && !violatedFatigue) {
            violatedFatigue = true;
            events.push({
                point_index: i,
                trip_id: pointTripId,
                type: 'fatigue',
                severity: 'severe',
                label: 'Fatigue Risk (>4.5h Continuous Driving)',
                latitude: lat,
                longitude: lng,
                speed: speed2,
                time: pCurr.time,
                duration_minutes: Math.round(continuousSecs / 60),
            });
        } else if (continuousSecs >= 14400 && !warnedFatigue && !violatedFatigue) {
            warnedFatigue = true;
            events.push({
                point_index: i,
                trip_id: pointTripId,
                type: 'fatigue',
                severity: 'warning',
                label: 'Fatigue Warning (4.0h Continuous Driving)',
                latitude: lat,
                longitude: lng,
                speed: speed2,
                time: pCurr.time,
                duration_minutes: Math.round(continuousSecs / 60),
            });
        }

        // Hardware sensor check
        const sensors = pCurr.sensors || {};
        let hwAccel = false, hwBrake = false, hwCorner = false;
        const gd = sensors.green_driving_type ?? sensors.green_driving ?? sensors.io253 ?? sensors.io_253;
        if (gd != null) {
            const gdNum = Number(gd);
            if (gdNum === 1) hwAccel = true;
            else if (gdNum === 2) hwBrake = true;
            else if (gdNum === 3) hwCorner = true;
        }
        if (sensors.harsh_accel || sensors.harsh_acceleration) hwAccel = true;
        if (sensors.harsh_brake || sensors.harsh_braking) hwBrake = true;
        if (sensors.harsh_corner || sensors.harsh_cornering) hwCorner = true;

        let accelMs2 = 0;
        if (prev) {
            const speed1 = Number(pPrev.speed || 0);
            accelMs2 = ((speed2 / 3.6) - (speed1 / 3.6)) / dt;
        }

        // Harsh Accel
        if (hwAccel || accelMs2 >= 2.8) {
            if (epoch - lastEventTime.accel > 5) {
                lastEventTime.accel = epoch;
                const aVal = Math.round(accelMs2 * 100) / 100;
                const sev = aVal > 4.2 ? 'severe' : (aVal > 3.4 ? 'moderate' : 'minor');
                const sevTitle = sev === 'severe' ? 'Severe Accel' : (sev === 'moderate' ? 'Harsh Accel' : 'Moderate Accel');
                events.push({
                    point_index: i,
                    trip_id: pointTripId,
                    type: 'harsh_accel',
                    severity: sev,
                    label: `${sevTitle} (+${aVal > 0 ? aVal.toFixed(2) : '3.00'} m/s²)`,
                    latitude: lat,
                    longitude: lng,
                    speed: speed2,
                    acceleration_ms2: aVal > 0 ? aVal : 3.0,
                    time: pCurr.time,
                });
            }
        }

        // Harsh Brake
        if (hwBrake || accelMs2 <= -3.2) {
            if (epoch - lastEventTime.brake > 5) {
                lastEventTime.brake = epoch;
                const bVal = Math.round(accelMs2 * 100) / 100;
                const sev = bVal < -4.6 ? 'severe' : (bVal < -3.8 ? 'moderate' : 'minor');
                const sevTitle = sev === 'severe' ? 'Severe Brake' : (sev === 'moderate' ? 'Harsh Brake' : 'Hard Brake');
                events.push({
                    point_index: i,
                    trip_id: pointTripId,
                    type: 'harsh_brake',
                    severity: sev,
                    label: `${sevTitle} (${bVal < 0 ? bVal.toFixed(2) : '-3.50'} m/s²)`,
                    latitude: lat,
                    longitude: lng,
                    speed: speed2,
                    acceleration_ms2: bVal < 0 ? bVal : -3.5,
                    time: pCurr.time,
                });
            }
        }

        // Cornering
        if (hwCorner || (prev && speed2 >= 35 && pCurr.course != null && pPrev.course != null)) {
            const c1 = Number(pPrev.course || 0);
            const c2 = Number(pCurr.course || 0);
            const dCourse = Math.abs((c2 - c1 + 180) % 360 - 180);
            const turnRate = Math.round((dCourse / dt) * 10) / 10;
            if (hwCorner || (turnRate >= 32.0 && dCourse >= 30.0)) {
                if (epoch - lastEventTime.corner > 5) {
                    lastEventTime.corner = epoch;
                    const sev = turnRate >= 50 ? 'severe' : (turnRate >= 40 ? 'moderate' : 'minor');
                    const sevTitle = sev === 'severe' ? 'Aggressive Turn' : (sev === 'moderate' ? 'Sharp Turn' : 'Moderate Turn');
                    events.push({
                        point_index: i,
                        trip_id: pointTripId,
                        type: 'harsh_corner',
                        severity: sev,
                        label: `${sevTitle} (${turnRate > 0 ? turnRate.toFixed(1) : '35.0'} °/s)`,
                        latitude: lat,
                        longitude: lng,
                        speed: speed2,
                        turn_rate_deg_s: turnRate > 0 ? turnRate : 35.0,
                        time: pCurr.time,
                    });
                }
            }
        }

        // Speeding
        if (speed2 > (speedLimit + 3)) {
            const overspeed = Math.round((speed2 - speedLimit) * 10) / 10;
            if (epoch - lastEventTime.speeding > 20) {
                lastEventTime.speeding = epoch;
                const sev = overspeed > 20 ? 'severe' : (overspeed > 10 ? 'moderate' : 'minor');
                const sevTitle = sev === 'severe' ? 'Severe Speeding' : (sev === 'moderate' ? 'Speeding' : 'Minor Speeding');
                events.push({
                    point_index: i,
                    trip_id: pointTripId,
                    type: 'speeding',
                    severity: sev,
                    label: `${sevTitle} (${Math.round(speed2)} km/h on ${Math.round(speedLimit)} km/h limit, +${Math.round(overspeed)} km/h)`,
                    latitude: lat,
                    longitude: lng,
                    speed: speed2,
                    speed_limit: speedLimit,
                    overspeed_kmh: overspeed,
                    time: pCurr.time,
                });
            }
        }
    }
    return events;
}

async function _loadHistoryEcoEvents(deviceId, startTime, endTime, signal = null) {
    try {
        const res = await apiFetch(
            `${API_BASE}/devices/${deviceId}/eco-events?start_date=${startTime.toISOString()}&end_date=${endTime.toISOString()}`,
            signal ? { signal } : {}
        );
        if (res.ok) {
            const data = await res.json();
            historyEcoEvents = data.events || [];
            _updateEcoEventsBtn();
            _renderHistoryEcoEvents();
            return;
        }
    } catch (err) {
        if (err.name === 'AbortError') return;
        console.warn('Could not load backend eco events, falling back to local extractor:', err);
    }
    historyEcoEvents = _extractEcoEventsFromHistory(historyData);
    _updateEcoEventsBtn();
    _renderHistoryEcoEvents();
}

let _lastRenderedEcoFilterTripId = undefined;

function _renderHistoryEcoEvents(filterTripId = null) {
    if (_lastRenderedEcoFilterTripId === filterTripId && markers['history_eco']) {
        return;
    }
    _lastRenderedEcoFilterTripId = filterTripId;

    if (markers['history_eco']) {
        try { map.removeLayer(markers['history_eco']); } catch (e) {}
        delete markers['history_eco'];
    }

    let sourceEvents = historyEcoEvents;
    if (filterTripId != null && _currentTripEcoData && Number(_currentTripEcoData.trip_id) === Number(filterTripId) && Array.isArray(_currentTripEcoData.events) && _currentTripEcoData.events.length > 0) {
        sourceEvents = _currentTripEcoData.events.map(e => ({ ...e, trip_id: filterTripId }));
    }

    if (!sourceEvents || sourceEvents.length === 0) {
        if (historyData && historyData.length >= 2) {
            historyEcoEvents = _extractEcoEventsFromHistory(historyData);
            sourceEvents = historyEcoEvents;
            _updateEcoEventsBtn();
        }
    }

    if (!sourceEvents || sourceEvents.length === 0) return;

    const ecoLayers = [];

    sourceEvents.forEach((ev) => {
        if (filterTripId != null && ev.trip_id != null && Number(ev.trip_id) !== Number(filterTripId)) {
            return;
        }
        const normSev = _normalizeEcoSeverity(ev.severity);
        const pinClass = _getEcoSeverityClass(normSev);
        const sevColor = _getEcoSeverityColor(normSev);

        let iconClass = 'mdi-lightning-bolt';
        let titleText = 'Harsh Acceleration';

        if (ev.type === 'harsh_brake') {
            iconClass = 'mdi-alert-octagon';
            titleText = 'Harsh Braking';
        } else if (ev.type === 'harsh_corner') {
            iconClass = 'mdi-arrow-u-down-right';
            titleText = 'Harsh Cornering';
        } else if (ev.type === 'speeding') {
            iconClass = 'mdi-speedometer';
            titleText = 'Speeding Event';
        } else if (ev.type === 'fatigue') {
            iconClass = 'mdi-sleep';
            titleText = 'Driver Fatigue';
        }

        if (ev.latitude != null && ev.longitude != null) {
            const icon = L.divIcon({
                html: `<div class="history-eco-pin ${pinClass}" title="${_esc(ev.label || titleText)}"><i class="mdi ${iconClass}"></i></div>`,
                className: 'history-eco-marker',
                iconSize: [28, 28],
                iconAnchor: [14, 14],
                popupAnchor: [0, -14],
            });

            const m = L.marker([ev.latitude, ev.longitude], { icon, zIndexOffset: 100 });
            m._ecoEvent = ev;
            const time2Line = _format2LineDatetime(ev.time);
            const spdStr = ev.speed != null ? `${Math.round(ev.speed)} km/h` : '—';

            let metricDisplay = '—';
            if (ev.type === 'harsh_accel') {
                metricDisplay = `+${Number(ev.acceleration_ms2 || 3.0).toFixed(2)} m/s²`;
            } else if (ev.type === 'harsh_brake') {
                metricDisplay = `${Number(ev.acceleration_ms2 || -3.5).toFixed(2)} m/s²`;
            } else if (ev.type === 'harsh_corner') {
                metricDisplay = `${Number(ev.turn_rate_deg_s || 35.0).toFixed(1)} °/s`;
            } else if (ev.type === 'speeding') {
                const overspd = (ev.overspeed_kmh != null) ? Number(ev.overspeed_kmh) : ((ev.speed != null && ev.speed_limit != null) ? (Number(ev.speed) - Number(ev.speed_limit)) : 0);
                metricDisplay = `+${Math.round(overspd)} km/h over`;
            } else if (ev.type === 'fatigue') {
                metricDisplay = `${ev.duration_minutes ? Math.round(ev.duration_minutes / 60 * 10) / 10 + 'h' : '>4.5h'} continuous`;
            }

            const sevText = normSev.charAt(0).toUpperCase() + normSev.slice(1);

            let seekIdx = ev.point_index;
            if ((seekIdx == null || seekIdx < 0) && ev.time && historyData && historyData.length) {
                const evT = typeof ev._ts === 'number' ? ev._ts : (ev._ts = new Date(ev.time).getTime());
                let low = 0, high = historyData.length - 1;
                while (low <= high) {
                    const mid = (low + high) >> 1;
                    const midT = historyData[mid]._ts || (historyData[mid]._ts = new Date(historyData[mid].properties?.time).getTime());
                    if (midT < evT) low = mid + 1;
                    else high = mid - 1;
                }
                let bestIdx = Math.max(0, Math.min(historyData.length - 1, low));
                let minDiff = Infinity;
                for (let k = Math.max(0, bestIdx - 1); k <= Math.min(historyData.length - 1, bestIdx + 1); k++) {
                    const kT = historyData[k]._ts || (historyData[k]._ts = new Date(historyData[k].properties?.time).getTime());
                    const diff = Math.abs(kT - evT);
                    if (diff < minDiff) { minDiff = diff; bestIdx = k; }
                }
                seekIdx = bestIdx;
                ev.point_index = seekIdx;
            }
            const jumpAction = seekIdx != null && seekIdx >= 0 ? `seekHistory(${seekIdx})` : `map.panTo([${ev.latitude}, ${ev.longitude}])`;

            m.bindPopup(`
                <div class="vp-popup" style="min-width:200px;">
                    <div class="vp-header" style="padding:0.45rem 0.75rem;border-bottom:1px solid var(--border-color);display:flex;align-items:center;gap:0.4rem;">
                        <span class="vp-icon" style="color:${sevColor};font-size:1rem;display:flex;align-items:center;"><i class="mdi ${iconClass}"></i></span>
                        <span class="vp-name" style="font-weight:600;font-size:0.82rem;line-height:1.2;">${_esc(titleText)}</span>
                    </div>
                    <div class="vp-grid" style="display:grid;grid-template-columns:auto 1fr;gap:0.3rem 0.75rem;padding:0.5rem 0.75rem;font-size:0.76rem;align-items:center;">
                        <span class="vp-label" style="color:var(--text-muted);">Severity</span>
                        <span class="vp-value" style="font-weight:700;color:${sevColor};text-align:right;">${sevText}</span>
                        <span class="vp-label" style="color:var(--text-muted);">Metric</span>
                        <span class="vp-value vp-mono" style="color:${sevColor};font-weight:700;text-align:right;">${metricDisplay}</span>
                        <span class="vp-label" style="color:var(--text-muted);">Time</span>
                        <span class="vp-value vp-mono" style="font-size:0.72rem;">${time2Line}</span>
                        <span class="vp-label" style="color:var(--text-muted);">Speed</span>
                        <span class="vp-value vp-mono" style="text-align:right;">${spdStr}</span>
                    </div>
                    <div style="padding:0 0.75rem 0.5rem;">
                        <button type="button" class="btn btn-sm btn-primary" style="width:100%;padding:0.25rem 0.5rem;font-size:0.74rem;display:flex;align-items:center;justify-content:center;gap:0.3rem;" onclick="${jumpAction}">
                            <i class="mdi mdi-play"></i> Jump Playback Here
                        </button>
                    </div>
                </div>
            `);
            ecoLayers.push(m);
        }
    });

    if (ecoLayers.length > 0 && map) {
        markers['history_eco'] = L.featureGroup(ecoLayers);
        if (historyShowEcoEvents) {
            markers['history_eco'].addTo(map);
        }
    }
}

async function openTripEcoModal(tripId) {
    if (!historyDeviceId) return;
    const modal = document.getElementById('tripEcoModal');
    if (!modal) return;

    const device = devices.find(d => d.id === historyDeviceId);
    const trip = (historyTrips || []).find(t => t.id === tripId);
    const devName = device ? device.name : `Device ${historyDeviceId}`;
    const startTxt = trip?.start_time ? formatDateToLocal(trip.start_time) : '';
    const endTxt = trip?.end_time ? formatDateToLocal(trip.end_time) : 'Ongoing';

    const subEl = document.getElementById('tripEcoModalSubtitle');
    if (subEl) {
        subEl.innerHTML = `<span><i class="mdi mdi-car"></i> ${_esc(devName)}</span> · <span><i class="mdi mdi-clock-outline"></i> ${startTxt} → ${endTxt}</span>`;
    }

    const body = document.getElementById('tripEcoModalBody');
    if (body) {
        body.innerHTML = `
            <div style="display:flex;align-items:center;justify-content:center;padding:4rem 1rem;color:var(--text-muted);gap:0.75rem;">
                <i class="mdi mdi-loading mdi-spin" style="font-size:1.8rem;color:var(--accent-primary);"></i>
                <span style="font-size:0.95rem;">Analyzing telematics & computing eco scorecard…</span>
            </div>
        `;
    }

    modal.classList.add('active');
    _currentTripEcoFilter = 'all';
    _renderHistoryEcoEvents(tripId);

    if (_tripEcoAbortController) {
        _tripEcoAbortController.abort();
    }
    _tripEcoAbortController = new AbortController();

    try {
        const res = await apiFetch(`${API_BASE}/devices/${historyDeviceId}/trips/${tripId}/eco`, {
            signal: _tripEcoAbortController.signal,
        });
        if (!res.ok) throw new Error('API error');
        const data = await res.json();
        _currentTripEcoData = data;

        // Synchronize loaded trip events into historyEcoEvents
        if (data.events && data.events.length > 0) {
            const tripEvents = data.events.map(ev => ({ ...ev, trip_id: tripId }));
            historyEcoEvents = (historyEcoEvents || []).filter(e => e.trip_id == null || Number(e.trip_id) !== Number(tripId));
            historyEcoEvents.push(...tripEvents);
            _updateEcoEventsBtn();
        }

        _renderTripEcoModalContent();
        _renderHistoryEcoEvents(tripId);
    } catch (err) {
        if (err.name === 'AbortError') return;
        console.warn('Backend eco endpoint fallback:', err);
        _currentTripEcoData = _buildTripEcoFallback(trip);
        _renderTripEcoModalContent();
        _renderHistoryEcoEvents(tripId);
    }
}

function closeTripEcoModal() {
    if (_tripEcoAbortController) {
        _tripEcoAbortController.abort();
        _tripEcoAbortController = null;
    }
    const modal = document.getElementById('tripEcoModal');
    if (modal) modal.classList.remove('active');
    requestAnimationFrame(() => {
        _renderHistoryEcoEvents();
    });
}

function _setTripEcoFilter(filter) {
    _currentTripEcoFilter = filter;
    _renderTripEcoModalContent();
}

function _buildTripEcoFallback(trip) {
    const s = Number(trip?.eco_score ?? 100);
    let grade = 'A';
    if (s < 55) grade = 'F';
    else if (s < 70) grade = 'D';
    else if (s < 80) grade = 'C';
    else if (s < 90) grade = 'B';

    let events = [];
    if (historyEcoEvents && historyEcoEvents.length > 0 && trip?.id != null) {
        events = historyEcoEvents.filter(e => Number(e.trip_id) === Number(trip.id));
    }
    if (!events.length) {
        // Filter loaded history points for this trip
        const st = trip?.start_time ? new Date(trip.start_time).getTime() : 0;
        const et = trip?.end_time ? new Date(trip.end_time).getTime() : Infinity;
        const tripPoints = (historyData || []).filter(f => {
            const t = f.properties?.time ? new Date(f.properties.time).getTime() : 0;
            return t >= st && t <= et;
        });
        events = _extractEcoEventsFromHistory(tripPoints);
    }

    return {
        trip_id: trip?.id,
        eco_score: s,
        grade: grade,
        distance_km: trip?.distance_km || 0,
        duration_minutes: trip?.duration_minutes || 0,
        harsh_accel_count: trip?.harsh_accel_count || events.filter(e => e.type === 'harsh_accel').length,
        harsh_brake_count: trip?.harsh_brake_count || events.filter(e => e.type === 'harsh_brake').length,
        harsh_corner_count: trip?.harsh_corner_count || events.filter(e => e.type === 'harsh_corner').length,
        speeding_duration_minutes: trip?.speeding_duration_minutes || 0,
        idling_duration_minutes: trip?.idling_duration_minutes || 0,
        continuous_driving_minutes: trip?.duration_minutes || 0,
        fatigue_risk: 'none',
        events: events,
        coaching: {
            advice: 'Driving telematics computed from loaded trip telemetry.',
            icon: 'mdi-check-decagram',
            color: '#22c55e',
        },
    };
}

function _renderTripEcoModalContent() {
    const body = document.getElementById('tripEcoModalBody');
    if (!body || !_currentTripEcoData) return;

    const data = _currentTripEcoData;
    const score = Number(data.eco_score || 100);
    const grade = data.grade || 'A';
    const dist = Number(data.distance_km || 0);
    const durMins = Number(data.duration_minutes || 0);
    const accels = Number(data.harsh_accel_count || 0);
    const brakes = Number(data.harsh_brake_count || 0);
    const corners = Number(data.harsh_corner_count || 0);
    const speeding = Number(data.speeding_duration_minutes || 0);
    const idling = Number(data.idling_duration_minutes || 0);

    const accelPer100 = dist > 0 ? ((accels / dist) * 100).toFixed(1) : '0.0';
    const brakePer100 = dist > 0 ? ((brakes / dist) * 100).toFixed(1) : '0.0';
    const cornerPer100 = dist > 0 ? ((corners / dist) * 100).toFixed(1) : '0.0';

    const allEvents = data.events || [];
    const accelEvents = allEvents.filter(e => e.type === 'harsh_accel');
    const brakeEvents = allEvents.filter(e => e.type === 'harsh_brake');
    const cornerEvents = allEvents.filter(e => e.type === 'harsh_corner');
    const speedingEvents = allEvents.filter(e => e.type === 'speeding');
    const fatigueEvents = allEvents.filter(e => e.type === 'fatigue');

    let filteredEvents = allEvents;
    if (_currentTripEcoFilter === 'accel') filteredEvents = accelEvents;
    else if (_currentTripEcoFilter === 'brake') filteredEvents = brakeEvents;
    else if (_currentTripEcoFilter === 'corner') filteredEvents = cornerEvents;
    else if (_currentTripEcoFilter === 'speeding') filteredEvents = speedingEvents;
    else if (_currentTripEcoFilter === 'fatigue') filteredEvents = fatigueEvents;

    const coaching = data.coaching || {
        advice: 'Driver demonstrates balanced, safe driving habits across all monitored criteria.',
        icon: 'mdi-check-decagram',
        color: '#22c55e',
    };

    let scoreColor = '#22c55e';
    if (score < 55) scoreColor = '#ef4444';
    else if (score < 70) scoreColor = '#f97316';
    else if (score < 80) scoreColor = '#eab308';
    else if (score < 90) scoreColor = '#0284c7';

    body.innerHTML = `
        <div class="eco-detail-grid">
            <div class="eco-detail-card" style="border-left:4px solid ${scoreColor};">
                <div class="k">Safety Score</div>
                <div class="v" style="color:${scoreColor};">${score.toFixed(0)}%</div>
                <div class="sub" style="font-weight:700;">Grade ${grade}</div>
            </div>
            <div class="eco-detail-card">
                <div class="k">Distance</div>
                <div class="v">${dist.toFixed(1)} km</div>
                <div class="sub">${durMins.toFixed(0)} min drive</div>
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
            <div class="eco-detail-card">
                <div class="k">Speeding / Idle</div>
                <div class="v" style="color:${speeding > 0 ? '#f97316' : 'var(--text-primary)'};">${speeding.toFixed(1)}m</div>
                <div class="sub">${idling.toFixed(0)}m idle</div>
            </div>
        </div>

        <div class="eco-coach-box" style="border-left:4px solid ${coaching.color};">
            <i class="mdi ${coaching.icon}" style="font-size:1.35rem;color:${coaching.color};flex-shrink:0;"></i>
            <div>${_esc(coaching.advice)}</div>
        </div>

        <div class="eco-filter-bar">
            <button type="button" class="eco-filter-chip ${_currentTripEcoFilter === 'all' ? 'active' : ''}" onclick="_setTripEcoFilter('all')">
                <i class="mdi mdi-format-list-bulleted"></i> All (${allEvents.length})
            </button>
            <button type="button" class="eco-filter-chip ${_currentTripEcoFilter === 'accel' ? 'active' : ''}" onclick="_setTripEcoFilter('accel')">
                <i class="mdi mdi-lightning-bolt" style="color:#f97316;"></i> Accel (${accelEvents.length})
            </button>
            <button type="button" class="eco-filter-chip ${_currentTripEcoFilter === 'brake' ? 'active' : ''}" onclick="_setTripEcoFilter('brake')">
                <i class="mdi mdi-alert-octagon" style="color:#ef4444;"></i> Brake (${brakeEvents.length})
            </button>
            <button type="button" class="eco-filter-chip ${_currentTripEcoFilter === 'corner' ? 'active' : ''}" onclick="_setTripEcoFilter('corner')">
                <i class="mdi mdi-arrow-u-down-right" style="color:#eab308;"></i> Corner (${cornerEvents.length})
            </button>
            <button type="button" class="eco-filter-chip ${_currentTripEcoFilter === 'speeding' ? 'active' : ''}" onclick="_setTripEcoFilter('speeding')">
                <i class="mdi mdi-speedometer" style="color:#a855f7;"></i> Speeding (${speedingEvents.length})
            </button>
            ${fatigueEvents.length ? `
                <button type="button" class="eco-filter-chip ${_currentTripEcoFilter === 'fatigue' ? 'active' : ''}" onclick="_setTripEcoFilter('fatigue')">
                    <i class="mdi mdi-sleep" style="color:#dc2626;"></i> Fatigue (${fatigueEvents.length})
                </button>
            ` : ''}
        </div>

        <div class="eco-table-wrap">
            <table class="eco-scorecard-table">
                <thead>
                    <tr>
                        <th>Time</th>
                        <th>Event</th>
                        <th>Speed</th>
                        <th>Intensity / Metric</th>
                        <th style="text-align:right;">Action</th>
                    </tr>
                </thead>
                <tbody>
                    ${filteredEvents.length ? filteredEvents.map((ev) => {
                        const globalIdx = allEvents.indexOf(ev);
                        const normSev = _normalizeEcoSeverity(ev.severity);
                        const sevColor = _getEcoSeverityColor(normSev);
                        let badgeHtml = '';
                        let metricHtml = '—';
                        if (ev.type === 'harsh_accel') {
                            const aVal = Number(ev.acceleration_ms2 || 0);
                            const sevTitle = normSev === 'severe' ? 'Severe Accel' : (normSev === 'moderate' ? 'Harsh Accel' : 'Moderate Accel');
                            badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-lightning-bolt"></i> ${sevTitle}</span>`;
                            metricHtml = aVal ? `<span style="font-family:var(--font-mono);font-weight:600;color:${sevColor};">+${aVal.toFixed(2)} m/s²</span>` : '—';
                        } else if (ev.type === 'harsh_brake') {
                            const bVal = Number(ev.acceleration_ms2 || 0);
                            const sevTitle = normSev === 'severe' ? 'Severe Brake' : (normSev === 'moderate' ? 'Harsh Brake' : 'Hard Brake');
                            badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-alert-octagon"></i> ${sevTitle}</span>`;
                            metricHtml = bVal ? `<span style="font-family:var(--font-mono);font-weight:600;color:${sevColor};">${bVal.toFixed(2)} m/s²</span>` : '—';
                        } else if (ev.type === 'harsh_corner') {
                            const cVal = Number(ev.turn_rate_deg_s || 0);
                            const sevTitle = normSev === 'severe' ? 'Aggressive Turn' : (normSev === 'moderate' ? 'Sharp Turn' : 'Moderate Turn');
                            badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-arrow-u-down-right"></i> ${sevTitle}</span>`;
                            metricHtml = cVal ? `<span style="font-family:var(--font-mono);font-weight:600;color:${sevColor};">${cVal.toFixed(1)} °/s</span>` : '—';
                        } else if (ev.type === 'speeding') {
                            const overspeed = (ev.overspeed_kmh != null) ? Number(ev.overspeed_kmh) : ((ev.speed != null && ev.speed_limit != null) ? (Number(ev.speed) - Number(ev.speed_limit)) : 0);
                            const sevTitle = normSev === 'severe' ? 'Severe Speeding' : (normSev === 'moderate' ? 'Speeding' : 'Minor Speeding');
                            badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-speedometer"></i> ${sevTitle}</span>`;
                            const limitTxt = ev.speed_limit ? ` <span style="font-size:0.75rem;color:var(--text-muted);">(limit ${Math.round(ev.speed_limit)})</span>` : '';
                            const diffTxt = (overspeed > 0) ? `+${Math.round(overspeed)} km/h` : `${ev.speed ? Math.round(ev.speed) : '—'} km/h`;
                            metricHtml = `<span style="font-family:var(--font-mono);color:${sevColor};font-weight:600;">${diffTxt}</span>${limitTxt}`;
                        } else if (ev.type === 'fatigue') {
                            const isSevere = normSev === 'severe';
                            badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;"><i class="mdi mdi-sleep"></i> ${isSevere ? 'Fatigue Risk' : 'Fatigue Warning'}</span>`;
                            metricHtml = `<span style="font-family:var(--font-mono);color:${sevColor};font-weight:600;">${ev.duration_minutes ? _fmtDuration(ev.duration_minutes) : '>4.5h'} continuous</span>`;
                        } else {
                            badgeHtml = `<span style="display:inline-flex;align-items:center;gap:0.25rem;color:${sevColor};font-weight:600;">${_esc(ev.label || ev.type || 'Event')}</span>`;
                            metricHtml = `<span style="font-family:var(--font-mono);color:${sevColor};font-weight:600;">—</span>`;
                        }

                        const spd = ev.speed != null ? `${Math.round(ev.speed)} km/h` : '—';
                        const timeStr = ev.time ? formatDateToLocal(ev.time) : '—';

                        return `
                            <tr>
                                <td style="white-space:nowrap;font-family:var(--font-mono);font-size:0.75rem;">${timeStr}</td>
                                <td style="white-space:nowrap;">${badgeHtml}</td>
                                <td style="font-family:var(--font-mono);">${spd}</td>
                                <td>${metricHtml}</td>
                                <td style="text-align:right;white-space:nowrap;">
                                    <button type="button" class="btn btn-sm btn-secondary" style="padding:0.25rem 0.65rem;font-size:0.75rem;" onclick="jumpToTripEcoEvent(${globalIdx})">
                                        <i class="mdi mdi-map-marker"></i> Jump
                                    </button>
                                </td>
                            </tr>
                        `;
                    }).join('') : `
                        <tr>
                            <td colspan="5" style="text-align:center;padding:2.5rem 1rem;color:var(--text-muted);">
                                <i class="mdi mdi-check-circle-outline" style="font-size:1.8rem;display:block;margin-bottom:0.4rem;color:#22c55e;"></i>
                                No driving events recorded in this category.
                            </td>
                        </tr>
                    `}
                </tbody>
            </table>
        </div>
    `;
}

function jumpToTripEcoEvent(evIdx) {
    if (!_currentTripEcoData) return;
    const ev = (_currentTripEcoData.events || [])[evIdx];
    if (!ev) return;

    // 1. Immediately dismiss modal with no lag
    const modal = document.getElementById('tripEcoModal');
    if (modal) modal.classList.remove('active');
    if (_tripEcoAbortController) {
        _tripEcoAbortController.abort();
        _tripEcoAbortController = null;
    }

    // 2. Ensure eco layer is enabled and on the map
    if (!historyShowEcoEvents) {
        historyShowEcoEvents = true;
        _updateEcoEventsBtn();
    }
    if (markers['history_eco'] && map && !map.hasLayer(markers['history_eco'])) {
        map.addLayer(markers['history_eco']);
    }

    // 3. Instant binary search for closest position index
    let targetIdx = ev.point_index;
    if ((targetIdx == null || targetIdx < 0) && ev.time && historyData && historyData.length) {
        const evT = new Date(ev.time).getTime();
        let low = 0, high = historyData.length - 1;
        while (low <= high) {
            const mid = (low + high) >> 1;
            const midT = new Date(historyData[mid].properties?.time).getTime();
            if (midT < evT) low = mid + 1;
            else high = mid - 1;
        }
        let bestIdx = Math.max(0, Math.min(historyData.length - 1, low));
        let minDiff = Infinity;
        for (let k = Math.max(0, bestIdx - 2); k <= Math.min(historyData.length - 1, bestIdx + 2); k++) {
            const diff = Math.abs(new Date(historyData[k].properties?.time).getTime() - evT);
            if (diff < minDiff) { minDiff = diff; bestIdx = k; }
        }
        targetIdx = bestIdx;
    }

    // 4. Seek playback timeline immediately
    if (targetIdx != null && targetIdx >= 0 && targetIdx < historyData.length) {
        seekHistory(targetIdx);
    }

    // 5. Center map directly on the eco event coordinates
    const eventLat = ev.latitude != null ? Number(ev.latitude) : (targetIdx != null && targetIdx >= 0 ? historyData[targetIdx].geometry.coordinates[1] : null);
    const eventLng = ev.longitude != null ? Number(ev.longitude) : (targetIdx != null && targetIdx >= 0 ? historyData[targetIdx].geometry.coordinates[0] : null);

    if (eventLat != null && eventLng != null && map) {
        const targetLatLng = L.latLng(eventLat, eventLng);
        const centerPos = typeof applyLatLngOffset === 'function' ? applyLatLngOffset(targetLatLng, map.getZoom()) : targetLatLng;
        map.setView(centerPos, Math.max(map.getZoom(), 15), { animate: false });
    }

    // 6. Instantly locate marker and open popup
    let foundMarker = null;
    if (markers['history_eco']) {
        markers['history_eco'].eachLayer((layer) => {
            if (foundMarker) return;
            const mEv = layer._ecoEvent;
            if (!mEv) return;
            if (mEv === ev || (mEv.time && ev.time && mEv.time === ev.time && mEv.type === ev.type)) {
                foundMarker = layer;
            } else if (
                layer.getLatLng &&
                eventLat != null &&
                eventLng != null &&
                Math.abs(layer.getLatLng().lat - eventLat) < 0.0001 &&
                Math.abs(layer.getLatLng().lng - eventLng) < 0.0001
            ) {
                foundMarker = layer;
            }
        });
    }

    if (foundMarker) {
        foundMarker.openPopup();
    }
}

function isHistoryMode() {
    return historyDeviceId != null;
}

window.isHistoryMode = isHistoryMode;
window.openTripEcoModal = openTripEcoModal;
window.closeTripEcoModal = closeTripEcoModal;
window._setTripEcoFilter = _setTripEcoFilter;
window.jumpToTripEcoEvent = jumpToTripEcoEvent;
window.toggleHistoryEcoEvents = toggleHistoryEcoEvents;

document.addEventListener('DOMContentLoaded', () => {
    const ecoModalEl = document.getElementById('tripEcoModal');
    if (ecoModalEl) {
        ecoModalEl.addEventListener('click', (e) => {
            if (e.target === ecoModalEl) {
                closeTripEcoModal();
            }
        });
    }
});


