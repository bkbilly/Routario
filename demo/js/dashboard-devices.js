/**
 * dashboard-devices.js
 * Device loading, sidebar rendering, sorting, and stats.
 */

// Load Devices
async function loadDevices(options = {}) {
    const shouldFitMap = options?.fitMap !== false;
    try {
        const userId = localStorage.getItem('user_id');
        const response = await apiFetch(`${API_BASE}/devices?is_active=true&_t=${Date.now()}`);
        if (!response.ok) {
            if (response.status === 401) {
                handleLogout(); // Token invalid
                return;
            }
            throw new Error(`HTTP error! status: ${response.status}`);
        }
        // Flatten device.state into the device object so sort fields
        // (last_update, speed, ignition) are available on the first render.
        // Filter out disabled devices so they do not show on the map or dashboard.
        devices = (await response.json())
            .filter(d => d.is_active !== false)
            .map(d => {
                const { state, ...rest } = d;
                return { ...rest, ...(state || {}) };
            });

        // Clean up any existing markers that are no longer active
        const activeIds = new Set(devices.map(d => d.id));
        if (typeof markers !== 'undefined') {
            Object.keys(markers).forEach(id => {
                const numId = Number(id);
                if (numId && !activeIds.has(numId)) {
                    if (typeof clusterGroup !== 'undefined' && clusterGroup && clusterGroup.hasLayer(markers[id])) {
                        clusterGroup.removeLayer(markers[id]);
                    }
                    if (typeof map !== 'undefined' && map && map.hasLayer(markers[id])) {
                        map.removeLayer(markers[id]);
                    }
                    delete markers[id];
                }
            });
        }

        // Single render after all states are present — sort is now correct
        if (typeof _ensureDashboardProtocolInfo === 'function' && hasPermission('send_commands')) {
            _ensureDashboardProtocolInfo();
        }
        renderDeviceList();
        devices.forEach(device => updateDeviceMarker(device.id, device));

        updateStats();
        if (shouldFitMap) {
            fitMapToMarkers();
        }
    } catch (error) {
        console.error('Error loading devices:', error);
        showAlert({ title: 'Connection Failed', message: 'Unable to connect to the server.' });
    }
}
window.loadDevices = loadDevices;

// Load Device State
async function loadDeviceState(deviceId) {
    try {
        const response = await apiFetch(`${API_BASE}/devices/${deviceId}/state`);
        if (response.ok) {
            const state = await response.json();

            // Merge state into device object
            const deviceIndex = devices.findIndex(d => d.id === deviceId);
            if (deviceIndex !== -1) {
                devices[deviceIndex] = { ...devices[deviceIndex], ...state };
                updateDeviceMarker(deviceId, devices[deviceIndex]);
                updateSidebarCard(deviceId); // Update sidebar immediately
            }
        }
    } catch (error) {
        console.error(`Error loading state for device ${deviceId}:`, error);
    }
}

function _sidebarCurrentOdometer(device, fallback = 0) {
    const value = device?.state?.total_odometer ?? device?.total_odometer ?? fallback;
    const num = Number(value);
    return Number.isFinite(num) ? num : fallback;
}

function _sidebarMaintenanceDays(days) {
    const _tr = (k, p, d) => (typeof window.t === 'function' ? window.t(k, p, d) : (typeof p === 'string' ? p : d));
    if (days === 1) return _tr('dashboard.maintenance.dayOne', { count: 1 }, '1 day');
    if (days < 7) return _tr('dashboard.maintenance.dayMany', { count: days }, `${days} days`);
    if (days < 30) {
        const weeks = Math.round(days / 7);
        return weeks === 1
            ? _tr('dashboard.maintenance.weekOne', { count: 1 }, '1 week')
            : _tr('dashboard.maintenance.weekMany', { count: weeks }, `${weeks} weeks`);
    }
    const months = Math.round(days / 30);
    return months === 1
        ? _tr('dashboard.maintenance.monthOne', { count: 1 }, '1 month')
        : _tr('dashboard.maintenance.monthMany', { count: months }, `${months} months`);
}

function _sidebarMaintenanceLabel(params) {
    return params.custom_label || (params.maintenance_type || 'service')
        .replace(/_/g, ' ')
        .replace(/\b\w/g, c => c.toUpperCase());
}

function _sidebarMaintenanceItems(device) {
    const rows = Array.isArray(device?.config?.alert_rows) ? device.config.alert_rows : [];
    const odometer = _sidebarCurrentOdometer(device, 0);
    const today = new Date();
    today.setHours(0, 0, 0, 0);

    const _tr = (k, p, d) => (typeof window.t === 'function' ? window.t(k, p, d) : (typeof p === 'string' ? p : d));
    return rows
        .filter(row => row.alertKey === 'maintenance_alert')
        .flatMap(row => {
            const p = row.params || {};
            const mode = p.tracking_mode || 'km';
            const label = _sidebarMaintenanceLabel(p);
            const items = [];

            if (mode === 'km' || mode === 'both') {
                const nextKm = Number(p.next_service_km || 0);
                const warningKm = Number(p.warning_km || 500);
                if (Number.isFinite(nextKm)) {
                    const remaining = Math.round(nextKm - odometer);
                    if (remaining <= Math.max(0, warningKm || 0)) {
                        items.push({
                            label,
                            status: remaining <= 0 ? 'due' : 'warn',
                            sort: remaining <= 0 ? remaining : remaining + 1000000,
                            text: remaining < 0
                                ? _tr('dashboard.maintenance.kmLate', { km: Math.abs(remaining).toLocaleString() }, `${Math.abs(remaining).toLocaleString()} km late`)
                                : remaining === 0
                                    ? _tr('dashboard.maintenance.now', null, 'now')
                                    : _tr('dashboard.maintenance.inKm', { km: remaining.toLocaleString() }, `in ${remaining.toLocaleString()} km`),
                        });
                    }
                }
            }

            if (mode === 'days' || mode === 'both') {
                const nextDate = p.next_service_date ? new Date(p.next_service_date) : null;
                const warningDays = parseInt(p.warning_days || 14, 10);
                if (nextDate && !Number.isNaN(nextDate.getTime())) {
                    nextDate.setHours(0, 0, 0, 0);
                    const daysLeft = Math.round((nextDate - today) / 86400000);
                    if (daysLeft <= Math.max(0, warningDays || 0)) {
                        items.push({
                            label,
                            status: daysLeft <= 0 ? 'due' : 'warn',
                            sort: daysLeft <= 0 ? daysLeft : daysLeft + 1000000,
                            text: daysLeft < 0
                                ? _tr('dashboard.maintenance.timeLate', { time: _sidebarMaintenanceDays(Math.abs(daysLeft)) }, `${_sidebarMaintenanceDays(Math.abs(daysLeft))} late`)
                                : daysLeft === 0
                                    ? _tr('dashboard.maintenance.today', null, 'today')
                                    : _tr('dashboard.maintenance.inTime', { time: _sidebarMaintenanceDays(daysLeft) }, `in ${_sidebarMaintenanceDays(daysLeft)}`),
                        });
                    }
                }
            }

            return items;
        })
        .sort((a, b) => a.sort - b.sort);
}

function _sidebarMaintenanceHtml(device) {
    const _tr = (k, p, d) => (typeof window.t === 'function' ? window.t(k, p, d) : (typeof p === 'string' ? p : d));
    const items = _sidebarMaintenanceItems(device);
    if (!items.length) return '';

    const visible = items.slice(0, 2).map(item => `
        <span class="maintenance-pill ${item.status}" title="${_esc(item.label)}: ${_esc(item.text)}">
            <i class="mdi mdi-wrench"></i>
            <span>${_esc(item.label)}: ${_esc(item.text)}</span>
        </span>`).join('');
    const extra = items.length > 2
        ? `<span class="maintenance-pill more">${_tr('dashboard.maintenance.more', { count: items.length - 2 }, `+${items.length - 2} more`)}</span>`
        : '';

    return `
        <div class="device-info-row device-maintenance-row">
            <span class="info-label" data-i18n="backend.alerts.types.maintenance">${_tr('backend.alerts.types.maintenance', null, 'Maintenance')}</span>
            <span class="info-value device-maintenance-list">${visible}${extra}</span>
        </div>`;
}

// Toggle search & sort visibility when 1 or fewer devices are available
function updateSearchAndSortVisibility() {
    const searchRow = document.querySelector('.search-bar-row');
    const searchWrap = document.querySelector('.search-input-wrap');
    const sortSelect = document.getElementById('sortSelect');
    const searchInput = document.getElementById('deviceSearchInput');
    const filterBar = document.getElementById('deviceStatusFilters');
    const routeCloseBtn = document.getElementById('selectedRouteCloseBtn');
    if (!searchRow) return;

    const hasMultiple = Array.isArray(devices) && devices.length > 1;
    const hasMoreThanTwo = Array.isArray(devices) && devices.length > 2;
    if (filterBar) {
        filterBar.style.display = hasMoreThanTwo ? '' : 'none';
        if (!hasMoreThanTwo && typeof activeDeviceStatusFilter !== 'undefined' && activeDeviceStatusFilter !== 'all') {
            activeDeviceStatusFilter = 'all';
            filterBar.querySelectorAll('.dev-filter-chip').forEach(btn => {
                btn.classList.toggle('active', btn.dataset.status === 'all');
            });
        }
    }

    if (!hasMultiple) {
        if (searchWrap) searchWrap.style.display = 'none';
        if (sortSelect) sortSelect.style.display = 'none';
        if (searchInput) searchInput.value = '';

        const routeCloseVisible = routeCloseBtn && routeCloseBtn.style.display !== 'none';
        if (routeCloseVisible) {
            searchRow.style.display = 'flex';
            searchRow.style.justifyContent = 'flex-end';
        } else {
            searchRow.style.display = 'none';
        }
    } else {
        if (searchWrap) searchWrap.style.display = '';
        if (sortSelect) sortSelect.style.display = '';
        searchRow.style.display = '';
        searchRow.style.justifyContent = '';
    }
}
window.updateSearchAndSortVisibility = updateSearchAndSortVisibility;

// Render Device List
function renderDeviceList() {
    updateSearchAndSortVisibility();

    // Clear search when re-rendering (optional, but good UX)
    const searchInput = document.getElementById('deviceSearchInput');
    if (searchInput) {
        searchInput.value = '';
    }

    const list = document.getElementById('deviceList');
    list.innerHTML = '';

    if (devices.length === 0) {
        const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
        list.innerHTML = `<div style="padding: 1rem; color: var(--text-muted); text-align: center;" data-i18n="dashboard.devices.noneAssigned">${_tr('dashboard.devices.noneAssigned', 'No devices assigned to this user.')}</div>`;
        return;
    }

    getSortedDevices().forEach(device => {
        const card = document.createElement('div');
        card.className = 'device-card';
        card.id = `device-card-${device.id}`; // Add ID for easier updates
        card.title = device.name || '';
        card.onclick = () => selectDevice(device.id);
        card.addEventListener('contextmenu', (e) => _openDeviceContextMenu(e, device.id));

        const vehicleIcon = (VEHICLE_ICONS[device?.vehicle_type] || VEHICLE_ICONS['other']).emoji;

        card.innerHTML = getDeviceCardContent(device, vehicleIcon);
        const vs = getVehicleStatus(device);
        card.classList.remove('moving', 'idle', 'stopped', 'offline', 'pending');
        card.classList.add(vs.cls);

        list.appendChild(card);
    });

    filterDevices();
    if (typeof syncSidebarActiveHighlight === 'function') syncSidebarActiveHighlight();

    if (typeof updateBottomBarMaxHeight === 'function') {
        updateBottomBarMaxHeight();
    }
}

// Helper to generate card content (used for initial render and updates)
function getDeviceCardContent(device, icon) {
    const vs = getVehicleStatus(device);
    const lastSeen = timeAgo(device.last_update);
    const maintenanceHtml = _sidebarMaintenanceHtml(device);
    const isSuperAdmin = localStorage.getItem('is_admin') === 'true';
    const companyName = device.company_name || device.company?.name || (device.company_id ? `Company #${device.company_id}` : null);

    // Full datetime string for tooltip on Last Seen
    const _tr = (k, p, d) => (typeof window.t === 'function' ? window.t(k, p, d) : (typeof p === 'string' ? p : d));
    const lastSeenFull = device.last_update ? formatDateToLocal(device.last_update) : _tr('common.time.never', null, 'Never');

    const ignitionOn  = device.ignition_on === true;
    const ignitionOff = device.ignition_on === false;

    // Tooltip text for ignition badge
    const ignTooltip = ignitionOn
        ? _tr('dashboard.devices.ignOnTooltip', null, 'Ignition is ON — engine running')
        : _tr('dashboard.devices.ignOffTooltip', null, 'Ignition is OFF — engine stopped');

    // Tooltip text for status badge
    const timeoutHours = device.config?.offline_timeout_hours ?? 24;
    const statusTooltipMap = {
        moving:  _tr('dashboard.devices.statusMovingTooltip', null, 'Vehicle is moving'),
        idle:    _tr('dashboard.devices.statusIdleTooltip', null, 'Engine on but not moving'),
        stopped: _tr('dashboard.devices.statusStoppedTooltip', null, 'Engine off, vehicle parked'),
        offline: _tr('dashboard.devices.statusOfflineTooltip', { hours: timeoutHours }, `No data received for over ${timeoutHours}h`),
    };
    const statusTooltip = statusTooltipMap[vs.cls] || vs.label;

    const ignBadge = ignitionOn
        ? `<span class="ign-badge on" title="${ignTooltip}">${_tr('dashboard.popup.ignitionOn', null, 'ON')}</span>`
        : ignitionOff
        ? `<span class="ign-badge off" title="${ignTooltip}">${_tr('dashboard.popup.ignitionOff', null, 'OFF')}</span>`
        : '';

    const companyChip = companyName ? `
        <span class="cmp-chip" title="${_esc(companyName)}">
            <i class="mdi mdi-office-building"></i>
            <span class="cmp-chip-text">${_esc(companyName)}</span>
        </span>` : '';

    return `
        <div class="device-header">
            <div class="device-title-wrap">
                <div class="device-name" title="${_esc(device.name)}">${icon} ${_esc(device.name)}</div>
                ${companyChip}
            </div>
            <div class="device-meta">
                ${ignBadge}
                <span class="device-status ${vs.cls}" id="status-${device.id}"
                      title="${statusTooltip}">${vs.label}</span>
                <button type="button" class="device-menu-btn"
                        onclick="event.stopPropagation(); _openDeviceContextMenu(event, ${device.id})"
                        title="${_esc(_tr('dashboard.deviceMenu.moreActions', null, 'More actions'))}"
                        aria-label="${_esc(_tr('dashboard.deviceMenu.moreActions', null, 'More actions'))}">
                    <i class="mdi mdi-dots-vertical"></i>
                </button>
            </div>
        </div>
        <div class="device-info">
            <div class="device-info-row">
                <span class="info-label" data-i18n="management.devices.lastSeen">${_tr('management.devices.lastSeen', null, 'Last Seen')}</span>
                <span class="info-value" id="last-seen-${device.id}"
                      title="${lastSeenFull}">${lastSeen}</span>
            </div>
            ${device.current_driver_name ? `
            <div class="device-info-row">
                <span class="info-label" data-i18n="common.driver">${_tr('common.driver', null, 'Driver')}</span>
                <span class="info-value" style="display:inline-flex;align-items:center;gap:5px;">
                    <img src="${device.current_driver_avatar_url || '/icons/default-driver.svg'}"
                         alt="" style="width:16px;height:16px;border-radius:50%;object-fit:cover;vertical-align:middle;flex-shrink:0;"
                         onerror="this.src='/icons/default-driver.svg'">
                    <span>${device.current_driver_name}</span>
                </span>
            </div>` : ''}
            <div class="device-info-row">
                <span class="info-label">IMEI</span>
                <span class="info-value" id="imei-${device.id}" style="font-family:var(--font-mono);font-size:0.72rem;">${device.imei || '—'}</span>
            </div>
            ${maintenanceHtml}
        </div>
        ${vs.cls !== 'pending' ? `
        <div class="device-actions">
            ${(hasPermission('manage_logbook') || hasPermission('manage_fuel') || hasPermission('manage_maintenance')) ? `<button class="btn btn-sm btn-secondary" onclick="event.stopPropagation(); openLogbookModal(${device.id})" title="${typeof window.t === 'function' ? window.t('dashboard.devices.logbookTitle', 'Service logbook') : 'Service logbook'}"><i class="mdi mdi-clipboard-list"></i> <span data-i18n="dashboard.devices.logbook">${typeof window.t === 'function' ? window.t('dashboard.devices.logbook', 'Logbook') : 'Logbook'}</span></button>` : ''}
            ${hasPermission('live_share') ? `<button class="btn btn-sm btn-secondary" onclick="event.stopPropagation(); openShareModal(${device.id})" title="${typeof window.t === 'function' ? window.t('dashboard.devices.shareTitle', 'Share live location') : 'Share live location'}"><i class="mdi mdi-share"></i> <span data-i18n="dashboard.devices.share">${typeof window.t === 'function' ? window.t('dashboard.devices.share', 'Share') : 'Share'}</span></button>` : ''}
            ${hasPermission('view_history') ? `<button class="btn btn-sm btn-secondary" onclick="event.stopPropagation(); openHistoryModal(${device.id})"><i class="mdi mdi-history"></i> <span data-i18n="dashboard.devices.history">${typeof window.t === 'function' ? window.t('dashboard.devices.history', 'History') : 'History'}</span></button>` : ''}
        </div>` : ''}
    `;
}

function updateSidebarCard(deviceId) {
    const device = devices.find(d => d.id === deviceId);
    if (!device) return;

    const card = document.getElementById(`device-card-${deviceId}`);
    if (card) {
        const vehicleIcon = (VEHICLE_ICONS[device?.vehicle_type] || VEHICLE_ICONS['other']).emoji;
        card.innerHTML = getDeviceCardContent(device, vehicleIcon);

        if (selectedDevice === deviceId) card.classList.add('active');

        // Stamp status class so ::before colour matches vehicle state
        const vs = getVehicleStatus(device);
        card.classList.remove('moving', 'idle', 'stopped', 'offline', 'pending');
        card.classList.add(vs.cls);
    }
    applyDeviceAlertHighlights();
    filterDevices();
}

// Function to update just the times in the sidebar (called every minute)
function updateSidebarTimes() {
    getSortedDevices().forEach(device => {
        const el = document.getElementById(`last-seen-${device.id}`);
        if (el && device.last_update) {
            el.textContent = timeAgo(device.last_update);
            // Keep tooltip in sync too
            el.title = formatDateToLocal(device.last_update);
        }

        // Re-evaluate offline status every minute
        const statusEl = document.getElementById(`status-${device.id}`);
        if (statusEl) {
            const vs = getVehicleStatus(device);
            statusEl.textContent  = vs.label;
            statusEl.className    = `device-status ${vs.cls}`;

            const statusTooltipMap = {
                moving:  'Vehicle is moving',
                idle:    'Engine on but not moving',
                stopped: 'Engine off, vehicle parked',
                offline: `No data received for over ${device.config?.offline_timeout_hours ?? 24}h`,
            };
            statusEl.title = statusTooltipMap[vs.cls] || vs.label;

            const card = document.getElementById(`device-card-${device.id}`);
            if (card) {
                card.classList.remove('moving', 'idle', 'stopped', 'offline', 'pending');
                card.classList.add(vs.cls);
            }
        }
    });

    if (clusterGroup && typeof clusterGroup.refreshClusters === 'function') {
        try { clusterGroup.refreshClusters(); } catch (_) {}
    }
    filterDevices();
}

// Select Device
async function selectDevice(deviceId, { zoom = true } = {}) {
    selectedDevice = deviceId;
    let assignedRoute = null;
    if (typeof onDashboardDeviceSelectedForRoutes === 'function') {
        assignedRoute = await onDashboardDeviceSelectedForRoutes(deviceId);
    }
    document.querySelectorAll('.device-card').forEach(card => card.classList.remove('active'));
    const card = document.getElementById(`device-card-${deviceId}`);
    if (card) {
        card.classList.add('active');
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    const device = devices.find(d => d.id === deviceId);
    if (!device?.last_latitude || !device?.last_longitude) {
        map.closePopup();
        if (typeof stopFollowingVehicle === 'function') stopFollowingVehicle();
        if (typeof syncSidebarActiveHighlight === 'function') syncSidebarActiveHighlight();
        const icon = (VEHICLE_ICONS[device?.vehicle_type] || VEHICLE_ICONS['other']).emoji;
        showAlert({ title: `${icon} ${device?.name || 'Device'}`, message: 'No position data yet.', type: 'info' });
        return;
    }

    const marker = markers[deviceId];
    if (marker) {
        if (zoom) {
            if (typeof followVehicle === 'function') {
                followVehicle(deviceId, { skipPan: true });
            }
            const hasActiveRoute = assignedRoute && typeof DASHBOARD_ACTIVE_ROUTE_STATUSES !== 'undefined'
                && DASHBOARD_ACTIVE_ROUTE_STATUSES.has(String(assignedRoute.status || '').toLowerCase());
            if (hasActiveRoute && typeof fitDashboardRouteWithVehicle === 'function') {
                const openWhenReady = () => {
                    if (markers[deviceId] !== marker) return;
                    if (clusterGroup && typeof clusterGroup.getVisibleParent === 'function') {
                        const visibleParent = clusterGroup.getVisibleParent(marker);
                        if (visibleParent && visibleParent !== marker && typeof clusterGroup.zoomToShowLayer === 'function') {
                            clusterGroup.zoomToShowLayer(marker, () => {
                                if (markers[deviceId] === marker) marker.openPopup();
                            });
                            return;
                        }
                    }
                    marker.openPopup();
                };
                const prevCenter = map.getCenter();
                const prevZoom = map.getZoom();
                let moveHandled = false;
                const onMoveEnd = () => {
                    moveHandled = true;
                    if (clusterGroup && clusterGroup._inZoomAnimation > 0 && typeof clusterGroup.once === 'function') {
                        clusterGroup.once('animationend', openWhenReady);
                    } else {
                        openWhenReady();
                    }
                };
                map.once('moveend', onMoveEnd);
                const fitted = fitDashboardRouteWithVehicle(assignedRoute, marker.getLatLng());
                if (fitted) {
                    if (!moveHandled && prevZoom === map.getZoom() && prevCenter.equals(map.getCenter(), 1e-6)) {
                        map.off('moveend', onMoveEnd);
                        openWhenReady();
                    }
                    return;
                }
                map.off('moveend', onMoveEnd);
            }
            const targetZoom = 15;
            const currentZoom = map.getZoom();
            const zoomDelta   = Math.abs(targetZoom - currentZoom);
            map.once('moveend', () => marker.openPopup());
            map.flyTo(applyLatLngOffset(marker.getLatLng(), targetZoom), targetZoom, {
                animate:         true,
                duration:        0.5 + zoomDelta * 0.15,
                easeLinearity:   0.25,
            });
        } else {
            marker.openPopup();
        }
    }
}

function updateStats() {
    // Simplified stats logic as panel was removed, but keeping function to avoid errors
    const onlineCount = devices.filter(d => d.is_online).length;
}

// Vehicle sidebar status helper
function getVehicleStatus(device) {
    const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
    if (!device.last_update && !device.last_latitude) return { label: _tr('dashboard.status.pending', 'Pending'), cls: 'pending', key: 0 };

    // Treat as offline if last_update exceeds the configured timeout
    const timeoutHours = device.config?.offline_timeout_hours ?? 24;
    if (device.last_update) {
        const lastSeen = new Date(device.last_update.endsWith('Z') ? device.last_update : device.last_update + 'Z');
        const elapsedHours = (Date.now() - lastSeen.getTime()) / 3600000;
        if (elapsedHours >= timeoutHours) return { label: _tr('dashboard.status.offline', 'Offline'), cls: 'offline', key: 0 };
    } else if (!device.is_online) {
        return { label: _tr('dashboard.status.offline', 'Offline'), cls: 'offline', key: 0 };
    }

    if (device.ignition_on === false) return { label: _tr('dashboard.status.stopped', 'Stopped'), cls: 'stopped', key: 1 };
    if ((device.last_speed || 0) >= 3) return { label: _tr('dashboard.status.moving', 'Moving'),  cls: 'moving',  key: 3 };
    if (device.ignition_on === true)   return { label: _tr('dashboard.status.idling', 'Idling'),  cls: 'idle',    key: 2 };
    return                                    { label: _tr('dashboard.status.stopped', 'Stopped'), cls: 'stopped', key: 1 };
}

function setSortMode(mode) {
    currentSort = mode;
    localStorage.setItem('vehicleSortMode', mode);
    // Sync the dropdown (handles both programmatic calls and direct user clicks)
    const sel = document.getElementById('sortSelect');
    if (sel && sel.value !== mode) sel.value = mode;
    renderDeviceList();
}

function getSortedDevices() {
    const list = [...devices];
    if (currentSort === 'name') {
        list.sort((a, b) => a.name.localeCompare(b.name));
    } else if (currentSort === 'lastseen') {
        list.sort((a, b) => {
            const ta = a.last_update ? new Date(a.last_update) : new Date(0);
            const tb = b.last_update ? new Date(b.last_update) : new Date(0);
            return tb - ta;
        });
    } else if (currentSort === 'status') {
        list.sort((a, b) => getVehicleStatus(b).key - getVehicleStatus(a).key);
    }
    return list;
}

let activeDeviceStatusFilter = 'all';

function setDeviceStatusFilter(status) {
    activeDeviceStatusFilter = status || 'all';
    document.querySelectorAll('#deviceStatusFilters .dev-filter-chip').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.status === activeDeviceStatusFilter);
    });
    filterDevices();
}

function syncDeviceFilterLabels() {
    const bar = document.getElementById('deviceStatusFilters');
    if (!bar || bar.style.display === 'none' || bar.clientWidth === 0) return;
    bar.classList.remove('compact');
    if (bar.scrollWidth > bar.clientWidth + 1) {
        bar.classList.add('compact');
    }
}

function updateDeviceFilterCounts() {
    const counts = { all: devices.length, moving: 0, idle: 0, stopped: 0, offline: 0 };
    devices.forEach(d => {
        const cls = getVehicleStatus(d).cls;
        if (cls === 'moving') counts.moving++;
        else if (cls === 'idle') counts.idle++;
        else if (cls === 'stopped') counts.stopped++;
        else counts.offline++;
    });
    const set = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = String(val);
    };
    set('devFilterCountAll', counts.all);
    set('devFilterCountMoving', counts.moving);
    set('devFilterCountIdle', counts.idle);
    set('devFilterCountStopped', counts.stopped);
    set('devFilterCountOffline', counts.offline);
    syncDeviceFilterLabels();
}

document.addEventListener('DOMContentLoaded', () => {
    const bar = document.getElementById('deviceStatusFilters');
    if (bar && typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(syncDeviceFilterLabels).observe(bar);
    }
    window.addEventListener('resize', syncDeviceFilterLabels);
});

// Filter devices based on search input + active status chip
function filterDevices() {
    updateDeviceFilterCounts();
    const searchTerm = (document.getElementById('deviceSearchInput')?.value || '').toLowerCase().trim();
    const deviceCards = document.querySelectorAll('.device-card');

    deviceCards.forEach(card => {
        const deviceName = card.querySelector('.device-name').textContent.toLowerCase();
        const deviceId = card.id.replace('device-card-', '');
        const device = devices.find(d => d.id == deviceId);

        const searchableText = [
            deviceName,
            device?.imei || '',
            device?.license_plate || '',
            device?.company_name || ''
        ].join(' ').toLowerCase();

        const matchesSearch = !searchTerm || searchableText.includes(searchTerm);
        const statusCls = device ? getVehicleStatus(device).cls : 'offline';
        const normalizedStatus = statusCls === 'pending' ? 'offline' : statusCls;
        const matchesStatus = activeDeviceStatusFilter === 'all' || normalizedStatus === activeDeviceStatusFilter;
        const visible = matchesSearch && matchesStatus;

        // ── Sidebar card ──
        card.style.display = visible ? '' : 'none';

        // ── Map marker & layers ──
        if (device && markers[device.id]) {
            const marker = markers[device.id];
            const circle = accuracyCircles[device.id];
            const trail = typeof liveBreadcrumbLayers !== 'undefined' ? liveBreadcrumbLayers[device.id] : null;
            if (visible) {
                if (!clusterGroup.hasLayer(marker)) clusterGroup.addLayer(marker);
                if (circle && map && !map.hasLayer(circle)) circle.addTo(map);
                if (trail && map && !map.hasLayer(trail) && !(typeof historyDeviceId !== 'undefined' && historyDeviceId) && (typeof _isDeviceClustered === 'function' ? !_isDeviceClustered(device.id) : true)) {
                    trail.addTo(map);
                }
            } else {
                if (clusterGroup.hasLayer(marker)) clusterGroup.removeLayer(marker);
                if (circle && map && map.hasLayer(circle)) map.removeLayer(circle);
                if (trail && map && map.hasLayer(trail)) map.removeLayer(trail);
            }
        }
    });

    if (typeof updateBottomBarMaxHeight === 'function') {
        updateBottomBarMaxHeight();
    }
}

// Toggle Sidebar function
function toggleSidebar() {
    if (typeof isSidebarBottomBar === 'function' && isSidebarBottomBar()) {
        if (typeof toggleBottomBarCompact === 'function') {
            toggleBottomBarCompact();
        }
        setTimeout(() => {
            if (map) map.invalidateSize();
            if (selectedDevice && markers[selectedDevice]?.isPopupOpen?.() && typeof _ensurePopupInVisibleMap === 'function') {
                _ensurePopupInVisibleMap(selectedDevice);
            }
        }, 150);
        return;
    }

    document.querySelector('.dashboard').classList.toggle('sidebar-hidden');
    setTimeout(() => {
        map.invalidateSize();
        if (selectedDevice && markers[selectedDevice]?.isPopupOpen?.() && typeof _ensurePopupInVisibleMap === 'function') {
            _ensurePopupInVisibleMap(selectedDevice);
        }
    }, 300);
}

// Periodic Updates
function startPeriodicUpdate() {
    setInterval(() => {
        const activeWs = (typeof ws !== 'undefined' && ws) || window.ws;
        if (!activeWs || activeWs.readyState !== WebSocket.OPEN) {
            // Fallback to polling ONLY if WebSocket is down
            devices.forEach(device => loadDeviceState(device.id));
            if (typeof loadAlerts === 'function') loadAlerts();
        }
    }, 30000); // Every 30 seconds
}

function closeDeviceModal() {
    document.getElementById('deviceModal').classList.remove('active');
}
// ── Location Share ────────────────────────────────────────────────────────────

const SHARE_QUICK_GROUPS = {
    'minutes': [
        { label: '5 min', minutes: 5 },
        { label: '10 min', minutes: 10 },
        { label: '15 min', minutes: 15 },
        { label: '30 min', minutes: 30 },
        { label: '45 min', minutes: 45 },
    ],
    'hours': [
        { label: '1 hour', minutes: 60 },
        { label: '2 hours', minutes: 120 },
        { label: '5 hours', minutes: 300 },
        { label: '8 hours', minutes: 480 },
        { label: '12 hours', minutes: 720 },
    ],
    'days': [
        { label: '1 day', minutes: 1440 },
        { label: '2 days', minutes: 2880 },
        { label: '3 days', minutes: 4320 },
        { label: '5 days', minutes: 7200 },
    ],
    'weeks': [
        { label: '1 week', minutes: 10080 },
        { label: '2 weeks', minutes: 20160 },
        { label: '3 weeks', minutes: 30240 },
        { label: '4 weeks', minutes: 40320 },
        { label: '8 weeks', minutes: 80640 },
    ],
};

function cycleShareGroup(btn, groupKey) {
    const steps = SHARE_QUICK_GROUPS[groupKey];
    if (!steps || !steps.length) return;
    const isActive = btn.classList.contains('active');
    const currentStep = parseInt(btn.dataset.step || '0');
    const step = isActive ? (currentStep + 1) % steps.length : currentStep;
    btn.dataset.step = step;
    btn.textContent = steps[step].label;
    btn.dataset.minutes = steps[step].minutes;

    const input = document.getElementById('shareCustomMinutes');
    if (input) input.value = steps[step].minutes;

    _setActiveShareBtn(btn);
}

function _setActiveShareBtn(btn) {
    document.querySelectorAll('.share-duration-btn').forEach(b => b.classList.remove('active'));
    if (btn) btn.classList.add('active');
}

function openShareModal(deviceId) {
    const device = devices.find(d => d.id === deviceId);
    if (!device) return;

    const modal = document.getElementById('shareModal');
    const icon = (VEHICLE_ICONS[device.vehicle_type] || VEHICLE_ICONS['other']).emoji;
    document.getElementById('shareDeviceName').textContent = `${icon} ${device.name}`;
    modal.dataset.deviceId = deviceId;

    // Reset all cycle buttons to their first option
    document.querySelectorAll('.share-duration-btn[data-group]').forEach(btn => {
        const steps = SHARE_QUICK_GROUPS[btn.dataset.group];
        if (steps && steps.length) {
            btn.dataset.step = '0';
            btn.textContent = steps[0].label;
            btn.dataset.minutes = steps[0].minutes;
        }
    });

    const defaultBtn = document.querySelector('.share-duration-btn[data-group="hours"]');
    if (defaultBtn) {
        _setActiveShareBtn(defaultBtn);
        document.getElementById('shareCustomMinutes').value = defaultBtn.dataset.minutes || '60';
    } else {
        _setActiveShareBtn(null);
        document.getElementById('shareCustomMinutes').value = '';
    }

    modal.classList.add('active');
    loadActiveShareLinks(deviceId);
}

function closeShareModal() {
    document.getElementById('shareModal').classList.remove('active');
}

async function generateShareLink() {
    const modal = document.getElementById('shareModal');
    const deviceId = parseInt(modal.dataset.deviceId);
    const activeBtn = document.querySelector('.share-duration-btn.active');
    const customVal = document.getElementById('shareCustomMinutes').value;

    let minutes = activeBtn ? parseInt(activeBtn.dataset.minutes) : parseInt(customVal);
    if (!minutes || isNaN(minutes) || minutes < 1) {
        showAlert('Please select or enter a duration.', 'warning');
        return;
    }
    if (minutes > 525600) {
        showAlert('Maximum share duration is 1 year (525,600 minutes).', 'warning');
        return;
    }

    modal.dataset.lastDurationMinutes = minutes;

    try {
        const res = await apiFetch(`${API_BASE}/share`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ device_id: deviceId, duration_minutes: minutes })
        });
        if (!res.ok) throw new Error();
        const data = await res.json();

        const fullUrl = window.location.origin + data.url;

        // Auto-copy the link
        await navigator.clipboard.writeText(fullUrl);
        showAlert('Link copied to clipboard!', 'success');

        loadActiveShareLinks(deviceId);
    } catch (e) {
        showAlert('Failed to generate share link.', 'error');
    }
}

// §1 buttons — always visible
function openShareInMaps() {
    const modal = document.getElementById('shareModal');
    const deviceId = parseInt(modal.dataset.deviceId);
    const device = devices.find(d => d.id === deviceId);
    if (!device?.last_latitude || !device?.last_longitude) {
        showAlert('No location available for this device.', 'warning');
        return;
    }
    const { last_latitude: lat, last_longitude: lng, name } = device;
    const label = encodeURIComponent(name);
    const url = /iPad|iPhone|iPod/.test(navigator.userAgent)
        ? `maps://maps.apple.com/?q=${label}&ll=${lat},${lng}`
        : `https://www.google.com/maps?q=${lat},${lng}`;
    window.open(url, '_blank');
}

function copyShareCoords() {
    const modal = document.getElementById('shareModal');
    const deviceId = parseInt(modal.dataset.deviceId);
    const device = devices.find(d => d.id === deviceId);
    if (!device?.last_latitude) {
        showAlert('No location available.', 'warning');
        return;
    }
    const coords = `${device.last_latitude.toFixed(6)}, ${device.last_longitude.toFixed(6)}`;
    navigator.clipboard.writeText(coords).then(() => showAlert(`Copied: ${coords}`, 'success'));
}

// §3 active links
async function loadActiveShareLinks(deviceId) {
    try {
        const res = await apiFetch(`${API_BASE}/share?device_id=${deviceId}`);
        if (!res.ok) return;
        const links = await res.json();
        renderActiveShareLinks(links);
    } catch (e) {
        console.error('Failed to load active share links', e);
    }
}

function renderActiveShareLinks(links) {
    const container = document.getElementById('shareActiveLinks');
    const list = document.getElementById('shareActiveLinksList');

    if (!links?.length) {
        container.style.display = 'none';
        return;
    }

    container.style.display = 'block';
    list.innerHTML = links.map(link => {
        const fullUrl = window.location.origin + link.url;
        const exp = new Date(link.expires_at + 'Z');
        const expiresStr = typeof formatDateTimeValue === 'function'
            ? formatDateTimeValue(exp)
            : exp.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

        return `
        <div id="share-row-${link.token}"
             style="background:var(--bg-tertiary); border:1px solid var(--border-color);
                    border-radius:8px; padding:0.6rem 0.75rem; margin-bottom:0.5rem;">
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.4rem;">
                <span style="font-size:0.75rem; color:var(--text-muted);">Expires ${expiresStr}</span>
                <button onclick="revokeShareLink('${link.token}')"
                    style="background:none; border:none; color:var(--text-muted); cursor:pointer;
                           font-size:0.75rem; line-height:1; padding:0;" title="Revoke"><i class="mdi mdi-close"></i></button>
            </div>
            <div style="display:flex; gap:0.4rem;">
                <input readonly value="${fullUrl}"
                    style="flex:1; min-width:0; padding:0.3rem 0.5rem; background:var(--bg-secondary);
                           border:1px solid var(--border-color); border-radius:5px;
                           color:var(--text-muted); font-size:0.72rem; font-family:monospace; cursor:text;">
                <button class="btn btn-secondary" style="font-size:0.75rem; padding:0.3rem 0.55rem;"
                    onclick="copyLinkUrl('${fullUrl}', this)" title="Copy"><i class="mdi mdi-content-copy"></i></button>
                <button class="btn btn-secondary" style="font-size:0.75rem; padding:0.3rem 0.55rem;"
                    onclick="renewShareLink('${link.token}')" title="Renew timer"><i class="mdi mdi-refresh"></i></button>
            </div>
        </div>`;
    }).join('');
}

function copyLinkUrl(url, btn) {
    navigator.clipboard.writeText(url).then(() => {
        const orig = btn.innerHTML;
        btn.innerHTML = '<i class="mdi mdi-check"></i>';
        setTimeout(() => btn.innerHTML = orig, 2000);
    });
}

async function renewShareLink(token) {
    const modal = document.getElementById('shareModal');
    const deviceId = parseInt(modal.dataset.deviceId);

    const activeBtn = document.querySelector('.share-duration-btn.active');
    const customVal = document.getElementById('shareCustomMinutes').value;
    let minutes = activeBtn ? parseInt(activeBtn.dataset.minutes) : parseInt(customVal);
    if (!minutes || minutes < 1) minutes = parseInt(modal.dataset.lastDurationMinutes || '60');

    try {
        const res = await apiFetch(`${API_BASE}/share/${token}/renew`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ duration_minutes: minutes })
        });
        if (!res.ok) throw new Error();
        const label = minutes >= 60 ? `${Math.round(minutes / 60)}h` : `${minutes}m`;
        showAlert(`Link renewed for ${label}`, 'success');
        loadActiveShareLinks(deviceId);
    } catch (e) {
        showAlert('Failed to renew link.', 'error');
    }
}

async function revokeShareLink(token) {
    const modal = document.getElementById('shareModal');
    const deviceId = parseInt(modal.dataset.deviceId);

    try {
        const res = await apiFetch(`${API_BASE}/share/${token}`, { method: 'DELETE' });
        if (!res.ok) throw new Error();
        document.getElementById(`share-row-${token}`)?.remove();
        if (!document.getElementById('shareActiveLinksList').children.length) {
            document.getElementById('shareActiveLinks').style.display = 'none';
        }
        showAlert('Link revoked.', 'success');
    } catch (e) {
        showAlert('Failed to revoke link.', 'error');
    }
}

// ── Sidebar Device Context Menu ──────────────────────────────────────────────

let _deviceContextMenuEl = null;
let _deviceContextMenuOpenedAt = 0;
let _dashboardProtocolInfo = null;
let _dashboardProtocolInfoPromise = null;

async function _ensureDashboardProtocolInfo() {
    if (_dashboardProtocolInfo) return _dashboardProtocolInfo;
    if (_dashboardProtocolInfoPromise) return _dashboardProtocolInfoPromise;
    _dashboardProtocolInfoPromise = (async () => {
        try {
            const res = await apiFetch(`${API_BASE}/protocols`);
            if (res.ok) {
                const data = await res.json();
                _dashboardProtocolInfo = data.protocol_info || {};
                return _dashboardProtocolInfo;
            }
        } catch (e) {
            console.warn('Failed to load protocol info for device menu:', e);
        }
        _dashboardProtocolInfo = {};
        return _dashboardProtocolInfo;
    })();
    return _dashboardProtocolInfoPromise;
}

function _deviceSupportsCommands(device) {
    if (!device || device.is_active === false) return false;
    if (typeof device.supports_commands === 'boolean') return device.supports_commands;
    if (!_dashboardProtocolInfo) return false;
    const proto = device.protocol || '';
    const direct = _dashboardProtocolInfo[proto]?.supports_commands;
    if (typeof direct === 'boolean') return direct;
    if (proto.startsWith('integration:')) {
        const providerId = proto.split(':')[1];
        return Boolean(_dashboardProtocolInfo[providerId]?.supports_commands);
    }
    return false;
}

function _tDevMenu(key, fallback) {
    return typeof window.t === 'function' ? window.t(key, fallback) : fallback;
}

function _closeDeviceContextMenu() {
    if (_deviceContextMenuEl) {
        _deviceContextMenuEl.remove();
        _deviceContextMenuEl = null;
    }
}
window._closeDeviceContextMenu = _closeDeviceContextMenu;

function _copyDeviceText(text, successMsg) {
    const notify = () => {
        if (typeof showAlert === 'function') {
            showAlert(successMsg, 'success', 2000);
        }
    };
    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(notify).catch(() => {});
    } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        notify();
    }
}

function _getDeviceMenuCoords(device) {
    const st = typeof markerState !== 'undefined' ? markerState[device.id] : null;
    const lat = st?.lat ?? device.last_latitude;
    const lng = st?.lng ?? device.last_longitude;
    if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
        return { lat, lng };
    }
    return null;
}

function _openDeviceContextMenu(e, deviceId) {
    if (e) {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
    }
    _closeDeviceContextMenu();
    if (typeof _closeMapContextMenu === 'function') _closeMapContextMenu();

    const device = devices.find(d => d.id === deviceId);
    if (!device) return;

    _deviceContextMenuOpenedAt = Date.now();

    const coords = _getDeviceMenuCoords(device);
    const coordStr = coords ? `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}` : null;
    const vehicleIcon = (VEHICLE_ICONS[device?.vehicle_type] || VEHICLE_ICONS['other']).emoji;
    const vs = getVehicleStatus(device);

    const canLogbook = vs.cls !== 'pending' && (hasPermission('manage_logbook') || hasPermission('manage_fuel') || hasPermission('manage_maintenance'));
    const canShare   = vs.cls !== 'pending' && hasPermission('live_share');
    const canHistory = vs.cls !== 'pending' && hasPermission('view_history');
    const canManage  = hasPermission('edit_devices');
    const canAlerts  = hasPermission('manage_alerts');
    const canCommand = hasPermission('send_commands') && _deviceSupportsCommands(device);
    const hasDriver  = Boolean(device.current_driver_id || device.current_driver_name);
    const canUnassignDriver = hasDriver && hasPermission('manage_drivers');

    const copyItems = device.imei ? `
        <button type="button" class="map-context-item" data-action="copy-imei">
            <i class="mdi mdi-content-copy"></i>
            <span>${_tDevMenu('dashboard.deviceMenu.copyImei', 'Copy IMEI')}</span>
        </button>` : '';

    const primaryActions = [
        canHistory ? `
        <button type="button" class="map-context-item" data-action="history">
            <i class="mdi mdi-history"></i>
            <span>${_tDevMenu('dashboard.devices.history', 'History')}</span>
        </button>` : '',
        canLogbook ? `
        <button type="button" class="map-context-item" data-action="logbook">
            <i class="mdi mdi-clipboard-list"></i>
            <span>${_tDevMenu('dashboard.devices.logbook', 'Logbook')}</span>
        </button>` : '',
        canShare ? `
        <button type="button" class="map-context-item" data-action="share">
            <i class="mdi mdi-share"></i>
            <span>${_tDevMenu('dashboard.devices.share', 'Share')}</span>
        </button>` : '',
    ].filter(Boolean).join('');

    const adminActions = [
        canCommand ? `
        <button type="button" class="map-context-item" data-action="command">
            <i class="mdi mdi-antenna"></i>
            <span>${_tDevMenu('dashboard.deviceMenu.sendCommand', 'Send Command')}</span>
        </button>` : '',
        canAlerts ? `
        <button type="button" class="map-context-item" data-action="alerts">
            <i class="mdi mdi-bell-cog-outline"></i>
            <span>${_tDevMenu('dashboard.deviceMenu.editAlerts', 'Edit Alerts')}</span>
        </button>` : '',
        canManage ? `
        <button type="button" class="map-context-item" data-action="manage">
            <i class="mdi mdi-cog-outline"></i>
            <span>${_tDevMenu('dashboard.deviceMenu.manageDevice', 'Manage Device')}</span>
        </button>` : '',
        canUnassignDriver ? `
        <button type="button" class="map-context-item" data-action="unassign-driver">
            <i class="mdi mdi-account-off-outline"></i>
            <span>${_tDevMenu('dashboard.deviceMenu.unassignDriver', 'Unassign Driver')}</span>
        </button>` : '',
    ].filter(Boolean).join('');

    const bodySections = [copyItems, primaryActions, adminActions].filter(Boolean);
    const bodyHtml = bodySections.join('<div class="map-context-sep"></div>');

    const menu = document.createElement('div');
    menu.className = 'map-context-menu';
    menu.innerHTML = `
        <div class="map-context-title" title="${_esc(device.name || '')}">
            <span>${vehicleIcon}</span>
            <span style="overflow:hidden;text-overflow:ellipsis;">${_esc(device.name || '')}</span>
        </div>
        ${coordStr ? `
        <div class="map-context-coords" data-action="copy-coords" title="${_esc(_tDevMenu('dashboard.mapMenu.copiedCoords', 'Copy coordinates'))}">
            <span>${coordStr}</span>
            <i class="mdi mdi-content-copy"></i>
        </div>` : (bodyHtml ? '<div class="map-context-sep"></div>' : '')}
        ${bodyHtml}
    `;

    document.body.appendChild(menu);

    const triggerBtn = e?.target?.closest?.('.device-menu-btn');
    let clientX = e?.clientX ?? e?.touches?.[0]?.clientX ?? e?.changedTouches?.[0]?.clientX ?? 100;
    let clientY = e?.clientY ?? e?.touches?.[0]?.clientY ?? e?.changedTouches?.[0]?.clientY ?? 100;
    const rect = menu.getBoundingClientRect();

    if (triggerBtn) {
        const btnRect = triggerBtn.getBoundingClientRect();
        clientX = btnRect.right - rect.width;
        const spaceBelow = window.innerHeight - btnRect.bottom - 8;
        const spaceAbove = btnRect.top - 8;
        if (rect.height <= spaceBelow || spaceBelow >= spaceAbove) {
            clientY = btnRect.bottom + 4;
        } else {
            clientY = btnRect.top - rect.height - 4;
        }
    }

    const clampedHeight = Math.min(rect.height, window.innerHeight - 16);
    const left = Math.min(clientX, window.innerWidth - rect.width - 8);
    const top  = Math.min(clientY, window.innerHeight - clampedHeight - 8);
    menu.style.left = `${Math.max(8, left)}px`;
    menu.style.top  = `${Math.max(8, top)}px`;

    menu.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-action]');
        if (!btn) return;
        const action = btn.dataset.action;
        _closeDeviceContextMenu();

        if (action === 'copy-coords' && coords) {
            _copyDeviceText(
                `${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`,
                `${_tDevMenu('dashboard.mapMenu.copiedCoords', 'Copied coordinates')}: ${coordStr}`
            );
        } else if (action === 'copy-imei' && device.imei) {
            _copyDeviceText(
                String(device.imei),
                `${_tDevMenu('dashboard.deviceMenu.copiedImei', 'Copied IMEI')}: ${device.imei}`
            );
        } else if (action === 'history') {
            openHistoryModal(device.id);
        } else if (action === 'logbook') {
            openLogbookModal(device.id);
        } else if (action === 'share') {
            openShareModal(device.id);
        } else if (action === 'command') {
            window.location.href = `management.html?device_id=${device.id}&tab=commands#devices`;
        } else if (action === 'alerts') {
            window.location.href = `management.html?device_id=${device.id}&tab=alerts#devices`;
        } else if (action === 'manage') {
            window.location.href = `management.html?device_id=${device.id}&tab=general#devices`;
        } else if (action === 'unassign-driver') {
            _unassignDeviceDriver(device.id);
        }
    });

    _deviceContextMenuEl = menu;
}
window._openDeviceContextMenu = _openDeviceContextMenu;

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        _closeDeviceContextMenu();
    }
});

document.addEventListener('click', (e) => {
    if (Date.now() - _deviceContextMenuOpenedAt < 350) return;
    if (_deviceContextMenuEl && !_deviceContextMenuEl.contains(e.target)) {
        _closeDeviceContextMenu();
    }
});

document.getElementById('deviceList')?.addEventListener('scroll', () => {
    _closeDeviceContextMenu();
}, { passive: true });

async function _unassignDeviceDriver(deviceId) {
    try {
        const res = await apiFetch(`${API_BASE}/drivers/assign?device_id=${deviceId}`, { method: 'POST' });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || `HTTP ${res.status}`);
        }
        const dev = devices.find(d => d.id === deviceId);
        if (dev) {
            dev.current_driver_id = null;
            dev.current_driver_name = null;
            dev.current_driver_avatar_url = null;
            updateSidebarCard(deviceId);
            if (typeof updateDeviceMarker === 'function') {
                updateDeviceMarker(deviceId, dev);
            }
        }
        try {
            const bc = new BroadcastChannel('routario_driver_updates');
            bc.postMessage({
                device_id: deviceId,
                current_driver_id: null,
                current_driver_name: null,
                current_driver_avatar_url: null,
            });
            bc.close();
        } catch (_) {}
        if (typeof showAlert === 'function') {
            showAlert(_tDevMenu('dashboard.deviceMenu.driverUnassigned', 'Driver unassigned'), 'success', 2500);
        }
    } catch (e) {
        if (typeof showAlert === 'function') {
            showAlert(e.message || _tDevMenu('dashboard.deviceMenu.driverUnassignFailed', 'Failed to unassign driver'), 'error', 3000);
        }
    }
}
