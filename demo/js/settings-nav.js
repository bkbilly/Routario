/**
 * settings-nav.js
 * Shared settings gear-menu for device-management, company-management, and user-settings.
 * Matches the dashboard dropdown style exactly.
 */

(function () {
    const path        = window.location.pathname;
    const hash        = window.location.hash;
    const isManagement = path.includes('management');
    const isUsers     = isManagement && hash.includes('users');
    const isDrivers   = path.includes('drivers') || (isManagement && hash.includes('drivers') && !isUsers);
    const isCompanies = path.includes('company-management') || (isManagement && hash.includes('companies'));
    const isReports   = path.includes('reports');
    const isDevices   = path.includes('device-management') || (isManagement && !isCompanies && !isDrivers && !isUsers);
    const isSettings  = path.includes('user-settings');

    const _tr = (k, d) => (typeof window.t === 'function' ? window.t(k, d) : d);
    const pageTitleKey = isManagement ? 'nav.management'
                    : isReports ? 'nav.reports'
                    : isSettings ? 'nav.userSettings'
                    : 'nav.management';
    const pageTitle = _tr(pageTitleKey, isManagement ? 'Management' : isReports ? 'Fleet Reports' : isSettings ? 'User Settings' : 'Management');

    const isAdmin        = localStorage.getItem('is_admin') === 'true';
    const isCompanyAdmin = localStorage.getItem('is_company_admin') === 'true';
    const username       = localStorage.getItem('username') || 'User';
    const roleKey        = isAdmin ? 'common.roles.superAdmin' : isCompanyAdmin ? 'common.roles.companyAdmin' : 'common.roles.user';
    const roleLabel      = _tr(roleKey, isAdmin ? 'Super Admin' : isCompanyAdmin ? 'Company Admin' : 'User');

    // ── Styles (mirrors dashboard.css header-menu classes) ────────────────────
    const style = document.createElement('style');
    style.textContent = `
        .settings-nav {
            position: sticky;
            top: 0;
            z-index: 100;
            width: 100%;
            background: transparent;
            padding: 0.85rem 0;
            margin-bottom: 0;
            border-bottom: 1px solid transparent;
            transition: background 0.25s ease, box-shadow 0.25s ease, border-color 0.25s ease, backdrop-filter 0.25s ease;
        }
        .settings-nav.scrolled {
            background: rgba(10, 14, 26, 0.2);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border-bottom-color: rgba(55, 65, 81, 0.4);
            box-shadow: 0 4px 20px rgba(0, 0, 0, 0.08);
        }
        [data-theme="light"] .settings-nav,
        body.light-theme .settings-nav {
            background: transparent;
        }
        [data-theme="light"] .settings-nav.scrolled,
        body.light-theme .settings-nav.scrolled {
            background: rgba(230, 235, 241, 0.12);
            backdrop-filter: blur(16px);
            -webkit-backdrop-filter: blur(16px);
            border-bottom-color: rgba(203, 213, 225, 0.35);
            box-shadow: 0 4px 20px rgba(15, 23, 42, 0.03);
        }
        .settings-nav-inner {
            width: 100%;
            margin: 0 auto;
            padding: 0 2rem;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 0.75rem;
        }
        @media (max-width: 768px) {
            .settings-nav-inner {
                padding: 0 1rem;
            }
        }
        @media (max-width: 480px) {
            .settings-nav-inner {
                padding: 0 0.75rem;
            }
        }
        .settings-nav + .container {
            padding-top: 1rem;
        }
        .settings-nav-title {
            flex: 1;
            min-width: 0;
            overflow: hidden;
            white-space: nowrap;
            padding: 0 0.5rem;
        }
        .settings-nav-title span {
            display: inline-block;
            font-size: 1.5rem;
            font-weight: 800;
            background: linear-gradient(135deg, var(--accent-primary), var(--accent-secondary));
            -webkit-background-clip: text;
            -webkit-text-fill-color: transparent;
            background-clip: text;
        }
        .settings-nav-right {
            display: flex;
            align-items: center;
            gap: 0.75rem;
        }
        .settings-nav-home {
            width: 38px;
            height: 38px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            background: var(--bg-tertiary);
            border: 1px solid var(--border-color);
            border-radius: 10px;
            color: var(--text-secondary);
            font-size: 1.1rem;
            cursor: pointer;
            text-decoration: none;
            transition: all var(--transition-base);
            flex-shrink: 0;
        }
        .settings-nav-home:hover {
            background: var(--bg-hover);
            border-color: var(--accent-primary);
            color: var(--accent-primary);
        }
        .header-gear-btn {
            width: 38px;
            height: 38px;
            display: flex;
            align-items: center;
            justify-content: center;
            background: var(--bg-tertiary);
            border: 1px solid var(--border-color);
            border-radius: 10px;
            color: var(--text-secondary);
            cursor: pointer;
            transition: all var(--transition-base);
            flex-shrink: 0;
        }
        .header-gear-btn:hover,
        .header-gear-btn.active {
            background: var(--bg-hover);
            border-color: var(--accent-primary);
            color: var(--accent-primary);
        }
        .header-gear-btn.active svg {
            animation: sn-spin 3s linear infinite;
        }
        @keyframes sn-spin {
            from { transform: rotate(0deg); }
            to   { transform: rotate(360deg); }
        }
        .header-menu-wrap {
            position: relative;
        }
        .header-menu-dropdown {
            display: none;
            position: absolute;
            top: calc(100% + 10px);
            right: 0;
            background: var(--bg-secondary);
            border: 1px solid var(--border-color);
            border-radius: 14px;
            padding: 0.4rem;
            min-width: 220px;
            max-height: calc(100vh - 80px);
            max-height: calc(100dvh - 80px);
            overflow-y: auto;
            overflow-x: hidden;
            overscroll-behavior: contain;
            scrollbar-width: thin;
            scrollbar-color: var(--scrollbar-thumb, rgba(150, 150, 150, 0.4)) transparent;
            box-shadow: 0 12px 40px rgba(0,0,0,0.5), 0 0 0 1px rgba(255,255,255,0.04);
            z-index: 1002;
            flex-direction: column;
            gap: 0.1rem;
            opacity: 0;
            transform: translateY(-6px) scale(0.97);
            transform-origin: top right;
            transition: opacity 0.15s ease, transform 0.15s ease;
            pointer-events: none;
        }
        .header-menu-dropdown::-webkit-scrollbar {
            width: 5px;
        }
        .header-menu-dropdown::-webkit-scrollbar-track {
            background: transparent;
        }
        .header-menu-dropdown::-webkit-scrollbar-thumb {
            background: var(--scrollbar-thumb, rgba(150, 150, 150, 0.4));
            border-radius: 4px;
        }
        .header-menu-dropdown::-webkit-scrollbar-thumb:hover {
            background: var(--scrollbar-thumb-hover, rgba(150, 150, 150, 0.6));
        }
        .header-menu-dropdown.open {
            display: flex;
            opacity: 1;
            transform: translateY(0) scale(1);
            pointer-events: auto;
            animation: sn-menuIn 0.15s ease forwards;
        }
        @keyframes sn-menuIn {
            from { opacity: 0; transform: translateY(-6px) scale(0.97); }
            to   { opacity: 1; transform: translateY(0)    scale(1);    }
        }
        .header-menu-user {
            display: flex;
            align-items: center;
            gap: 0.65rem;
            padding: 0.6rem 0.75rem 0.7rem;
        }
        .header-menu-avatar {
            width: 34px;
            height: 34px;
            border-radius: 50%;
            background: linear-gradient(135deg, var(--accent-primary), var(--accent-secondary));
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            color: white;
            overflow: hidden;
        }
        .header-menu-avatar img {
            width: 100%;
            height: 100%;
            border-radius: 50%;
            object-fit: cover;
            display: block;
        }
        .header-menu-user-info {
            display: flex;
            flex-direction: column;
            gap: 0.1rem;
            min-width: 0;
        }
        .header-menu-username {
            font-size: 0.875rem;
            font-weight: 700;
            color: var(--text-primary);
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .header-menu-role {
            font-size: 0.72rem;
            color: var(--text-muted);
            font-weight: 500;
        }
        .header-menu-item {
            display: flex;
            align-items: center;
            gap: 0.6rem;
            padding: 0.575rem 0.75rem;
            border-radius: 9px;
            font-family: var(--font-display);
            font-size: 0.875rem;
            font-weight: 500;
            color: var(--text-primary);
            text-decoration: none;
            background: transparent;
            border: none;
            cursor: pointer;
            transition: background var(--transition-fast), color var(--transition-fast);
            width: 100%;
            text-align: left;
        }
        .header-menu-item:hover {
            background: var(--bg-hover);
        }
        .header-menu-item-icon {
            width: 28px;
            height: 28px;
            border-radius: 7px;
            background: var(--bg-tertiary);
            border: 1px solid var(--border-color);
            display: flex;
            align-items: center;
            justify-content: center;
            flex-shrink: 0;
            color: var(--text-secondary);
            transition: background var(--transition-fast), color var(--transition-fast);
        }
        .header-menu-item:hover .header-menu-item-icon {
            background: rgba(59,130,246,0.15);
            border-color: rgba(59,130,246,0.3);
            color: var(--accent-primary);
        }
        .header-menu-item.active-page .header-menu-item-icon {
            background: rgba(59,130,246,0.15);
            border-color: rgba(59,130,246,0.3);
            color: var(--accent-primary);
        }
        .header-menu-item.active-page {
            color: var(--accent-primary);
        }
        .header-menu-chevron {
            margin-left: auto;
            color: var(--text-muted);
            opacity: 0;
            transform: translateX(-4px);
            transition: opacity var(--transition-fast), transform var(--transition-fast);
        }
        .header-menu-item:hover .header-menu-chevron {
            opacity: 1;
            transform: translateX(0);
        }
        .header-menu-dropdown > * {
            flex-shrink: 0;
        }
        .header-menu-divider {
            height: 1px;
            min-height: 1px;
            background: var(--border-color);
            margin: 0.3rem 0.5rem;
            flex-shrink: 0;
        }
        .header-menu-divider + .header-menu-divider {
            display: none !important;
        }
        .header-menu-action-divider {
            display: none;
        }
        .header-menu-action-group:has(.header-menu-item) .header-menu-action-divider {
            display: block;
        }
        .header-menu-danger {
            color: var(--accent-danger);
        }
        .header-menu-danger:hover {
            background: rgba(239,68,68,0.1);
            color: var(--accent-danger);
        }
        .header-menu-danger:hover .header-menu-item-icon {
            background: rgba(239,68,68,0.15);
            border-color: rgba(239,68,68,0.3);
            color: var(--accent-danger);
        }
    `;
    document.head.appendChild(style);

    // ── Chevron SVG helper ────────────────────────────────────────────────────
    const chevron = `<svg class="header-menu-chevron" xmlns="http://www.w3.org/2000/svg" width="13" height="13"
        viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
        stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>`;

    // ── Back navigation helper ────────────────────────────────────────────────
    function _canGoBackToRoutario() {
        if (!document.referrer || window.history.length <= 1) return false;
        try {
            const refUrl = new URL(document.referrer);
            if (refUrl.origin !== window.location.origin) return false;
            const refPath = refUrl.pathname.toLowerCase();
            if (refPath.endsWith('/login.html') || refPath.endsWith('/login')) return false;
            if (refUrl.pathname === window.location.pathname) {
                const prevPage = sessionStorage.getItem('routario_prev_page');
                if (!prevPage || prevPage === window.location.pathname) return false;
            }
            return true;
        } catch (_) {
            return false;
        }
    }

    function _navigateBack() {
        const fallbackUrl = (typeof hasPermission === 'function' && !hasPermission('view_dashboard'))
            ? ((typeof hasPermission === 'function' && (hasPermission('view_reports') || hasPermission('view_audit') || hasPermission('view_health'))) ? 'reports.html' : 'user-settings.html')
            : 'gps-dashboard.html';

        if (_canGoBackToRoutario()) {
            const currentUrl = window.location.href;
            let fallbackTimer = setTimeout(() => {
                if (window.location.href === currentUrl) {
                    window.location.replace(fallbackUrl);
                }
            }, 350);
            window.addEventListener('pagehide', () => clearTimeout(fallbackTimer), { once: true });
            window.history.back();
        } else {
            window.location.replace(fallbackUrl);
        }
    }

    window.settingsNavGoBack = _navigateBack;
    try {
        window.addEventListener('beforeunload', () => {
            sessionStorage.setItem('routario_prev_page', window.location.pathname);
        });
    } catch (_) {}

    function _getBackHref() {
        if (_canGoBackToRoutario() && document.referrer) {
            return document.referrer;
        }
        return (typeof hasPermission === 'function' && !hasPermission('view_dashboard'))
            ? ((typeof hasPermission === 'function' && (hasPermission('view_reports') || hasPermission('view_audit') || hasPermission('view_health'))) ? 'reports.html' : 'user-settings.html')
            : 'gps-dashboard.html';
    }

    function _onBackClick(e) {
        if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) {
            return;
        }
        e.preventDefault();
        _navigateBack();
    }

    window.settingsNavOnBackClick = _onBackClick;

    // ── Nav HTML (built in DOMContentLoaded so hasPermission() is available) ──
    function _buildNav() {
    const avatarUrl = localStorage.getItem('avatar_url') || '';
    const nav = document.createElement('div');
    nav.className = 'settings-nav';
    nav.innerHTML = `
        <div class="settings-nav-inner">
        <a class="settings-nav-home" id="snBackBtn" href="${_getBackHref()}" onclick="settingsNavOnBackClick(event)" title="Go back">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="15 18 9 12 15 6"/>
            </svg>
        </a>
        <span class="settings-nav-title"><span data-i18n="${pageTitleKey}">${pageTitle}</span></span>
        <div class="settings-nav-right">
        <button class="header-gear-btn header-alerts-btn" id="snAlertsBtn" type="button" title="Alerts" aria-label="Alerts" data-i18n-title="alerts.title" data-i18n-aria-label="alerts.title">
            <i class="mdi mdi-bell-outline" id="snAlertsBtnIcon" style="font-size:18px;"></i>
            <span class="alerts-badge-pill" id="snAlertCount"></span>
        </button>
        <div class="header-menu-wrap">
            <button class="header-gear-btn" id="snGearBtn" title="Settings">
                <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none"
                     stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="3"/>
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06
                             a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09
                             A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83
                             l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09
                             A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83
                             l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09
                             a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83
                             l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09
                             a1.65 1.65 0 0 0-1.51 1z"/>
                </svg>
            </button>
            <div class="header-menu-dropdown" id="snDropdown">
                <div class="header-menu-user">
                    <div class="header-menu-avatar" id="snMenuAvatar">
                        ${avatarUrl ? `<img id="snMenuAvatarImg" src="${avatarUrl}" alt="${username}" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='block';">` : ''}
                        <svg id="snMenuAvatarSvg" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none"
                             stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"
                             style="${avatarUrl ? 'display:none;' : ''}">
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/>
                            <circle cx="12" cy="7" r="4"/>
                        </svg>
                    </div>
                    <div class="header-menu-user-info">
                        <span class="header-menu-username">${username}</span>
                        <span class="header-menu-role" data-i18n="${roleKey}">${roleLabel}</span>
                    </div>
                </div>

                <div class="header-menu-divider header-menu-nav-divider"></div>

                ${(typeof hasPermission === 'function' ? hasPermission('view_dashboard') : true)
                    ? `<a href="gps-dashboard.html" class="header-menu-item header-menu-nav-item" id="snDashboardLink" onclick="if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) { event.preventDefault(); location.replace('gps-dashboard.html'); }">
                        <span class="header-menu-item-icon">
                            <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none"
                                 stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
                                <polyline points="9 22 9 12 15 12 15 22"/>
                            </svg>
                        </span>
                        <span data-i18n="nav.dashboard">${_tr('nav.dashboard', 'Dashboard')}</span>
                        ${chevron}
                       </a>
                       <div class="header-menu-divider header-menu-nav-divider"></div>`
                    : ''
                }

                ${(typeof hasPermission === 'undefined' || hasPermission('view_management'))
                    ? `<a href="management.html" class="header-menu-item header-menu-nav-item${isManagement ? ' active-page' : ''}">
                        <span class="header-menu-item-icon">
                            <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none"
                                 stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                                <rect x="5" y="2" width="14" height="20" rx="2"/>
                                <line x1="12" y1="18" x2="12" y2="18"/>
                            </svg>
                        </span>
                        <span data-i18n="nav.management">${_tr('nav.management', 'Management')}</span>${chevron}
                       </a>`
                    : ''
                }

                ${(typeof hasPermission === 'function' && (hasPermission('view_reports') || hasPermission('view_audit') || hasPermission('view_health')))
                    ? `<a href="reports.html" class="header-menu-item header-menu-nav-item${isReports ? ' active-page' : ''}">
                        <span class="header-menu-item-icon"><i class="mdi mdi-chart-bar" style="font-size:15px;"></i></span>
                        <span data-i18n="nav.reports">${_tr('nav.reports', 'Fleet Reports')}</span>${chevron}
                       </a>`
                    : ''}

                <a href="user-settings.html" class="header-menu-item header-menu-nav-item${isSettings ? ' active-page' : ''}">
                    <span class="header-menu-item-icon">
                        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none"
                             stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <circle cx="12" cy="12" r="3"/>
                            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06
                                     a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09
                                     A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83
                                     l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09
                                     A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83
                                     l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09
                                     a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83
                                     l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09
                                     a1.65 1.65 0 0 0-1.51 1z"/>
                        </svg>
                    </span>
                    <span data-i18n="nav.userSettings">${_tr('nav.userSettings', 'User Settings')}</span>
                    ${chevron}
                </a>

                <div class="header-menu-action-group" id="snActionGroup">
                    <div class="header-menu-divider header-menu-action-divider"></div>
                    ${isManagement ? `<div id="snAddAction"></div><div id="snNotifyAction"></div><div id="snRefreshAction"></div>` : ''}
                    ${isReports ? `<div id="snAddAction"></div>` : ''}
                    ${isSettings ? `<div id="snSettingsAction"></div>` : ''}
                </div>

                <div class="header-menu-divider"></div>

                <button class="header-menu-item header-menu-danger" onclick="handleLogout()">
                    <span class="header-menu-item-icon">
                        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none"
                             stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
                            <polyline points="16 17 21 12 16 7"/>
                            <line x1="21" y1="12" x2="9" y2="12"/>
                        </svg>
                    </span>
                    <span data-i18n="nav.signOut">${_tr('nav.signOut', 'Sign Out')}</span>
                </button>
            </div>
        </div>
        </div>
        </div>
    `;

    const group = nav.querySelector('#snActionGroup');
    if (group) {
        const updateActionDivider = () => {
            const actionDivider = group.querySelector('.header-menu-action-divider');
            if (!actionDivider) return;
            const hasItem = !!group.querySelector('.header-menu-item');
            actionDivider.style.display = hasItem ? 'block' : 'none';
        };
        new MutationObserver(updateActionDivider).observe(group, { childList: true, subtree: true });
        updateActionDivider();
    }

    return nav;
    } // end _buildNav

    window._clearAppCache = async function _clearAppCache() {
        const timestamp = Date.now();

        const sameOrigin = (url) => {
            try {
                return new URL(url, location.href).origin === location.origin;
            } catch (e) {
                return false;
            }
        };

        try {
            sessionStorage.clear();

            const assetUrls = [
                ...Array.from(document.scripts).map((script) => script.src).filter(Boolean),
                ...Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map((link) => link.href).filter(Boolean),
                new URL('sw.js', location.href).href,
            ].filter(sameOrigin);

            if ('caches' in window) {
                const keys = await caches.keys();
                await Promise.all(keys.map((key) => caches.delete(key)));
            }
            if ('serviceWorker' in navigator) {
                const regs = await navigator.serviceWorker.getRegistrations();
                await Promise.all(regs.map((registration) => registration.unregister()));
            }

            await Promise.allSettled(
                assetUrls.map((url) => fetch(url, { cache: 'reload' }))
            );
        } catch (e) {
            console.warn('Cache clear failed, continuing with reload', e);
        }

        const next = new URL(location.href);
        next.searchParams.set('cache_clear', timestamp);
        location.replace(next.toString());
    }

    function enableMouseWheelTabScroll(root = document) {
        const selector = '.mgmt-tabs, .settings-tabs, .modal-tabs, .command-tabs, .page-tabs, .ptt-modal-tabs, .lb-tabs-scroll';
        root.querySelectorAll(selector).forEach((tabs) => {
            if (tabs.dataset.wheelScrollBound === 'true') return;
            tabs.dataset.wheelScrollBound = 'true';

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
    }

    // ── Toggle logic ──────────────────────────────────────────────────────────
    document.addEventListener('DOMContentLoaded', async () => {
        enableMouseWheelTabScroll();
        const observer = new MutationObserver((mutations) => {
            mutations.forEach((mutation) => {
                mutation.addedNodes.forEach((node) => {
                    if (node.nodeType === Node.ELEMENT_NODE) enableMouseWheelTabScroll(node);
                });
            });
        });
        observer.observe(document.body, { childList: true, subtree: true });

        await permissionsReady;
        if (window.i18nReady) await window.i18nReady;
        const nav = _buildNav();
        const container = document.querySelector('.container');
        if (container && container.parentNode) {
            container.parentNode.insertBefore(nav, container);
        } else {
            document.body.insertBefore(nav, document.body.firstChild);
        }
        window.dispatchEvent(new CustomEvent('settingsnav:ready'));

        const btn      = document.getElementById('snGearBtn');
        const dropdown = document.getElementById('snDropdown');

        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const isOpen = dropdown.classList.contains('open');
            if (!isOpen && btn) {
                const btnRect = btn.getBoundingClientRect();
                const availableHeight = window.innerHeight - btnRect.bottom - 16;
                dropdown.style.maxHeight = `${Math.max(160, availableHeight)}px`;
            }
            dropdown.classList.toggle('open');
            btn.classList.toggle('active', !isOpen);
        });

        document.addEventListener('click', (e) => {
            if (!dropdown.contains(e.target) && !btn.contains(e.target)) {
                dropdown.classList.remove('open');
                btn.classList.remove('active');
            }
        });

        window.addEventListener('resize', () => {
            if (dropdown && dropdown.classList.contains('open') && btn) {
                const btnRect = btn.getBoundingClientRect();
                const availableHeight = window.innerHeight - btnRect.bottom - 16;
                dropdown.style.maxHeight = `${Math.max(160, availableHeight)}px`;
            }
        });

        window.addEventListener('scroll', () => {
            nav.classList.toggle('scrolled', window.scrollY > 0);
        }, { passive: true });

        if (window.RoutarioAlertsDrawer) {
            window.RoutarioAlertsDrawer.mount({
                buttonId: 'snAlertsBtn',
                iconId: 'snAlertsBtnIcon',
                badgeId: 'snAlertCount',
                pollIntervalMs: 60000,
            });
        }
    });
})();
