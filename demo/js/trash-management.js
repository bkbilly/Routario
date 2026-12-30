/**
 * Super-Admin Trash Management (Vehicles, Geofences, Drivers)
 */
let _trashItems = [];
let _trashSortCol = 'deleted_at';
let _trashSortDir = -1;

function sortTrash(col) {
    ({ col: _trashSortCol, dir: _trashSortDir } = RoutarioTables.toggleNumericSort(_trashSortCol, _trashSortDir, col));
    RoutarioTables.updateSortHeaders('#section-trash', {
        col,
        dir: _trashSortDir === 1 ? 'asc' : 'desc',
    });
    filterTrashItems();
}

async function initTrashSection() {
    await loadTrashItems();
}

async function loadTrashItems() {
    const tbody = document.getElementById('trashTableBody');
    if (!tbody) return;

    try {
        const res = await apiFetch(`${API_BASE}/trash`);
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || `HTTP ${res.status}`);
        }
        _trashItems = await res.json();
        filterTrashItems();
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:2rem;color:var(--accent-danger);">Failed to load trash: ${escapeHtml(e.message)}</td></tr>`;
    }
}

function filterTrashItems() {
    const tbody = document.getElementById('trashTableBody');
    const countEl = document.getElementById('trashCount');
    const q = (document.getElementById('trashSearch')?.value || '').trim().toLowerCase();
    if (!tbody) return;

    const filtered = _trashItems.filter(item => {
        if (!q) return true;
        return (item.name || '').toLowerCase().includes(q)
            || (item.entity_type || '').toLowerCase().includes(q)
            || (item.deleted_by_name || '').toLowerCase().includes(q)
            || (item.snapshot?.imei || '').toLowerCase().includes(q)
            || (item.snapshot?.license_plate || '').toLowerCase().includes(q);
    });

    filtered.sort((a, b) => {
        let va, vb;
        if (_trashSortCol === 'days_remaining') {
            va = Number(a.days_remaining ?? 0);
            vb = Number(b.days_remaining ?? 0);
            return (va - vb) * _trashSortDir;
        }
        if (_trashSortCol === 'deleted_at') {
            va = a.deleted_at ? new Date(a.deleted_at.endsWith('Z') ? a.deleted_at : a.deleted_at + 'Z').getTime() : 0;
            vb = b.deleted_at ? new Date(b.deleted_at.endsWith('Z') ? b.deleted_at : b.deleted_at + 'Z').getTime() : 0;
            return (va - vb) * _trashSortDir;
        }
        if (_trashSortCol === 'deleted_by') {
            va = (a.deleted_by_name || '').toLowerCase();
            vb = (b.deleted_by_name || '').toLowerCase();
        } else if (_trashSortCol === 'entity_type') {
            va = (a.entity_type || '').toLowerCase();
            vb = (b.entity_type || '').toLowerCase();
        } else {
            va = (a.name || '').toLowerCase();
            vb = (b.name || '').toLowerCase();
        }
        return va < vb ? -1 * _trashSortDir : va > vb ? 1 * _trashSortDir : 0;
    });

    if (countEl) {
        countEl.textContent = `${filtered.length} item${filtered.length === 1 ? '' : 's'}`;
    }

    if (!filtered.length) {
        tbody.innerHTML = `
            <tr>
                <td colspan="6" style="text-align:center;padding:2.5rem;color:var(--text-muted);">
                    <i class="mdi mdi-trash-can-outline" style="font-size:28px;display:block;margin-bottom:0.4rem;opacity:0.6;"></i>
                    ${_trashItems.length ? 'No matching items in trash' : 'Trash is empty'}
                </td>
            </tr>
        `;
        return;
    }

    const typeMeta = {
        device:       { label: 'Vehicle',      icon: 'mdi-car',                color: '#60a5fa' },
        geofence:     { label: 'Geofence',     icon: 'mdi-map-marker-radius',  color: '#34d399' },
        driver:       { label: 'Driver',       icon: 'mdi-account',            color: '#fbbf24' },
        company:      { label: 'Company',      icon: 'mdi-domain',             color: '#a78bfa' },
        user:         { label: 'User',         icon: 'mdi-account-circle',     color: '#38bdf8' },
        sim_card:     { label: 'SIM Card',     icon: 'mdi-sim',                color: '#f472b6' },
        notification: { label: 'Notification', icon: 'mdi-bell-outline',       color: '#fb923c' },
        billing_plan: { label: 'Billing Plan', icon: 'mdi-credit-card-outline',color: '#4ade80' },
        alert:        { label: 'Alert',        icon: 'mdi-alert-outline',      color: '#f87171' },
        alert_rule:   { label: 'Alert Rule',   icon: 'mdi-bell-alert-outline', color: '#f87171' },
    };

    tbody.innerHTML = filtered.map(item => {
        const meta = typeMeta[item.entity_type] || { label: item.entity_type, icon: 'mdi-file-outline', color: 'var(--text-muted)' };
        const delDate = item.deleted_at ? new Date(item.deleted_at.endsWith('Z') ? item.deleted_at : item.deleted_at + 'Z') : null;
        const delText = delDate ? (typeof formatDateValue === 'function' ? `${formatDateValue(delDate)} ${formatTimeValue(delDate)}` : delDate.toLocaleString()) : '—';
        const daysRem = item.days_remaining ?? 0;
        const expText = daysRem <= 0 ? 'Soon' : `In ${daysRem} day${daysRem === 1 ? '' : 's'}`;
        const subInfo = item.snapshot?.imei ? ` <span style="color:var(--text-muted);font-size:0.78rem;">(${escapeHtml(item.snapshot.imei)})</span>` : '';

        return `
            <tr>
                <td>
                    <span style="display:inline-flex;align-items:center;gap:0.35rem;padding:0.15rem 0.55rem;border-radius:6px;font-size:0.75rem;font-weight:600;background:${meta.color}1a;color:${meta.color};border:1px solid ${meta.color}40;">
                        <i class="mdi ${meta.icon}"></i> ${escapeHtml(meta.label)}
                    </span>
                </td>
                <td style="font-weight:600;">${escapeHtml(item.name)}${subInfo}</td>
                <td>${escapeHtml(item.deleted_by_name || '—')}</td>
                <td style="font-size:0.84rem;color:var(--text-secondary);">${escapeHtml(delText)}</td>
                <td style="font-size:0.84rem;color:${daysRem <= 1 ? 'var(--accent-danger)' : 'var(--text-muted)'};">${escapeHtml(expText)}</td>
                <td style="text-align:right;white-space:nowrap;">
                    <button type="button" class="btn btn-secondary btn-small" onclick="restoreTrashItem(${item.id})" title="Restore">
                        <i class="mdi mdi-restore"></i> Restore
                    </button>
                    <button type="button" class="btn btn-danger btn-small" onclick="purgeTrashItem(${item.id}, '${escapeHtml(item.name)}')" title="Delete permanently" style="margin-left:0.25rem;">
                        <i class="mdi mdi-delete-forever-outline"></i>
                    </button>
                </td>
            </tr>
        `;
    }).join('');
}

async function _refreshAfterTrashRestore(entityType) {
    try {
        if (entityType === 'device' || entityType === 'alert_rule') {
            if (typeof loadDevices === 'function') await loadDevices();
        } else if (entityType === 'company') {
            if (typeof cmpLoadCompanies === 'function') await cmpLoadCompanies();
        } else if (entityType === 'user') {
            if (typeof _usrLoad === 'function') await _usrLoad();
        } else if (entityType === 'driver') {
            if (typeof _loadDrivers === 'function') await _loadDrivers();
        } else if (entityType === 'sim_card') {
            if (typeof _loadSimCards === 'function') await _loadSimCards();
        } else if (entityType === 'billing_plan') {
            if (typeof rtpLoadPlans === 'function') await rtpLoadPlans();
        } else if (entityType === 'notification') {
            if (typeof notificationsLoaded !== 'undefined') notificationsLoaded = false;
            if (typeof initNotificationsSection === 'function') await initNotificationsSection();
        } else if (entityType === 'alert') {
            if (typeof loadAlerts === 'function') await loadAlerts();
        }
    } catch (_) {
        // Non-fatal UI refresh error
    }
}

async function restoreTrashItem(trashId) {
    const item = _trashItems.find(i => i.id === trashId);
    const entityType = item?.entity_type;
    try {
        const res = await apiFetch(`${API_BASE}/trash/${trashId}/restore`, { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to restore item');
        showAlert('Item restored from Trash.', 'success');
        await loadTrashItems();
        await _refreshAfterTrashRestore(entityType);
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

async function purgeTrashItem(trashId, name) {
    if (!confirm(`Permanently delete "${name}"? This cannot be undone.`)) return;
    try {
        const res = await apiFetch(`${API_BASE}/trash/${trashId}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to delete item');
        showAlert('Item permanently deleted.', 'success');
        await loadTrashItems();
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

async function emptyTrash() {
    if (!confirm('Permanently delete ALL items in Trash? This cannot be undone.')) return;
    try {
        const res = await apiFetch(`${API_BASE}/trash`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.detail || 'Failed to empty trash');
        showAlert(`Emptied trash (${data.purged_count || 0} item(s)).`, 'success');
        await loadTrashItems();
    } catch (e) {
        showAlert(e.message, 'error');
    }
}
