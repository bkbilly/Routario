/**
 * Routario Frontend i18n Engine
 * Loads single-file JSON translations from /locales/<lang>.json
 * (matching backend app/core/i18n.py).
 */
(function () {
    'use strict';

    const DEFAULT_LANG = 'en';
    const STORAGE_KEY = 'language';
    const CACHE_PREFIX = 'routario_i18n_v1_';

    const _bundles = {};
    let _currentLang = _normalizeLang(localStorage.getItem(STORAGE_KEY) || DEFAULT_LANG);
    let _availableLanguagesCache = null;

    function _normalizeLang(lang) {
        if (!lang || typeof lang !== 'string') return DEFAULT_LANG;
        const clean = lang.trim().toLowerCase().split(/[-_]/)[0];
        return /^[a-z]{2,8}$/.test(clean) ? clean : DEFAULT_LANG;
    }

    function _readCachedBundle(lang) {
        try {
            const raw = localStorage.getItem(CACHE_PREFIX + lang);
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : null;
        } catch (_) {
            return null;
        }
    }

    function _writeCachedBundle(lang, data) {
        try {
            localStorage.setItem(CACHE_PREFIX + lang, JSON.stringify(data));
        } catch (_) {
            // ignore storage quota errors
        }
    }

    // Seed memory cache synchronously from localStorage to avoid FOUC
    const _cachedCurrent = _readCachedBundle(_currentLang);
    if (_cachedCurrent) _bundles[_currentLang] = _cachedCurrent;
    if (_currentLang !== DEFAULT_LANG) {
        const _cachedEn = _readCachedBundle(DEFAULT_LANG);
        if (_cachedEn) _bundles[DEFAULT_LANG] = _cachedEn;
    }

    async function _fetchBundle(lang) {
        const code = _normalizeLang(lang);
        try {
            const resp = await fetch(`/locales/${encodeURIComponent(code)}.json`, { cache: 'no-cache' });
            if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
            const data = await resp.json();
            if (data && typeof data === 'object') {
                _bundles[code] = data;
                _writeCachedBundle(code, data);
                return data;
            }
        } catch (err) {
            if (code !== DEFAULT_LANG) {
                console.warn(`[i18n] Failed to load locale '${code}', falling back to '${DEFAULT_LANG}':`, err);
            }
        }
        return _bundles[code] || {};
    }

    function _lookup(obj, key) {
        if (!obj || typeof obj !== 'object' || !key) return undefined;
        const parts = String(key).split('.');
        let node = obj;
        for (let i = 0; i < parts.length; i++) {
            if (!node || typeof node !== 'object' || !(parts[i] in node)) {
                return undefined;
            }
            node = node[parts[i]];
        }
        return typeof node === 'string' ? node : undefined;
    }

    function _interpolate(text, params) {
        if (!params || typeof params !== 'object' || typeof text !== 'string') return text;
        return text.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, k) => {
            return Object.prototype.hasOwnProperty.call(params, k) && params[k] !== undefined && params[k] !== null
                ? String(params[k])
                : match;
        });
    }

    /**
     * Translate a dot-separated key into the active language.
     * Supports t(key, params, defaultText) or t(key, defaultText).
     */
    function t(key, paramsOrDefault, defaultText) {
        let params = null;
        let fallback = defaultText;
        if (typeof paramsOrDefault === 'string') {
            fallback = paramsOrDefault;
        } else if (paramsOrDefault && typeof paramsOrDefault === 'object') {
            params = paramsOrDefault;
        }

        let str = _lookup(_bundles[_currentLang], key);
        if (str === undefined && _currentLang !== DEFAULT_LANG) {
            str = _lookup(_bundles[DEFAULT_LANG], key);
        }
        if (str === undefined) {
            str = fallback !== undefined && fallback !== null ? fallback : key;
        }
        return _interpolate(str, params);
    }

    function applyTranslations(root) {
        const scope = root || document;
        if (!scope || !scope.querySelectorAll) return;

        if (scope === document && document.documentElement) {
            document.documentElement.lang = _currentLang;
        }

        scope.querySelectorAll('[data-i18n]').forEach((el) => {
            const key = el.getAttribute('data-i18n');
            if (!key) return;
            let params = null;
            const rawParams = el.getAttribute('data-i18n-params');
            if (rawParams) {
                try { params = JSON.parse(rawParams); } catch (_) {}
            }
            const translated = t(key, params, el.textContent);
            if (translated !== undefined) el.textContent = translated;
        });

        scope.querySelectorAll('[data-i18n-html]').forEach((el) => {
            const key = el.getAttribute('data-i18n-html');
            if (!key) return;
            const translated = t(key, null, el.innerHTML);
            if (translated !== undefined) el.innerHTML = translated;
        });

        scope.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
            const key = el.getAttribute('data-i18n-placeholder');
            if (!key) return;
            const translated = t(key, null, el.getAttribute('placeholder') || '');
            if (translated !== undefined) el.setAttribute('placeholder', translated);
        });

        scope.querySelectorAll('[data-i18n-title]').forEach((el) => {
            const key = el.getAttribute('data-i18n-title');
            if (!key) return;
            const translated = t(key, null, el.getAttribute('title') || '');
            if (translated !== undefined) el.setAttribute('title', translated);
        });

        // Auto-translate hover tooltips (title="...") using locale's `tooltips` map
        const tooltipsMap = (_bundles[_currentLang] && _bundles[_currentLang].tooltips) || null;
        scope.querySelectorAll('[title]:not([data-i18n-title])').forEach((el) => {
            const cur = el.getAttribute('title');
            if (!cur) return;
            if (!el.dataset.i18nOrigTitle) {
                el.dataset.i18nOrigTitle = cur;
            }
            const orig = el.dataset.i18nOrigTitle;
            if (_currentLang === DEFAULT_LANG) {
                if (el.getAttribute('title') !== orig) el.setAttribute('title', orig);
            } else if (tooltipsMap && typeof tooltipsMap[orig] === 'string') {
                el.setAttribute('title', tooltipsMap[orig]);
            }
        });

        scope.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
            const key = el.getAttribute('data-i18n-aria-label');
            if (!key) return;
            const translated = t(key, null, el.getAttribute('aria-label') || '');
            if (translated !== undefined) el.setAttribute('aria-label', translated);
        });

        scope.querySelectorAll('[data-i18n-value]').forEach((el) => {
            const key = el.getAttribute('data-i18n-value');
            if (!key) return;
            const translated = t(key, null, el.value || '');
            if (translated !== undefined) el.value = translated;
        });
    }

    async function ensureLoaded(lang) {
        const code = _normalizeLang(lang || _currentLang);
        const tasks = [_fetchBundle(code)];
        if (code !== DEFAULT_LANG && !_bundles[DEFAULT_LANG]) {
            tasks.push(_fetchBundle(DEFAULT_LANG));
        }
        await Promise.all(tasks);
    }

    async function setLanguage(lang, { persistApi = false } = {}) {
        const code = _normalizeLang(lang);
        _currentLang = code;
        localStorage.setItem(STORAGE_KEY, code);

        await ensureLoaded(code);
        applyTranslations(document);

        if (persistApi) {
            try {
                const token = localStorage.getItem('token') || localStorage.getItem('access_token');
                const userId = localStorage.getItem('user_id');
                if (token && userId) {
                    const apiBase = typeof API_BASE_URL !== 'undefined' ? API_BASE_URL : '/api';
                    await fetch(`${apiBase}/users/${encodeURIComponent(userId)}`, {
                        method: 'PUT',
                        headers: {
                            'Content-Type': 'application/json',
                            'Authorization': `Bearer ${token}`,
                        },
                        body: JSON.stringify({ language: code }),
                    });
                }
            } catch (err) {
                console.warn('[i18n] Failed to persist language to API:', err);
            }
        }

        window.dispatchEvent(new CustomEvent('routario:languagechange', { detail: { language: code } }));
        return code;
    }

    async function getAvailableLanguages() {
        if (_availableLanguagesCache) return _availableLanguagesCache;
        try {
            const apiBase = typeof API_BASE_URL !== 'undefined' ? API_BASE_URL : '/api';
            const resp = await fetch(`${apiBase}/i18n/languages`);
            if (resp.ok) {
                const data = await resp.json();
                if (data && Array.isArray(data.languages) && data.languages.length) {
                    _availableLanguagesCache = data.languages;
                    return _availableLanguagesCache;
                }
            }
        } catch (_) {
            // fallback below
        }
        return [
            { code: 'en', name: 'English', native_name: 'English' },
            { code: 'el', name: 'Greek', native_name: 'Ελληνικά' },
        ];
    }

    async function populateLanguageSelect(selectEl, selectedLang) {
        if (!selectEl) return;
        const langs = await getAvailableLanguages();
        const target = _normalizeLang(selectedLang || _currentLang);
        selectEl.innerHTML = '';
        langs.forEach((item) => {
            const opt = document.createElement('option');
            opt.value = item.code;
            opt.textContent = item.native_name && item.native_name !== item.name
                ? `${item.native_name} (${item.name})`
                : (item.native_name || item.name || item.code);
            if (item.code === target) opt.selected = true;
            selectEl.appendChild(opt);
        });
    }

    function getCurrentLanguage() {
        return _currentLang;
    }

    // Expose globals
    window.t = t;
    window.applyTranslations = applyTranslations;
    window.setLanguage = setLanguage;
    window.getCurrentLanguage = getCurrentLanguage;
    window.getAvailableLanguages = getAvailableLanguages;
    window.populateLanguageSelect = populateLanguageSelect;

    function _startObserver() {
        if (!document.body || typeof MutationObserver === 'undefined') return;
        let _applying = false;
        const obs = new MutationObserver((mutations) => {
            if (_applying) return;
            _applying = true;
            try {
                mutations.forEach((m) => {
                    m.addedNodes.forEach((node) => {
                        if (node.nodeType === 1) {
                            if (node.hasAttribute && (
                                node.hasAttribute('data-i18n') ||
                                node.hasAttribute('data-i18n-placeholder') ||
                                node.hasAttribute('data-i18n-title') ||
                                node.hasAttribute('data-i18n-html') ||
                                node.hasAttribute('title')
                            )) {
                                applyTranslations(node.parentElement || document);
                            } else if (node.querySelector && node.querySelector('[data-i18n],[data-i18n-placeholder],[data-i18n-title],[data-i18n-html],[title]')) {
                                applyTranslations(node);
                            }
                        }
                    });
                });
            } finally {
                _applying = false;
            }
        });
        obs.observe(document.body, { childList: true, subtree: true });
    }

    // Initial load & apply
    const readyPromise = ensureLoaded(_currentLang).then(() => {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', () => {
                applyTranslations(document);
                _startObserver();
            }, { once: true });
        } else {
            applyTranslations(document);
            _startObserver();
        }
        return _currentLang;
    });
    window.i18nReady = readyPromise;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            // Apply cached translations immediately on DOMContentLoaded
            applyTranslations(document);
        }, { once: true });
    }
})();
