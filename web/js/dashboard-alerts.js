/**
 * dashboard-alerts.js
 * Map-specific alert highlight marker, jump-to-alert playback, and sidebar badges.
 * Drawer UI, tabs, filtering, and CRUD are handled by RoutarioAlertsDrawer in ui-utils.js.
 */

let alertHighlightMarker = null;

function _clearAlertHighlight() {
    if (alertHighlightMarker) {
        map.removeLayer(alertHighlightMarker);
        alertHighlightMarker = null;
    }
}

function _placeAlertHighlight(lat, lng, alertObj, iconHtml, title) {
    _clearAlertHighlight();

    alertHighlightMarker = L.marker([lat, lng], {
        icon: L.divIcon({
            html: `<div style="
                width:36px; height:36px;
                display:flex; align-items:center; justify-content:center;
                font-size:1.4rem;
                filter:drop-shadow(0 2px 6px rgba(0,0,0,0.7));
                animation:alertBounce 0.6s ease-out;">${iconHtml}</div>`,
            className: 'custom-marker',
            iconSize:  [36, 36],
            iconAnchor:[18, 18],
        }),
        zIndexOffset: 1000,
    }).addTo(map);

    const _esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const _tr = (k, p, d) => (typeof window.t === 'function' ? window.t(k, p, d) : (typeof p === 'string' ? p : d));

    const device = devices.find(d => d.id === alertObj.device_id);
    const meta   = alertObj.alert_metadata || {};
    const ts     = alertObj.created_at.endsWith('Z') ? alertObj.created_at : alertObj.created_at + 'Z';
    const dt     = new Date(ts);
    const datePart = typeof formatDateValue === 'function' ? formatDateValue(dt) : dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    const timePart = typeof formatTimeValue === 'function' ? formatTimeValue(dt, { withSeconds: true }) : dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

    const sev = String(alertObj.severity || '').toLowerCase();
    const sevColors = {
        critical: '#f87171',
        high:     '#f87171',
        warning:  '#fbbf24',
        info:     '#60a5fa',
    };
    const sevColor = sevColors[sev] || '#60a5fa';
    const sevBadge = sev
        ? `<span class="vp-ign-pill" style="color:${sevColor};border-color:${sevColor}40;background:${sevColor}18;text-transform:uppercase;flex-shrink:0;">${_esc(sev)}</span>`
        : '';

    const msgText = typeof getAlertDisplayMessage === 'function' ? getAlertDisplayMessage(alertObj) : alertObj.message;
    const msgBlock = msgText
        ? `<div style="margin:0.55rem 0.75rem 0;padding:0.48rem 0.65rem;border-radius:8px;background:rgba(255,255,255,0.04);border:1px solid var(--border-color);font-size:0.79rem;line-height:1.4;color:var(--text-primary);word-break:break-word;">${_esc(msgText)}</div>`
        : '';

    const makeTile = (iconCls, label, valHtml, isMono = false) => `
        <div class="vp-stat-tile" style="padding:0.38rem 0.55rem;">
            <i class="mdi ${iconCls} vp-tile-icon"></i>
            <div class="vp-tile-body" style="min-width:0;flex:1;">
                <span class="vp-tile-label">${_esc(label)}</span>
                <span class="vp-tile-val${isMono ? ' vp-mono' : ''}" style="white-space:normal;word-break:break-word;font-size:0.78rem;">${valHtml}</span>
            </div>
        </div>`;

    const tiles = [];
    if (device) {
        const emoji = (VEHICLE_ICONS[device.vehicle_type] || VEHICLE_ICONS['other']).emoji;
        tiles.push(makeTile('mdi-car', _tr('common.device', null, 'Device'), `${emoji} ${_esc(device.name)}`));
    }
    tiles.push(makeTile(
        'mdi-clock-outline',
        _tr('common.time', null, 'Time'),
        `<span style="display:block;">${_esc(datePart)}</span><span style="display:block;color:var(--text-muted);font-size:0.74rem;font-family:var(--font-mono, 'JetBrains Mono', monospace);">${_esc(timePart)}</span>`
    ));
    if (meta?.rule_condition) {
        tiles.push(makeTile('mdi-tune', _tr('common.condition', null, 'Condition'), _esc(meta.rule_condition), true));
    }
    if (alertObj.address) {
        tiles.push(makeTile('mdi-map-marker-outline', _tr('common.address', null, 'Address'), _esc(alertObj.address)));
    }
    if (alertObj.latitude != null && alertObj.longitude != null) {
        tiles.push(makeTile('mdi-crosshairs-gps', _tr('common.coordinates', null, 'Location'), `${Number(alertObj.latitude).toFixed(5)}, ${Number(alertObj.longitude).toFixed(5)}`, true));
    }

    alertHighlightMarker.bindPopup(`
        <div class="vp-popup">
            <div class="vp-header">
                <span class="vp-icon">${iconHtml}</span>
                <div class="vp-title-wrap">
                    <span class="vp-name" style="white-space:normal;word-break:break-word;line-height:1.25;">${_esc(title)}</span>
                </div>
                ${sevBadge}
            </div>
            ${msgBlock}
            ${tiles.length ? `<div style="display:flex;flex-direction:column;gap:0.35rem;padding:0.55rem 0.75rem 0.7rem;">${tiles.join('')}</div>` : ''}
        </div>`,
        { closeButton: true, maxWidth: 265 }
    ).openPopup();
}

async function jumpToAlert(alert) {
    if (!alert || alert.latitude == null || alert.longitude == null || isNaN(Number(alert.latitude)) || isNaN(Number(alert.longitude))) {
        return;
    }
    if (typeof closeAlertsModal === 'function') closeAlertsModal();

    const icon  = typeof getAlertIconHtml === 'function' ? getAlertIconHtml(alert) : '<i class="mdi mdi-bell"></i>';
    const title = typeof getAlertDisplayTitle === 'function' ? getAlertDisplayTitle(alert) : (alert.alert_type ? alert.alert_type.replace(/_/g, ' ').toUpperCase() : 'Alert');

    const lat = Number(alert.latitude);
    const lng = Number(alert.longitude);

    const alertTime = new Date(alert.created_at.endsWith('Z') ? alert.created_at : alert.created_at + 'Z');
    const startTime = new Date(alertTime.getTime() - 30 * 60 * 1000);
    const endTime   = new Date(alertTime.getTime() + 30 * 60 * 1000);

    if (alert.device_id) {
        await loadHistory(alert.device_id, startTime, endTime);

        const dashboard = document.querySelector('.dashboard');
        if (dashboard && dashboard.classList.contains('sidebar-hidden')) {
            dashboard.classList.remove('sidebar-hidden');
            setTimeout(() => map.invalidateSize(), 300);
        }

        if (historyData.length) {
            const alertMs = alertTime.getTime();
            let bestCoordIdx = -1;
            let bestCoordDist = Infinity;
            let bestCoordTimeDiff = Infinity;
            let bestTimeIdx = 0;
            let bestTimeDiff = Infinity;

            historyData.forEach((f, idx) => {
                const props = f.properties || {};
                const t = props.time;
                const timeDiff = t ? Math.abs(new Date(t.endsWith('Z') ? t : t + 'Z').getTime() - alertMs) : Infinity;
                if (timeDiff < bestTimeDiff) {
                    bestTimeDiff = timeDiff;
                    bestTimeIdx = idx;
                }
                if (props.coords_missing || !f.geometry?.coordinates) return;
                const fLng = Number(f.geometry.coordinates[0]);
                const fLat = Number(f.geometry.coordinates[1]);
                const distSq = (fLat - lat) * (fLat - lat) + (fLng - lng) * (fLng - lng);
                // Pick the spatially closest point; only break ties by closest timestamp when coordinates are virtually identical
                if (
                    bestCoordIdx < 0
                    || distSq < bestCoordDist - 1e-10
                    || (Math.abs(distSq - bestCoordDist) <= 1e-10 && timeDiff < bestCoordTimeDiff)
                ) {
                    bestCoordDist = distSq;
                    bestCoordTimeDiff = timeDiff;
                    bestCoordIdx = idx;
                }
            });

            const closestIdx = bestCoordIdx >= 0 ? bestCoordIdx : bestTimeIdx;
            if (typeof seekHistory === 'function') {
                seekHistory(closestIdx);
            } else {
                historyIndex = closestIdx;
                stopPlayback();
                updatePlaybackUI();
            }
        }
    }

    map.setView(applyLatLngOffset([lat, lng], 16), 16);
    _placeAlertHighlight(lat, lng, alert, icon, title);
}

async function handlePendingAlertFromUrl() {
    const params = new URLSearchParams(window.location.search);
    const alertId = params.get('alert');
    if (!alertId) return;

    params.delete('alert');
    const newUrl = window.location.pathname + (params.toString() ? `?${params.toString()}` : '') + window.location.hash;
    window.history.replaceState({}, '', newUrl);

    let target = Array.isArray(window.loadedAlerts) ? window.loadedAlerts.find(a => String(a.id) === String(alertId)) : null;
    if (!target) {
        try {
            const res = await apiFetch(`${API_BASE}/alerts?read_only=true&limit=50`);
            if (res.ok) {
                const hist = await res.json();
                target = Array.isArray(hist) ? hist.find(a => String(a.id) === String(alertId)) : null;
            }
        } catch (_) {}
    }
    if (target) jumpToAlert(target);
}
window.handlePendingAlertFromUrl = handlePendingAlertFromUrl;

function applyDeviceAlertHighlights(alertsList = window.loadedAlerts || []) {
    const alertCountByDevice = {};
    if (Array.isArray(alertsList)) {
        alertsList.forEach(a => {
            if (a.device_id != null) {
                alertCountByDevice[a.device_id] = (alertCountByDevice[a.device_id] || 0) + 1;
            }
        });
    }

    const _tr = (k, p, d) => (typeof window.t === 'function' ? window.t(k, p, d) : (typeof p === 'string' ? p : d));
    document.querySelectorAll('.device-card').forEach(card => {
        const deviceId = parseInt(card.id.replace('device-card-', ''), 10);
        const count    = alertCountByDevice[deviceId] || 0;

        const infoEl   = card.querySelector('.device-info');
        const existing = card.querySelector('.device-alert-row');
        if (count > 0 && infoEl) {
            const row = existing || document.createElement('div');
            row.className = 'device-info-row device-alert-row';
            const countText = count > 99 ? '99+' : String(count);
            row.innerHTML = `<span class="info-label" data-i18n="alerts.title">${_tr('alerts.title', null, 'Alerts')}</span>
                <span class="info-value device-alert-count">${_tr('alerts.unreadCount', { count: countText }, `${countText} unread`)}</span>`;
            if (!existing) infoEl.appendChild(row);
        } else if (existing) {
            existing.remove();
        }
    });
}

document.addEventListener('DOMContentLoaded', () => {
    if (window.RoutarioAlertsDrawer) {
        window.RoutarioAlertsDrawer.mount({
            buttonId: 'alertsBtn',
            iconId: 'alertsBtnIcon',
            badgeId: 'alertCount',
            getDevices: () => (typeof devices !== 'undefined' ? devices : []),
            onAlertClick: (alert) => jumpToAlert(alert),
            onAlertsChanged: (list) => {
                applyDeviceAlertHighlights(list);
                if (typeof devices !== 'undefined' && typeof updateSidebarCard === 'function') {
                    devices.forEach(d => updateSidebarCard(d.id));
                }
            },
        });
    }
});
