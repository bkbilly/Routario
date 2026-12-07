'use strict';

const _drvIsAdmin = localStorage.getItem('is_admin') === 'true';

let _drivers       = [];
let _devices       = [];
let _companies     = [];
let _editingDriver = null;
let _drvSortCol    = 'name';
let _drvSortDir    = 1;

let _drvSectionInitialized = false;

async function initDriversSection() {
    if (_drvSectionInitialized) {
        if (hasPermission('manage_drivers')) _loadDrivers();
        return;
    }
    _drvSectionInitialized = true;
    if (!hasPermission('manage_drivers')) return;
    await _loadDevices();
    if (_drvIsAdmin) {
        await _loadCompanies();
        const hdr = document.getElementById('driverCompanyHeader');
        if (hdr) hdr.style.display = '';
    }
    await _loadDrivers();
}

window.addEventListener('routario:users-updated', () => {
    if (_drvSectionInitialized && hasPermission('manage_drivers')) {
        _loadDrivers();
    }
});

async function _loadCompanies() {
    try {
        const res = await apiFetch(`${API_BASE}/companies`);
        if (res.ok) _companies = await res.json();
    } catch (e) { console.error(e); }
}

async function _loadDrivers() {
    try {
        const res = await apiFetch(`${API_BASE}/drivers`);
        if (res.ok) _drivers = await res.json();
    } catch (e) { console.error(e); }
    _render();
}

async function _loadDevices() {
    try {
        const res = await apiFetch(`${API_BASE}/devices`);
        if (res.ok) _devices = await res.json();
    } catch (e) { console.error(e); }
}

function _currentDriverIdForDevice(deviceId) {
    const d = _devices.find(d => d.id === deviceId);
    return d?.state?.current_driver_id ?? null;
}

function _assignedDevice(driverId) {
    return _devices.find(d => d.state?.current_driver_id === driverId) ?? null;
}

function _render() {
    const query = (document.getElementById('driverSearch')?.value ?? '').toLowerCase();
    const list = [..._drivers.filter(d =>
        d.name.toLowerCase().includes(query)
    )].sort((a, b) => {
        let av, bv;
        switch (_drvSortCol) {
            case 'company': av = _companies.find(c => c.id === d.company_id)?.name || ''; bv = _companies.find(c => c.id === b.company_id)?.name || ''; break;
            case 'vehicle': av = (_assignedDevice(a.id)?.name || ''); bv = (_assignedDevice(b.id)?.name || ''); break;
            default:        av = a.name || ''; bv = b.name || '';
        }
        return av.toLowerCase() < bv.toLowerCase() ? -_drvSortDir : av.toLowerCase() > bv.toLowerCase() ? _drvSortDir : 0;
    });

    document.getElementById('driverCount').textContent = `${list.length} driver${list.length !== 1 ? 's' : ''}`;

    const tbody = document.getElementById('driversTableBody');
    if (list.length === 0) {
        tbody.innerHTML = RoutarioTables.stateRow('<div style="font-size:2.5rem;margin-bottom:0.75rem;">&#128100;</div>No drivers found', _drvIsAdmin ? 5 : 4, { padding: '3rem' });
        return;
    }

    tbody.innerHTML = list.map(d => {
        const assigned = _assignedDevice(d.id);
        const comp = _drvIsAdmin ? _companies.find(c => c.id === d.company_id) : null;
        const isUser = !!d.user_id;
        const nameBadge = isUser
            ? `<span style="font-size:0.68rem;font-weight:600;padding:0.1rem 0.4rem;border-radius:4px;background:rgba(99,102,241,0.15);color:#818cf8;margin-left:0.4rem;">USER</span>`
            : '';
        const avatarSrc = d.avatar_url || '/icons/default-driver.svg';
        return `
        <tr class="device-row" ondblclick="openDriverModal(${d.id})" style="cursor:pointer;">
            <td style="width:48px;text-align:center;vertical-align:middle;padding:0.4rem 0.5rem 0.4rem 0.85rem;">
                <img src="${avatarSrc}" alt="${_esc(d.name)}" class="user-list-avatar" onerror="this.onerror=null;this.src='/icons/default-driver.svg';">
            </td>
            <td><span class="device-row-name">${_esc(d.name)}</span>${nameBadge}</td>
            ${_drvIsAdmin ? `<td>${RoutarioUI.companyChip(comp?.name)}</td>` : '<td style="display:none;"></td>'}
            <td>${RoutarioUI.deviceChip(assigned)}</td>
            <td style="text-align:right;white-space:nowrap;">
                <button class="btn btn-secondary tbl-btn" onclick="openDriverAssignModal(${d.id})" title="Assign vehicle"><i class="mdi mdi-car"></i> <span class="drv-btn-label">Assign</span></button>
                <button class="btn btn-secondary tbl-btn" onclick="openDriverModal(${d.id})" title="Edit driver"><i class="mdi mdi-pencil"></i> <span class="drv-btn-label">Edit</span></button>
            </td>
        </tr>`;
    }).join('');
}

function filterDrivers() { _render(); }

function sortDrivers(col) {
    ({ col: _drvSortCol, dir: _drvSortDir } = RoutarioTables.toggleNumericSort(_drvSortCol, _drvSortDir, col));
    RoutarioTables.updateSortHeaders('#section-drivers, body > .container', {
        col,
        dir: _drvSortDir === 1 ? 'asc' : 'desc',
    });
    _render();
}

// ── Auto-Assignment Mode & Clear Descriptions ────────────────────
const DRIVER_MODE_DESCRIPTIONS = {
    '': 'Auto-assignment is disabled. Drivers must be assigned to vehicles manually.',
    'one_time': 'Assigns the driver immediately when the rule matches. The assignment stays active until cleared by the condition below.',
    'continuous': 'The driver remains assigned only while the rule condition is actively met (e.g., Bluetooth beacon in range). Automatically unassigns if the rule stops matching.'
};

const DRIVER_CLEAR_DESCRIPTIONS = {
    'never': 'The assignment is never automatically cleared. It remains active until manually changed or overwritten.',
    'ignition_off': 'Automatically clears the driver assignment as soon as the vehicle ignition is turned off.',
    'trip_end': 'Automatically clears the driver assignment when the vehicle completes and finalizes its trip.',
    'rule_stops': 'Automatically clears the driver assignment when the continuous rule condition ceases to match (after the grace period).'
};

const DRIVER_GRACE_DESCRIPTION = 'Time in seconds to wait before unassigning the driver after the rule stops matching. Prevents unassignment during temporary sensor or signal gaps.';

function _updateDriverModeDescription() {
    const mode = document.getElementById('driverAssignMode')?.value ?? '';
    const descEl = document.getElementById('driverModeHelp');
    if (descEl) {
        descEl.textContent = DRIVER_MODE_DESCRIPTIONS[mode] || '';
    }
}

function _updateDriverClearDescription() {
    const clear = document.getElementById('driverAssignClear')?.value ?? '';
    const descEl = document.getElementById('driverClearHelp');
    if (descEl) {
        descEl.textContent = DRIVER_CLEAR_DESCRIPTIONS[clear] || '';
    }
}

function _updateDriverGraceDescription() {
    const descEl = document.getElementById('driverGraceHelp');
    if (descEl) {
        descEl.textContent = DRIVER_GRACE_DESCRIPTION;
    }
}

// ── Company Change Handler (Auto-filter vehicles) ────────────────
function onDriverCompanyChange() {
    const sel = document.getElementById('driverCompanySelect');
    const compId = sel?.value ? parseInt(sel.value, 10) : null;
    const checkedIds = [...document.querySelectorAll('#driverVehiclesList .drv-vehicle-cb:checked')]
        .map(cb => parseInt(cb.value, 10));
    _buildVehicleList(checkedIds, compId);
}

// ── Vehicle List Builder ──────────────────────────────────────────
function _buildVehicleList(selectedVehicleIds, companyIdOverride = undefined) {
    const list = document.getElementById('driverVehiclesList');
    if (!list) return;
    list.innerHTML = '';

    let targetCompanyId = undefined;
    if (companyIdOverride !== undefined) {
        targetCompanyId = companyIdOverride;
    } else if (_drvIsAdmin) {
        const compVal = document.getElementById('driverCompanySelect')?.value;
        if (compVal) {
            targetCompanyId = parseInt(compVal, 10);
        } else if (_editingDriver && _editingDriver.company_id !== undefined) {
            targetCompanyId = _editingDriver.company_id;
        } else {
            targetCompanyId = null;
        }
    }

    let visibleDevices = _devices;
    if (_drvIsAdmin) {
        if (targetCompanyId) {
            visibleDevices = _devices.filter(d => d.company_id === targetCompanyId);
        } else if (targetCompanyId === null && document.getElementById('driverCompanySelect')?.value === "") {
            visibleDevices = _devices.filter(d => !d.company_id);
        }
    }

    if (visibleDevices.length === 0) {
        const emptyDiv = document.createElement('div');
        emptyDiv.style.cssText = 'color:var(--text-muted);font-size:0.8rem;padding:0.4rem 0;font-style:italic;';
        emptyDiv.textContent = 'No vehicles available for this company';
        list.appendChild(emptyDiv);
        return;
    }

    const allCb = document.getElementById('driverVehiclesAll');
    const isAllChecked = allCb ? allCb.checked : false;

    visibleDevices.forEach(d => {
        const emoji = (VEHICLE_ICONS[d.vehicle_type] || VEHICLE_ICONS['other']).emoji;
        const label = document.createElement('label');
        label.style.cssText = 'display:flex;align-items:center;gap:0.5rem;font-size:0.85rem;cursor:pointer;padding:0.2rem 0;';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = d.id;
        cb.dataset.vehicleId = d.id;
        cb.style.cursor = 'pointer';
        cb.className = 'drv-vehicle-cb';
        if (isAllChecked) {
            cb.disabled = true;
        } else if (selectedVehicleIds && selectedVehicleIds.includes(d.id)) {
            cb.checked = true;
        }
        const span = document.createElement('span');
        span.style.color = 'var(--text-secondary)';
        span.textContent = `${emoji} ${d.name}` + (d.license_plate ? ` (${d.license_plate})` : '');
        label.appendChild(cb);
        label.appendChild(span);
        list.appendChild(label);
    });
}

function _updateAssignmentVisibility(mode) {
    const isContinuous = mode === 'continuous';
    const clearGrp = document.getElementById('driverClearGroup');
    if (clearGrp) clearGrp.style.display = isContinuous ? 'none' : '';

    const graceGrp = document.getElementById('driverGraceGroup');
    if (graceGrp) graceGrp.style.display = isContinuous ? '' : 'none';
}

function _updateGraceVisibility() {
    const mode = document.getElementById('driverAssignMode')?.value;
    _updateAssignmentVisibility(mode);
}

function _updateClearOptions(mode) {
    const sel = document.getElementById('driverAssignClear');
    if (!sel) return;
    const current = sel.value;
    if (mode === 'continuous') {
        sel.innerHTML = '<option value="rule_stops">When rule stops matching</option>';
        sel.value = 'rule_stops';
        sel.disabled = true;
        _updateAssignmentVisibility(mode);
        _updateDriverClearDescription();
        _updateDriverGraceDescription();
        return;
    }

    sel.disabled = false;
    sel.innerHTML = `
        <option value="never">Never</option>
        <option value="ignition_off">On ignition off</option>
        <option value="trip_end">On trip end</option>
    `;
    // Restore previous selection if still valid
    if ([...sel.options].some(o => o.value === current)) {
        sel.value = current;
    } else {
        sel.value = 'never';
    }
    _updateAssignmentVisibility(mode);
    _updateDriverClearDescription();
    _updateDriverGraceDescription();
}

function onDriverModeChange() {
    const mode = document.getElementById('driverAssignMode')?.value;
    if (mode === 'continuous') {
        const graceInput = document.getElementById('driverAssignGrace');
        if (graceInput && (!graceInput.value || graceInput.value === '0')) {
            graceInput.value = '60';
        }
    }
    _updateClearOptions(mode);
    _updateDriverModeDescription();
}

function onDriverClearChange() {
    _updateGraceVisibility();
    _updateDriverClearDescription();
}

function onDriverVehiclesAllChange() {
    const allCb = document.getElementById('driverVehiclesAll');
    const cbs   = document.querySelectorAll('#driverVehiclesList .drv-vehicle-cb');
    cbs.forEach(cb => {
        cb.disabled = allCb.checked;
        if (allCb.checked) cb.checked = false;
    });
}

function _adjustDriverRuleHeight() {
    const el = document.getElementById('driverAssignRule');
    if (!el) return;
    el.style.height = 'auto';
    if (el.scrollHeight > 0) {
        el.style.height = Math.max(el.scrollHeight, 54) + 'px';
    }
}

// ── Driver Modal ──────────────────────────────────────────────────
function openDriverModal(driverId = null) {
    _editingDriver = driverId ? _drivers.find(d => d.id === driverId) : null;
    const isNew    = !_editingDriver;
    const isUser   = !!_editingDriver?.user_id;

    document.getElementById('driverModalTitle').textContent = isNew ? 'Add Driver' : 'Edit Driver';
    document.getElementById('driverName').value  = _editingDriver?.name  || '';
    document.getElementById('driverNotes').value = _editingDriver?.notes || '';

    const modalAvatar = document.getElementById('driverModalAvatar');
    const modalAvatarLarge = document.getElementById('driverModalAvatarLarge');
    const avatarGroup = document.getElementById('driverAvatarGroup');
    const avatarControls = document.getElementById('driverAvatarControls');
    const avatarLinkedHint = document.getElementById('driverAvatarLinkedHint');
    const avatarResetBtn = document.getElementById('driverAvatarResetBtn');
    const avatarHint = document.getElementById('driverAvatarHint');

    const currentAvatar = _editingDriver?.avatar_url || '/icons/default-driver.svg';
    if (modalAvatar) modalAvatar.src = currentAvatar;

    if (avatarGroup) {
        if (isNew) {
            avatarGroup.style.display = 'none';
        } else {
            avatarGroup.style.display = 'block';
            if (modalAvatarLarge) modalAvatarLarge.src = currentAvatar;

            if (isUser) {
                if (avatarControls) avatarControls.style.display = 'none';
                if (avatarLinkedHint) avatarLinkedHint.style.display = 'block';
                if (avatarHint) avatarHint.textContent = 'Linked user avatar';
            } else {
                if (avatarControls) avatarControls.style.display = 'flex';
                if (avatarLinkedHint) avatarLinkedHint.style.display = 'none';
                const isCustom = Boolean(_editingDriver.icon_filename) || (Boolean(_editingDriver.avatar_url) && _editingDriver.avatar_url.includes('/uploads/avatars/drivers/'));
                if (avatarResetBtn) avatarResetBtn.style.display = isCustom ? 'inline-flex' : 'none';
                if (avatarHint) avatarHint.textContent = isCustom ? 'Custom driver icon' : 'Default driver icon';
            }
        }
    }

    // User-linked drivers: name is read-only, no delete
    document.getElementById('driverName').disabled = isUser;
    document.getElementById('deleteDriverBtn').style.display = (isNew || isUser) ? 'none' : 'inline-flex';

    const userNote = document.getElementById('driverUserNote');
    if (userNote) userNote.style.display = isUser ? '' : 'none';

    let initialCompanyId = _editingDriver?.company_id ?? null;
    const companyGroup = document.getElementById('driverCompanyGroup');
    if (_drvIsAdmin && companyGroup) {
        companyGroup.style.display = isUser ? 'none' : '';
        if (!isUser) {
            const sel = document.getElementById('driverCompanySelect');
            sel.innerHTML = '<option value="">— No company —</option>';
            _companies.forEach(c => {
                const opt = document.createElement('option');
                opt.value = c.id;
                opt.textContent = c.name;
                if (c.id === _editingDriver?.company_id) opt.selected = true;
                sel.appendChild(opt);
            });
            initialCompanyId = sel.value ? parseInt(sel.value, 10) : null;
        }
    }

    // ── Auto-assignment fields ────────────────────────────────────
    const rule  = _editingDriver?.assignment_rule  || '';
    const mode  = _editingDriver?.assignment_mode  || '';
    const clear = mode === 'continuous' ? 'rule_stops' : (_editingDriver?.assignment_clear || 'never');
    const grace = _editingDriver?.assignment_grace_period ?? (mode === 'continuous' ? 60 : '');
    const vehicles = _editingDriver?.assignment_vehicles || null; // null = all

    const ruleEl = document.getElementById('driverAssignRule');
    if (ruleEl) {
        ruleEl.value = rule;
        ruleEl.style.height = 'auto';
    }
    document.getElementById('driverAssignMode').value  = mode;
    document.getElementById('driverAssignGrace').value = grace;

    // Build vehicle list filtered by the driver's company
    _buildVehicleList(vehicles, initialCompanyId);

    // Set "All" checkbox: checked when vehicles is null/empty
    const allCb = document.getElementById('driverVehiclesAll');
    const hasSpecific = vehicles && vehicles.length > 0;
    allCb.checked = !hasSpecific;
    // Disable individual checkboxes if "All" is checked
    document.querySelectorAll('#driverVehiclesList .drv-vehicle-cb').forEach(cb => {
        cb.disabled = allCb.checked;
    });

    // Populate clear options for the current mode then set value
    _updateClearOptions(mode);
    document.getElementById('driverAssignClear').value = clear;
    _updateGraceVisibility();

    // Set descriptions for Mode and Clear When
    _updateDriverModeDescription();
    _updateDriverClearDescription();
    _updateDriverGraceDescription();

    document.getElementById('driverModal').classList.add('active');

    // Recalculate height after modal is active and laid out in the DOM
    _adjustDriverRuleHeight();
    requestAnimationFrame(_adjustDriverRuleHeight);
    setTimeout(_adjustDriverRuleHeight, 50);
}

function drvClickAvatarUpload() {
    const fileInput = document.getElementById('driverAvatarFileInput');
    if (fileInput) fileInput.click();
}

async function drvHandleAvatarUpload(input) {
    if (!input.files || !input.files[0] || !_editingDriver) return;
    const file = input.files[0];
    const formData = new FormData();
    formData.append('file', file);
    try {
        const res = await apiFetch(`${API_BASE}/drivers/${_editingDriver.id}/avatar`, {
            method: 'POST',
            body: formData,
        });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || 'Failed to upload driver icon');
        }
        const data = await res.json();
        showAlert('Driver icon updated successfully', 'success');
        _editingDriver.avatar_url = data.avatar_url;
        _editingDriver.icon_filename = data.icon_filename;

        const displayUrl = `${data.avatar_url}?v=${Date.now()}`;
        const modalAvatar = document.getElementById('driverModalAvatar');
        if (modalAvatar) modalAvatar.src = displayUrl;
        const modalAvatarLarge = document.getElementById('driverModalAvatarLarge');
        if (modalAvatarLarge) modalAvatarLarge.src = displayUrl;
        const avatarResetBtn = document.getElementById('driverAvatarResetBtn');
        if (avatarResetBtn) avatarResetBtn.style.display = 'inline-flex';
        const avatarHint = document.getElementById('driverAvatarHint');
        if (avatarHint) avatarHint.textContent = 'Custom driver icon';

        _render();
    } catch (err) {
        showAlert(err.message || 'Failed to upload driver icon', 'error');
    } finally {
        input.value = '';
    }
}

async function drvResetAvatar() {
    if (!_editingDriver) return;
    try {
        const res = await apiFetch(`${API_BASE}/drivers/${_editingDriver.id}/avatar`, {
            method: 'DELETE',
        });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || 'Failed to reset driver icon');
        }
        const data = await res.json();
        showAlert('Driver icon reset to default', 'success');
        _editingDriver.avatar_url = data.avatar_url;
        _editingDriver.icon_filename = null;

        const modalAvatar = document.getElementById('driverModalAvatar');
        if (modalAvatar) modalAvatar.src = data.avatar_url;
        const modalAvatarLarge = document.getElementById('driverModalAvatarLarge');
        if (modalAvatarLarge) modalAvatarLarge.src = data.avatar_url;
        const avatarResetBtn = document.getElementById('driverAvatarResetBtn');
        if (avatarResetBtn) avatarResetBtn.style.display = 'none';
        const avatarHint = document.getElementById('driverAvatarHint');
        if (avatarHint) avatarHint.textContent = 'Default driver icon';

        _render();
    } catch (err) {
        showAlert(err.message || 'Failed to reset driver icon', 'error');
    }
}

function closeDriverModal() {
    document.getElementById('driverModal').classList.remove('active');
    document.getElementById('driverName').disabled = false;
    const ruleEl = document.getElementById('driverAssignRule');
    if (ruleEl) {
        ruleEl.value = '';
        ruleEl.style.height = 'auto';
    }
    const graceEl = document.getElementById('driverAssignGrace');
    if (graceEl) {
        graceEl.value = '';
    }
    _editingDriver = null;
}

async function saveDriver() {
    const name = document.getElementById('driverName').value.trim();
    if (!name) { document.getElementById('driverName').focus(); return; }
    const isEdit = !!_editingDriver;

    // Collect assignment vehicles
    const allCb   = document.getElementById('driverVehiclesAll');
    let assignVehicles = null;
    if (!allCb.checked) {
        const checked = [...document.querySelectorAll('#driverVehiclesList .drv-vehicle-cb:checked')];
        assignVehicles = checked.length > 0 ? checked.map(cb => parseInt(cb.value)) : null;
    }

    const assignMode  = document.getElementById('driverAssignMode').value || null;
    const assignClear = assignMode === 'continuous' ? 'rule_stops' : (document.getElementById('driverAssignClear').value || null);
    const assignRule  = document.getElementById('driverAssignRule').value.trim() || null;
    const graceRaw    = document.getElementById('driverAssignGrace').value;
    let assignGrace   = graceRaw !== '' ? parseInt(graceRaw, 10) : null;
    if (assignMode === 'continuous' && (assignGrace === null || isNaN(assignGrace))) {
        assignGrace = 60;
    } else if (assignMode !== 'continuous') {
        assignGrace = null;
    }

    const payload = {
        name,
        notes:                   document.getElementById('driverNotes').value.trim() || null,
        assignment_rule:         assignRule,
        assignment_vehicles:     assignVehicles,
        assignment_mode:         assignMode,
        assignment_grace_period: assignGrace,
        assignment_clear:        assignClear,
    };
    if (_drvIsAdmin) {
        const cid = parseInt(document.getElementById('driverCompanySelect')?.value);
        payload.company_id = cid || null;
    }

    try {
        let res;
        if (_editingDriver) {
            res = await apiFetch(`${API_BASE}/drivers/${_editingDriver.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
        } else {
            res = await apiFetch(`${API_BASE}/drivers`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
        }
        if (!res.ok) throw new Error((await res.json()).detail || 'Save failed');

        closeDriverModal();
        await _loadDrivers();
        showAlert(isEdit ? 'Driver updated' : 'Driver added', 'success');
    } catch (e) { showAlert(e.message || 'Save failed', 'error'); }
}

async function deleteDriver() {
    if (!_editingDriver) return;
    if (!confirm(`Delete driver "${_editingDriver.name}"?`)) return;
    try {
        const res = await apiFetch(`${API_BASE}/drivers/${_editingDriver.id}`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Delete failed');
        closeDriverModal();
        await _loadDrivers();
    } catch (e) { showAlert(e.message || 'Delete failed', 'error'); }
}

// ── Separate Vehicle Assignment Modal ────────────────────────────
let _assigningDriverId = null;

function openDriverAssignModal(driverId) {
    const driver = _drivers.find(d => d.id === driverId);
    if (!driver) return;
    _assigningDriverId = driverId;

    const avatarEl = document.getElementById('assignModalDriverAvatar');
    if (avatarEl) avatarEl.src = driver.avatar_url || '/icons/default-driver.svg';

    const nameEl = document.getElementById('assignModalDriverName');
    if (nameEl) nameEl.textContent = driver.name;

    const compEl = document.getElementById('assignModalCompanyName');
    if (compEl) {
        if (_drvIsAdmin) {
            const comp = _companies.find(c => c.id === driver.company_id);
            compEl.textContent = comp ? `Company: ${comp.name}` : 'No company';
            compEl.style.display = '';
        } else {
            compEl.style.display = 'none';
        }
    }

    // Filter vehicles by the driver's company
    const vehicleSel = document.getElementById('driverAssignVehicleSelect');
    if (vehicleSel) {
        vehicleSel.innerHTML = '<option value="">— Unassigned —</option>';

        let visibleDevices = _devices;
        if (_drvIsAdmin && driver.company_id) {
            visibleDevices = _devices.filter(d => d.company_id === driver.company_id);
        } else if (_drvIsAdmin && !driver.company_id) {
            visibleDevices = _devices.filter(d => !d.company_id);
        }

        const currentlyAssigned = _assignedDevice(driverId);

        visibleDevices.forEach(d => {
            const opt = document.createElement('option');
            opt.value = d.id;
            const emoji = (VEHICLE_ICONS[d.vehicle_type] || VEHICLE_ICONS['other']).emoji;
            const otherDriverId = d.state?.current_driver_id;
            let extra = '';
            if (otherDriverId && otherDriverId !== driverId) {
                const otherDriver = _drivers.find(dr => dr.id === otherDriverId);
                extra = otherDriver ? ` (Currently with ${otherDriver.name})` : ' (Assigned)';
            }
            opt.textContent = `${emoji} ${d.name}` + (d.license_plate ? ` (${d.license_plate})` : '') + extra;
            if (currentlyAssigned?.id === d.id) opt.selected = true;
            vehicleSel.appendChild(opt);
        });
    }

    document.getElementById('driverAssignModal')?.classList.add('active');
}

function closeDriverAssignModal() {
    document.getElementById('driverAssignModal')?.classList.remove('active');
    _assigningDriverId = null;
}

async function saveDriverAssignment() {
    if (!_assigningDriverId) return;
    const driverId = _assigningDriverId;
    const driver = _drivers.find(d => d.id === driverId);
    const newDeviceId = parseInt(document.getElementById('driverAssignVehicleSelect')?.value) || null;
    const prevDevice = _assignedDevice(driverId);
    const prevDeviceId = prevDevice?.id || null;

    if (newDeviceId === prevDeviceId) {
        closeDriverAssignModal();
        return;
    }

    try {
        if (prevDeviceId) {
            await apiFetch(`${API_BASE}/drivers/assign?device_id=${prevDeviceId}`, { method: 'POST' });
        }
        if (newDeviceId) {
            await apiFetch(`${API_BASE}/drivers/assign?device_id=${newDeviceId}&driver_id=${driverId}`, { method: 'POST' });
        }

        // Notify GPS dashboard tabs in the same browser immediately
        try {
            const bc = new BroadcastChannel('routario_driver_updates');
            if (prevDeviceId) {
                bc.postMessage({ device_id: prevDeviceId, current_driver_id: null, current_driver_name: null, current_driver_avatar_url: null });
            }
            if (newDeviceId) {
                bc.postMessage({ device_id: newDeviceId, current_driver_id: driverId, current_driver_name: driver?.name, current_driver_avatar_url: driver?.avatar_url || null });
            }
            bc.close();
        } catch (_) {}

        closeDriverAssignModal();
        await _loadDevices();
        _render();
        showAlert(newDeviceId ? 'Vehicle assigned successfully' : 'Vehicle unassigned', 'success');
    } catch (e) {
        showAlert(e.message || 'Assignment failed', 'error');
    }
}

function _esc(s) {
    return RoutarioUI.escapeHtml(s);
}

// Window bindings
window.initDriversSection = initDriversSection;
window.filterDrivers = filterDrivers;
window.sortDrivers = sortDrivers;
window.openDriverModal = openDriverModal;
window.closeDriverModal = closeDriverModal;
window.saveDriver = saveDriver;
window.deleteDriver = deleteDriver;
window.openDriverAssignModal = openDriverAssignModal;
window.closeDriverAssignModal = closeDriverAssignModal;
window.saveDriverAssignment = saveDriverAssignment;
window.onDriverCompanyChange = onDriverCompanyChange;
window.onDriverModeChange = onDriverModeChange;
window.onDriverClearChange = onDriverClearChange;
window.onDriverVehiclesAllChange = onDriverVehiclesAllChange;
window._adjustDriverRuleHeight = _adjustDriverRuleHeight;

let _drvCheckinIncludeUrl = false;
let _drvCheckinDriverId = '';

function _drvBuildCheckinUri(token) {
    const did = _drvCheckinDriverId ? String(_drvCheckinDriverId).trim() : '';
    if (_drvCheckinIncludeUrl) {
        const base = `${window.location.origin}/gps-dashboard.html?checkin=${encodeURIComponent(token)}`;
        return did ? `${base}&driver_id=${encodeURIComponent(did)}` : base;
    }
    const base = `web+routario://checkin/${token}`;
    return did ? `${base}?driver_id=${encodeURIComponent(did)}` : base;
}

function _drvCheckinModeToggleHtml(onToggleExpr) {
    return `
        <div class="checkin-mode-toggle" role="group" aria-label="Check-in QR mode">
            <button type="button" class="checkin-mode-btn${!_drvCheckinIncludeUrl ? ' active' : ''}" data-include-url="false" onclick="${onToggleExpr}(false)"><i class="mdi mdi-cellphone-lock"></i> App Only</button>
            <button type="button" class="checkin-mode-btn${_drvCheckinIncludeUrl ? ' active' : ''}" data-include-url="true" onclick="${onToggleExpr}(true)"><i class="mdi mdi-link-variant"></i> Direct URL</button>
        </div>
    `;
}

function _drvCheckinDriverSelectHtml(onChangeExpr) {
    const opts = (_drivers || [])
        .map(d => `<option value="${d.id}"${String(d.id) === String(_drvCheckinDriverId) ? ' selected' : ''}>${_esc(d.name)}</option>`)
        .join('');
    return `
        <select class="form-input drv-checkin-driver-select" onchange="${onChangeExpr}(this.value)" style="font-size:0.8rem;padding:0.35rem 0.6rem;min-width:170px;width:auto;">
            <option value="">Auto / Let user select</option>
            ${opts}
        </select>
    `;
}

function _drvSyncCheckinManagerDom() {
    const modal = document.getElementById('driverCheckinQrModal');
    if (!modal) return;
    modal.querySelectorAll('.checkin-mode-btn').forEach(btn => {
        btn.classList.toggle('active', (btn.dataset.includeUrl === 'true') === _drvCheckinIncludeUrl);
    });
    const drvSel = modal.querySelector('.drv-checkin-driver-select');
    if (drvSel && drvSel.value !== String(_drvCheckinDriverId)) {
        drvSel.value = String(_drvCheckinDriverId);
    }
    modal.querySelectorAll('.drv-qr-row').forEach(row => {
        const devId = parseInt(row.dataset.deviceId, 10);
        const dev = _devices.find(d => d.id === devId);
        const uriEl = row.querySelector('.drv-qr-uri');
        if (uriEl && dev?.checkin_token) {
            uriEl.textContent = _drvBuildCheckinUri(dev.checkin_token);
        }
    });
}

function _drvToggleCheckinIncludeUrl(checked) {
    _drvCheckinIncludeUrl = !!checked;
    _drvSyncCheckinManagerDom();
}

function _drvSetCheckinDriver(driverId) {
    _drvCheckinDriverId = driverId ? String(driverId) : '';
    _drvSyncCheckinManagerDom();
}

function _drvBuildCheckinRowsHtml() {
    return _devices.filter(d => d.is_active !== false).map(d => {
        const uri = d.checkin_token ? _drvBuildCheckinUri(d.checkin_token) : '';
        return `
        <div class="drv-qr-row" data-device-id="${d.id}" style="display:flex;align-items:center;justify-content:space-between;gap:0.75rem;padding:0.65rem 0;border-bottom:1px solid var(--border-color);">
            <div style="min-width:0;flex:1;">
                <div style="font-weight:600;">${_esc(d.name)} ${d.license_plate ? `<span style="color:var(--text-muted);font-weight:400;">(${_esc(d.license_plate)})</span>` : ''}</div>
                <div class="drv-qr-uri" style="font-family:var(--font-mono,monospace);font-size:0.74rem;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${uri ? _esc(uri) : 'No check-in token generated'}</div>
            </div>
            <div style="display:flex;gap:0.35rem;flex-shrink:0;">
                ${uri
                    ? `<button type="button" class="btn btn-secondary btn-small" onclick="_drvCopyCheckinUri(${d.id})" title="Copy NFC URI"><i class="mdi mdi-content-copy"></i> NFC</button>
                       <button type="button" class="btn btn-secondary btn-small" onclick="_drvShowCheckinQr(${d.id})" title="Show QR Code"><i class="mdi mdi-qrcode"></i> QR</button>
                       <button type="button" class="btn btn-danger btn-small" onclick="_drvRevokeCheckin(${d.id})" title="Revoke token"><i class="mdi mdi-delete"></i></button>`
                    : `<button type="button" class="btn btn-primary btn-small" onclick="_drvGenerateCheckin(${d.id})"><i class="mdi mdi-qrcode-plus"></i> Generate</button>`
                }
            </div>
        </div>`;
    }).join('') || '<p style="color:var(--text-muted);">No active vehicles found.</p>';
}

async function openDriverCheckinQrManager() {
    await Promise.all([
        _loadDevices(),
        _drivers.length ? Promise.resolve() : _loadDrivers(),
    ]);
    document.getElementById('driverCheckinQrModal')?.remove();

    const modal = document.createElement('div');
    modal.id = 'driverCheckinQrModal';
    modal.className = 'modal active';
    modal.style.zIndex = '2500';
    modal.addEventListener('click', (e) => {
        if (e.target === modal) modal.remove();
    });

    modal.innerHTML = `
        <div class="modal-content" style="height:auto;max-height:calc(100vh - 2rem);width:min(620px, 94vw);max-width:620px;display:flex;flex-direction:column;">
            <div class="modal-header">
                <h2 class="modal-title"><i class="mdi mdi-qrcode-scan"></i> Vehicle Check-In QR / NFC</h2>
                <button type="button" class="modal-close" onclick="this.closest('.modal').remove()"><i class="mdi mdi-close"></i></button>
            </div>
            <div style="padding:0.9rem 1.25rem;overflow-y:auto;flex:1;">
                <p style="font-size:0.82rem;color:var(--text-muted);margin:0 0 0.55rem;">
                    Use <strong>App Only</strong> (<code>web+routario://</code>) with the in-app QR scanner to hide your server URL, or <strong>Direct URL</strong> for native phone cameras. Leave driver on <strong>Auto</strong> to use the account's linked driver or prompt on scan.
                </p>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;margin-bottom:0.75rem;">
                    ${_drvCheckinModeToggleHtml('_drvToggleCheckinIncludeUrl')}
                    ${_drvCheckinDriverSelectHtml('_drvSetCheckinDriver')}
                </div>
                <div id="drvQrRowsContainer">${_drvBuildCheckinRowsHtml()}</div>
            </div>
        </div>`;
    document.body.appendChild(modal);
}

function _drvRefreshCheckinRowsInPlace() {
    const container = document.getElementById('drvQrRowsContainer');
    if (container) {
        container.innerHTML = _drvBuildCheckinRowsHtml();
    } else {
        openDriverCheckinQrManager();
    }
}

async function _drvGenerateCheckin(deviceId) {
    try {
        const res = await apiFetch(`${API_BASE}/devices/${deviceId}/checkin-token`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Failed');
        const dev = _devices.find(d => d.id === deviceId);
        if (dev) dev.checkin_token = data.token;
        _drvRefreshCheckinRowsInPlace();
    } catch (e) {
        showAlert(e.message || 'Failed to generate token', 'error');
    }
}

async function _drvRevokeCheckin(deviceId) {
    if (!confirm('Revoke this vehicle check-in token? Existing QR codes and NFC tags will stop working.')) return;
    try {
        const res = await apiFetch(`${API_BASE}/devices/${deviceId}/checkin-token`, { method: 'DELETE' });
        if (!res.ok) throw new Error('Failed to revoke token');
        const dev = _devices.find(d => d.id === deviceId);
        if (dev) dev.checkin_token = null;
        showAlert('Check-in token removed', 'info');
        _drvRefreshCheckinRowsInPlace();
    } catch (e) {
        showAlert(e.message || 'Failed to revoke token', 'error');
    }
}

function _drvCopyCheckinUri(deviceId) {
    const dev = _devices.find(d => d.id === deviceId);
    if (!dev?.checkin_token) return;
    const uri = _drvBuildCheckinUri(dev.checkin_token);
    navigator.clipboard?.writeText(uri).then(() => showAlert(`Copied ${uri}`, 'success')).catch(() => {});
}

function _drvSyncSingleQrDom(deviceId) {
    const pop = document.getElementById('drvSingleQrModal');
    const dev = _devices.find(d => d.id === deviceId);
    if (pop && dev?.checkin_token) {
        const uri = _drvBuildCheckinUri(dev.checkin_token);
        pop.querySelectorAll('.checkin-mode-btn').forEach(btn => {
            btn.classList.toggle('active', (btn.dataset.includeUrl === 'true') === _drvCheckinIncludeUrl);
        });
        const drvSel = pop.querySelector('.drv-checkin-driver-select');
        if (drvSel && drvSel.value !== String(_drvCheckinDriverId)) {
            drvSel.value = String(_drvCheckinDriverId);
        }
        const qrTarget = document.getElementById('drvSingleQrTarget');
        if (qrTarget) {
            qrTarget.innerHTML = '';
            if (window.QRCode) {
                new QRCode(qrTarget, {
                    text: uri, width: 280, height: 280, colorDark: '#0f172a', colorLight: '#ffffff',
                });
            }
        }
        const uriEl = document.getElementById('drvSingleQrUri');
        if (uriEl) uriEl.textContent = uri;
    }
    _drvSyncCheckinManagerDom();
}

function _drvSetSingleQrMode(deviceId, includeUrl) {
    _drvCheckinIncludeUrl = !!includeUrl;
    _drvSyncSingleQrDom(deviceId);
}

function _drvSetSingleQrDriver(deviceId, driverId) {
    _drvCheckinDriverId = driverId ? String(driverId) : '';
    _drvSyncSingleQrDom(deviceId);
}

function _drvShowCheckinQr(deviceId) {
    const dev = _devices.find(d => d.id === deviceId);
    if (!dev?.checkin_token) return;
    const uri = _drvBuildCheckinUri(dev.checkin_token);
    const prev = document.getElementById('drvSingleQrModal');
    if (prev) prev.remove();
    const pop = document.createElement('div');
    pop.id = 'drvSingleQrModal';
    pop.className = 'modal active';
    pop.style.zIndex = '2600';
    pop.addEventListener('click', (e) => {
        if (e.target === pop) pop.remove();
    });
    pop.innerHTML = `
        <div class="modal-content" style="height:auto;max-height:calc(100dvh - 2rem);width:min(420px, 92vw);max-width:420px;text-align:center;display:flex;flex-direction:column;">
            <div class="modal-header" style="flex-shrink:0;">
                <h2 class="modal-title">${_esc(dev.name)}</h2>
                <button type="button" class="modal-close" onclick="this.closest('.modal').remove()"><i class="mdi mdi-close"></i></button>
            </div>
            <div style="padding:1.25rem;display:flex;flex-direction:column;align-items:center;gap:0.75rem;overflow:hidden;">
                <div style="display:flex;flex-direction:column;align-items:center;gap:0.5rem;width:100%;">
                    ${_drvCheckinModeToggleHtml(`(v)=>_drvSetSingleQrMode(${deviceId},v)`)}
                    ${_drvCheckinDriverSelectHtml(`(v)=>_drvSetSingleQrDriver(${deviceId},v)`)}
                </div>
                <div id="drvSingleQrTarget" style="background:#fff;padding:12px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;width:min(280px, 70vw, calc(100dvh - 295px));height:min(280px, 70vw, calc(100dvh - 295px));max-width:100%;"></div>
                <div id="drvSingleQrUri" style="font-family:var(--font-mono,monospace);font-size:0.75rem;word-break:break-all;color:var(--text-muted);">${_esc(uri)}</div>
            </div>
        </div>`;
    document.body.appendChild(pop);
    if (window.QRCode) {
        new QRCode(document.getElementById('drvSingleQrTarget'), {
            text: uri, width: 280, height: 280, colorDark: '#0f172a', colorLight: '#ffffff',
        });
    }
}

document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const single = document.getElementById('drvSingleQrModal');
    if (single) { single.remove(); return; }
    const mgr = document.getElementById('driverCheckinQrModal');
    if (mgr) { mgr.remove(); }
});

window.openDriverCheckinQrManager = openDriverCheckinQrManager;
window._drvGenerateCheckin = _drvGenerateCheckin;
window._drvRevokeCheckin = _drvRevokeCheckin;
window._drvCopyCheckinUri = _drvCopyCheckinUri;
window._drvShowCheckinQr = _drvShowCheckinQr;
window._drvSetSingleQrMode = _drvSetSingleQrMode;
window._drvSetSingleQrDriver = _drvSetSingleQrDriver;
window._drvToggleCheckinIncludeUrl = _drvToggleCheckinIncludeUrl;
window._drvSetCheckinDriver = _drvSetCheckinDriver;
