// ================================================================
//  ALERTS SYSTEM
// ================================================================

function loadAlertsFromConfig(config) {
    alertRows = [];
    if (Array.isArray(config.alert_rows)) {
        config.alert_rows.forEach(r => alertRows.push(_alertRowWithFreshUid(r)));
    } else {
        const ch = config.alert_channels || {};
        for (const [key] of Object.entries(ALERT_TYPES)) {
            if (config[key] != null)
                alertRows.push({
                    uid: nextUid(),
                    alertKey: key,
                    severity: ALERT_TYPES[key]?.severity || 'warning',
                    value: config[key],
                    channels: ch[key] || [],
                    schedule: null
                });
        }
        (config.custom_rules || []).forEach(r => {
            const obj = typeof r === 'string' ? { name: 'Custom Alert', rule: r, channels: [], severity: 'warning' } : r;
            alertRows.push({
                uid: nextUid(),
                alertKey: '__custom__',
                name: obj.name,
                rule: obj.rule,
                severity: obj.severity || 'warning',
                channels: obj.channels || [],
                schedule: null
            });
        });
    }
    renderAlertsTable();
    populateAddAlertDropdown();
}

function _cloneAlertRow(row) {
    return JSON.parse(JSON.stringify(row || {}));
}

function _alertRowWithFreshUid(row) {
    const clone = _cloneAlertRow(row);
    clone.uid = nextUid();
    if (!clone.severity) {
        clone.severity = ALERT_TYPES[clone.alertKey]?.severity || clone.params?.severity || 'warning';
    }
    return clone;
}

function _alertRowsForProfile(rows = alertRows) {
    return rows.map(row => {
        const clone = _cloneAlertRow(row);
        delete clone.uid;
        return clone;
    });
}

function _userLabelForExport(id) {
    const user = _findUserById(id);
    return user?.username || user?.email || null;
}

async function _ensureUsersForAlertProfileRows(rows = alertRows) {
    const myId = parseInt(localStorage.getItem('user_id'), 10);
    const myName = localStorage.getItem('username');
    if (myId && myName && !_findUserById(myId)) {
        _mergeUsersIntoCache([{ id: myId, username: myName }]);
    }

    if (hasAdminAccess) await loadAllUsers();

    const ids = new Set();
    rows.forEach(row => (row.notify_user_ids || []).forEach(id => {
        const numericId = _toId(id);
        if (numericId !== null && !_userLabelForExport(numericId)) ids.add(numericId);
    }));
    if (ids.size) await Promise.all([...ids].map(loadNotifyUserById));
}

async function _alertRowsForExport(rows = alertRows) {
    await _ensureUsersForAlertProfileRows(rows);
    return rows.map(row => {
        const clone = _cloneAlertRow(row);
        delete clone.uid;
        if (Array.isArray(clone.notify_user_ids)) {
            clone.notify_users = clone.notify_user_ids
                .map(_toId)
                .filter(id => id !== null)
                .map(_userLabelForExport)
                .filter(Boolean);
        }
        delete clone.notify_user_ids;
        return clone;
    });
}

function _findUserByNameOrEmail(value) {
    const needle = String(value || '').trim().toLowerCase();
    if (!needle) return null;
    return [...allUsers, ...deviceAlertUsers].find(u =>
        String(u.username || '').trim().toLowerCase() === needle ||
        String(u.email || '').trim().toLowerCase() === needle
    ) || null;
}

async function _resolveImportedAlertProfileUsers(rows) {
    const clonedRows = _alertRowsForProfile(rows);
    clonedRows.forEach(row => { delete row.notify_user_ids; });
    const needsNames = clonedRows.some(row => Array.isArray(row.notify_users) || Array.isArray(row.notify_usernames));
    if (!needsNames) return clonedRows;

    const myId = parseInt(localStorage.getItem('user_id'), 10);
    const myName = localStorage.getItem('username');
    if (myId && myName && !_findUserById(myId)) {
        _mergeUsersIntoCache([{ id: myId, username: myName }]);
    }
    if (hasAdminAccess) await loadAllUsers();

    clonedRows.forEach(row => {
        const names = row.notify_users || row.notify_usernames;
        if (!Array.isArray(names)) return;
        const ids = names
            .map(_findUserByNameOrEmail)
            .filter(Boolean)
            .map(u => _toId(u.id))
            .filter(id => id !== null);
        row.notify_user_ids = [...new Set(ids)];
        delete row.notify_users;
        delete row.notify_usernames;
    });
    return clonedRows;
}

function _alertProfileFromConfig(config = {}) {
    if (Array.isArray(config.alert_rows)) {
        return _alertRowsForProfile(config.alert_rows);
    }

    const rows = [];
    const ch = config.alert_channels || {};
    for (const [key] of Object.entries(ALERT_TYPES)) {
        if (config[key] != null) {
            rows.push({ alertKey: key, value: config[key], channels: ch[key] || [], schedule: null });
        }
    }
    (config.custom_rules || []).forEach(r => {
        const obj = typeof r === 'string' ? { name: 'Custom Alert', rule: r, channels: [] } : r;
        rows.push({ alertKey: '__custom__', name: obj.name, rule: obj.rule, channels: obj.channels || [], schedule: null });
    });
    return rows;
}

function _devicesWithAlertProfiles() {
    return devices
        .map(d => ({ device: d, rows: _alertProfileFromConfig(d.config || {}) }))
        .filter(item => item.device.id !== editingDeviceId && item.rows.length > 0)
        .sort((a, b) => String(a.device.name || '').localeCompare(String(b.device.name || '')));
}

function populateAlertProfileDeviceSelect() {
    renderAlertProfileDevicePicker();
}

function closeAlertProfileMenu() {
    const menu = document.getElementById('alertProfileMenu');
    const trigger = document.querySelector('.alert-profile-trigger');
    menu?.classList.remove('open');
    if (menu) {
        menu.style.left = '';
        menu.style.top = '';
    }
    trigger?.setAttribute('aria-expanded', 'false');
}

function positionAlertProfileMenu(trigger, menu) {
    const margin = 12;
    const triggerRect = trigger.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const width = menuRect.width || Math.min(320, window.innerWidth - margin * 2);
    const left = Math.min(
        Math.max(margin, triggerRect.right - width),
        window.innerWidth - width - margin
    );
    const top = Math.min(
        triggerRect.bottom + 6,
        window.innerHeight - menuRect.height - margin
    );
    menu.style.left = `${left}px`;
    menu.style.top = `${Math.max(margin, top)}px`;
}

function repositionAlertProfileMenu() {
    const menu = document.getElementById('alertProfileMenu');
    const trigger = document.querySelector('.alert-profile-trigger');
    if (!menu?.classList.contains('open') || !trigger) return;
    positionAlertProfileMenu(trigger, menu);
}

function toggleAlertProfileMenu(event) {
    event?.stopPropagation();
    const menu = document.getElementById('alertProfileMenu');
    const trigger = event?.currentTarget || document.querySelector('.alert-profile-trigger');
    if (!menu) return;
    const isOpen = menu.classList.toggle('open');
    trigger?.setAttribute('aria-expanded', String(isOpen));
    if (isOpen && trigger) positionAlertProfileMenu(trigger, menu);
}

document.addEventListener('click', (event) => {
    if (!event.target.closest?.('.alert-profile-menu-wrap')) closeAlertProfileMenu();
    if (!event.target.closest?.('#deviceUsersMultiSelect')) closeDeviceUsersDropdown();
});
window.addEventListener('resize', repositionAlertProfileMenu);
window.addEventListener('scroll', repositionAlertProfileMenu, true);

function _validAlertProfileRows(rows) {
    if (!Array.isArray(rows)) {
        showAlert({ title: 'Invalid alert profile', message: 'The selected file does not contain alert rows.', type: 'error' });
        return null;
    }
    return rows.filter(row => row && typeof row === 'object' && row.alertKey);
}

function _applyAlertRowsFromProfile(rows, sourceLabel, mode = 'replace') {
    const validRows = _validAlertProfileRows(rows);
    if (!validRows) return false;

    const newRows = validRows.map(_alertRowWithFreshUid);
    alertRows = mode === 'append' ? [...alertRows, ...newRows] : newRows;
    renderAlertsTable();
    populateAddAlertDropdown();
    refreshNativeEventAlerts();
    const verb = mode === 'append' ? 'appended' : 'loaded';
    showAlert({ title: 'Alert profile loaded', message: `${newRows.length} alert${newRows.length === 1 ? '' : 's'} ${verb}${sourceLabel ? ` from ${sourceLabel}` : ''}. Save the device to apply them.`, type: 'success' });
    return true;
}

function openAlertProfileMergeChoice(rows, sourceLabel, onDone) {
    const validRows = _validAlertProfileRows(rows);
    if (!validRows) return;

    if (!alertRows.length) {
        if (_applyAlertRowsFromProfile(validRows, sourceLabel, 'replace') && typeof onDone === 'function') onDone();
        return;
    }

    let modal = document.getElementById('alertProfileMergeModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.className = 'modal';
        modal.id = 'alertProfileMergeModal';
        modal.innerHTML = `
            <div class="modal-content" style="max-width:460px;height:auto;">
                <div class="modal-header">
                    <h2 class="modal-title">Apply Alert Profile</h2>
                    <button type="button" class="modal-close" onclick="closeAlertProfileMergeChoice()"><i class="mdi mdi-close"></i></button>
                </div>
                <div class="modal-scrollable" style="padding:1rem 1.25rem;">
                    <div id="alertProfileMergeMessage" style="color:var(--text-secondary);line-height:1.5;"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary" onclick="closeAlertProfileMergeChoice()">Cancel</button>
                    <button type="button" class="btn btn-secondary" onclick="applyPendingAlertProfile('append')"><i class="mdi mdi-plus"></i> Append</button>
                    <button type="button" class="btn btn-primary" onclick="applyPendingAlertProfile('replace')"><i class="mdi mdi-swap-horizontal"></i> Replace</button>
                </div>
            </div>`;
        document.body.appendChild(modal);
    }

    window.pendingAlertProfile = { rows: validRows, sourceLabel, onDone };
    const message = document.getElementById('alertProfileMergeMessage');
    if (message) {
        message.textContent = `This device already has ${alertRows.length} alert${alertRows.length === 1 ? '' : 's'}. ${validRows.length} alert${validRows.length === 1 ? '' : 's'} will be applied${sourceLabel ? ` from ${sourceLabel}` : ''}.`;
    }
    modal.classList.add('active');
}

function closeAlertProfileMergeChoice() {
    window.pendingAlertProfile = null;
    document.getElementById('alertProfileMergeModal')?.classList.remove('active');
}

function applyPendingAlertProfile(mode) {
    const pending = window.pendingAlertProfile;
    if (!pending) return;
    if (_applyAlertRowsFromProfile(pending.rows, pending.sourceLabel, mode) && typeof pending.onDone === 'function') {
        pending.onDone();
    }
    closeAlertProfileMergeChoice();
}

function openAlertProfileDevicePicker() {
    closeAlertProfileMenu();
    const candidates = _devicesWithAlertProfiles();
    if (!candidates.length) {
        showAlert({ title: 'No source devices', message: 'No other devices have configured alerts to copy.', type: 'warning' });
        return;
    }

    let modal = document.getElementById('alertProfileDevicePickerModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.className = 'modal';
        modal.id = 'alertProfileDevicePickerModal';
        modal.innerHTML = `
            <div class="modal-content" style="max-width:560px;height:auto;max-height:85vh;">
                <div class="modal-header">
                    <h2 class="modal-title">Copy Alerts From Device</h2>
                    <button type="button" class="modal-close" onclick="closeAlertProfileDevicePicker()"><i class="mdi mdi-close"></i></button>
                </div>
                <div class="modal-scrollable" style="padding:1rem 1.25rem;">
                    <input type="text" class="form-input" id="alertProfileDeviceSearch" placeholder="Search devices..." oninput="renderAlertProfileDevicePicker()" style="margin-bottom:0.75rem;">
                    <div class="alert-profile-device-list" id="alertProfileDeviceList"></div>
                </div>
                <div class="modal-footer">
                    <button type="button" class="btn btn-secondary" onclick="closeAlertProfileDevicePicker()">Cancel</button>
                </div>
            </div>`;
        document.body.appendChild(modal);
    }

    modal.classList.add('active');
    renderAlertProfileDevicePicker();
    setTimeout(() => document.getElementById('alertProfileDeviceSearch')?.focus(), 0);
}

function closeAlertProfileDevicePicker() {
    document.getElementById('alertProfileDevicePickerModal')?.classList.remove('active');
}

function renderAlertProfileDevicePicker() {
    const list = document.getElementById('alertProfileDeviceList');
    if (!list) return;

    const q = (document.getElementById('alertProfileDeviceSearch')?.value || '').trim().toLowerCase();
    const rows = _devicesWithAlertProfiles().filter(({ device }) => {
        const haystack = [device.name, device.imei, device.license_plate, device.protocol]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
        return !q || haystack.includes(q);
    });

    if (!rows.length) {
        list.innerHTML = '<div style="padding:1rem;text-align:center;color:var(--text-muted);">No matching devices.</div>';
        return;
    }

    list.innerHTML = rows.map(({ device, rows }) => `
        <button type="button" class="alert-profile-device-option" onclick="copyAlertsFromDeviceId(${device.id})">
            <span style="min-width:0;">
                <span class="alert-profile-device-name">${_esc(device.name || `Device ${device.id}`)}</span>
                <span class="alert-profile-device-meta">${_esc([device.license_plate, device.protocol].filter(Boolean).join(' · ') || device.imei || '')}</span>
            </span>
            <span class="alert-profile-device-meta">${rows.length} alert${rows.length === 1 ? '' : 's'}</span>
        </button>
    `).join('');
}

function copyAlertsFromDeviceId(sourceId) {
    const source = devices.find(d => d.id === sourceId);
    if (!source) return;

    const rows = _alertProfileFromConfig(source.config || {});
    if (!rows.length) {
        showAlert({ title: 'No alerts to copy', message: `${source.name || 'The selected device'} has no configured alerts.`, type: 'warning' });
        return;
    }

    openAlertProfileMergeChoice(rows, source.name || `Device ${source.id}`, closeAlertProfileDevicePicker);
}

async function exportDeviceProfile() {
    closeAlertProfileMenu();
    const d = editingDeviceId ? devices.find(x => x.id === editingDeviceId) : null;

    const deviceName = document.getElementById('deviceName')?.value?.trim() || d?.name || 'device';
    const imei = document.getElementById('deviceImei')?.value?.trim() || d?.imei || null;
    const protocol = document.getElementById('deviceProtocol')?.value || d?.protocol || DEFAULT_PROTOCOL;
    const vehicleType = document.getElementById('vehicleType')?.value || d?.vehicle_type || DEFAULT_TYPE;
    const fuelType = document.getElementById('deviceFuelType')?.value || d?.fuel_type || 'fuel';
    const licensePlate = document.getElementById('licensePlate')?.value?.trim() || d?.license_plate || null;
    const customAttributes = readCustomAttributes();

    const companyIdEl = document.getElementById('deviceCompany');
    const companyId = companyIdEl ? (parseInt(companyIdEl.value, 10) || null) : (d?.company_id || null);
    const companyObj = companyId ? (companies || []).find(c => c.id === companyId) : null;
    const companyName = companyObj ? companyObj.name : null;

    const currentOdoVal = document.getElementById('currentOdometer')?.value;
    const currentOdoDist = (currentOdoVal != null && currentOdoVal !== '') ? fromDisplayDist(parseFloat(currentOdoVal) || 0) : (d?.state?.total_odometer ?? 0.0);

    const existingConfig = d?.config || {};

    const profile = {
        type: 'routario-device-profile',
        version: 2,
        exported_at: new Date().toISOString(),
        device: {
            name: deviceName,
            imei: imei,
            protocol: protocol,
            company_id: companyId,
            company_name: companyName,
            vehicle_type: vehicleType,
            fuel_type: fuelType,
            license_plate: licensePlate,
            odometer: currentOdoDist,
            custom_attributes: customAttributes,
        },
        config: {
            offline_timeout_hours: parseInt(document.getElementById('offlineTimeoutHours')?.value) || existingConfig.offline_timeout_hours || 24,
            trip_merge_gap_minutes: parseInt(document.getElementById('tripMergeGapMinutes')?.value) || existingConfig.trip_merge_gap_minutes || 0,
            has_camera: document.getElementById('deviceHasCamera')?.checked ?? (existingConfig.has_camera || false),
            speed_tolerance: existingConfig.speed_tolerance ?? null,
            speed_duration_seconds: existingConfig.speed_duration_seconds ?? 30,
            idle_timeout_minutes: existingConfig.idle_timeout_minutes ?? null,
            towing_threshold_meters: existingConfig.towing_threshold_meters ?? null,
            integration: existingConfig.integration || null,
            sensors: existingConfig.sensors || {},
            maintenance: existingConfig.maintenance || {},
            user_commands: existingConfig.user_commands || [],
            alert_rows: await _alertRowsForExport(),
        }
    };

    const jsonStr = JSON.stringify([profile], null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const link = document.createElement('a');
    const safeName = deviceName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'device';
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = `${safeName}-device-profile.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showAlert({ title: 'Profile Exported', message: `Exported complete device profile for "${deviceName}".`, type: 'success' });
}

function triggerImportDeviceJson() {
    if (!(isAdmin || isCompanyAdmin) || !hasPermission('edit_devices')) {
        showAlert('Regular users cannot import devices', 'error');
        return;
    }
    let input = document.getElementById('importDeviceJsonFileInput');
    if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.id = 'importDeviceJsonFileInput';
        input.accept = 'application/json,.json';
        input.style.display = 'none';
        input.onchange = handleImportDeviceJsonFile;
        document.body.appendChild(input);
    }
    input.click();
}

async function handleImportDeviceJsonFile(event) {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async () => {
        try {
            const rawData = reader.result;
            const parsed = JSON.parse(rawData);

            let profiles = [];
            if (Array.isArray(parsed)) {
                profiles = parsed;
            } else if (Array.isArray(parsed.devices)) {
                profiles = parsed.devices;
            } else if (parsed && typeof parsed === 'object') {
                profiles = [parsed];
            }

            if (!profiles.length) {
                showAlert({ title: 'Import Failed', message: 'No valid device profiles found in the JSON file.', type: 'error' });
                return;
            }

            // Extract & normalize devices to be imported
            const itemsToImport = [];
            for (let i = 0; i < profiles.length; i++) {
                const item = profiles[i];
                const dev = item.device || item;
                const cfg = item.config || dev.config || {};

                const name = (dev.name || dev.device_name || `Imported Device #${i + 1}`).trim();
                const imei = (dev.imei || dev.device_imei || '').trim();
                const protocol = dev.protocol || dev.provider || DEFAULT_PROTOCOL;
                const vehicleType = dev.vehicle_type || DEFAULT_TYPE;
                const licensePlate = dev.license_plate || null;
                const customAttributes = dev.custom_attributes || {};
                const companyId = dev.company_id || null;

                if (!imei) {
                    showAlert({ title: 'Import Failed', message: `Device "${name}" (item #${i + 1}) is missing a required IMEI identifier. No devices were added.`, type: 'error' });
                    return;
                }

                itemsToImport.push({
                    name,
                    imei,
                    protocol,
                    vehicle_type: vehicleType,
                    license_plate: licensePlate,
                    custom_attributes: customAttributes,
                    company_id: companyId,
                    config: cfg,
                });
            }

            // Check for duplicates within the file itself
            const fileImeiSet = new Set();
            for (const item of itemsToImport) {
                const lowerImei = item.imei.toLowerCase();
                if (fileImeiSet.has(lowerImei)) {
                    showAlert({ title: 'Import Failed', message: `The import file contains duplicate IMEI "${item.imei}". No devices were added.`, type: 'error' });
                    return;
                }
                fileImeiSet.add(lowerImei);
            }

            // Check against existing devices in the system
            const existingImeis = new Map();
            (devices || []).forEach(d => {
                if (d.imei) existingImeis.set(String(d.imei).trim().toLowerCase(), d);
            });

            const conflictingDevices = [];
            for (const item of itemsToImport) {
                const match = existingImeis.get(item.imei.toLowerCase());
                if (match) {
                    conflictingDevices.push({ imei: item.imei, name: item.name, existingName: match.name });
                }
            }

            if (conflictingDevices.length > 0) {
                const conflictList = conflictingDevices.map(c => `• "${c.name}" (IMEI: ${c.imei})`).join('\n');
                showAlert({
                    title: 'Import Cancelled: Devices Already Exist',
                    message: `The following device(s) are already registered in the system:\n${conflictList}\n\nNo devices were added. Please remove existing devices or edit the JSON before importing.`,
                    type: 'error',
                    duration: 15000,
                });
                return;
            }

            // Create all devices via API
            let importedCount = 0;
            for (const item of itemsToImport) {
                const payload = {
                    name: item.name,
                    imei: item.imei,
                    protocol: item.protocol,
                    vehicle_type: item.vehicle_type,
                    license_plate: item.license_plate,
                    custom_attributes: item.custom_attributes,
                    config: item.config,
                };
                if (item.company_id && isAdmin) payload.company_id = item.company_id;

                const res = await apiFetch(`${API_BASE}/devices`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                });

                if (!res.ok) {
                    const err = await res.json();
                    throw new Error(err.detail || `Failed to create device "${item.name}"`);
                }
                importedCount++;
            }

            await loadDevices();
            showAlert({
                title: 'Import Successful',
                message: `Successfully imported ${importedCount} device(s).`,
                type: 'success',
            });
        } catch (e) {
            console.error('Failed to import devices from JSON:', e);
            showAlert({ title: 'Import Failed', message: e.message || 'An error occurred while importing devices.', type: 'error' });
        } finally {
            input.value = '';
        }
    };

    reader.onerror = () => {
        showAlert({ title: 'Import Failed', message: 'Failed to read the selected file.', type: 'error' });
        input.value = '';
    };
    reader.readAsText(file);
}

function importAlertProfileFile(event) {
    closeAlertProfileMenu();
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async () => {
        try {
            const parsed = JSON.parse(reader.result);

            const item = (Array.isArray(parsed) && parsed.length > 0 && (parsed[0].device || parsed[0].config))
                ? parsed[0]
                : parsed;

            const dev = item.device || item;
            const cfg = item.config || dev.config || item;

            // 1. If general options exist in profile, apply them to the form inputs
            if (dev.vehicle_type && document.getElementById('vehicleType')) {
                document.getElementById('vehicleType').value = dev.vehicle_type;
            }
            if (dev.fuel_type && document.getElementById('deviceFuelType')) {
                document.getElementById('deviceFuelType').value = dev.fuel_type;
            }
            if (dev.license_plate !== undefined && document.getElementById('licensePlate')) {
                document.getElementById('licensePlate').value = dev.license_plate || '';
            }
            if (dev.custom_attributes && typeof dev.custom_attributes === 'object') {
                renderCustomAttributes(dev.custom_attributes);
            }

            if (cfg.offline_timeout_hours != null && document.getElementById('offlineTimeoutHours')) {
                document.getElementById('offlineTimeoutHours').value = cfg.offline_timeout_hours;
            }
            if (cfg.trip_merge_gap_minutes != null && document.getElementById('tripMergeGapMinutes')) {
                document.getElementById('tripMergeGapMinutes').value = cfg.trip_merge_gap_minutes;
            }
            if (cfg.has_camera != null && document.getElementById('deviceHasCamera')) {
                document.getElementById('deviceHasCamera').checked = Boolean(cfg.has_camera);
            }

            // 2. Extract alert_rows
            const rows = Array.isArray(item.alert_rows)
                ? item.alert_rows
                : Array.isArray(cfg.alert_rows)
                ? cfg.alert_rows
                : (Array.isArray(parsed) && parsed.every(r => r.alertKey || r.alert_type))
                ? parsed
                : _alertProfileFromConfig(cfg);

            const resolvedRows = await _resolveImportedAlertProfileUsers(rows);

            openAlertProfileMergeChoice(resolvedRows, dev.name || item.device_name || file.name, () => {
                showAlert({ title: 'Profile Imported', message: `Device profile loaded successfully from ${file.name}.`, type: 'success' });
            });
        } catch (e) {
            console.error('Import error:', e);
            showAlert({ title: 'Import failed', message: 'Choose a valid Routario device profile JSON file.', type: 'error' });
        } finally {
            input.value = '';
        }
    };
    reader.onerror = () => {
        showAlert({ title: 'Import failed', message: 'The selected file could not be read.', type: 'error' });
        input.value = '';
    };
    reader.readAsText(file);
}

function populateAddAlertDropdown() {
    const sel = document.getElementById('addAlertSelect');
    if (!sel) return;
    sel.innerHTML = '<option value="">Select an alert to add…</option>';

    // Custom rule option
    const customGrp = document.createElement('optgroup');
    customGrp.label = 'Custom';
    const customOpt = document.createElement('option');
    customOpt.value       = '__custom__';
    customOpt.textContent = '★ Custom Rule';
    customGrp.appendChild(customOpt);
    sel.appendChild(customGrp);

    // System alerts group
    const sysGrp = document.createElement('optgroup');
    sysGrp.label = 'System Alerts';
    for (const [key, def] of Object.entries(ALERT_TYPES)) {
        const opt       = document.createElement('option');
        opt.value       = key;
        opt.textContent = `${def.icon || ''} ${def.label}`.trim();
        sysGrp.appendChild(opt);
    }
    sel.appendChild(sysGrp);
    onAddAlertSelectChange();

}

// Called when the add-alert dropdown changes
function onAddAlertSelectChange() {
    const sel = document.getElementById('addAlertSelect');
    const addBtn = document.getElementById('addAlertBtn');
    if (addBtn) {
        addBtn.style.display = sel?.value ? '' : 'none';
    }
}

function addSelectedAlert() {
    const sel = document.getElementById('addAlertSelect');
    const val = sel.value;
    if (!val) return;

    if (val === '__custom__') {
        addCustomRule();
        return;
    }

    const _curUid = parseInt(localStorage.getItem('user_id'), 10) || null;

    if (val.startsWith('__native__:')) {
        let draftRow = null;
        try {
            const eventDef = JSON.parse(val.slice('__native__:'.length));
            const evSev = eventDef.severity || 'warning';
            draftRow = {
                uid:      nextUid(),
                alertKey: 'device_event',
                severity: evSev,
                params: {
                    sensor_key:     eventDef.key,
                    trigger_value:  eventDef.trigger_value  ?? '',
                    trigger_values: eventDef.trigger_values ?? [],
                    event_label:    eventDef.label.replace(/^[\p{Emoji}\s]+/u, '').trim(),
                    event_icon:     (eventDef.label.match(/^\p{Emoji}/u) || ['📡'])[0],
                    severity:       evSev,
                },
                channels: [],
                schedule: null,
                duration: null,
                notify_user_ids: _curUid ? [_curUid] : null,
                send_push: true,
                send_email: false,
                send_voip: false,
            };
        } catch(e) {
            console.error('Failed to parse native event def', e);
        }
        if (draftRow) {
            openAlertEditor(null, draftRow);
        }
        return;
    }

    const def = ALERT_TYPES[val];
    if (!def) return;
    const params = {};
    (def.fields || []).forEach(f => { params[f.key] = f.default; });
    const draftRow = {
        uid: nextUid(),
        alertKey: val,
        severity: def.severity || 'warning',
        params,
        channels: [],
        schedule: null,
        notify_user_ids: _curUid ? [_curUid] : null,
        send_push: true,
        send_email: false,
        send_voip: false
    };
    openAlertEditor(null, draftRow);
}

function addCustomRule() {
    const _curUid = parseInt(localStorage.getItem('user_id'), 10) || null;
    const draftRow = {
        uid: nextUid(),
        alertKey: '__custom__',
        name: '',
        rule: '',
        severity: 'warning',
        channels: [],
        schedule: null,
        duration: null,
        notify_user_ids: _curUid ? [_curUid] : null,
        send_push: true,
        send_email: false,
        send_voip: false
    };
    openAlertEditor(null, draftRow);
}

function refreshNativeEventAlerts() {
    const protocol = document.getElementById('deviceProtocol').value;
    const events   = protocolInfo[protocol]?.native_events || [];

    const existing = document.getElementById('nativeEventsOptgroup');
    if (existing) existing.remove();
    if (!events.length) return;

    const addSel = document.getElementById('addAlertSelect');
    const grp    = document.createElement('optgroup');
    grp.id       = 'nativeEventsOptgroup';
    grp.label    = 'Device Native Events';

    events.forEach(ev => {
        const opt       = document.createElement('option');
        opt.value       = `__native__:${JSON.stringify(ev)}`;
        opt.textContent = ev.label;
        grp.appendChild(opt);
    });

    // Insert native events
    addSel.appendChild(grp);
}

function removeAlertRow(uid) {
    alertRows = alertRows.filter(r => r.uid !== uid);
    renderAlertsTable();
}

function renderAlertsTable() {
    const tbody    = document.getElementById('alertsTableBody');
    const emptyRow = document.getElementById('alertsEmptyRow');
    if (!tbody) return;
    if (hasAdminAccess && _hasUnresolvedNotifyUsers() && !notifyUsersResolvePromise) {
        notifyUsersResolvePromise = resolveMissingNotifyUsers()
            .then(renderAlertsTable)
            .finally(() => { notifyUsersResolvePromise = null; });
    }
    const notifyHdr = document.getElementById('alertsNotifyUsersHeader');
    if (notifyHdr) notifyHdr.style.display = hasAdminAccess ? '' : 'none';
    const emptyCell = emptyRow?.querySelector('td');
    if (emptyCell) emptyCell.colSpan = hasAdminAccess ? 8 : 7;
    tbody.querySelectorAll('tr.alert-data-row').forEach(r => r.remove());
    if (!alertRows.length) {
        if (emptyRow) {
            emptyRow.style.display = '';
            emptyRow.classList.remove('hidden');
            emptyRow.hidden = false;
        }
        return;
    }

    const _uid = parseInt(localStorage.getItem('user_id'), 10);
    let visibleRows;
    if (isAdmin) {
        visibleRows = alertRows;
    } else if (isCompanyAdmin) {
        visibleRows = alertRows;
    } else {
        visibleRows = alertRows.filter(r => !r.notify_user_ids || _idSet(r.notify_user_ids).has(_uid));
    }

    if (!visibleRows.length) {
        if (emptyRow) {
            emptyRow.style.display = '';
            emptyRow.classList.remove('hidden');
            emptyRow.hidden = false;
        }
        return;
    }
    if (emptyRow) {
        emptyRow.style.display = 'none';
        emptyRow.classList.add('hidden');
        emptyRow.hidden = true;
    }

    visibleRows.forEach((row, idx) => {
        const isCustom = row.alertKey === '__custom__';
        const def      = isCustom ? null : ALERT_TYPES[row.alertKey];

        const isDeviceEvent = row.alertKey === 'device_event';

        const label = isCustom
            ? `<span class="custom-alert-module"><span class="custom-alert-module-title"><i class="mdi mdi-lightning-bolt"></i> ${_esc(row.name)}</span></span>`
            : isDeviceEvent
            ? `<span class="alert-type-label system">${_esc(row.params?.event_icon || '📡')} ${_esc(row.params?.event_label || row.params?.sensor_key || 'Device Event')}</span>`
            : (def?.icon ? `${def.icon} ` : '') + _esc(def?.label || row.alertKey);

        const rowSev = (row.severity || def?.severity || (isDeviceEvent ? row.params?.severity : null) || 'warning').toLowerCase();
        const sevClass = (rowSev === 'critical' || rowSev === 'high') ? 'sev-critical' : (rowSev === 'warning' ? 'sev-warning' : 'sev-info');
        let sevIcon = 'mdi-alert-outline';
        if (sevClass === 'sev-critical') sevIcon = 'mdi-alert-octagon-outline';
        else if (sevClass === 'sev-info') sevIcon = 'mdi-information-outline';
        const sevBadge = `<span class="severity-badge ${sevClass}"><i class="mdi ${sevIcon}"></i> ${_esc(rowSev)}</span>`;

        let thresh;
        if (isCustom) {
            const durBadge = row.duration
                ? `<span class="alert-threshold-badge" style="margin-left:0.3rem;">
                       <small style="color:var(--text-muted);margin-right:0.2rem;">for:</small>
                       ${row.duration}s
                   </span>`
                : '';
            thresh = `<span class="alert-threshold-badge">
                <small style="color:var(--text-muted);margin-right:0.2rem;">condition:</small>
                ${row.rule}
            </span>${durBadge}`;
        } else if (isDeviceEvent) {
            const tv = row.params?.trigger_values?.length
                ? row.params.trigger_values.join(', ')
                : row.params?.trigger_value || 'any';
            const durBadge = row.duration
                ? `<span class="alert-threshold-badge" style="margin-left:0.3rem;">
                       <small style="color:var(--text-muted);margin-right:0.2rem;">for:</small>
                       ${row.duration}s
                   </span>`
                : '';
            thresh = `<span class="alert-threshold-badge">
                <small style="color:var(--text-muted);margin-right:0.2rem;">key:</small>
                ${_esc(row.params?.sensor_key || '')}
            </span>
            <span class="alert-threshold-badge" style="margin-left:0.3rem;">
                <small style="color:var(--text-muted);margin-right:0.2rem;">trigger:</small>
                ${_esc(String(tv))}
            </span>${durBadge}`;
        } else {
            const visibleFields = (def?.fields || []).filter(f => {
                if (f.field_type === 'checkbox') return false;
                if (!f.show_if) return true;
                const cur = String(row.params?.[f.show_if.key] ?? '');
                return f.show_if.values
                    ? f.show_if.values.map(String).includes(cur)
                    : cur === String(f.show_if.value);
            });
            const badges = visibleFields.map(f => {
                const val = row.params?.[f.key];
                if (val == null || val === '') return null;
                let display = val;
                if (f.field_type === 'select' || f.field_type === 'driver_select' || f.field_type === 'device_select') {
                    const options = f.field_type === 'driver_select' ? cachedDriverOptions
                        : f.field_type === 'device_select' ? cachedDeviceOptions
                        : f.key === 'geofence_id' ? cachedGeofenceOptions
                        : (f.options || []);
                    const opt = options.find(o => String(o.value) === String(val));
                    if (opt) display = opt.label;
                }
                return `<span class="alert-threshold-badge">
                    <small style="color:var(--text-muted);margin-right:0.2rem;">${f.label}:</small>
                    ${display}${f.unit ? ` <small>${f.unit}</small>` : ''}
                </span>`;
            }).filter(Boolean);
            thresh = badges.length
                ? badges.join(' ')
                : `<span style="color:var(--text-muted);font-size:0.8rem;">—</span>`;
        }

        const activePills = [];
        if (row.send_push !== false) {
            activePills.push(`<span class="channel-pill active" title="Web Push Notification Enabled" style="pointer-events:none;"><i class="mdi mdi-cellphone-arrow-down"></i> Push</span>`);
        }
        if (isEmailNotificationAvailable() && row.send_email === true) {
            activePills.push(`<span class="channel-pill active" title="System Email Notification Enabled" style="pointer-events:none;"><i class="mdi mdi-email-outline"></i> Email</span>`);
        }
        if (isVoipNotificationAvailable() && row.send_voip === true) {
            activePills.push(`<span class="channel-pill active" title="VoIP Voice Call Alarm Enabled" style="pointer-events:none;"><i class="mdi mdi-phone-in-talk"></i> Voice Call</span>`);
        }
        if (Array.isArray(row.channels)) {
            const currentUserId = parseInt(localStorage.getItem('user_id'), 10);
            const visibleChannels = _getVisibleNotificationChannels(currentUserId);
            row.channels.forEach(c => {
                const found = visibleChannels.find(ac => ac.id === c || ac.name === c);
                if (!found) return; // Do not show channels that belong to parent / higher hierarchy users
                const chName = found.name || found.id || c;
                const displayName = (found.isOtherUser && found.username) ? `${chName} (${found.username})` : chName;
                activePills.push(`<span class="channel-pill active" style="pointer-events:none;">${_esc(displayName)}</span>`);
            });
        }
        if (row.action_command && row.action_command !== 'disabled') {
            const cachedSupport = editingDeviceId ? deviceCommandSupportCache[editingDeviceId] : null;
            const cmdLabel = formatCommandLabel(row.action_command, cachedSupport || {});
            activePills.push(`<span class="channel-pill active" title="Automated Device Command" style="pointer-events:none; border-color:rgba(99,102,241,0.5);"><i class="mdi mdi-console"></i> ${_esc(cmdLabel)}</span>`);
        }
        const chHtml = activePills.length
            ? activePills.join('')
            : `<span style="color:var(--text-muted);font-size:0.8rem;">None</span>`;

        const sched    = row.schedule;
        const schedHtml = sched?.days?.length
            ? `<span class="schedule-badge">${sched.days.map(d => DAYS[d]).join(', ')}<br>
               <small>${pad(sched.hourStart ?? 0)}:00–${pad(sched.hourEnd ?? 23)}:59</small></span>`
            : `<span style="color:var(--text-muted);font-size:0.8rem;">Always</span>`;

        let notifyUsersCell = '';
        if (hasAdminAccess) {
            const ids = row.notify_user_ids;
            if (!ids || ids.length === 0) {
                notifyUsersCell = `<td><span style="color:var(--text-muted);font-size:0.8rem;">${!ids ? 'All' : 'None'}</span></td>`;
            } else {
                const visibleUsers = ids
                    .map(id => {
                        const user = _findUserById(id);
                        if (user) {
                            if (!isAdmin && user.is_admin) return null;
                            return user;
                        }
                        const numId = _toId(id);
                        if (isAdmin && (allUsersLoaded || allUsersLoadFailed || (numId !== null && notifyUserLoadFailedIds.has(numId)))) {
                            return { id, username: `User #${id}` };
                        }
                        return null;
                    })
                    .filter(Boolean);

                if (visibleUsers.length === 0) {
                    notifyUsersCell = `<td><span style="color:var(--text-muted);font-size:0.8rem;">None</span></td>`;
                } else {
                    notifyUsersCell = `<td><div style="display:flex;flex-wrap:wrap;gap:0.3rem;">${
                        visibleUsers.map(u => `<span class="channel-pill active" style="pointer-events:none;font-size:0.75rem;">${_esc(u.username)}</span>`).join('')
                    }</div></td>`;
                }
            }
        }

        const tr       = document.createElement('tr');
        tr.className   = 'alert-data-row';
        tr.dataset.uid = row.uid;
        tr.style.cursor = 'pointer';
        tr.ondblclick  = () => openAlertEditor(row.uid);
        tr.innerHTML   = `
            <td style="color:var(--text-muted);font-size:0.82rem;">${idx + 1}</td>
            <td><span class="alert-type-label ${isCustom ? 'custom' : 'system'}">${label}</span></td>
            <td><div style="display:flex;flex-wrap:wrap;gap:0.3rem;">${thresh}</div></td>
            <td><div style="display:flex;flex-wrap:wrap;gap:0.3rem;">${chHtml}</div></td>
            ${notifyUsersCell}
            <td>${schedHtml}</td>
            <td style="text-align:center;">${sevBadge}</td>
            <td style="text-align:center;white-space:nowrap;">
                <button type="button" class="btn btn-secondary tbl-btn" title="View Alert History & Test Trigger" onclick="openAlertHistoryForAlert(${row.uid})"><i class="mdi mdi-history"></i></button>
                <button type="button" class="btn btn-secondary tbl-btn" title="Edit Alert" onclick="openAlertEditor(${row.uid})"><i class="mdi mdi-pencil"></i></button>
                <button type="button" class="btn btn-danger    tbl-btn" title="Delete Alert" onclick="removeAlertRow(${row.uid})"><i class="mdi mdi-close"></i></button>
            </td>`;
        tbody.appendChild(tr);
    });
}

