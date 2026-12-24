// ================================================================
//  USERS TAB
// ================================================================

async function loadAllUsers(force = false) {
    if (!isAdmin && !(isCompanyAdmin && hasPermission('manage_users'))) {
        allUsers = [];
        allUsersLoaded = true;
        allUsersLoadFailed = false;
        return allUsers;
    }
    if (!force && allUsersLoaded) return allUsers;
    if (allUsersLoadPromise) return allUsersLoadPromise;

    allUsersLoadPromise = (async () => {
        try {
            const res = await apiFetch(`${API_BASE}/users`);
            if (res.ok) {
                const fetched = await res.json();
                allUsers = Array.isArray(fetched) ? fetched : [];
                allUsersLoaded = true;
                allUsersLoadFailed = false;
                renderDeviceUsersMultiSelect();
            } else {
                allUsersLoadFailed = true;
            }
        } catch (e) {
            allUsersLoadFailed = true;
            console.error('Failed to load users:', e);
        } finally {
            allUsersLoadPromise = null;
        }
        return allUsers;
    })();

    return allUsersLoadPromise;
}

async function loadNotifyUserById(userId) {
    const id = _toId(userId);
    if (id === null || _findUserById(id)) return _findUserById(id);
    if (!isAdmin && !isCompanyAdmin) {
        notifyUserLoadFailedIds.add(id);
        return null;
    }
    if (isCompanyAdmin || allUsersLoaded || notifyUserLoadFailedIds.has(id)) {
        notifyUserLoadFailedIds.add(id);
        return null;
    }
    if (notifyUserLoadPromises.has(id)) return notifyUserLoadPromises.get(id);

    const promise = (async () => {
        try {
            const res = await apiFetch(`${API_BASE}/users/${id}`);
            if (!res.ok) {
                notifyUserLoadFailedIds.add(id);
                return null;
            }
            const user = await res.json();
            _mergeUsersIntoCache([user]);
            return user;
        } catch (e) {
            notifyUserLoadFailedIds.add(id);
            console.error(`Failed to load notify user ${id}:`, e);
            return null;
        } finally {
            notifyUserLoadPromises.delete(id);
        }
    })();

    notifyUserLoadPromises.set(id, promise);
    return promise;
}

async function loadMissingNotifyUsers() {
    const ids = _missingNotifyUserIds();
    if (!ids.length) return [];
    return Promise.all(ids.map(loadNotifyUserById));
}

async function resolveMissingNotifyUsers() {
    if (isAdmin && !allUsersLoaded && !allUsersLoadFailed) {
        await loadAllUsers();
    }
    if (!_hasUnresolvedNotifyUsers()) return [];
    return loadMissingNotifyUsers();
}



async function loadAllCompanies() {
    if (!isAdmin) return;
    try {
        const res = await apiFetch(`${API_BASE}/companies`);
        if (res.ok) {
            allCompanies = await res.json();
            populateDeviceCompanySelect();
            if (allCompanies.length > 0) {
                document.querySelector('.devices-table')?.classList.add('show-company-col');
            }
            if (typeof filterDevices === 'function') {
                filterDevices();
            } else if (typeof renderDeviceTable === 'function') {
                renderDeviceTable(devices);
            }
        }
    } catch (e) { console.error('Failed to load companies:', e); }
}

function onDeviceCompanyChange() {
    const companyId = parseInt(document.getElementById('deviceCompany').value) || null;
    renderDeviceUsersMultiSelect();
    populateDeviceSimCardSelect(null, editingDeviceId, companyId);
    _alertsOptionsLoadedForDevice = null;
    _alertsOptionsLoadedCompanyId = null;
    const alertsTab = document.getElementById('tab-alerts');
    if (alertsTab && alertsTab.classList.contains('active')) {
        _ensureAlertOptionsLoaded(editingDeviceId);
    }
}

function populateDeviceCompanySelect(selectedId) {
    const sel = document.getElementById('deviceCompany');
    if (!sel) return;
    sel.innerHTML = '<option value="">— None —</option>' +
        allCompanies.map(c => `<option value="${c.id}"${c.id === selectedId ? ' selected' : ''}>${_esc(c.name)}</option>`).join('');
}

async function loadSimCards() {
    if (!isAdmin && !(isCompanyAdmin && hasPermission('manage_sim_cards'))) {
        allSimCards = [];
        simCardsLoaded = false;
        return;
    }
    try {
        const res = await apiFetch(`${API_BASE}/sim-cards`);
        if (res.ok) {
            allSimCards = await res.json();
            simCardsLoaded = true;
        } else {
            simCardsLoaded = false;
        }
    } catch (e) {
        allSimCards = [];
        simCardsLoaded = false;
    }
}

function populateDeviceSimCardSelect(selectedSimId = null, currentDeviceId = null, companyId = null) {
    const sel = document.getElementById('deviceSimCard');
    if (!sel) return;

    // Filter SIM cards:
    // 1. Always include the SIM card currently assigned to this device (or explicitly selected)
    // 2. Otherwise must match target company (if specified) and be unassigned
    const targetComp = companyId != null ? parseInt(companyId, 10) : null;
    const available = allSimCards.filter(s => {
        if (currentDeviceId && _sameId(s.device_id, currentDeviceId)) return true;
        if (selectedSimId && _sameId(s.id, selectedSimId)) return true;
        if (targetComp && s.company_id && !_sameId(s.company_id, targetComp)) return false;
        return !s.device_id;
    });

    sel.innerHTML = '<option value="">— None (No SIM assigned) —</option>' +
        available.map(s => {
            const isSel = (selectedSimId && _sameId(s.id, selectedSimId)) || (currentDeviceId && _sameId(s.device_id, currentDeviceId));
            const label = `${_esc(s.phone_number)} (${_esc(s.provider_id)}${s.plan_name ? ' - ' + _esc(s.plan_name) : ''})`;
            return `<option value="${s.id}"${isSel ? ' selected' : ''}>${label}</option>`;
        }).join('');
}

// ================================================================
//  ASSIGNED USERS (GENERAL TAB MULTI-SELECT)
// ================================================================

function _getCurrentDeviceCompanyId() {
    if (isCompanyAdmin) {
        return parseInt(localStorage.getItem('company_id'), 10) || null;
    }
    if (isAdmin) {
        const compVal = document.getElementById('deviceCompany')?.value;
        return compVal ? parseInt(compVal, 10) : null;
    }
    if (editingDeviceId) {
        const d = devices.find(x => _sameId(x.id, editingDeviceId));
        if (d?.company_id) return parseInt(d.company_id, 10);
    }
    return parseInt(localStorage.getItem('company_id'), 10) || null;
}

function renderDeviceUsersMultiSelect() {
    const group = document.getElementById('deviceAssignedUsersGroup');
    if (!group) return;

    const companyId = _getCurrentDeviceCompanyId();
    const canManageUsers = hasAdminAccess;

    if (!canManageUsers || !companyId) {
        group.style.display = 'none';
        closeDeviceUsersDropdown();
        return;
    }

    const eligibleUsers = allUsers.filter(u =>
        !u.is_admin &&
        !u.is_company_admin &&
        _sameId(u.company_id, companyId)
    );

    if (!eligibleUsers.length) {
        group.style.display = 'none';
        closeDeviceUsersDropdown();
        return;
    }

    group.style.display = '';

    const eligibleIdSet = new Set(eligibleUsers.map(u => u.id));
    for (const uid of Array.from(deviceAssignedUserIds)) {
        if (!eligibleIdSet.has(uid)) {
            deviceAssignedUserIds.delete(uid);
        }
    }

    updateDeviceUsersSelectLabel(eligibleUsers);
    renderDeviceUsersOptionsList(eligibleUsers);
}

function updateDeviceUsersSelectLabel(eligibleUsers) {
    const labelEl = document.getElementById('deviceUsersSelectLabel');
    if (!labelEl) return;

    if (!eligibleUsers) {
        const companyId = _getCurrentDeviceCompanyId();
        eligibleUsers = allUsers.filter(u =>
            !u.is_admin &&
            !u.is_company_admin &&
            _sameId(u.company_id, companyId)
        );
    }

    const count = deviceAssignedUserIds.size;
    if (count === 0) {
        labelEl.textContent = 'Select users…';
        labelEl.classList.add('placeholder');
    } else if (count === 1) {
        const singleId = Array.from(deviceAssignedUserIds)[0];
        const u = eligibleUsers.find(x => _sameId(x.id, singleId)) || allUsers.find(x => _sameId(x.id, singleId));
        labelEl.textContent = u?.username || '1 user selected';
        labelEl.classList.remove('placeholder');
    } else if (count === eligibleUsers.length && eligibleUsers.length > 1) {
        labelEl.textContent = `All users selected (${count})`;
        labelEl.classList.remove('placeholder');
    } else {
        labelEl.textContent = `${count} users selected`;
        labelEl.classList.remove('placeholder');
    }
}

function renderDeviceUsersOptionsList(eligibleUsers) {
    const optionsContainer = document.getElementById('deviceUsersOptionsList');
    if (!optionsContainer) return;

    if (!eligibleUsers) {
        const companyId = _getCurrentDeviceCompanyId();
        eligibleUsers = allUsers.filter(u =>
            !u.is_admin &&
            !u.is_company_admin &&
            _sameId(u.company_id, companyId)
        );
    }

    if (!eligibleUsers.length) {
        optionsContainer.innerHTML = '<div class="multi-select-empty">No regular users in this company</div>';
        return;
    }

    const query = (document.getElementById('deviceUsersSearch')?.value || '').toLowerCase().trim();
    const filtered = query
        ? eligibleUsers.filter(u =>
            (u.username || '').toLowerCase().includes(query) ||
            (u.email || '').toLowerCase().includes(query)
          )
        : eligibleUsers;

    if (!filtered.length) {
        optionsContainer.innerHTML = '<div class="multi-select-empty">No matching users</div>';
        return;
    }

    const sorted = [...filtered].sort((a, b) =>
        (a.username || '').localeCompare(b.username || '', undefined, { numeric: true, sensitivity: 'base' })
    );

    optionsContainer.innerHTML = sorted.map(u => {
        const checked = deviceAssignedUserIds.has(u.id);
        return `
            <label class="multi-select-opt" onclick="event.stopPropagation()">
                <input type="checkbox" value="${u.id}" ${checked ? 'checked' : ''} onchange="toggleDeviceUserSelection(${u.id}, this.checked)">
                <span class="multi-select-opt-text">
                    <span class="multi-select-opt-name">${_esc(u.username)}</span>
                    ${u.email ? `<span class="multi-select-opt-email">${_esc(u.email)}</span>` : ''}
                </span>
            </label>
        `;
    }).join('');
}

function toggleDeviceUsersDropdown(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const wrap = document.getElementById('deviceUsersMultiSelect');
    if (!wrap) return;
    const isOpen = wrap.classList.contains('open');
    if (isOpen) {
        closeDeviceUsersDropdown();
    } else {
        openDeviceUsersDropdown();
    }
}

function openDeviceUsersDropdown() {
    const wrap = document.getElementById('deviceUsersMultiSelect');
    if (!wrap) return;
    wrap.classList.add('open');
    const searchInput = document.getElementById('deviceUsersSearch');
    if (searchInput) {
        searchInput.value = '';
        renderDeviceUsersOptionsList();
    }
}

function closeDeviceUsersDropdown() {
    const wrap = document.getElementById('deviceUsersMultiSelect');
    if (wrap) wrap.classList.remove('open');
}

function filterDeviceUsersDropdown() {
    renderDeviceUsersOptionsList();
}

function selectAllDeviceUsers(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const companyId = _getCurrentDeviceCompanyId();
    const eligibleUsers = allUsers.filter(u =>
        !u.is_admin &&
        !u.is_company_admin &&
        _sameId(u.company_id, companyId)
    );
    eligibleUsers.forEach(u => deviceAssignedUserIds.add(u.id));
    updateDeviceUsersSelectLabel(eligibleUsers);
    renderDeviceUsersOptionsList(eligibleUsers);
}

function clearAllDeviceUsers(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    deviceAssignedUserIds.clear();
    updateDeviceUsersSelectLabel();
    renderDeviceUsersOptionsList();
}

function toggleDeviceUserSelection(userId, checked) {
    if (checked) {
        deviceAssignedUserIds.add(userId);
    } else {
        deviceAssignedUserIds.delete(userId);
    }
    updateDeviceUsersSelectLabel();
}

async function loadDeviceAssignedUsers(deviceId) {
    try {
        const res = await apiFetch(`${API_BASE}/devices/${deviceId}/users`);
        if (res.ok) {
            const users = await res.json();
            deviceAssignedUserIds = new Set(users.map(u => u.id));
            initialDeviceAssignedUserIds = new Set(deviceAssignedUserIds);
        } else {
            deviceAssignedUserIds = new Set();
            initialDeviceAssignedUserIds = new Set();
        }
    } catch (e) {
        deviceAssignedUserIds = new Set();
        initialDeviceAssignedUserIds = new Set();
    }
    renderDeviceUsersMultiSelect();
    if (_deviceModalSnapshot) {
        _deviceModalSnapshot = _snapshotDeviceModal();
    }
}

async function syncDeviceUserAssignments(deviceId) {
    const toAdd = [];
    const toRemove = [];

    deviceAssignedUserIds.forEach(userId => {
        if (!initialDeviceAssignedUserIds.has(userId)) {
            toAdd.push(userId);
        }
    });

    initialDeviceAssignedUserIds.forEach(userId => {
        if (!deviceAssignedUserIds.has(userId)) {
            toRemove.push(userId);
        }
    });

    const requests = [
        ...toAdd.map(uid => apiFetch(`${API_BASE}/devices/${deviceId}/users?user_id=${uid}&action=add`, { method: 'POST' })),
        ...toRemove.map(uid => apiFetch(`${API_BASE}/devices/${deviceId}/users?user_id=${uid}&action=remove`, { method: 'POST' })),
    ];

    if (requests.length > 0) {
        await Promise.allSettled(requests);
    }
}

const loadUsersForDevice = loadDeviceAssignedUsers;


