/**
 * mobile-bottom-nav.js
 * Renders the fixed mobile bottom navigation bar with icon + short label
 * across Dashboard, Management, Fleet Reports, and User Settings.
 */

(function () {
    const _tr = (key, fallback) => (typeof window.t === 'function' ? window.t(key, fallback) : fallback);

    function getActiveKey() {
        const path = window.location.pathname.toLowerCase();
        if (path.includes('management') || path.includes('drivers')) return 'management';
        if (path.includes('reports')) return 'reports';
        if (path.includes('user-settings')) return 'settings';
        return 'dashboard';
    }

    function getNavItems() {
        const canDashboard = typeof hasPermission === 'function' ? hasPermission('view_dashboard') : true;
        const canManagement = typeof hasPermission === 'undefined' || hasPermission('view_management');
        const canReports = typeof hasPermission === 'function'
            && (hasPermission('view_reports') || hasPermission('view_audit') || hasPermission('view_health'));

        const items = [];
        if (canDashboard) {
            items.push({
                key: 'dashboard',
                href: 'gps-dashboard.html',
                icon: 'mdi-view-dashboard-outline',
                activeIcon: 'mdi-view-dashboard',
                i18n: 'nav.dashboard',
                fallback: 'Dashboard',
                replaceOnClick: true,
            });
        }
        if (canManagement) {
            items.push({
                key: 'management',
                href: 'management.html',
                icon: 'mdi-tune-variant',
                activeIcon: 'mdi-tune-variant',
                i18n: 'nav.management',
                fallback: 'Management',
            });
        }
        if (canReports) {
            items.push({
                key: 'reports',
                href: 'reports.html',
                icon: 'mdi-chart-bar',
                activeIcon: 'mdi-chart-bar',
                i18n: 'nav.reportsShort',
                fallback: 'Reports',
            });
        }
        items.push({
            key: 'settings',
            href: 'user-settings.html',
            icon: 'mdi-cog-outline',
            activeIcon: 'mdi-cog',
            i18n: 'nav.userSettingsShort',
            fallback: 'Settings',
        });

        return items;
    }

    function buildBottomNav() {
        if (document.getElementById('mobileBottomNav')) return;

        const activeKey = getActiveKey();
        const items = getNavItems();
        const nav = document.createElement('nav');
        nav.id = 'mobileBottomNav';
        nav.className = 'mobile-bottom-nav';
        nav.setAttribute('aria-label', 'Primary Navigation');

        nav.innerHTML = items.map((item) => {
            const isActive = item.key === activeKey;
            const iconClass = isActive ? item.activeIcon : item.icon;
            const label = _tr(item.i18n, item.fallback);
            const onClickAttr = item.replaceOnClick && !isActive
                ? ` onclick="if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && event.button === 0) { event.preventDefault(); location.replace('${item.href}'); }"`
                : '';

            return `
                <a href="${item.href}" class="mobile-bottom-nav-item${isActive ? ' active' : ''}" data-nav-key="${item.key}"${isActive ? ' aria-current="page"' : ''}${onClickAttr}>
                    <span class="mobile-bottom-nav-icon"><i class="mdi ${iconClass}"></i></span>
                    <span class="mobile-bottom-nav-label" data-i18n="${item.i18n}">${label}</span>
                </a>
            `;
        }).join('');

        document.body.appendChild(nav);
    }

    document.addEventListener('DOMContentLoaded', async () => {
        if (document.querySelector('.dashboard')) {
            document.body.classList.add('dashboard-page');
        }
        if (typeof permissionsReady !== 'undefined') {
            try { await permissionsReady; } catch (_) {}
        }
        if (window.i18nReady) {
            try { await window.i18nReady; } catch (_) {}
        }
        buildBottomNav();
        if (typeof window.updateBottomBarMode === 'function') {
            window.updateBottomBarMode();
        }
    });
})();
