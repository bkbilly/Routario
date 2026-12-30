// API_BASE is defined in config.js
const USER_ID          = parseInt(localStorage.getItem('user_id') || 1);
const IS_ADMIN         = localStorage.getItem('is_admin') === 'true';
const IS_COMPANY_ADMIN = localStorage.getItem('is_company_admin') === 'true';
const MY_COMPANY_ID    = parseInt(localStorage.getItem('company_id') || '0') || null;
let channels = [];
let editingChannelIndex = -1;
let webhooks = [];
let profileUser = null;
let passkeys = [];
let profileMfaSetupPending = false;
let settingsApiKeys = [];
let settingsApiKeyScopesLoaded = false;
let notificationSort = { col: 'name', dir: 1 };
let webhookSort = { col: 'url', dir: 1 };
let settingsApiKeySort = { col: 'name', dir: 1 };
let currentSettingsTab = 'profile';
const SETTINGS_TABS = ['profile', 'users', 'tickets', 'webhooks', 'apiKeys', 'backups', 'system'].map(name => ({
    name,
    panelId: `settings-section-${name}`,
    tabId: 'settingsTab' + name.charAt(0).toUpperCase() + name.slice(1),
}));

function settingsEsc(value) {
    return RoutarioUI.escapeHtml(value);
}

function settingsCompareValues(a, b, dir = 1) {
    const av = a === null || a === undefined || a === '' ? null : a;
    const bv = b === null || b === undefined || b === '' ? null : b;
    if (av === null && bv === null) return 0;
    if (av === null) return 1;
    if (bv === null) return -1;

    if (av instanceof Date || bv instanceof Date) {
        const at = av instanceof Date ? av.getTime() : new Date(av).getTime();
        const bt = bv instanceof Date ? bv.getTime() : new Date(bv).getTime();
        return ((Number.isNaN(at) ? 0 : at) - (Number.isNaN(bt) ? 0 : bt)) * dir;
    }

    if (typeof av === 'number' && typeof bv === 'number') {
        return (av - bv) * dir;
    }

    return String(av).localeCompare(String(bv), undefined, { numeric: true, sensitivity: 'base' }) * dir;
}

function settingsToggleSort(sortState, col) {
    return RoutarioTables.toggleNumericSort(sortState.col, sortState.dir, col);
}

function generateChannelId() {
    return 'nc_' + Date.now().toString(36) + Math.random().toString(36).substring(2, 6);
}

function sortNotificationChannels(col) {
    notificationSort = settingsToggleSort(notificationSort, col);
    renderChannels();
}

function sortWebhooks(col) {
    webhookSort = settingsToggleSort(webhookSort, col);
    renderWebhooks();
}

function sortSettingsApiKeys(col) {
    settingsApiKeySort = settingsToggleSort(settingsApiKeySort, col);
    renderSettingsApiKeys();
}

document.addEventListener('DOMContentLoaded', async () => {
    checkLogin();
    await permissionsReady;
    loadSettings();
    applySettingsPermissions();

    if ((IS_ADMIN || IS_COMPANY_ADMIN) && hasPermission('manage_backups')) {
        const backupsTab = document.getElementById('settingsTabBackups');
        if (backupsTab) backupsTab.style.display = '';
        const backupSection = document.getElementById('backupSection');
        if (backupSection) backupSection.style.display = '';
    }
    if (IS_ADMIN) {
        const ch = document.getElementById('userCompanyHeader');
        if (ch) ch.style.display = '';
        const sysTab = document.getElementById('settingsTabSystem');
        if (sysTab) sysTab.style.display = '';
    }
    const hash = normalizeSettingsTab(RoutarioTabs.hashValue());
    switchSettingsTab(['profile', 'users', 'tickets', 'webhooks', 'apiKeys', 'backups', 'system'].includes(hash) ? hash : currentSettingsTab, false);
});

document.addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (typeof closeQrZoomModal === 'function') closeQrZoomModal();
    if (typeof closeChannelModal === 'function') closeChannelModal();
    if (typeof closeWebhookModal === 'function') closeWebhookModal();
    if (typeof rtpCloseCreateTicketModal === 'function') rtpCloseCreateTicketModal();
    if (typeof rtpCloseTicketModal === 'function') rtpCloseTicketModal();
    if (typeof closeApiKeyModal === 'function') closeApiKeyModal();
    if (typeof closeEditApiKeyModal === 'function') closeEditApiKeyModal();
    if (typeof closeUserModal === 'function') closeUserModal();
    if (typeof usrCloseAssignModal === 'function') usrCloseAssignModal();
    if (typeof usrCloseNotifyModal === 'function') usrCloseNotifyModal();
    if (typeof closeUploadMapModal === 'function') closeUploadMapModal();
    if (typeof closeEditMapModal === 'function') closeEditMapModal();
    if (typeof closePreviewMapModal === 'function') closePreviewMapModal();
});

window.addEventListener('click', e => {
    if (e.target.classList && e.target.classList.contains('modal')) {
        if (e.target.id === 'qrZoomModal' && typeof closeQrZoomModal === 'function') closeQrZoomModal();
        else if (e.target.id === 'editApiKeyModal' && typeof closeEditApiKeyModal === 'function') closeEditApiKeyModal();
        else if (e.target.id === 'apiKeyModal' && typeof closeApiKeyModal === 'function') closeApiKeyModal();
        else if (e.target.id === 'webhookModal' && typeof closeWebhookModal === 'function') closeWebhookModal();
        else if (e.target.id === 'notificationChannelModal' && typeof closeChannelModal === 'function') closeChannelModal();
        else if (e.target.id === 'ticketModal' && typeof rtpCloseTicketModal === 'function') rtpCloseTicketModal();
        else if (e.target.id === 'ticketCreateModal' && typeof rtpCloseCreateTicketModal === 'function') rtpCloseCreateTicketModal();
        else if (e.target.id === 'userModal' && typeof closeUserModal === 'function') closeUserModal();
        else if (e.target.id === 'assignVehiclesModal' && typeof usrCloseAssignModal === 'function') usrCloseAssignModal();
        else if (e.target.id === 'notifySettingsModal' && typeof usrCloseNotifyModal === 'function') usrCloseNotifyModal();
        else if (e.target.id === 'uploadMapModal' && typeof closeUploadMapModal === 'function') closeUploadMapModal();
        else if (e.target.id === 'editMapModal' && typeof closeEditMapModal === 'function') closeEditMapModal();
        else if (e.target.id === 'previewMapModal' && typeof closePreviewMapModal === 'function') closePreviewMapModal();
    }
});

function switchSettingsTab(name, pushState = true) {
    name = normalizeSettingsTab(name);
    const fallback = 'profile';
    const sections = ['profile', 'tickets', 'webhooks', 'apiKeys', 'backups', 'system'];
    if (!sections.includes(name)) name = fallback;
    if (name === 'tickets' && !hasPermission('manage_tickets')) name = fallback;
    if (name === 'webhooks' && !hasPermission('manage_webhooks')) name = fallback;
    if (name === 'backups' && !((IS_ADMIN || IS_COMPANY_ADMIN) && hasPermission('manage_backups'))) name = fallback;
    if (name === 'apiKeys' && !hasPermission('manage_api_keys')) name = fallback;
    if (name === 'system' && !IS_ADMIN) name = fallback;
    currentSettingsTab = name;
    RoutarioTabs.activate(SETTINGS_TABS, name);
    if (pushState) RoutarioTabs.replaceHash(name);
    if (name === 'profile') initProfileSection();
    if (name === 'tickets') rtpInitTickets();
    if (name === 'apiKeys') initSettingsApiKeys();
    if (name === 'system') {
        loadSystemSettings();
        if (typeof loadOfflineMapsAdmin === 'function') loadOfflineMapsAdmin();
    }
    if (name !== 'system') {
        const bubble = document.getElementById('systemSaveFloatingBubble');
        if (bubble) bubble.style.display = 'none';
    }
    updateSettingsGearAction(name);
}

function normalizeSettingsTab(name) {
    return name === 'admin' ? 'backups' : name;
}

function applySettingsPermissions() {
    const ticketsTab = document.getElementById('settingsTabTickets');
    if (ticketsTab) ticketsTab.style.display = hasPermission('manage_tickets') ? '' : 'none';
    const webhooksTab = document.getElementById('settingsTabWebhooks');
    if (webhooksTab) webhooksTab.style.display = hasPermission('manage_webhooks') ? '' : 'none';
    const apiTab = document.getElementById('settingsTabApiKeys');
    if (apiTab) apiTab.style.display = hasPermission('manage_api_keys') ? '' : 'none';
    const backupTab = document.getElementById('settingsTabBackups');
    if (backupTab) backupTab.style.display = ((IS_ADMIN || IS_COMPANY_ADMIN) && hasPermission('manage_backups')) ? '' : 'none';
    const sysTab = document.getElementById('settingsTabSystem');
    if (sysTab) sysTab.style.display = IS_ADMIN ? '' : 'none';
}

function closeSettingsGearMenu() {
    document.getElementById('snDropdown')?.classList.remove('open');
    document.getElementById('snGearBtn')?.classList.remove('active');
}

window.addEventListener('settingsnav:ready', () => {
    updateSettingsGearAction();
});

function updateSettingsGearAction(name = currentSettingsTab) {
    const el = document.getElementById('snSettingsAction');
    if (!el) return;
    const actions = {
        webhooks: hasPermission('manage_webhooks') ? {
            label: 'Add Webhook',
            icon: 'mdi-link-plus',
            fn: 'openWebhookModal()',
        } : null,
        tickets: {
            label: 'New Ticket',
            icon: 'mdi-ticket-confirmation-outline',
            fn: 'rtpOpenCreateTicketModal()',
        },
        apiKeys: hasPermission('manage_api_keys') ? {
            label: 'Create API Key',
            icon: 'mdi-key-plus',
            fn: 'openApiKeyModal()',
        } : null,
        system: IS_ADMIN ? {
            label: 'Upload Map',
            icon: 'mdi-map-plus',
            fn: 'openUploadMapModal()',
        } : null,
    };
    const action = actions[name];
    const primary = action
        ? `<button class="header-menu-item" onclick="${action.fn}; closeSettingsGearMenu()"><span class="header-menu-item-icon"><i class="mdi ${action.icon}" style="font-size:15px;"></i></span><span>${settingsEsc(action.label)}</span></button>`
        : '';
    const notify = name === 'users' && hasPermission('manage_users')
        ? `<button class="header-menu-item" onclick="usrOpenNotifyModal(); closeSettingsGearMenu()"><span class="header-menu-item-icon"><i class="mdi mdi-bell" style="font-size:15px;"></i></span><span>Send Notification</span></button>`
        : '';
    el.innerHTML = primary + notify;
}

window.addEventListener('hashchange', () => {
    const hash = normalizeSettingsTab(RoutarioTabs.hashValue());
    switchSettingsTab(hash || currentSettingsTab, false);
});

async function loadSettings() {
    try {
        let user = await permissionsReady;
        if (!user) {
            const res = await apiFetch(`${API_BASE}/users/${USER_ID}`);
            if (!res.ok) {
                const error = await res.json();
                throw new Error(error.detail || 'Failed to load user data');
            }
            user = await res.json();
        }

        profileUser = user;
        renderProfile();

        webhooks = user.webhook_urls || [];
        renderWebhooks();

        channels = (user.notification_channels || []).map(ch => ({
            id: ch.id || generateChannelId(),
            name: ch.name || '',
            url: ch.url || ''
        }));
        renderChannels();

    } catch (error) {
        console.error('Settings load error:', error);
        showAlert(error.message, 'error');
    }
}

function renderProfile() {
    if (!profileUser) return;
    const avatarImg = document.getElementById('profileAvatarImg');
    if (avatarImg) {
        avatarImg.src = profileUser.avatar_url || 'https://www.gravatar.com/avatar/?d=wavatar';
    }
    const resetBtn = document.getElementById('profileAvatarResetBtn');
    if (resetBtn) {
        const isCustom = Boolean(profileUser.avatar_filename) || (Boolean(profileUser.avatar_url) && profileUser.avatar_url.includes('/uploads/avatars/'));
        resetBtn.style.display = isCustom ? 'inline-flex' : 'none';
    }
    document.getElementById('profileUsername').value = profileUser.username || '';
    document.getElementById('profileEmail').value = profileUser.email || '';
    const phoneEl = document.getElementById('profilePhone');
    if (phoneEl) phoneEl.value = profileUser.phone_number || '';
    document.getElementById('profilePassword').value = '';
    document.getElementById('profileUnits').value = profileUser.units || 'metric';
    const themeEl = document.getElementById('profileTheme');
    if (themeEl) themeEl.value = profileUser.theme || 'dark';
    const compactEl = document.getElementById('profileSidebarCompact');
    if (compactEl) {
        const isCompact = profileUser.sidebar_compact != null
            ? Boolean(profileUser.sidebar_compact)
            : (localStorage.getItem('sidebar_compact') === 'true');
        compactEl.value = isCompact ? 'true' : 'false';
    }
    const timeFmtEl = document.getElementById('profileTimeFormat');
    if (timeFmtEl) {
        timeFmtEl.value = profileUser.time_format || localStorage.getItem('time_format') || 'auto';
    }
    const dateFmtEl = document.getElementById('profileDateFormat');
    if (dateFmtEl) {
        dateFmtEl.value = profileUser.date_format || localStorage.getItem('date_format') || 'auto';
    }
    const breadcrumbEl = document.getElementById('profileBreadcrumbs');
    if (breadcrumbEl) {
        breadcrumbEl.value = localStorage.getItem('map_breadcrumb_points') || '10';
    }
    renderProfileCurrencyOptions(profileUser.currency || 'EUR');
    const langEl = document.getElementById('profileLanguage');
    if (langEl && typeof window.populateLanguageSelect === 'function') {
        window.populateLanguageSelect(langEl, profileUser.language || localStorage.getItem('language') || 'en');
    }
    const supported = Boolean(window.PublicKeyCredential);
    const note = document.getElementById('passkeySupportNote');
    const btn = document.getElementById('passkeyRegisterBtn');
    if (note) note.style.display = supported ? 'none' : '';
    if (btn) btn.disabled = !supported;
}

function renderProfileCurrencyOptions(selected = 'EUR') {
    const select = document.getElementById('profileCurrency');
    if (!select) return;
    const options = typeof CURRENCY_OPTIONS !== 'undefined' ? CURRENCY_OPTIONS : [['EUR', 'Euro (€)']];
    select.innerHTML = options.map(([code, label]) => `<option value="${settingsEsc(code)}" ${code === selected ? 'selected' : ''}>${settingsEsc(label)}</option>`).join('');
}

function triggerProfileAvatarUpload() {
    const fileInput = document.getElementById('profileAvatarFileInput');
    if (fileInput) fileInput.click();
}

async function handleProfileAvatarUpload(input) {
    if (!input.files || !input.files[0]) return;
    const file = input.files[0];
    const formData = new FormData();
    formData.append('file', file);
    try {
        const res = await apiFetch(`${API_BASE}/users/${USER_ID}/avatar`, {
            method: 'POST',
            body: formData,
        });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || 'Failed to upload avatar');
        }
        const data = await res.json();
        showAlert('Avatar updated successfully', 'success');
        if (profileUser) {
            profileUser.avatar_url = data.avatar_url;
            profileUser.avatar_filename = data.avatar_filename;
        }
        localStorage.setItem('avatar_url', data.avatar_url);
        renderProfile();
        const displayUrl = `${data.avatar_url}?v=${Date.now()}`;
        const snImg = document.getElementById('snMenuAvatarImg');
        if (snImg) {
            snImg.src = displayUrl;
            snImg.style.display = 'block';
        }
        const profileImg = document.getElementById('profileAvatarImg');
        if (profileImg) {
            profileImg.src = displayUrl;
        }
    } catch (err) {
        showAlert(err.message || 'Failed to upload avatar', 'error');
    } finally {
        input.value = '';
    }
}

async function resetProfileAvatar() {
    try {
        const res = await apiFetch(`${API_BASE}/users/${USER_ID}/avatar`, {
            method: 'DELETE',
        });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || 'Failed to reset avatar');
        }
        const data = await res.json();
        showAlert('Reverted to Gravatar', 'success');
        if (profileUser) {
            profileUser.avatar_url = data.avatar_url;
            profileUser.avatar_filename = null;
        }
        localStorage.setItem('avatar_url', data.avatar_url);
        renderProfile();
        const snImg = document.getElementById('snMenuAvatarImg');
        if (snImg) {
            snImg.src = data.avatar_url;
        }
    } catch (err) {
        showAlert(err.message || 'Failed to reset avatar', 'error');
    }
}

window.addEventListener('routario:currencyrateschange', () => {
    const select = document.getElementById('profileCurrency');
    if (select) renderProfileCurrencyOptions(select.value || 'EUR');
});

async function initProfileSection() {
    renderProfile();
    const langEl = document.getElementById('profileLanguage');
    if (langEl && !langEl.dataset.langBound) {
        langEl.dataset.langBound = 'true';
        langEl.addEventListener('change', (e) => {
            if (typeof window.setLanguage === 'function') {
                window.setLanguage(e.target.value, { persistApi: false });
            }
        });
    }
    const themeEl = document.getElementById('profileTheme');
    if (themeEl && !themeEl.dataset.themeBound) {
        themeEl.dataset.themeBound = 'true';
        themeEl.addEventListener('change', (e) => {
            if (typeof applyTheme === 'function') {
                applyTheme(e.target.value);
            }
        });
    }
    const compactEl = document.getElementById('profileSidebarCompact');
    if (compactEl && !compactEl.dataset.compactBound) {
        compactEl.dataset.compactBound = 'true';
        compactEl.addEventListener('change', (e) => {
            if (typeof applySidebarCompact === 'function') {
                applySidebarCompact(e.target.value === 'true');
            }
        });
    }
    await initProfileMfaPanel();
    await loadPasskeys();
}

async function saveProfile() {
    const themeEl = document.getElementById('profileTheme');
    const compactEl = document.getElementById('profileSidebarCompact');
    const isCompact = compactEl ? compactEl.value === 'true' : false;
    const timeFmtEl = document.getElementById('profileTimeFormat');
    const dateFmtEl = document.getElementById('profileDateFormat');
    const timeFormat = timeFmtEl ? timeFmtEl.value : (profileUser?.time_format || 'auto');
    const dateFormat = dateFmtEl ? dateFmtEl.value : (profileUser?.date_format || 'auto');
    const langEl = document.getElementById('profileLanguage');
    const language = langEl ? langEl.value : (profileUser?.language || localStorage.getItem('language') || 'en');
    const phoneEl = document.getElementById('profilePhone');
    const payload = {
        email: document.getElementById('profileEmail').value.trim(),
        phone_number: phoneEl ? (phoneEl.value.trim() || null) : null,
        units: document.getElementById('profileUnits').value,
        currency: document.getElementById('profileCurrency').value,
        language,
        theme: themeEl ? themeEl.value : (profileUser?.theme || 'dark'),
        sidebar_compact: isCompact,
        time_format: timeFormat,
        date_format: dateFormat,
    };
    const password = document.getElementById('profilePassword').value;
    if (password) payload.password = password;

    const btn = document.getElementById('profileSaveBtn');
    const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
    btn.disabled = true;
    btn.innerHTML = `<i class="mdi mdi-loading mdi-spin"></i> ${_tr('common.saving', 'Saving')}`;
    try {
        const saved = await settingsJson(`${API_BASE}/users/${USER_ID}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
        });
        profileUser = saved;
        if (saved.email) localStorage.setItem('email', saved.email);
        if (saved.avatar_url) localStorage.setItem('avatar_url', saved.avatar_url);
        localStorage.setItem('units', saved.units || payload.units);
        localStorage.setItem('currency', saved.currency || payload.currency);
        localStorage.setItem('language', saved.language || payload.language);
        if (typeof window.setLanguage === 'function') {
            window.setLanguage(saved.language || payload.language, { persistApi: false });
        }
        localStorage.setItem('theme', saved.theme || payload.theme);
        localStorage.setItem('sidebar_compact', saved.sidebar_compact != null ? (saved.sidebar_compact ? 'true' : 'false') : (isCompact ? 'true' : 'false'));
        localStorage.setItem('time_format', saved.time_format || timeFormat);
        localStorage.setItem('date_format', saved.date_format || dateFormat);
        const breadcrumbEl = document.getElementById('profileBreadcrumbs');
        const breadcrumbPoints = breadcrumbEl ? breadcrumbEl.value : '10';
        localStorage.setItem('map_breadcrumb_points', breadcrumbPoints);
        if (typeof applyTheme === 'function') {
            applyTheme(saved.theme || payload.theme);
        }
        if (typeof applySidebarCompact === 'function') {
            applySidebarCompact(saved.sidebar_compact != null ? saved.sidebar_compact : isCompact);
        }
        window.dispatchEvent(new Event('routario:currencychange'));
        window.dispatchEvent(new Event('routario:datetimeformatchange'));
        window.dispatchEvent(new CustomEvent('routario:breadcrumbchange', { detail: { points: breadcrumbPoints } }));
        renderProfile();
        showAlert(_tr('settings.profile.saved', 'Profile saved'), 'success');
    } catch (e) {
        showAlert(e.message || _tr('settings.profile.saveFailed', 'Profile save failed'), 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = `<i class="mdi mdi-content-save"></i> ${_tr('settings.profile.saveAccount', 'Save Account')}`;
    }
}

function b64urlToBuffer(value) {
    const padding = '='.repeat((4 - value.length % 4) % 4);
    const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    return Uint8Array.from(raw, c => c.charCodeAt(0)).buffer;
}

function bufferToB64url(buffer) {
    const bytes = new Uint8Array(buffer || []);
    let raw = '';
    bytes.forEach(b => { raw += String.fromCharCode(b); });
    return btoa(raw).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function parsePasskeyOptions(optionsJson, mode) {
    const options = typeof optionsJson === 'string' ? JSON.parse(optionsJson) : optionsJson;
    options.challenge = b64urlToBuffer(options.challenge);
    if (mode === 'create') {
        options.user.id = b64urlToBuffer(options.user.id);
        options.excludeCredentials = (options.excludeCredentials || []).map(c => ({ ...c, id: b64urlToBuffer(c.id) }));
    } else {
        options.allowCredentials = (options.allowCredentials || []).map(c => ({ ...c, id: b64urlToBuffer(c.id) }));
    }
    return options;
}

function passkeyCredentialToJson(credential) {
    const response = credential.response;
    const data = {
        id: credential.id,
        rawId: bufferToB64url(credential.rawId),
        type: credential.type,
        clientExtensionResults: credential.getClientExtensionResults ? credential.getClientExtensionResults() : {},
        response: {
            clientDataJSON: bufferToB64url(response.clientDataJSON),
        },
    };
    if (credential.authenticatorAttachment) data.authenticatorAttachment = credential.authenticatorAttachment;
    if (response.attestationObject) data.response.attestationObject = bufferToB64url(response.attestationObject);
    if (response.authenticatorData) data.response.authenticatorData = bufferToB64url(response.authenticatorData);
    if (response.signature) data.response.signature = bufferToB64url(response.signature);
    if (response.userHandle) data.response.userHandle = bufferToB64url(response.userHandle);
    return data;
}

async function loadPasskeys() {
    const list = document.getElementById('passkeyList');
    if (!list) return;
    list.innerHTML = '<div class="profile-passkey-state">Loading passkeys...</div>';
    try {
        passkeys = await settingsJson(`${API_BASE}/passkeys`);
        localStorage.setItem('routario_has_passkeys', (Array.isArray(passkeys) && passkeys.length > 0) ? 'true' : 'false');
        renderPasskeys();
        renderBiometricLockSettings();
    } catch (e) {
        list.innerHTML = `<div class="profile-passkey-state">${settingsEsc(e.message || 'Unable to load passkeys')}</div>`;
        renderBiometricLockSettings();
    }
}

function renderBiometricLockSettings() {
    const toggle = document.getElementById('biometricLockToggle');
    const options = document.getElementById('biometricLockOptions');
    const timeoutSelect = document.getElementById('biometricLockTimeout');
    const notice = document.getElementById('appLockPasskeyNotice');
    const panelTitle = document.getElementById('appLockPanelTitle');
    const panelDesc = document.getElementById('appLockPanelDesc');

    if (!toggle) return;

    const hasKeys = Array.isArray(passkeys) && passkeys.length > 0;
    localStorage.setItem('routario_has_passkeys', hasKeys ? 'true' : 'false');

    const hasPin = Boolean(localStorage.getItem('routario_app_lock_pin_hash'));
    const isEnabled = localStorage.getItem('routario_biometric_lock_enabled') === 'true';
    const timeout = localStorage.getItem('routario_biometric_lock_timeout') || '0';

    toggle.checked = isEnabled && hasPin;
    if (timeoutSelect) timeoutSelect.value = timeout;

    if (options) {
        options.style.display = toggle.checked ? 'block' : 'none';
    }

    if (notice) {
        notice.style.display = hasKeys ? 'none' : 'block';
    }

    if (panelTitle) {
        panelTitle.textContent = hasKeys ? 'Biometric & PIN App Lock' : 'PIN App Lock';
    }
    if (panelDesc) {
        panelDesc.textContent = hasKeys
            ? 'Require Face ID, Touch ID, or PIN every time the app opens or returns from background.'
            : 'Require your PIN every time the app opens or returns from background.';
    }

    if (isEnabled && !hasPin) {
        localStorage.setItem('routario_biometric_lock_enabled', 'false');
    }
}

let _appLockPinModalMode = 'setup';

function openAppLockPinModal(mode = 'setup') {
    _appLockPinModalMode = mode;
    const modal = document.getElementById('appLockPinModal');
    const title = document.getElementById('appLockPinModalTitle');
    const desc = document.getElementById('appLockPinModalDesc');
    const newInput = document.getElementById('appLockNewPin');
    const confInput = document.getElementById('appLockConfirmPin');
    const err = document.getElementById('appLockPinModalError');
    const newLabel = document.getElementById('appLockNewPinLabel');

    if (!modal) return;

    if (newInput) newInput.value = '';
    if (confInput) confInput.value = '';
    if (err) err.style.display = 'none';

    if (mode === 'change') {
        if (title) title.textContent = 'Change Backup PIN';
        if (desc) desc.textContent = 'Enter a new 4 to 8 digit backup PIN.';
        if (newLabel) newLabel.textContent = 'New PIN (4 to 8 digits)';
    } else {
        if (title) title.textContent = 'Set Backup PIN';
        if (desc) desc.textContent = 'Setting a backup PIN is mandatory when enabling biometrics so you can quickly unlock without having to log in again.';
        if (newLabel) newLabel.textContent = 'PIN (4 to 8 digits)';
    }

    modal.classList.add('active');
    setTimeout(() => {
        if (newInput) newInput.focus();
    }, 100);
}

function closeAppLockPinModal() {
    const modal = document.getElementById('appLockPinModal');
    if (modal) modal.classList.remove('active');
    renderBiometricLockSettings();
}

async function submitAppLockPin() {
    const newInput = document.getElementById('appLockNewPin');
    const confInput = document.getElementById('appLockConfirmPin');
    const err = document.getElementById('appLockPinModalError');
    const btn = document.getElementById('saveAppLockPinBtn');

    if (err) err.style.display = 'none';

    const newPin = (newInput ? newInput.value : '').trim();
    const confPin = (confInput ? confInput.value : '').trim();

    if (!newPin || newPin.length < 4 || newPin.length > 8 || !/^\d+$/.test(newPin)) {
        if (err) { err.textContent = 'PIN must be between 4 and 8 digits'; err.style.display = 'block'; }
        if (newInput) newInput.focus();
        return;
    }

    if (newPin !== confPin) {
        if (err) { err.textContent = 'PIN confirmation does not match'; err.style.display = 'block'; }
        if (confInput) confInput.focus();
        return;
    }

    btn.disabled = true;
    try {
        if (window.RoutarioAppLock && typeof window.RoutarioAppLock.setPin === 'function') {
            await window.RoutarioAppLock.setPin(newPin);
        } else {
            const salt = (window.RoutarioAppLock && typeof window.RoutarioAppLock.generateSalt === 'function')
                ? window.RoutarioAppLock.generateSalt()
                : Math.random().toString(36).substring(2, 18);
            let hash = '';
            if (window.RoutarioAppLock && typeof window.RoutarioAppLock.hashPin === 'function') {
                hash = await window.RoutarioAppLock.hashPin(newPin, salt);
            } else if (window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === 'function') {
                const encoder = new TextEncoder();
                const data = encoder.encode(salt + ':' + newPin);
                const hashBuffer = await window.crypto.subtle.digest('SHA-256', data);
                hash = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
            } else {
                hash = salt + ':' + newPin;
            }
            localStorage.setItem('routario_app_lock_pin_salt', salt);
            localStorage.setItem('routario_app_lock_pin_hash', hash);
        }

        if (_appLockPinModalMode === 'setup') {
            localStorage.setItem('routario_biometric_lock_enabled', 'true');
            sessionStorage.setItem('routario_biometric_unlocked', 'true');
            localStorage.setItem('routario_biometric_last_active', String(Date.now()));
            const hasKeys = localStorage.getItem('routario_has_passkeys') === 'true';
            showAlert(hasKeys ? 'Backup PIN set and Biometric App Lock enabled' : 'PIN set and App Lock enabled', 'success');
        } else {
            showAlert('PIN updated successfully', 'success');
        }

        const modal = document.getElementById('appLockPinModal');
        if (modal) modal.classList.remove('active');
        renderBiometricLockSettings();
    } catch (e) {
        if (err) { err.textContent = e.message || 'Failed to save PIN'; err.style.display = 'block'; }
    } finally {
        btn.disabled = false;
    }
}

async function toggleBiometricLockSetting(enabled) {
    const toggle = document.getElementById('biometricLockToggle');
    const options = document.getElementById('biometricLockOptions');

    if (enabled) {
        // PIN is mandatory when enabling
        const hasPin = Boolean(localStorage.getItem('routario_app_lock_pin_hash'));
        if (!hasPin) {
            if (toggle) toggle.checked = false;
            openAppLockPinModal('setup');
            return;
        }

        localStorage.setItem('routario_biometric_lock_enabled', 'true');
        sessionStorage.setItem('routario_biometric_unlocked', 'true');
        localStorage.setItem('routario_biometric_last_active', String(Date.now()));

        const hasKeys = localStorage.getItem('routario_has_passkeys') === 'true';
        showAlert(hasKeys ? 'Biometric & PIN app lock enabled' : 'PIN app lock enabled', 'success');

        if (options) options.style.display = 'block';
    } else {
        localStorage.setItem('routario_biometric_lock_enabled', 'false');
        showAlert('App lock disabled', 'info');
        if (options) options.style.display = 'none';
    }
}

function updateBiometricLockTimeoutSetting(val) {
    localStorage.setItem('routario_biometric_lock_timeout', String(val));
    showAlert('Auto-lock timeout updated', 'success');
}

function renderPasskeys() {
    const list = document.getElementById('passkeyList');
    if (!list) return;
    if (!passkeys.length) {
        list.innerHTML = '<div class="profile-passkey-state">No passkeys registered.</div>';
        return;
    }
    list.innerHTML = passkeys.map(k => `
        <div class="profile-passkey-row">
            <div class="profile-passkey-info">
                <div class="profile-passkey-name">${settingsEsc(k.name || 'Passkey')}</div>
                <div class="profile-passkey-meta">Last used: ${k.last_used_at ? formatDateToLocal(k.last_used_at) : 'Never'}</div>
            </div>
            <div class="profile-passkey-actions">
                <button type="button" class="btn btn-secondary btn-small" onclick="renamePasskey(${k.id})" title="Rename"><i class="mdi mdi-pencil"></i></button>
                <button type="button" class="btn btn-danger btn-small" onclick="deletePasskey(${k.id})" title="Remove"><i class="mdi mdi-delete"></i></button>
            </div>
        </div>
    `).join('');
}

async function registerPasskey() {
    if (!window.PublicKeyCredential) {
        showAlert('Passkeys are not supported by this browser', 'error');
        return;
    }
    const name = prompt('Name this passkey', navigator.userAgent.includes('Mobile') ? 'Mobile passkey' : 'Passkey');
    if (name === null) return;
    const btn = document.getElementById('passkeyRegisterBtn');
    btn.disabled = true;
    btn.innerHTML = '<i class="mdi mdi-loading mdi-spin"></i> Waiting';
    try {
        const challenge = await settingsJson(`${API_BASE}/passkeys/register/options`, { method: 'POST' });
        const credential = await navigator.credentials.create({
            publicKey: parsePasskeyOptions(challenge.options, 'create'),
        });
        await settingsJson(`${API_BASE}/passkeys/register/verify`, {
            method: 'POST',
            body: JSON.stringify({
                state: challenge.state,
                credential: passkeyCredentialToJson(credential),
                name: name.trim() || null,
            }),
        });
        showAlert('Passkey added', 'success');
        await loadPasskeys();
    } catch (e) {
        showAlert(e.name === 'NotAllowedError' ? 'Passkey registration was cancelled' : (e.message || 'Passkey registration failed'), 'error');
    } finally {
        btn.disabled = false;
        btn.innerHTML = '<i class="mdi mdi-fingerprint"></i> Add Passkey';
    }
}

async function deletePasskey(id) {
    if (!confirm('Remove this passkey?')) return;
    try {
        await settingsJson(`${API_BASE}/passkeys/${id}`, { method: 'DELETE' });
        await loadPasskeys();
        showAlert('Passkey removed', 'success');
    } catch (e) {
        showAlert(e.message || 'Unable to remove passkey', 'error');
    }
}

async function renamePasskey(id) {
    const key = passkeys.find(k => k.id === id);
    const name = prompt('Passkey name', key?.name || 'Passkey');
    if (name === null) return;
    try {
        await settingsJson(`${API_BASE}/passkeys/${id}`, {
            method: 'PATCH',
            body: JSON.stringify({ name: name.trim() || 'Passkey' }),
        });
        await loadPasskeys();
        showAlert('Passkey renamed', 'success');
    } catch (e) {
        showAlert(e.message || 'Unable to rename passkey', 'error');
    }
}

async function initProfileMfaPanel() {
    profileMfaSetupPending = false;
    document.getElementById('profileMfaSetupBox').style.display = 'none';
    document.getElementById('profileMfaSetupBox').innerHTML = '';
    document.getElementById('profileMfaCode').value = '';
    renderProfileMfaControls(false, true, 'Loading MFA status...');
    try {
        const status = await settingsJson(`${API_BASE}/mfa/status`);
        renderProfileMfaControls(Boolean(status.enabled));
    } catch (e) {
        renderProfileMfaControls(false, true, e.message || 'Unable to load MFA status');
    }
}

let _currentMfaProvisioningUri = null;

function renderProfileMfaControls(enabled, disabled = false, message = null) {
    const statusEl = document.getElementById('profileMfaStatus');
    const codeGroup = document.getElementById('profileMfaCodeGroup');
    const codeLabel = document.getElementById('profileMfaCodeLabel');
    const setupBtn = document.getElementById('profileMfaSetupBtn');
    const cancelBtn = document.getElementById('profileMfaCancelBtn');
    const enableBtn = document.getElementById('profileMfaEnableBtn');
    const disableBtn = document.getElementById('profileMfaDisableBtn');
    const setupBox = document.getElementById('profileMfaSetupBox');
    if (!statusEl || !codeGroup || !setupBtn || !enableBtn || !disableBtn) return;

    const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
    statusEl.textContent = message || (enabled ? _tr('settings.profile.mfaEnabled', 'MFA is enabled for your account.') : _tr('settings.profile.mfaDisabled', 'MFA is not enabled for your account.'));
    setupBtn.disabled = disabled;
    if (cancelBtn) cancelBtn.disabled = disabled;
    enableBtn.disabled = disabled;
    disableBtn.disabled = disabled;

    if (enabled) {
        setupBtn.style.display = 'none';
        if (cancelBtn) cancelBtn.style.display = 'none';
        enableBtn.style.display = 'none';
        disableBtn.style.display = 'inline-flex';
        codeGroup.style.display = '';
        codeLabel.textContent = _tr('auth.mfaCode', 'Authenticator or Recovery Code');
        if (setupBox) setupBox.style.display = 'none';
    } else if (profileMfaSetupPending) {
        setupBtn.style.display = 'none';
        if (cancelBtn) cancelBtn.style.display = 'inline-flex';
        enableBtn.style.display = 'inline-flex';
        disableBtn.style.display = 'none';
        codeGroup.style.display = '';
        codeLabel.textContent = 'Authenticator Code';
    } else {
        setupBtn.style.display = 'inline-flex';
        if (cancelBtn) cancelBtn.style.display = 'none';
        enableBtn.style.display = 'none';
        disableBtn.style.display = 'none';
        codeGroup.style.display = 'none';
        if (setupBox) setupBox.style.display = 'none';
    }
}

function profileCancelMfa() {
    profileMfaSetupPending = false;
    _currentMfaProvisioningUri = null;
    const box = document.getElementById('profileMfaSetupBox');
    if (box) {
        box.style.display = 'none';
        box.innerHTML = '';
    }
    const codeInput = document.getElementById('profileMfaCode');
    if (codeInput) codeInput.value = '';
    renderProfileMfaControls(false);
}

function openQrZoomModal(uri) {
    if (!uri) return;
    const modal = document.getElementById('qrZoomModal');
    const target = document.getElementById('qrZoomTarget');
    if (!modal || !target) return;
    target.innerHTML = '';
    const size = Math.min(260, Math.max(160, Math.floor(window.innerHeight * 0.35)));
    if (window.QRCode) {
        new QRCode(target, {
            text: uri,
            width: size,
            height: size,
            colorDark: '#0a0e1a',
            colorLight: '#ffffff',
            correctLevel: QRCode.CorrectLevel.M,
        });
    }
    modal.classList.add('active');
}

function closeQrZoomModal() {
    const modal = document.getElementById('qrZoomModal');
    if (modal) modal.classList.remove('active');
}

async function profileSetupMfa() {
    try {
        const data = await settingsJson(`${API_BASE}/mfa/setup`, { method: 'POST' });
        _currentMfaProvisioningUri = data.provisioning_uri || null;
        const box = document.getElementById('profileMfaSetupBox');
        box.style.display = '';
        box.innerHTML = `
            <div style="text-align:center;margin-bottom:0.85rem;">
                <div id="profileMfaQr" onclick="openQrZoomModal(_currentMfaProvisioningUri)" title="Click to enlarge" style="display:inline-flex;padding:10px;background:#ffffff;border-radius:10px;cursor:pointer;box-shadow:0 2px 10px rgba(0,0,0,0.25);transition:transform 0.15s ease;"></div>
            </div>
            <div style="font-size:0.78rem;color:var(--text-secondary);font-family:var(--font-sans);margin-bottom:0.35rem;font-weight:600;">Recovery codes (Save these in a safe place):</div>
            <div style="background:var(--bg-primary);padding:0.6rem 0.75rem;border-radius:6px;font-family:var(--font-mono);font-size:0.8rem;border:1px solid var(--border-color);line-height:1.6;color:var(--text-primary);">${(data.recovery_codes || []).map(settingsEsc).join('<br>')}</div>
        `;
        if (window.QRCode && data.provisioning_uri) {
            new QRCode(document.getElementById('profileMfaQr'), {
                text: data.provisioning_uri,
                width: 150,
                height: 150,
                colorDark: '#111827',
                colorLight: '#ffffff',
                correctLevel: QRCode.CorrectLevel.M,
            });
        }
        profileMfaSetupPending = true;
        document.getElementById('profileMfaCode').value = '';
        renderProfileMfaControls(false);
        document.getElementById('profileMfaCode').focus();
    } catch (e) {
        showAlert(e.message || 'MFA setup failed', 'error');
    }
}

async function profileEnableMfa() {
    const code = document.getElementById('profileMfaCode').value.trim();
    if (!code) {
        document.getElementById('profileMfaCode').focus();
        return;
    }
    try {
        await settingsJson(`${API_BASE}/mfa/enable`, {
            method: 'POST',
            body: JSON.stringify({ code }),
        });
        showAlert('MFA enabled', 'success');
        await initProfileMfaPanel();
    } catch (e) {
        showAlert(e.message || 'MFA enable failed', 'error');
    }
}

async function profileDisableMfa() {
    const code = document.getElementById('profileMfaCode').value.trim();
    if (!code) {
        document.getElementById('profileMfaCode').focus();
        return;
    }
    try {
        await settingsJson(`${API_BASE}/mfa/disable`, {
            method: 'POST',
            body: JSON.stringify({ code }),
        });
        showAlert('MFA disabled', 'success');
        await initProfileMfaPanel();
    } catch (e) {
        showAlert(e.message || 'MFA disable failed', 'error');
    }
}

function renderWebhooks() {
    const tbody = document.getElementById('webhookListBody');
    if (!tbody) return;
    const q = (document.getElementById('webhookSearch')?.value || '').toLowerCase();
    const rows = webhooks
        .filter(url => url.toLowerCase().includes(q))
        .sort((a, b) => settingsCompareValues(a, b, webhookSort.dir));
    const count = document.getElementById('webhookCount');
    if (count) count.textContent = `${rows.length} webhook${rows.length !== 1 ? 's' : ''}`;
    RoutarioTables.updateSortHeaders('settings-section-webhooks', {
        col: webhookSort.col,
        dir: webhookSort.dir === 1 ? 'asc' : 'desc',
    });
    if (!rows.length) {
        tbody.innerHTML = RoutarioTables.stateRow('No webhooks found.', 2);
        return;
    }
    tbody.innerHTML = rows.map(url => `
        <tr class="device-row">
            <td style="font-family:var(--font-mono);font-size:0.82rem;word-break:break-all;">${settingsEsc(url)}</td>
            <td style="text-align:right;">
                <button type="button" class="btn btn-danger btn-small"
                        onclick="removeWebhook(${webhooks.indexOf(url)})"><i class="mdi mdi-delete"></i> Remove</button>
            </td>
        </tr>
    `).join('');
}

async function addWebhook() {
    const url = document.getElementById('newWebhookUrl').value.trim();
    if (!url) return;
    try { new URL(url); } catch { showAlert('Invalid URL', 'error'); return; }
    if (webhooks.includes(url)) { showAlert('Already added', 'warning'); return; }
    webhooks.push(url);
    document.getElementById('newWebhookUrl').value = '';
    renderWebhooks();
    await saveWebhooks();
    closeWebhookModal();
}

function removeWebhook(index) {
    webhooks.splice(index, 1);
    renderWebhooks();
    saveWebhooks();
}

async function saveWebhooks() {
    try {
        const res = await apiFetch(`${API_BASE}/users/${USER_ID}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ webhook_urls: webhooks }),
        });
        if (res.ok) showAlert('Webhooks saved', 'success');
        else { const err = await res.json(); throw new Error(err.detail || 'Failed to save'); }
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

function renderChannels() {
    const body = document.getElementById('channelListBody');
    if (!body) return;
    body.innerHTML = '';
    const q = (document.getElementById('notificationSearch')?.value || '').toLowerCase();
    const rows = channels
        .filter(channel =>
            (channel.name || '').toLowerCase().includes(q) ||
            (channel.url || '').toLowerCase().includes(q)
        )
        .sort((a, b) => settingsCompareValues(a[notificationSort.col], b[notificationSort.col], notificationSort.dir));
    const count = document.getElementById('channelCount');
    if (count) count.textContent = `${rows.length} channel${rows.length !== 1 ? 's' : ''}`;
    RoutarioTables.updateSortHeaders('settings-section-notifications', {
        col: notificationSort.col,
        dir: notificationSort.dir === 1 ? 'asc' : 'desc',
    });
    
    if (rows.length === 0) {
        body.innerHTML = RoutarioTables.stateRow('No notification channels found.', 3);
        return;
    }
    
    rows.forEach(channel => {
        const index = channels.indexOf(channel);
        const tr = document.createElement('tr');
        tr.className = 'device-row';
        tr.style.cursor = 'pointer';
        tr.title = 'Double-click to edit channel';
        tr.ondblclick = () => openChannelModal(index);
        tr.innerHTML = `
            <td class="channel-name-cell"><span class="device-row-name">${settingsEsc(channel.name)}</span></td>
            <td class="channel-url-cell">${settingsEsc(channel.url)}</td>
            <td style="text-align: right;">
                <button type="button" class="btn btn-secondary btn-small" onclick="openChannelModal(${index}); event.stopPropagation();">
                    <i class="mdi mdi-pencil"></i> Edit
                </button>
                <button type="button" class="btn btn-secondary btn-small" id="channelTestBtn${index}" onclick="testChannel(${index}); event.stopPropagation();">
                    <i class="mdi mdi-send-check"></i> Test
                </button>
            </td>
        `;
        body.appendChild(tr);
    });
}

async function saveChannels() {
    try {
        const res = await apiFetch(`${API_BASE}/users/${USER_ID}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ notification_channels: channels }),
        });
        if (res.ok) {
            if (typeof permissionsReady !== 'undefined') {
                permissionsReady.then(u => { if (u) u.notification_channels = channels; }).catch(() => {});
            }
            window.dispatchEvent(new CustomEvent('routario:notification-channels-updated', { detail: channels }));
            showAlert('Channel saved', 'success');
        } else {
            const err = await res.json();
            throw new Error(err.detail || 'Failed to save channels');
        }
    } catch (error) {
        console.error('Save channels error:', error);
        showAlert(error.message, 'error');
        await loadSettings(); // restore consistent state on failure
    }
}

async function saveChannelFromModal() {
    const nameInput = document.getElementById('newChannelName');
    const urlInput  = document.getElementById('newChannelUrl');
    
    const name = nameInput ? nameInput.value.trim() : '';
    const url  = urlInput ? urlInput.value.trim() : '';
    
    if (!name || !url) {
        showAlert('Please provide both name and URL', 'error');
        return;
    }
    
    if (editingChannelIndex >= 0 && editingChannelIndex < channels.length) {
        const existingId = channels[editingChannelIndex].id || generateChannelId();
        channels[editingChannelIndex] = { id: existingId, name, url };
    } else {
        channels.push({ id: generateChannelId(), name, url });
    }

    if (nameInput) nameInput.value = '';
    if (urlInput) urlInput.value  = '';
    renderChannels();

    await saveChannels();
    closeChannelModal();
}

async function addChannel() {
    await saveChannelFromModal();
}

async function deleteChannelFromModal() {
    if (editingChannelIndex < 0 || editingChannelIndex >= channels.length) return;
    if (!confirm('Are you sure you want to remove this notification channel?')) return;

    channels.splice(editingChannelIndex, 1);
    renderChannels();

    await saveChannels();
    closeChannelModal();
}

async function removeChannel(index) {
    if (!confirm('Are you sure you want to remove this notification channel?')) return;
    channels.splice(index, 1);
    renderChannels();

    await saveChannels();
}

async function testChannel(index) {
    const channel = channels[index];
    if (!channel) return;

    const btn = document.getElementById(`channelTestBtn${index}`);
    const original = btn?.innerHTML;
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="mdi mdi-loading mdi-spin"></i> Testing';
    }

    try {
        const res = await apiFetch(`${API_BASE}/users/${USER_ID}/notifications/test`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: channel.name, url: channel.url }),
        });
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            throw new Error(err.detail || 'Failed to send test notification');
        }
        showAlert('Test notification sent', 'success');
    } catch (error) {
        console.error('Test notification error:', error);
        showAlert(error.message, 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = original;
        }
    }
}

function openChannelModal(index = -1) {
    editingChannelIndex = typeof index === 'number' ? index : -1;
    const modalTitle = document.getElementById('notificationChannelModalTitle');
    const nameInput = document.getElementById('newChannelName');
    const urlInput = document.getElementById('newChannelUrl');
    const deleteBtn = document.getElementById('deleteChannelBtn');
    const saveLabel = document.getElementById('saveChannelLabel');
    const saveIcon = document.getElementById('saveChannelIcon');

    if (editingChannelIndex >= 0 && channels[editingChannelIndex]) {
        const channel = channels[editingChannelIndex];
        if (modalTitle) modalTitle.textContent = 'Edit Notification Channel';
        if (nameInput) nameInput.value = channel.name || '';
        if (urlInput) urlInput.value = channel.url || '';
        if (saveLabel) saveLabel.textContent = 'Save Channel';
        if (saveIcon) saveIcon.className = 'mdi mdi-content-save';
        if (deleteBtn) deleteBtn.style.display = 'inline-flex';
    } else {
        if (modalTitle) modalTitle.textContent = 'Add Notification Channel';
        if (nameInput) nameInput.value = '';
        if (urlInput) urlInput.value = '';
        if (saveLabel) saveLabel.textContent = 'Add Channel';
        if (saveIcon) saveIcon.className = 'mdi mdi-plus';
        if (deleteBtn) deleteBtn.style.display = 'none';
    }

    document.getElementById('notificationChannelModal')?.classList.add('active');
    setTimeout(() => nameInput?.focus(), 50);
}

function closeChannelModal() {
    editingChannelIndex = -1;
    document.getElementById('notificationChannelModal')?.classList.remove('active');
}

function openWebhookModal() {
    document.getElementById('newWebhookUrl').value = '';
    document.getElementById('webhookModal').classList.add('active');
    setTimeout(() => document.getElementById('newWebhookUrl')?.focus(), 50);
}

function closeWebhookModal() {
    document.getElementById('webhookModal')?.classList.remove('active');
}

async function downloadBackup() {
    const btn = document.getElementById('backupDownloadBtn');
    btn.disabled    = true;
    btn.innerHTML = '<i class="mdi mdi-loading mdi-spin"></i> Preparing…';
    try {
        const res = await apiFetch(`${API_BASE}/admin/backup/download`);
        if (!res.ok) throw new Error('Failed to generate backup');
        const blob     = await res.blob();
        const url      = URL.createObjectURL(blob);
        const filename = res.headers.get('Content-Disposition')
            ?.match(/filename=(.+)/)?.[1] || 'routario_backup.tar.gz';
        const a  = document.createElement('a');
        a.href   = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        showAlert('Backup downloaded successfully', 'success');
    } catch (e) {
        showAlert('Backup failed: ' + e.message, 'error');
    } finally {
        btn.disabled    = false;
        btn.innerHTML = '<i class="mdi mdi-download"></i> Download Backup';
    }
}

let _restoreFile = null;

function handleRestoreFile(input) {
    _restoreFile = input.files[0];
    const nameEl = document.getElementById('restoreFileName');
    const confirmBtn = document.getElementById('restoreConfirmBtn');
    if (!_restoreFile) {
        nameEl.textContent = 'Choose backup file';
        confirmBtn.style.display = 'none';
        return;
    }
    nameEl.textContent = _restoreFile.name;
    confirmBtn.style.display = 'block';
}

async function confirmRestore() {
    if (!_restoreFile) return;
    if (!confirm(
        'WARNING: This will REPLACE company data with the backup.\n\n' +
        'Other companies and super admin accounts will not be changed.\n\n' +
        'Are you absolutely sure?'
    )) return;

    const btn = document.getElementById('restoreConfirmBtn');
    btn.disabled    = true;
    btn.innerHTML = '<i class="mdi mdi-loading mdi-spin"></i> Restoring…';

    try {
        const form = new FormData();
        form.append('file', _restoreFile);
        const token = localStorage.getItem('auth_token');
        const res   = await fetch(`${API_BASE}/admin/backup/restore`, {
            method:  'POST',
            headers: { 'Authorization': `Bearer ${token}` },
            body:    form,
        });
        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.detail || 'Restore failed');
        }
        const data = await res.json();
        showAlert(`Restore complete. Backup from ${data.created_at}.`, 'success', 8000);

        // Reset UI
        _restoreFile = null;
        document.getElementById('restoreFileInput').value      = '';
        document.getElementById('restoreFileName').textContent  = 'Choose backup file';
        document.getElementById('restoreConfirmBtn').style.display = 'none';
    } catch (e) {
        showAlert('Restore failed: ' + e.message, 'error');
    } finally {
        btn.disabled    = false;
        btn.innerHTML = '<i class="mdi mdi-database-sync"></i> Restore Company Data';
    }
}

async function settingsJson(url, options = {}) {
    const res = await apiFetch(url, options);
    if (!res.ok) {
        let msg = `Request failed (${res.status})`;
        try { msg = (await res.json()).detail || msg; } catch {}
        throw new Error(Array.isArray(msg) ? msg.map(x => x.msg || JSON.stringify(x)).join(', ') : msg);
    }
    return res.json();
}

async function ensureSettingsApiKeyScopes() {
    if (settingsApiKeyScopesLoaded) return;
    const data = await settingsJson(`${API_BASE}/api-keys/scopes`);
    document.getElementById('settingsApiKeyScopes').innerHTML =
        data.scopes.map(s => `
            <label class="scope-option">
                <input type="checkbox" value="${settingsEsc(s)}" checked>
                <span>${settingsEsc(s)}</span>
            </label>
        `).join('');
    settingsApiKeyScopesLoaded = true;
}

async function initSettingsApiKeys() {
    try {
        await ensureSettingsApiKeyScopes();
        await loadSettingsApiKeys();
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

let editingApiKeyId = null;

async function loadSettingsApiKeys() {
    const body = document.getElementById('settingsApiKeyTableBody');
    if (!body) return;
    body.innerHTML = RoutarioTables.stateRow('Loading API keys...', 5);
    settingsApiKeys = (await settingsJson(`${API_BASE}/api-keys`)).filter(k => k.is_active);
    renderSettingsApiKeys();
}

function renderSettingsApiKeys() {
    const body = document.getElementById('settingsApiKeyTableBody');
    if (!body) return;
    const q = (document.getElementById('settingsApiKeySearch')?.value || '').toLowerCase();
    const rows = settingsApiKeys
        .filter(k =>
            (k.name || '').toLowerCase().includes(q) ||
            (k.key_prefix || '').toLowerCase().includes(q) ||
            (k.scopes || []).join(' ').toLowerCase().includes(q)
        )
        .sort((a, b) => settingsCompareValues(settingsApiKeySortValue(a), settingsApiKeySortValue(b), settingsApiKeySort.dir));
    const count = document.getElementById('settingsApiKeyCount');
    if (count) count.textContent = `${rows.length} key${rows.length !== 1 ? 's' : ''}`;
    RoutarioTables.updateSortHeaders('settings-section-apiKeys', {
        col: settingsApiKeySort.col,
        dir: settingsApiKeySort.dir === 1 ? 'asc' : 'desc',
    });
    body.innerHTML = rows.length ? rows.map(k => `
        <tr class="device-row" ondblclick="openEditApiKeyModal(${k.id})" style="cursor:pointer;">
            <td><span class="device-row-name">${settingsEsc(k.name)}</span></td>
            <td style="font-family:var(--font-mono);font-size:0.82rem;">${settingsEsc(k.key_prefix)}...</td>
            <td style="font-size:0.82rem;color:var(--text-secondary);">${(k.scopes || []).map(settingsEsc).join(', ') || 'no scopes'}</td>
            <td style="white-space:nowrap;">${k.last_used_at ? formatDateToLocalSplit(k.last_used_at) : 'Never'}</td>
            <td style="text-align:right;white-space:nowrap;">
                <button type="button" class="btn btn-secondary tbl-btn" onclick="openEditApiKeyModal(${k.id})"><i class="mdi mdi-pencil"></i> <span class="drv-btn-label">Edit</span></button>
            </td>
        </tr>
    `).join('') : RoutarioTables.stateRow('No active API keys found.', 5);
}

function settingsApiKeySortValue(key) {
    if (settingsApiKeySort.col === 'prefix') return key.key_prefix || '';
    if (settingsApiKeySort.col === 'scopes') return (key.scopes || []).join(', ');
    if (settingsApiKeySort.col === 'last_used') return key.last_used_at ? new Date(key.last_used_at) : null;
    return key.name || '';
}

async function openApiKeyModal() {
    try {
        await ensureSettingsApiKeyScopes();
    } catch (e) {
        showAlert(e.message, 'error');
        return;
    }
    document.getElementById('settingsApiKeyName').value = '';
    document.querySelectorAll('#settingsApiKeyScopes input[type="checkbox"]').forEach(cb => { cb.checked = true; });
    document.getElementById('apiKeyModal').classList.add('active');
    setTimeout(() => document.getElementById('settingsApiKeyName')?.focus(), 50);
}

function closeApiKeyModal() {
    document.getElementById('apiKeyModal').classList.remove('active');
}

async function createSettingsApiKey() {
    try {
        const scopes = [...document.querySelectorAll('#settingsApiKeyScopes input:checked')].map(o => o.value);
        if (!scopes.length) throw new Error('Select at least one API scope');
        const key = await settingsJson(`${API_BASE}/api-keys`, {
            method: 'POST',
            body: JSON.stringify({
                name: document.getElementById('settingsApiKeyName').value.trim() || 'API Key',
                scopes,
            }),
        });
        const reveal = document.getElementById('settingsApiKeyReveal');
        reveal.style.display = '';
        reveal.innerHTML = `<strong>Copy now. This key will not be shown again.</strong><br>${settingsEsc(key.key)}`;
        document.getElementById('settingsApiKeyName').value = '';
        closeApiKeyModal();
        await loadSettingsApiKeys();
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

async function openEditApiKeyModal(id) {
    const key = settingsApiKeys.find(k => k.id === id);
    if (!key) return;
    editingApiKeyId = id;
    try {
        await ensureSettingsApiKeyScopes();
    } catch (e) {
        showAlert(e.message, 'error');
        return;
    }
    document.getElementById('editSettingsApiKeyName').value = key.name || '';
    document.getElementById('editSettingsApiKeyPrefix').value = (key.key_prefix || '') + '...';

    const scopesData = await settingsJson(`${API_BASE}/api-keys/scopes`).catch(() => ({ scopes: [] }));
    const currentScopes = new Set(key.scopes || []);
    document.getElementById('editSettingsApiKeyScopes').innerHTML = (scopesData.scopes || []).map(s => `
        <label class="scope-option">
            <input type="checkbox" value="${settingsEsc(s)}" ${currentScopes.has(s) ? 'checked' : ''}>
            <span>${settingsEsc(s)}</span>
        </label>
    `).join('');

    document.getElementById('editApiKeyModal').classList.add('active');
    setTimeout(() => document.getElementById('editSettingsApiKeyName')?.focus(), 50);
}

function closeEditApiKeyModal() {
    editingApiKeyId = null;
    document.getElementById('editApiKeyModal')?.classList.remove('active');
}

async function saveSettingsApiKey() {
    if (!editingApiKeyId) return;
    try {
        const name = document.getElementById('editSettingsApiKeyName').value.trim();
        const scopes = [...document.querySelectorAll('#editSettingsApiKeyScopes input:checked')].map(o => o.value);
        if (!name) throw new Error('Key name is required');
        if (!scopes.length) throw new Error('Select at least one API scope');
        await settingsJson(`${API_BASE}/api-keys/${editingApiKeyId}`, {
            method: 'PUT',
            body: JSON.stringify({ name, scopes }),
        });
        closeEditApiKeyModal();
        await loadSettingsApiKeys();
        showAlert('API key scopes updated', 'success');
    } catch (e) {
        showAlert(e.message, 'error');
    }
}

async function revokeSettingsApiKeyFromModal() {
    if (!editingApiKeyId) return;
    if (!confirm('Revoke this API key? It will stop working immediately.')) return;
    try {
        await settingsJson(`${API_BASE}/api-keys/${editingApiKeyId}`, { method: 'DELETE' });
        closeEditApiKeyModal();
        await loadSettingsApiKeys();
        showAlert('API key revoked', 'success');
    } catch (e) {
        showAlert('Revoke failed: ' + e.message, 'error');
    }
}

/* ── System Settings (Superuser only) ────────────────────────────── */
let systemSettingsCategories = {};

const SYSTEM_DEPENDENCIES = {
    sso_enabled: ['sso_provider_name', 'sso_issuer_url', 'sso_client_id', 'sso_client_secret', 'sso_redirect_uri', 'sso_scopes', 'sso_allowed_domains', 'sso_require_verified_email'],
    valhalla_enabled: ['valhalla_url'],
    geocoding_enabled: ['geocoding_provider'],
    lbs_enabled: ['lbs_provider', 'lbs_api_key', 'lbs_no_gps_delay_seconds', 'lbs_cache_ttl_seconds'],
    history_retention_enabled: ['history_retention_days'],
    history_downsample_enabled: ['history_downsample_days', 'history_downsample_interval_seconds'],
    llm_enabled: ['llm_active_provider', 'llm_gemini_api_key', 'llm_gemini_model', 'llm_openai_api_key', 'llm_openai_model', 'llm_anthropic_api_key', 'llm_anthropic_model', 'llm_ollama_base_url', 'llm_ollama_model', 'llm_ollama_api_key', 'llm_temperature'],
    smtp_enabled: ['smtp_from_email', 'smtp_from_name', 'email_provider', 'smtp_host', 'smtp_port', 'smtp_username', 'smtp_password', 'smtp_use_tls', 'gmail_oauth_client_id', 'gmail_oauth_client_secret'],
    voip_enabled: [
        'voip_server', 'voip_port', 'voip_username', 'voip_password', 'voip_from_extension',
        'voip_repeat', 'voip_pause_seconds', 'voip_tts_engine',
        'voip_gtts_language',
        'voip_espeak_voice', 'voip_espeak_speed', 'voip_espeak_pitch',
        'voip_gemini_api_key', 'voip_gemini_model', 'voip_gemini_voice', 'voip_gemini_language',
        'voip_tts_cache_retention_days',
    ],
};

const SYSTEM_MASTER_TOGGLES = {};
for (const [masterKey, deps] of Object.entries(SYSTEM_DEPENDENCIES)) {
    deps.forEach(depKey => {
        SYSTEM_MASTER_TOGGLES[depKey] = masterKey;
    });
}

function toggleSystemDependencies(masterKey, isEnabled) {
    const deps = SYSTEM_DEPENDENCIES[masterKey];
    if (!deps) return;
    deps.forEach(depKey => {
        const itemEl = document.getElementById(`sys_item_${depKey}`);
        if (itemEl) {
            itemEl.style.display = isEnabled ? '' : 'none';
        }
    });
    if (masterKey === 'smtp_enabled') {
        const testContainer = document.getElementById('sys_smtp_test_container');
        if (testContainer) {
            testContainer.style.display = isEnabled ? 'flex' : 'none';
        }
        updateEmailProviderFieldsVisibility();
    }
    if (masterKey === 'voip_enabled') {
        const testContainer = document.getElementById('sys_voip_test_container');
        if (testContainer) {
            testContainer.style.display = isEnabled ? 'flex' : 'none';
        }
        updateVoipTtsFieldsVisibility();
    }
    if (masterKey === 'llm_enabled') {
        updateLlmProviderFieldsVisibility();
    }
}

function updateEmailProviderFieldsVisibility() {
    const enabledEl = document.getElementById('sys_smtp_enabled');
    const isEnabled = enabledEl ? enabledEl.checked : false;
    const provEl = document.getElementById('sys_email_provider');
    const provider = provEl ? provEl.value : 'smtp';

    const smtpFields = ['smtp_host', 'smtp_port', 'smtp_username', 'smtp_password', 'smtp_use_tls'];
    const gmailFields = ['gmail_oauth_client_id', 'gmail_oauth_client_secret'];

    smtpFields.forEach(k => {
        const el = document.getElementById(`sys_item_${k}`);
        if (el) el.style.display = (isEnabled && provider === 'smtp') ? '' : 'none';
    });
    gmailFields.forEach(k => {
        const el = document.getElementById(`sys_item_${k}`);
        if (el) el.style.display = (isEnabled && provider === 'gmail_oauth') ? '' : 'none';
    });

    const oauthWrap = document.getElementById('sys_gmail_oauth_actions');
    if (oauthWrap) {
        oauthWrap.style.display = (isEnabled && provider === 'gmail_oauth') ? 'flex' : 'none';
    }
    const hintEl = document.getElementById('sys_email_provider_help');
    if (hintEl) {
        if (!isEnabled) {
            hintEl.style.display = 'none';
        } else if (provider === 'gmail_oauth') {
            const redirectUri = `${window.location.origin}/api/system-settings/gmail-oauth/callback`;
            hintEl.style.display = 'block';
            hintEl.innerHTML = `
                <div style="padding:0.65rem 0.85rem;border-radius:8px;background:rgba(59,130,246,0.08);border:1px solid rgba(59,130,246,0.25);font-size:0.78rem;color:var(--text-secondary);line-height:1.5;">
                    <div style="font-weight:600;color:var(--text-primary);margin-bottom:0.35rem;"><i class="mdi mdi-information-outline" style="color:var(--accent-primary);"></i> How to set up Gmail OAuth:</div>
                    <ol style="margin:0;padding-left:1.2rem;display:flex;flex-direction:column;gap:0.25rem;">
                        <li>In <a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noopener noreferrer" style="color:var(--accent-primary);">Google Cloud Console</a>, select/create a project and enable the <strong>Gmail API</strong>.</li>
                        <li>Open <strong>Google Auth Platform → Audience</strong>, add your Gmail under <strong>Test users (+ Add users)</strong>, and click <strong>Publish app</strong> (complete <strong>Branding</strong> first if prompted) so the connection doesn't expire every 7 days.</li>
                        <li>Go to <strong>APIs &amp; Services → Credentials → + Create credentials → OAuth client ID</strong>, choose <strong>Application type: Web application</strong>, and add this <strong>Authorized redirect URI</strong>:<br><code style="user-select:all;font-size:0.74rem;color:var(--text-primary);">${settingsEsc(redirectUri)}</code></li>
                        <li>Paste the <strong>Client ID</strong> and <strong>Client Secret</strong> below, click <strong>Connect Gmail</strong>, and make sure to check the <strong>Send email on your behalf</strong> permission box on the Google consent screen.</li>
                    </ol>
                </div>
            `;
        } else {
            hintEl.style.display = 'block';
            hintEl.innerHTML = `
                <div style="padding:0.55rem 0.8rem;border-radius:8px;background:rgba(148,163,184,0.08);border:1px solid var(--border-color);font-size:0.78rem;color:var(--text-secondary);line-height:1.45;">
                    <i class="mdi mdi-information-outline" style="color:var(--accent-primary);"></i>
                    For personal Gmail SMTP, use host <code>smtp.gmail.com</code>, port <code>587</code>, STARTTLS enabled, and a 16-character <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer" style="color:var(--accent-primary);">Google App Password</a>.
                </div>
            `;
        }
    }
}

function updateVoipTtsFieldsVisibility() {
    const voipEnabledEl = document.getElementById('sys_voip_enabled');
    const isVoipEnabled = voipEnabledEl ? voipEnabledEl.checked : false;

    const engineEl = document.getElementById('sys_voip_tts_engine');
    const engine = engineEl ? engineEl.value : 'gtts';

    const engineFields = {
        gtts: ['voip_gtts_language'],
        espeak: ['voip_espeak_voice', 'voip_espeak_speed', 'voip_espeak_pitch'],
        gemini: ['voip_gemini_api_key', 'voip_gemini_model', 'voip_gemini_voice', 'voip_gemini_language'],
    };

    Object.entries(engineFields).forEach(([eKey, fieldKeys]) => {
        fieldKeys.forEach(fKey => {
            const el = document.getElementById(`sys_item_${fKey}`);
            if (el) {
                el.style.display = (isVoipEnabled && eKey === engine) ? '' : 'none';
            }
        });
    });
}

function updateLlmProviderFieldsVisibility() {
    const llmEnabledEl = document.getElementById('sys_llm_enabled');
    const isLlmEnabled = llmEnabledEl ? llmEnabledEl.checked : false;

    const activeEl = document.getElementById('sys_llm_active_provider');
    const provider = activeEl ? activeEl.value : 'gemini';

    const providerFields = {
        gemini: ['llm_gemini_api_key', 'llm_gemini_model'],
        openai: ['llm_openai_api_key', 'llm_openai_model'],
        anthropic: ['llm_anthropic_api_key', 'llm_anthropic_model'],
        ollama: ['llm_ollama_base_url', 'llm_ollama_model', 'llm_ollama_api_key'],
    };

    Object.entries(providerFields).forEach(([pKey, fieldKeys]) => {
        fieldKeys.forEach(fKey => {
            const el = document.getElementById(`sys_item_${fKey}`);
            if (el) {
                el.style.display = (isLlmEnabled && pKey === provider) ? '' : 'none';
            }
        });
    });
}

function updateLbsProviderInstructions() {
    const helpEl = document.getElementById('sys_lbs_api_key_help');
    if (!helpEl) return;
    const providerEl = document.getElementById('sys_lbs_provider');
    const provider = providerEl ? providerEl.value : 'unwiredlabs';

    if (provider === 'google') {
        helpEl.innerHTML = `<i class="mdi mdi-information-outline" style="color:var(--accent-primary);"></i> In <a href="https://console.cloud.google.com/apis/library/geolocation.googleapis.com" target="_blank" rel="noopener noreferrer" style="color:var(--accent-primary);">Google Cloud Console</a>, enable the <strong>Geolocation API</strong> (billing required), then create an API key under <strong>APIs &amp; Services → Credentials</strong>.`;
    } else {
        helpEl.innerHTML = `<i class="mdi mdi-information-outline" style="color:var(--accent-primary);"></i> Sign up at <a href="https://my.unwiredlabs.com/dashboard#accesstoken" target="_blank" rel="noopener noreferrer" style="color:var(--accent-primary);">my.unwiredlabs.com</a> and copy your <strong>API Token</strong>.`;
    }
}

async function triggerManualHistoryPurge() {
    const daysInput = document.getElementById('sys_history_retention_days');
    const days = daysInput ? parseInt(daysInput.value, 10) : 90;
    if (isNaN(days) || days <= 0) {
        showAlert('Please enter a valid number of retention days.', 'warning');
        return;
    }
    if (!confirm(`Are you sure you want to permanently purge all position history records older than ${days} days? This action cannot be undone.`)) {
        return;
    }
    try {
        const res = await apiFetch(`${API_BASE}/system-settings/purge-history?days=${days}`, { method: 'POST' });
        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.detail || 'History purge failed');
        }
        const data = await res.json();
        showAlert(data.message || 'History purge completed successfully!', 'success');
    } catch (e) {
        showAlert('History purge error: ' + e.message, 'error');
    }
}

function getSystemSettingsScrollPos() {
    return window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
}

function restoreSystemSettingsScrollPos(pos) {
    if (typeof pos === 'number') {
        requestAnimationFrame(() => {
            window.scrollTo({ top: pos, behavior: 'instant' });
        });
    }
}

async function loadSystemSettings(preserveScroll = true) {
    const container = document.getElementById('systemSettingsContainer');
    if (!container) return;

    const scrollPos = preserveScroll ? getSystemSettingsScrollPos() : 0;

    // Lock min-height during reload to prevent container height collapse & scroll jump
    if (container.offsetHeight > 0) {
        container.style.minHeight = `${container.offsetHeight}px`;
    } else {
        container.innerHTML = `<div style="grid-column: 1 / -1; text-align:center; padding:3rem; color:var(--text-muted);"><div class="loading" style="margin:0 auto 1rem;"></div>Loading system settings...</div>`;
    }

    try {
        const res = await apiFetch(`${API_BASE}/system-settings`);
        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.detail || 'Failed to load system settings');
        }
        const data = await res.json();
        systemSettingsCategories = data.categories || {};
        window._gmailOAuthConnected = Boolean(data.gmail_oauth_connected);
        window._gmailOAuthEmail = data.gmail_oauth_email || '';
        for (const list of Object.values(systemSettingsCategories)) {
            for (const item of list) {
                if (item.key === 'smtp_enabled') {
                    window.smtpEnabled = item.value === true || String(item.value).toLowerCase() === 'true' || item.value === 1;
                }
                if (item.key === 'voip_enabled') {
                    window.voipEnabled = item.value === true || String(item.value).toLowerCase() === 'true' || item.value === 1;
                }
            }
        }
        renderSystemSettings(preserveScroll ? scrollPos : null);
    } catch (error) {
        console.error('System settings load error:', error);
        container.innerHTML = `<div style="grid-column: 1 / -1; padding:2rem; background:rgba(239,68,68,0.1); border:1px solid rgba(239,68,68,0.3); border-radius:8px; color:var(--accent-danger); text-align:center;">Failed to load system settings: ${settingsEsc(error.message)}</div>`;
        showAlert(error.message, 'error');
    } finally {
        container.style.minHeight = '';
    }
}

function renderSystemSettings(restoreScrollPos = null) {
    const container = document.getElementById('systemSettingsContainer');
    const searchInput = document.getElementById('systemSettingsSearch');
    const query = searchInput ? searchInput.value.toLowerCase().trim() : '';

    if (!container) return;

    const savedScroll = restoreScrollPos !== null ? restoreScrollPos : getSystemSettingsScrollPos();

    const categoryIcons = {
        'Core System & Operations': 'mdi-tune-variant',
        'Email & SMTP Notifications': 'mdi-email-outline',
        'VoIP & SIP Voice Calls': 'mdi-phone-voip',
        'AI Copilot & LLM Engine': 'mdi-robot-excited-outline',
        'Web Push Notifications': 'mdi-cellphone-arrow-down',
        'Telematics & Trip Rules': 'mdi-car-speed-limiter',
        'Maps, Geocoding & Routing': 'mdi-map-marker-radius',
        'History Data & Retention': 'mdi-map-clock-outline',
        'Security & Token Policies': 'mdi-key-chain',
        'Single Sign-On (SSO)': 'mdi-shield-account',
        'Infrastructure Diagnostics': 'mdi-server-network',
    };

    // Calculate master toggle states for conditional hiding
    const masterStateMap = {};
    for (const [catName, settingsList] of Object.entries(systemSettingsCategories)) {
        for (const item of settingsList) {
            if (SYSTEM_DEPENDENCIES[item.key]) {
                masterStateMap[item.key] = item.value === true || String(item.value).toLowerCase() === 'true' || item.value === 1;
            }
        }
    }

    let totalCount = 0;
    let cardHtmls = [];
    let offlineCardInserted = false;

    for (const [catName, settingsList] of Object.entries(systemSettingsCategories)) {
        const catLabel = settingsList[0]?.category_label || catName;
        const filteredList = settingsList.filter(item => {
            if (!query) return true;
            return item.key.toLowerCase().includes(query) ||
                (item.label && item.label.toLowerCase().includes(query)) ||
                (item.description && item.description.toLowerCase().includes(query)) ||
                catName.toLowerCase().includes(query) ||
                catLabel.toLowerCase().includes(query);
        });

        if (filteredList.length === 0) continue;
        totalCount += filteredList.length;

        const icon = categoryIcons[catName] || 'mdi-tune';

        let itemsHtml = filteredList.map(item => {
            let controlHtml = '';

            if (item.readonly) {
                controlHtml = `<input type="text" value="${settingsEsc(item.value)}" class="form-input" disabled style="opacity:0.65; cursor:not-allowed;">`;
            } else if (item.type === 'bool') {
                const isChecked = item.value === true || String(item.value).toLowerCase() === 'true' || item.value === 1;
                const hasDeps = Boolean(SYSTEM_DEPENDENCIES[item.key]);
                controlHtml = `
                    <label class="ticket-switch">
                        <input type="checkbox" id="sys_${item.key}" data-key="${item.key}" data-type="bool" data-has-deps="${hasDeps}" ${isChecked ? 'checked' : ''}>
                        <span class="ticket-switch-track"></span>
                        <span class="ticket-switch-status" style="font-size:0.82rem; color:var(--text-secondary);">${isChecked ? 'Enabled' : 'Disabled'}</span>
                    </label>
                `;
            } else if (item.options && Array.isArray(item.options)) {
                const optionsHtml = item.options.map(opt => {
                    const optVal = (typeof opt === 'object' && opt !== null && opt.value !== undefined) ? opt.value : opt;
                    const optLabel = (typeof opt === 'object' && opt !== null && opt.label !== undefined) ? opt.label : opt;
                    const isSelected = String(item.value) === String(optVal);
                    return `<option value="${settingsEsc(optVal)}" ${isSelected ? 'selected' : ''}>${settingsEsc(optLabel)}</option>`;
                }).join('');
                controlHtml = `<select id="sys_${item.key}" data-key="${item.key}" data-type="str" class="form-input">${optionsHtml}</select>`;
            } else if (item.type === 'int' || item.type === 'float') {
                const step = item.type === 'float' ? '0.01' : '1';
                controlHtml = `<input type="number" step="${step}" id="sys_${item.key}" data-key="${item.key}" data-type="${item.type}" value="${item.value !== null && item.value !== undefined ? item.value : ''}" class="form-input">`;
            } else if (item.secret) {
                const placeholderText = item.has_value ? 'Leave blank to keep existing secret' : 'Enter secret key';
                controlHtml = `<input type="password" id="sys_${item.key}" data-key="${item.key}" data-type="str" value="" placeholder="${placeholderText}" class="form-input" autocomplete="new-password">`;
            } else {
                controlHtml = `<input type="text" id="sys_${item.key}" data-key="${item.key}" data-type="str" value="${settingsEsc(item.value)}" class="form-input">`;
            }

            let badges = '';
            if (item.secret) {
                badges += item.has_value
                    ? `<span class="system-setting-badge system-setting-badge-secret" title="Secret key is configured">Secret (Configured)</span>`
                    : `<span class="system-setting-badge system-setting-badge-secret">Secret</span>`;
            }
            if (item.readonly) badges += `<span class="system-setting-badge system-setting-badge-readonly">Read Only</span>`;

            let extraActions = '';
            if (item.key === 'default_driver_icon') {
                extraActions = `
                    <div style="margin-top:0.5rem;display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;">
                        <img id="sys_default_driver_preview" src="${settingsEsc(item.value || '/icons/default-driver.svg')}" style="width:36px;height:36px;border-radius:50%;object-fit:cover;border:1px solid var(--border-color);background:var(--bg-tertiary);" onerror="this.src='/icons/default-driver.svg';">
                        <button type="button" class="btn btn-secondary btn-small" onclick="document.getElementById('sys_default_driver_file').click()"><i class="mdi mdi-upload"></i> Upload Default Icon</button>
                        <button type="button" class="btn btn-secondary btn-small" onclick="resetSysDefaultDriverIcon()"><i class="mdi mdi-restore"></i> Reset to Default</button>
                        <input type="file" id="sys_default_driver_file" accept="image/*" style="display:none;" onchange="uploadSysDefaultDriverIcon(this)">
                    </div>
                `;
            } else if (item.key === 'history_retention_days') {
                extraActions = `
                    <div style="margin-top:0.5rem;">
                        <button type="button" class="btn btn-secondary" onclick="triggerManualHistoryPurge()" style="font-size:0.78rem; padding:0.35rem 0.75rem; border-color:rgba(239,68,68,0.4); color:var(--accent-danger);">
                            <i class="mdi mdi-delete-sweep"></i> Purge History Now
                        </button>
                    </div>
                `;
            } else if (item.key === 'lbs_api_key') {
                extraActions = `<div id="sys_lbs_api_key_help" class="system-setting-desc" style="margin-top:0.45rem;"></div>`;
            } else if (item.key === 'email_provider') {
                extraActions = `<div id="sys_email_provider_help" class="system-setting-desc" style="margin-top:0.5rem;"></div>`;
            }

            const masterKey = SYSTEM_MASTER_TOGGLES[item.key];
            const isVisible = masterKey ? Boolean(masterStateMap[masterKey]) : true;
            const displayStyle = isVisible ? '' : 'display: none;';

            return `
                <div class="system-setting-item" id="sys_item_${item.key}" style="${displayStyle}">
                    <div class="system-setting-label-row">
                        <span class="system-setting-label">${settingsEsc(item.label || item.key)}</span>
                        ${badges ? `<div style="display:flex; gap:0.35rem;">${badges}</div>` : ''}
                    </div>
                    <div class="system-setting-desc">${settingsEsc(item.description || '')}</div>
                    <div style="margin-top:0.35rem;">${controlHtml}</div>
                    ${extraActions}
                </div>
            `;
        }).join('');

        let categoryFooterHtml = '';
        if (catName === 'Email & SMTP Notifications') {
            const isSmtpActive = Boolean(masterStateMap['smtp_enabled']);
            const isGmailConnected = Boolean(window._gmailOAuthConnected);
            const connectedEmail = window._gmailOAuthEmail || '';
            categoryFooterHtml = `
                <div id="sys_smtp_test_container" style="margin-top:1.25rem;padding-top:1rem;border-top:1px solid var(--border-color);display:${isSmtpActive ? 'flex' : 'none'};align-items:center;gap:0.75rem;flex-wrap:wrap;">
                    <div id="sys_gmail_oauth_actions" style="display:none;align-items:center;gap:0.5rem;flex-wrap:wrap;">
                        <button type="button" class="btn btn-primary" id="connectGmailOAuthBtn" onclick="connectGmailOAuth()" style="font-size:0.84rem;">
                            <i class="mdi mdi-google"></i> ${isGmailConnected ? 'Reconnect Gmail' : 'Connect Gmail'}
                        </button>
                        ${isGmailConnected ? `<button type="button" class="btn btn-secondary" id="disconnectGmailOAuthBtn" onclick="disconnectGmailOAuth()" style="font-size:0.84rem;"><i class="mdi mdi-link-off"></i> Disconnect</button>` : ''}
                        ${isGmailConnected ? `<span style="font-size:0.8rem;color:var(--color-success, #22c55e);font-weight:500;"><i class="mdi mdi-check-circle-outline"></i> ${settingsEsc(connectedEmail || 'Connected')}</span>` : ''}
                    </div>
                    <button type="button" class="btn btn-secondary" id="testSmtpBtn" onclick="testSmtpSettings()" style="font-size:0.84rem;">
                        <i class="mdi mdi-email-check-outline"></i> Send Test Email
                    </button>
                    <span id="testSmtpStatus" style="font-size:0.82rem;color:var(--text-muted);"></span>
                </div>
            `;
        } else if (catName === 'VoIP & SIP Voice Calls') {
            const isVoipActive = Boolean(masterStateMap['voip_enabled']);
            categoryFooterHtml = `
                <div id="sys_voip_test_container" style="margin-top:1.25rem;padding-top:1rem;border-top:1px solid var(--border-color);display:${isVoipActive ? 'flex' : 'none'};align-items:center;gap:0.75rem;flex-wrap:wrap;">
                    <button type="button" class="btn btn-secondary" id="testVoipBtn" onclick="testVoipSettings()" style="font-size:0.84rem;">
                        <i class="mdi mdi-phone-outgoing"></i> Make Test Call
                    </button>
                    <span id="testVoipStatus" style="font-size:0.82rem;color:var(--text-muted);"></span>
                </div>
            `;
        } else if (catName === 'Web Push Notifications') {
            categoryFooterHtml = `
                <div id="sys_vapid_generate_container" style="margin-top:1.25rem;padding-top:1rem;border-top:1px solid var(--border-color);display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap;">
                    <button type="button" class="btn btn-secondary" id="generateVapidBtn" onclick="generateVapidKeys()" style="font-size:0.84rem;">
                        <i class="mdi mdi-key-plus"></i> Generate New VAPID Keypair
                    </button>
                    <span id="generateVapidStatus" style="font-size:0.82rem;color:var(--text-muted);"></span>
                </div>
            `;
        }

        cardHtmls.push(`
            <div class="system-category-card">
                <div class="system-category-header">
                    <div class="system-category-icon"><i class="mdi ${icon}"></i></div>
                    <div class="system-category-title">${settingsEsc(catLabel)}</div>
                </div>
                <div>${itemsHtml}</div>
                ${categoryFooterHtml}
            </div>
        `);

        if (catName === 'Maps, Geocoding & Routing' && typeof getOfflineMapsCardHtml === 'function') {
            const offlineCard = getOfflineMapsCardHtml(query);
            if (offlineCard) {
                cardHtmls.push(offlineCard);
                offlineCardInserted = true;
            }
        }
    }

    if (!offlineCardInserted && typeof getOfflineMapsCardHtml === 'function') {
        const offlineCard = getOfflineMapsCardHtml(query);
        if (offlineCard) {
            cardHtmls.push(offlineCard);
        }
    }

    const countEl = document.getElementById('systemSettingsCount');
    if (countEl) countEl.textContent = `${totalCount} setting${totalCount === 1 ? '' : 's'}`;

    if (cardHtmls.length === 0) {
        container.innerHTML = `<div style="grid-column: 1 / -1; text-align:center; padding:3rem; color:var(--text-muted);">No system settings match your filter.</div>`;
    } else {
        container.innerHTML = cardHtmls.join('');
    }

    if (typeof renderOfflineMapsAdmin === 'function') {
        renderOfflineMapsAdmin();
    }

    if (container && !container._dirtyListenerAttached) {
        container.addEventListener('change', (e) => {
            if (e.target && e.target.matches('input[type="checkbox"][data-key]')) {
                const key = e.target.getAttribute('data-key');
                const hasDeps = e.target.getAttribute('data-has-deps') === 'true';
                const statusSpan = e.target.parentNode.querySelector('.ticket-switch-status');
                if (statusSpan) {
                    statusSpan.textContent = e.target.checked ? 'Enabled' : 'Disabled';
                }
                if (hasDeps) {
                    toggleSystemDependencies(key, e.target.checked);
                }
            }
            if (e.target && e.target.id === 'sys_email_provider') {
                updateEmailProviderFieldsVisibility();
            }
            if (e.target && e.target.id === 'sys_llm_active_provider') {
                updateLlmProviderFieldsVisibility();
            }
            if (e.target && e.target.id === 'sys_voip_tts_engine') {
                updateVoipTtsFieldsVisibility();
            }
            if (e.target && e.target.id === 'sys_lbs_provider') {
                updateLbsProviderInstructions();
            }
            checkSystemSettingsDirty();
        });
        container.addEventListener('input', checkSystemSettingsDirty);
        container._dirtyListenerAttached = true;
    }

    updateEmailProviderFieldsVisibility();
    updateLlmProviderFieldsVisibility();
    updateVoipTtsFieldsVisibility();
    updateLbsProviderInstructions();
    checkSystemSettingsDirty();

    if (restoreScrollPos !== null) {
        restoreSystemSettingsScrollPos(savedScroll);
    }
}

function checkSystemSettingsDirty() {
    const bubble = document.getElementById('systemSaveFloatingBubble');
    if (!bubble) return false;

    let isDirty = false;

    for (const [catName, settingsList] of Object.entries(systemSettingsCategories)) {
        for (const item of settingsList) {
            if (item.readonly) continue;
            const itemEl = document.getElementById(`sys_item_${item.key}`);
            if (itemEl && itemEl.style.display === 'none') continue;
            const input = document.getElementById(`sys_${item.key}`);
            if (!input) continue;

            if (item.type === 'bool') {
                const isChecked = input.checked;
                const origBool = item.value === true || String(item.value).toLowerCase() === 'true' || item.value === 1;
                if (isChecked !== origBool) {
                    isDirty = true;
                    break;
                }
            } else if (item.type === 'int' || item.type === 'float') {
                const val = input.value.trim();
                const numVal = val !== '' ? (item.type === 'float' ? parseFloat(val) : parseInt(val, 10)) : 0;
                const origNum = item.value !== null && item.value !== undefined ? (item.type === 'float' ? parseFloat(item.value) : parseInt(item.value, 10)) : 0;
                if (numVal !== origNum) {
                    isDirty = true;
                    break;
                }
            } else if (item.secret) {
                const val = input.value.trim();
                if (val !== '') {
                    isDirty = true;
                    break;
                }
            } else {
                const val = input.value;
                const origStr = item.value !== null && item.value !== undefined ? String(item.value) : '';
                if (val !== origStr) {
                    isDirty = true;
                    break;
                }
            }
        }
        if (isDirty) break;
    }

    bubble.style.display = isDirty ? 'flex' : 'none';
    return isDirty;
}

function filterSystemSettings() {
    renderSystemSettings();
    if (typeof filterOfflineMaps === 'function') filterOfflineMaps();
}

async function saveSystemSettings() {
    const saveBtn = document.getElementById('systemSaveBtn');
    const originalText = saveBtn ? saveBtn.innerHTML : '';

    const payload = {};

    for (const [catName, settingsList] of Object.entries(systemSettingsCategories)) {
        for (const item of settingsList) {
            if (item.readonly) continue;
            const itemEl = document.getElementById(`sys_item_${item.key}`);
            if (itemEl && itemEl.style.display === 'none') continue;
            const input = document.getElementById(`sys_${item.key}`);
            if (!input) continue;

            if (item.type === 'bool') {
                const isChecked = input.checked;
                const origBool = item.value === true || String(item.value).toLowerCase() === 'true' || item.value === 1;
                if (isChecked !== origBool) {
                    payload[item.key] = isChecked;
                }
            } else if (item.type === 'int' || item.type === 'float') {
                const val = input.value.trim();
                const numVal = val !== '' ? (item.type === 'float' ? parseFloat(val) : parseInt(val, 10)) : 0;
                const origNum = item.value !== null && item.value !== undefined ? (item.type === 'float' ? parseFloat(item.value) : parseInt(item.value, 10)) : 0;
                if (numVal !== origNum) {
                    payload[item.key] = numVal;
                }
            } else if (item.secret) {
                const val = input.value.trim();
                if (val !== '') {
                    payload[item.key] = val;
                }
            } else {
                const val = input.value;
                const origStr = item.value !== null && item.value !== undefined ? String(item.value) : '';
                if (val !== origStr) {
                    payload[item.key] = val;
                }
            }
        }
    }

    if (Object.keys(payload).length === 0) {
        showAlert('No settings were changed.', 'info');
        checkSystemSettingsDirty();
        return;
    }

    if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.innerHTML = `<i class="mdi mdi-loading mdi-spin"></i> Saving...`;
    }

    try {
        const res = await apiFetch(`${API_BASE}/system-settings`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ settings: payload }),
        });

        if (!res.ok) {
            const err = await res.json();
            throw new Error(err.detail || 'Failed to save system settings');
        }

        const data = await res.json();
        showAlert(data.message || 'System settings saved successfully!', 'success');
        await loadSystemSettings();
        checkSystemSettingsDirty();
    } catch (error) {
        console.error('System settings save error:', error);
        showAlert(error.message, 'error');
    } finally {
        if (saveBtn) {
            saveBtn.disabled = false;
            saveBtn.innerHTML = originalText;
        }
    }
}

async function testSmtpSettings() {
    const btn = document.getElementById('testSmtpBtn');
    const statusEl = document.getElementById('testSmtpStatus');

    const defaultEmail = profileUser?.email || document.getElementById('sys_smtp_from_email')?.value || '';
    const recipient = prompt('Enter recipient email address for the test email:', defaultEmail);
    if (!recipient || !recipient.trim()) return;

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="loading" style="display:inline-block;width:13px;height:13px;border:2px solid #fff;border-top-color:transparent;border-radius:50%;margin-right:6px;animation:spin 0.8s linear infinite;"></span> Sending Test Email…';
    }
    if (statusEl) {
        statusEl.textContent = 'Connecting to SMTP server…';
        statusEl.style.color = 'var(--text-muted)';
    }

    const override = {};
    const provEl = document.getElementById('sys_email_provider');
    const hostEl = document.getElementById('sys_smtp_host');
    const portEl = document.getElementById('sys_smtp_port');
    const userEl = document.getElementById('sys_smtp_username');
    const passEl = document.getElementById('sys_smtp_password');
    const tlsEl = document.getElementById('sys_smtp_use_tls');
    const gmailCidEl = document.getElementById('sys_gmail_oauth_client_id');
    const gmailSecEl = document.getElementById('sys_gmail_oauth_client_secret');
    const fromEmailEl = document.getElementById('sys_smtp_from_email');
    const fromNameEl = document.getElementById('sys_smtp_from_name');
    const enabledEl = document.getElementById('sys_smtp_enabled');

    if (provEl) override.email_provider = provEl.value;
    if (hostEl) override.smtp_host = hostEl.value.trim();
    if (portEl) override.smtp_port = parseInt(portEl.value, 10) || 587;
    if (userEl) override.smtp_username = userEl.value.trim();
    if (passEl && passEl.value) override.smtp_password = passEl.value;
    if (tlsEl) override.smtp_use_tls = tlsEl.checked;
    if (gmailCidEl && gmailCidEl.value) override.gmail_oauth_client_id = gmailCidEl.value.trim();
    if (gmailSecEl && gmailSecEl.value) override.gmail_oauth_client_secret = gmailSecEl.value.trim();
    if (fromEmailEl) override.smtp_from_email = fromEmailEl.value.trim();
    if (fromNameEl) override.smtp_from_name = fromNameEl.value.trim();
    if (enabledEl) override.smtp_enabled = enabledEl.checked;

    try {
        const res = await apiFetch(`${API_BASE}/system-settings/test-smtp`, {
            method: 'POST',
            body: JSON.stringify({ recipient_email: recipient.trim(), config_override: override }),
        });
        const data = await res.json();
        if (res.ok) {
            showAlert(data.message || 'Test email sent successfully!', 'success');
            if (statusEl) {
                statusEl.textContent = '✓ Sent successfully!';
                statusEl.style.color = 'var(--color-success, #22c55e)';
            }
        } else {
            showAlert('SMTP Test Failed: ' + (data.detail || 'Could not send test email'), 'error');
            if (statusEl) {
                statusEl.textContent = '✗ ' + (data.detail || 'Failed');
                statusEl.style.color = 'var(--accent-danger, #ef4444)';
            }
        }
    } catch (e) {
        showAlert('SMTP Test Error: ' + e.message, 'error');
        if (statusEl) {
            statusEl.textContent = '✗ ' + e.message;
            statusEl.style.color = 'var(--accent-danger, #ef4444)';
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="mdi mdi-email-check-outline"></i> Send Test Email';
        }
    }
}

async function connectGmailOAuth() {
    const cidEl = document.getElementById('sys_gmail_oauth_client_id');
    const secEl = document.getElementById('sys_gmail_oauth_client_secret');
    const btn = document.getElementById('connectGmailOAuthBtn');
    const payload = {
        client_id: cidEl ? cidEl.value.trim() : '',
        client_secret: secEl ? secEl.value.trim() : '',
    };
    if (btn) btn.disabled = true;
    try {
        const res = await apiFetch(`${API_BASE}/system-settings/gmail-oauth/start`, {
            method: 'POST',
            body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Failed to start Gmail OAuth');
        window.location.href = data.auth_url;
    } catch (e) {
        showAlert(e.message, 'error');
        if (btn) btn.disabled = false;
    }
}

async function disconnectGmailOAuth() {
    const btn = document.getElementById('disconnectGmailOAuthBtn');
    if (btn) btn.disabled = true;
    try {
        const res = await apiFetch(`${API_BASE}/system-settings/gmail-oauth/disconnect`, { method: 'POST' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || 'Failed to disconnect Gmail');
        showAlert('Gmail account disconnected.', 'success');
        await loadSystemSettings(true);
    } catch (e) {
        showAlert(e.message, 'error');
        if (btn) btn.disabled = false;
    }
}

if (typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => {
        const params = new URLSearchParams(window.location.search);
        const oauthStatus = params.get('gmail_oauth');
        if (oauthStatus) {
            if (oauthStatus === 'connected') {
                showAlert('Gmail account connected successfully!', 'success');
            } else if (oauthStatus === 'error') {
                const reason = params.get('reason') || 'Authorization failed';
                showAlert(`Gmail OAuth error: ${reason}`, 'error');
            }
            params.delete('gmail_oauth');
            params.delete('reason');
            const qs = params.toString();
            window.history.replaceState({}, '', `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`);
        }
    });
}

async function testVoipSettings() {
    const btn = document.getElementById('testVoipBtn');
    const statusEl = document.getElementById('testVoipStatus');

    const defaultTarget = profileUser?.phone_number || document.getElementById('sys_voip_from_extension')?.value || '';
    const target = prompt('Enter recipient phone number or SIP extension for the test voice call:', defaultTarget);
    if (!target || !target.trim()) return;

    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<span class="loading" style="display:inline-block;width:13px;height:13px;border:2px solid #fff;border-top-color:transparent;border-radius:50%;margin-right:6px;animation:spin 0.8s linear infinite;"></span> Calling…';
    }
    if (statusEl) {
        statusEl.textContent = 'Connecting to SIP server…';
        statusEl.style.color = 'var(--text-muted)';
    }

    const override = {};
    const serverEl = document.getElementById('sys_voip_server');
    const portEl = document.getElementById('sys_voip_port');
    const userEl = document.getElementById('sys_voip_username');
    const passEl = document.getElementById('sys_voip_password');
    const fromExtEl = document.getElementById('sys_voip_from_extension');
    const ttsEngineEl = document.getElementById('sys_voip_tts_engine');
    const gttsLangEl = document.getElementById('sys_voip_gtts_language');
    const espeakVoiceEl = document.getElementById('sys_voip_espeak_voice');
    const espeakSpeedEl = document.getElementById('sys_voip_espeak_speed');
    const espeakPitchEl = document.getElementById('sys_voip_espeak_pitch');
    const geminiKeyEl = document.getElementById('sys_voip_gemini_api_key');
    const geminiModelEl = document.getElementById('sys_voip_gemini_model');
    const geminiVoiceEl = document.getElementById('sys_voip_gemini_voice');
    const geminiLangEl = document.getElementById('sys_voip_gemini_language');
    const repeatEl = document.getElementById('sys_voip_repeat');
    const pauseEl = document.getElementById('sys_voip_pause_seconds');
    const enabledEl = document.getElementById('sys_voip_enabled');

    if (serverEl) override.voip_server = serverEl.value.trim();
    if (portEl) override.voip_port = parseInt(portEl.value, 10) || 5060;
    if (userEl) override.voip_username = userEl.value.trim();
    if (passEl && passEl.value) override.voip_password = passEl.value;
    if (fromExtEl) override.voip_from_extension = fromExtEl.value.trim();
    if (ttsEngineEl) override.voip_tts_engine = ttsEngineEl.value;
    if (gttsLangEl) override.voip_gtts_language = gttsLangEl.value.trim();
    if (espeakVoiceEl) override.voip_espeak_voice = espeakVoiceEl.value.trim();
    if (espeakSpeedEl) override.voip_espeak_speed = parseInt(espeakSpeedEl.value, 10) || 150;
    if (espeakPitchEl) override.voip_espeak_pitch = parseInt(espeakPitchEl.value, 10) || 50;
    if (geminiKeyEl && geminiKeyEl.value) override.voip_gemini_api_key = geminiKeyEl.value;
    if (geminiModelEl) override.voip_gemini_model = geminiModelEl.value;
    if (geminiVoiceEl) override.voip_gemini_voice = geminiVoiceEl.value;
    if (geminiLangEl) override.voip_gemini_language = geminiLangEl.value;
    if (repeatEl) override.voip_repeat = parseInt(repeatEl.value, 10) || 2;
    if (pauseEl) override.voip_pause_seconds = parseInt(pauseEl.value, 10) || 2;
    if (enabledEl) override.voip_enabled = enabledEl.checked;

    try {
        const res = await apiFetch(`${API_BASE}/system-settings/test-voip`, {
            method: 'POST',
            body: JSON.stringify({ target_extension: target.trim(), config_override: override }),
        });
        const data = await res.json();
        if (res.ok) {
            showAlert(data.message || 'Test call placed successfully!', 'success');
            if (statusEl) {
                statusEl.textContent = '✓ Call completed successfully!';
                statusEl.style.color = 'var(--color-success, #22c55e)';
            }
        } else {
            showAlert('VoIP Test Failed: ' + (data.detail || 'Could not place test call'), 'error');
            if (statusEl) {
                statusEl.textContent = '✗ ' + (data.detail || 'Failed');
                statusEl.style.color = 'var(--accent-danger, #ef4444)';
            }
        }
    } catch (e) {
        showAlert('VoIP Test Error: ' + e.message, 'error');
        if (statusEl) {
            statusEl.textContent = '✗ ' + e.message;
            statusEl.style.color = 'var(--accent-danger, #ef4444)';
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="mdi mdi-phone-outgoing"></i> Make Test Call';
        }
    }
}

window.generateVapidKeys = async function() {
    if (!confirm('Generate a new VAPID keypair? Any installed PWA or browser app will automatically refresh its subscription when opened.')) {
        return;
    }
    const btn = document.getElementById('generateVapidBtn');
    const statusEl = document.getElementById('generateVapidStatus');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="mdi mdi-loading mdi-spin"></i> Generating...';
    }
    if (statusEl) {
        statusEl.textContent = 'Generating keypair...';
        statusEl.style.color = 'var(--text-muted)';
    }

    try {
        const res = await apiFetch(`${API_BASE}/system-settings/generate-vapid-keys`, {
            method: 'POST',
        });
        const data = await res.json();
        if (res.ok) {
            showAlert(data.message || 'New VAPID keypair generated successfully!', 'success');
            if (statusEl) {
                statusEl.textContent = '✓ Keypair generated!';
                statusEl.style.color = 'var(--color-success, #22c55e)';
            }
            await loadSystemSettings();
        } else {
            showAlert('Key Generation Failed: ' + (data.detail || 'Could not generate keys'), 'error');
            if (statusEl) {
                statusEl.textContent = '✗ ' + (data.detail || 'Failed');
                statusEl.style.color = 'var(--accent-danger, #ef4444)';
            }
        }
    } catch (e) {
        showAlert('Key Generation Error: ' + e.message, 'error');
        if (statusEl) {
            statusEl.textContent = '✗ ' + e.message;
            statusEl.style.color = 'var(--accent-danger, #ef4444)';
        }
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="mdi mdi-key-plus"></i> Generate New VAPID Keypair';
        }
    }
};

window.uploadSysDefaultDriverIcon = async function(input) {
    if (!input.files || !input.files[0]) return;
    const file = input.files[0];
    const formData = new FormData();
    formData.append('file', file);
    try {
        const res = await apiFetch(`${API_BASE}/drivers/default-icon`, {
            method: 'POST',
            body: formData,
        });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || 'Failed to upload default driver icon');
        }
        const data = await res.json();
        showAlert('Default driver icon updated successfully', 'success');
        const inputEl = document.getElementById('sys_default_driver_icon');
        if (inputEl) inputEl.value = data.default_driver_icon;
        const prevEl = document.getElementById('sys_default_driver_preview');
        if (prevEl) prevEl.src = `${data.default_driver_icon}?v=${Date.now()}`;
    } catch (err) {
        showAlert(err.message || 'Failed to upload default driver icon', 'error');
    } finally {
        input.value = '';
    }
};

window.resetSysDefaultDriverIcon = async function() {
    try {
        const res = await apiFetch(`${API_BASE}/drivers/default-icon`, {
            method: 'DELETE',
        });
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || 'Failed to reset default driver icon');
        }
        const data = await res.json();
        showAlert('Default driver icon reset to standard SVG', 'success');
        const inputEl = document.getElementById('sys_default_driver_icon');
        if (inputEl) inputEl.value = data.default_driver_icon;
        const prevEl = document.getElementById('sys_default_driver_preview');
        if (prevEl) prevEl.src = data.default_driver_icon;
    } catch (err) {
        showAlert(err.message || 'Failed to reset default driver icon', 'error');
    }
};

