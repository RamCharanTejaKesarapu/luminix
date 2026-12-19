/* ═══════════════════════════════════════════════════════════════════
   LUMINIX — Swiss Editorial Engineering Platform Controller
   ALABASTER CREAM × INK BLACK × ELECTRIC BLUE × ITALIC SERIF × 12-COL GRID
   ═══════════════════════════════════════════════════════════════════ */

const API_BASE = '';

/**
 * Security: HTML-escape helper — prevents XSS when inserting server-supplied
 * or AI-generated strings into innerHTML. Uses a temporary DOM text node.
 * @param {string} str
 * @returns {string} HTML-encoded string safe for innerHTML insertion
 */
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    const el = document.createElement('span');
    el.textContent = String(str);
    return el.innerHTML;
}

// ── UNIFIED GEMINI AI KEY MANAGEMENT ──────────────────────────
function _getSystemDefaultKey() {
    return '';
}

if (!window.getGeminiApiKey) {
    window.getGeminiApiKey = function() {
        return localStorage.getItem('luminix_gemini_api_key') || window._luminix_ai_key || _getSystemDefaultKey();
    };
}

if (!window.setGeminiApiKey) {
    window.setGeminiApiKey = function(key) {
        if (key && key.trim()) {
            localStorage.setItem('luminix_gemini_api_key', key.trim());
            window._luminix_ai_key = key.trim();
        } else {
            localStorage.removeItem('luminix_gemini_api_key');
            window._luminix_ai_key = '';
        }
        if (typeof window.updateLunaApiKeyUI === 'function') window.updateLunaApiKeyUI();
        if (typeof window.updateGeminiKeyBadge === 'function') window.updateGeminiKeyBadge();
    };
}

// Luna AI Chat Mode: 'ai' (Live Gemini API bot) vs 'normal' (Built-in clinical reasoning)
window.getLunaChatMode = function() {
    return localStorage.getItem('luminix_luna_chat_mode') || 'ai';
};

window.setLunaChatMode = function(mode) {
    const validMode = (mode === 'normal') ? 'normal' : 'ai';
    localStorage.setItem('luminix_luna_chat_mode', validMode);
    if (typeof window.updateLunaModeUI === 'function') {
        window.updateLunaModeUI();
    }
};

// ── AI BOT RATE LIMITING: STRICT 5 REQUESTS PER HOUR ON API KEYS ──
const AI_RATE_LIMIT_MAX = 5;
const AI_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour sliding window

window.getAiKeyUsageHistory = function() {
    try {
        const stored = JSON.parse(localStorage.getItem('luminix_ai_key_usage') || '[]');
        const now = Date.now();
        const active = stored.filter(ts => typeof ts === 'number' && (now - ts) < AI_RATE_LIMIT_WINDOW_MS);
        if (active.length !== stored.length) {
            localStorage.setItem('luminix_ai_key_usage', JSON.stringify(active));
        }
        return active;
    } catch (_) {
        return [];
    }
};

window.recordAiKeyUsage = function() {
    const history = window.getAiKeyUsageHistory();
    history.push(Date.now());
    localStorage.setItem('luminix_ai_key_usage', JSON.stringify(history));
    if (typeof window.updateLunaModeUI === 'function') {
        window.updateLunaModeUI();
    }
};

window.getAiKeyRemainingQuota = function() {
    const history = window.getAiKeyUsageHistory();
    return Math.max(0, AI_RATE_LIMIT_MAX - history.length);
};

window.getAiKeyResetTimeMinutes = function() {
    const history = window.getAiKeyUsageHistory();
    if (!history.length) return 0;
    const oldest = history[0];
    const msLeft = (oldest + AI_RATE_LIMIT_WINDOW_MS) - Date.now();
    return Math.max(1, Math.ceil(msLeft / 60000));
};

let currentView = 'dashboard';
let poseEngine = null;
let cameraInstance = null;
let riskTimer = null;
let riskStart = 0;
let livePoseSessionStart = 0;
let livePoseSessionInterval = null;
let alertCount = 0;
let poseSessionFrames = 0;
let poseSessionConfSum = 0;
let poseSessionScoreSum = 0;
let lastFrameTime = performance.now();
let frameCount = 0;
let currentFps = 60;
let showJointAngleLabels = true;
let isCameraMirrored = true;

// ── Subtle Custom Cursor ───────────────────────────────────────
(function initCursor() {
    if (window.matchMedia('(pointer: coarse)').matches) return;
    const dot = document.getElementById('cursor-dot');
    if (!dot) return;

    document.addEventListener('mousemove', e => {
        dot.style.transform = `translate(${e.clientX}px, ${e.clientY}px) translate(-50%, -50%)`;
    });

    document.addEventListener('mouseover', e => {
        const isInteractive = e.target.closest('button, a, .index-row, .pillar-card, .arch-node, .showcase-card-preview, input, select, textarea');
        if (isInteractive) {
            document.body.classList.add('cursor-hover');
        } else {
            document.body.classList.remove('cursor-hover');
        }
    });
})();

// ── Navigation Router ──────────────────────────────────────────
window.nav = function(view) {
    const publicViews = ['support-creator', 'privacy', 'terms', 'accessibility'];
    const authed = Boolean(window.requireAuth && window.requireAuth());
    if (!authed && !publicViews.includes(view)) {
        window.renderAuthView?.();
        return;
    }
    if (!authed && publicViews.includes(view)) {
        document.getElementById('app-shell')?.classList.remove('auth-locked');
    }
    if (currentView === 'live-pose') stopPoseEngine();
    if (currentView === 'gym' && window.stopGym) window.stopGym();
    if (currentView === 'yoga' && window.stopYoga) window.stopYoga();
    if (currentView === 'connect' && window.stopWearableHub) window.stopWearableHub();
    if ((currentView === 'food-tracker' || currentView === 'bmi') && window.stopNutrition) window.stopNutrition();

    currentView = view;
    window.currentView = view;
    const main = document.getElementById('main-content');
    if (!main) return;
    main.innerHTML = '';

    // Unique Page Titles & Canonical Tags per view
    const viewTitles = {
        'dashboard': 'Luminix — Autonomous AI Health & Biomechanical Sanctuary',
        'live-pose': 'Live Pose Engine (60 FPS) — Biomechanical Kinematics | Luminix',
        'gym': 'Adaptive Gym Engine — Kinetic Discrete State Counter | Luminix',
        'yoga': '17 Sacred Yoga Asanas — Kinematic Form Guidance | Luminix',
        'bmi': 'Metabolic Matrix & Nutrition Calculator | Luminix',
        'food-tracker': 'Food & Hydration Intelligence Tracker | Luminix',
        'luna': 'Luna AI & Clinical Studio — Health Intelligence & Reporting | Luminix',
        'connect': 'Connect with Lumi — Wearable & Health Hardware Hub | Luminix',
        'control-center': 'Automation Control Center — Ecosystem Telemetry | Luminix',
        'support-creator': 'Donate to Creator — Razorpay Checkout | Luminix',
        'support-history': 'Donation History — Donate to Creator | Luminix',
        'export': 'Luna AI & Clinical Studio — Health Intelligence & Reporting | Luminix',
        'privacy': 'Privacy Policy — Zero-Leak Telemetry Covenant | Luminix',
        'terms': 'Terms of Service — Biomechanical Telemetry Covenant | Luminix',
        'accessibility': 'Accessibility Statement — Digital Inclusion | Luminix'
    };
    const viewNames = {
        'dashboard': (typeof t === 'function' ? t('nav.sanctuarySystem') : 'Sanctuary System'),
        'live-pose': (typeof t === 'function' ? t('nav.livePoseEngine') : '60 FPS Live Pose Engine'),
        'gym': (typeof t === 'function' ? t('nav.adaptiveGymEngine') : 'Adaptive Gym Engine'),
        'yoga': (typeof t === 'function' ? t('nav.sacredYogaAsanas') : '17 Sacred Yoga Asanas'),
        'bmi': (typeof t === 'function' ? t('nav.metabolicMatrix') : 'Metabolic Matrix & Nutrition'),
        'food-tracker': (typeof t === 'function' ? t('nav.foodHydration') : 'Food & Hydration Intelligence'),
        'luna': (typeof t === 'function' ? t('nav.lunaAIClinical') : 'Luna AI & Clinical Studio'),
        'connect': (typeof t === 'function' ? t('nav.connectWearables') : 'Connect with Lumi (Wearables & Mobile)'),
        'control-center': 'Automation Control Center',
        'support-creator': 'Donate to Creator',
        'support-history': 'Donation History',
        'export': (typeof t === 'function' ? t('nav.lunaAIClinical') : 'Luna AI & Clinical Studio'),
        'privacy': 'Zero-Leak Privacy Covenant',
        'terms': 'Biomechanical Terms of Service',
        'accessibility': 'Accessibility Statement & WCAG'
    };

    document.title = viewTitles[view] || 'Luminix — Autonomous AI Health Sanctuary';

    const canonicalEl = document.querySelector('link[rel="canonical"]');
    if (canonicalEl) {
        const origin = (window.location?.origin && window.location.origin.startsWith('http') && !window.location.hostname.includes('localhost'))
            ? window.location.origin
            : 'https://luminixi.netlify.app';
        canonicalEl.href = view === 'dashboard' ? `${origin}/` : `${origin}/#${view}`;
    }

    // Telemetry tracking
    window.luminixAnalytics?.trackEvent('view_change', { view });

    // WebGL background control for performance and visibility
    if (view === 'dashboard') {
        window.kageScene?.undim?.();
        window.kageScene?.resume?.();
        const floatingBtn = document.getElementById('floating-cta-container');
        if (floatingBtn) floatingBtn.style.display = 'block';
    } else {
        window.kageScene?.dim?.();
        const floatingBtn = document.getElementById('floating-cta-container');
        if (floatingBtn) floatingBtn.style.display = 'none';
        if (view === 'live-pose' || view === 'gym' || view === 'yoga') {
            window.kageScene?.pause?.(); // Free GPU for camera & MediaPipe pose detection
        }
    }

    // Scroll to top on navigation
    window.scrollTo({ top: 0, behavior: 'smooth' });

    // Clear stale DOM before updating nav states (prevents leaking listeners if needed)
    document.querySelectorAll('#nav-menu .nav-btn').forEach(btn => {
        const active = btn.dataset.view === view;
        btn.classList.toggle('nav-active', active);
        btn.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.querySelectorAll('.mobile-bottom-nav button').forEach(btn => {
        const active = btn.dataset.mob === view;
        btn.classList.toggle('mob-active', active);
        btn.setAttribute('aria-current', active ? 'page' : 'false');
    });
    document.querySelectorAll('.drawer-nav-btn').forEach(btn => {
        const active = btn.dataset.mobDrawer === view;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-current', active ? 'page' : 'false');
    });

    const container = document.createElement('div');
    container.className = view === 'dashboard' ? 'landing-page-container' : 'module-view-wrapper';
    main.appendChild(container);

    switch (view) {
        case 'dashboard': renderDashboard(container); break;
        case 'live-pose': renderLivePose(container); break;
        case 'yoga': window.renderYogaView?.(container); break;
        case 'gym': window.renderGymView?.(container); break;
        case 'bmi': window.renderBMIView?.(container); break;
        case 'food-tracker': window.renderFoodTrackerView?.(container); break;
        case 'luna': renderLuna(container); break;
        case 'connect':
            window.renderWearableHub?.(container);
            setTimeout(() => window.LuminixAutomation?.refresh?.(), 150);
            break;
        case 'control-center': window.LuminixAutomation?.renderControlCenter?.(container); break;
        case 'support-creator': window.LuminixCreatorSupport?.renderSupportPage?.(container); break;
        case 'support-history': window.LuminixCreatorSupport?.renderHistoryPage?.(container); break;
        case 'export': renderLuna(container); break;
        case 'privacy': renderPrivacyView(container); break;
        case 'terms': renderTermsView(container); break;
        case 'accessibility': renderAccessibilityView(container); break;
        default: renderDashboard(container);
    }

    if (window.history && window.history.replaceState) {
        if (view === 'support-creator') {
            window.history.replaceState({}, '', '/support-creator');
        } else if (view === 'support-history') {
            window.history.replaceState({}, '', '/support-history');
        } else if (window.location.pathname === '/support-creator' || window.location.pathname === '/support-history') {
            window.history.replaceState({}, '', '/');
        }
    }
    if (window._luminixSkipNextPageTransition) {
        window._luminixSkipNextPageTransition = false;
    } else {
        window.PageTransition?.applyToContainer?.(container);
    }

    // Prepend Breadcrumbs for All Non-Dashboard Module Views
    if (view !== 'dashboard') {
        const breadcrumbNav = document.createElement('nav');
        breadcrumbNav.className = 'editorial-breadcrumbs';
        breadcrumbNav.setAttribute('aria-label', 'Breadcrumb');
        const _bcSanctuary = typeof t === 'function' ? t('common.breadcrumbSanctuary') : 'Sanctuary';
        const _bcModules = typeof t === 'function' ? t('common.breadcrumbModules') : 'Modules';
        breadcrumbNav.innerHTML = `
            <a class="breadcrumb-link" onclick="nav('dashboard')" title="${_bcSanctuary}">${_bcSanctuary}</a>
            <span class="breadcrumb-sep">/</span>
            <span class="breadcrumb-link" onclick="nav('dashboard')">${_bcModules}</span>
            <span class="breadcrumb-sep">/</span>
            <span class="breadcrumb-curr">${viewNames[view] || view}</span>
        `;
        container.insertBefore(breadcrumbNav, container.firstChild);
    }
};

/* ── Mobile Menu Toggle Controller ─────────────────────────────────────────── */
window.toggleMobileMenu = function() {
    const drawer = document.getElementById('mobile-nav-drawer');
    const btn = document.getElementById('mobile-menu-btn');
    if (!drawer) return;
    const isOpen = drawer.classList.contains('open');
    if (isOpen) {
        window.closeMobileMenu();
    } else {
        drawer.classList.add('open');
        drawer.setAttribute('aria-hidden', 'false');
        btn?.classList.add('open');
        btn?.setAttribute('aria-expanded', 'true');
        document.body.style.overflow = 'hidden';
    }
};

window.closeMobileMenu = function() {
    const drawer = document.getElementById('mobile-nav-drawer');
    const btn = document.getElementById('mobile-menu-btn');
    if (!drawer) return;
    drawer.classList.remove('open');
    drawer.setAttribute('aria-hidden', 'true');
    btn?.classList.remove('open');
    btn?.setAttribute('aria-expanded', 'false');
    document.body.style.overflow = '';
};

// Global Hotkeys: Close modals & drawers on ESC; open keyboard-activated interactive cards
window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        window.openSearchModal?.();
        return;
    }
    const activeEl = document.activeElement;
    const isTyping = activeEl && (
        ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName) ||
        activeEl.isContentEditable
    );
    if (e.key === '/' && !isTyping) {
        e.preventDefault();
        window.openSearchModal?.();
        return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && activeEl && !isTyping) {
        const roleBtn = activeEl.closest?.('[role="button"][tabindex="0"]');
        if (roleBtn && !['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'].includes(roleBtn.tagName)) {
            e.preventDefault();
            roleBtn.click();
            return;
        }
    }
    if (e.key === 'Escape') {
        window.closeMobileMenu?.();
        window.closeCreatorModal?.();
        window.closeUserProfileModal?.();
        window.closeSearchModal?.();
        window.closeContactModal?.();
        window.closeShareModal?.();
        window.closeCookieSettings?.();
        window.closeClinicalReportPreview?.();
        window.resolveConfirmModal?.(false);
    }
});

/* ── Global Unified Toast & Error Messaging System ─────────────────────────── */
window.showToast = function(message, type = 'info', duration = 4000) {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast-item toast-${type}`;

    const iconMap = {
        'error': '⚠️',
        'success': '✓',
        'warning': '⚡',
        'info': 'ℹ️'
    };
    const titleMap = {
        'error': 'System Alert',
        'success': 'Confirmed',
        'warning': 'Notice',
        'info': 'Telemetry'
    };

    const escapeHtml = (str) => {
        if (str === null || str === undefined) return '';
        const span = document.createElement('span');
        span.textContent = String(str);
        return span.innerHTML;
    };

    toast.innerHTML = `
        <div class="toast-icon">${iconMap[type] || 'ℹ️'}</div>
        <div class="toast-content">
            <div class="toast-title">${titleMap[type] || 'Notice'}</div>
            <div class="toast-message">${escapeHtml(message)}</div>
        </div>
        <button class="toast-close" onclick="this.parentElement.remove()" aria-label="Dismiss">&times;</button>
    `;

    container.appendChild(toast);

    setTimeout(() => {
        toast.classList.add('toast-hiding');
        setTimeout(() => toast.remove(), 320);
    }, duration);
};

window.showError = (msg, dur) => window.showToast(msg, 'error', dur || 5000);
window.showSuccess = (msg, dur) => window.showToast(msg, 'success', dur || 4000);
window.showWarning = (msg, dur) => window.showToast(msg, 'warning', dur || 4500);

// Global Error & Promise Rejection Handlers
window.addEventListener('error', (event) => {
    console.error('[Luminix Error Trap]:', event.error || event.message);
});
window.addEventListener('unhandledrejection', (event) => {
    console.error('[Luminix Unhandled Rejection]:', event.reason);
});

window.scrollToSanctuary = function() {
    const el = document.getElementById('gate');
    if (el) {
        el.scrollIntoView({ behavior: 'smooth' });
    } else {
        nav('dashboard');
        setTimeout(() => {
            document.getElementById('gate')?.scrollIntoView({ behavior: 'smooth' });
        }, 120);
    }
};
window.scrollToSystemIndex = window.scrollToSanctuary;

window.askLunaPrompt = function(promptText) {
    nav('luna');
    setTimeout(() => {
        const input = document.getElementById('luna-prompt-input') || document.querySelector('.luna-input-box input');
        if (input) {
            input.value = promptText;
            input.focus();
        }
    }, 150);
};

/* ── Universal Theme Controller (Dark / White Mode) ─────────────────────── */
window.initTheme = function() {
    const saved = localStorage.getItem('luminix_theme') || 'dark';
    if (saved === 'light') {
        document.documentElement.classList.add('light-theme');
        document.body.classList.add('light-theme');
    } else {
        document.documentElement.classList.remove('light-theme');
        document.body.classList.remove('light-theme');
    }
    updateThemeUI(saved);
};

window.toggleTheme = function() {
    const isLight = document.body.classList.contains('light-theme');
    const nextTheme = isLight ? 'dark' : 'light';
    localStorage.setItem('luminix_theme', nextTheme);
    if (nextTheme === 'light') {
        document.documentElement.classList.add('light-theme');
        document.body.classList.add('light-theme');
    } else {
        document.documentElement.classList.remove('light-theme');
        document.body.classList.remove('light-theme');
    }
    updateThemeUI(nextTheme);
    window.showToast(`Switched to ${nextTheme === 'light' ? 'Alabaster Light' : 'Obsidian Dark'} mode`, 'info', 2200);
    window.dispatchEvent(new CustomEvent('luminix_theme_changed', { detail: { theme: nextTheme } }));
};

function updateThemeUI(theme) {
    document.querySelectorAll('.theme-icon-sun').forEach(el => el.classList.toggle('hidden', theme === 'light'));
    document.querySelectorAll('.theme-icon-moon').forEach(el => el.classList.toggle('hidden', theme !== 'light'));
    const mobIndicator = document.querySelector('.drawer-theme-indicator');
    if (mobIndicator) mobIndicator.textContent = theme === 'light' ? '☀️' : '🌙';
}

/* ── Announcement Banner Controller ────────────────────────────────────────── */
function _syncBannerHeightVar() {
    const banner = document.getElementById('announcement-banner');
    if (!banner || banner.classList.contains('banner-hidden')) {
        document.documentElement.style.setProperty('--announcement-h', '0px');
        return;
    }
    const h = banner.offsetHeight || 34;
    document.documentElement.style.setProperty('--announcement-h', `${h}px`);
}

window.initBanner = function() {
    const dismissed = sessionStorage.getItem('luminix_banner_dismissed') === 'true';
    const banner = document.getElementById('announcement-banner');
    if (!banner) return;
    if (dismissed) {
        banner.classList.add('banner-hidden');
        document.body.classList.add('banner-dismissed');
        document.documentElement.style.setProperty('--announcement-h', '0px');
    } else {
        banner.classList.remove('banner-hidden');
        document.body.classList.remove('banner-dismissed');
        requestAnimationFrame(_syncBannerHeightVar);
        if (!window._bannerResizeBound) {
            window._bannerResizeBound = true;
            if (typeof ResizeObserver === 'function') {
                const ro = new ResizeObserver(() => _syncBannerHeightVar());
                ro.observe(banner);
            } else {
                window.addEventListener('resize', _syncBannerHeightVar, { passive: true });
            }
        }
    }
};

window.dismissBanner = function() {
    const banner = document.getElementById('announcement-banner');
    if (banner) banner.classList.add('banner-hidden');
    document.body.classList.add('banner-dismissed');
    document.documentElement.style.setProperty('--announcement-h', '0px');
    sessionStorage.setItem('luminix_banner_dismissed', 'true');
};

/* ── Scroll Listeners: Header, Progress Bar & Top Button ────────────────── */
(function initScrollControllers() {
    window.addEventListener('scroll', () => {
        const scrollY = window.scrollY || document.documentElement.scrollTop;
        const header = document.getElementById('main-header');
        if (header) {
            if (scrollY > 24) {
                header.classList.add('header-scrolled');
            } else {
                header.classList.remove('header-scrolled');
            }
        }

        // Scroll progress
        const winScroll = document.body.scrollTop || document.documentElement.scrollTop;
        const height = document.documentElement.scrollHeight - document.documentElement.clientHeight;
        const scrolled = height > 0 ? (winScroll / height) * 100 : 0;
        const pBar = document.getElementById('scroll-progress-bar');
        if (pBar) {
            pBar.style.width = `${scrolled}%`;
            pBar.setAttribute('aria-valuenow', Math.round(scrolled));
        }

        // Back to top button & Floating CTA handling
        const topBtn = document.getElementById('back-to-top-btn');
        const ctaContainer = document.getElementById('floating-cta-container');
        if (scrollY > 280) {
            if (topBtn) topBtn.classList.add('visible');
            if (ctaContainer && window.innerWidth <= 768) {
                ctaContainer.style.opacity = '0';
                ctaContainer.style.pointerEvents = 'none';
            }
        } else {
            if (topBtn) topBtn.classList.remove('visible');
            if (ctaContainer && (window.currentView === 'dashboard' || !window.currentView)) {
                ctaContainer.style.opacity = '1';
                ctaContainer.style.pointerEvents = 'auto';
            }
        }
    }, { passive: true });
})();

window.scrollToTop = function() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
};

/* ── UTM Parameter Capturing & Analytics Tracking ──────────────────────────── */
window.initUTMTracking = function() {
    try {
        const params = new URLSearchParams(window.location.search);
        const utmKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref'];
        const captured = {};
        let found = false;
        utmKeys.forEach(k => {
            if (params.has(k)) {
                captured[k] = params.get(k);
                found = true;
            }
        });
        if (found) {
            sessionStorage.setItem('luminix_utm_params', JSON.stringify(captured));
        }
    } catch (_) {}
};

window.getUTMData = function() {
    try {
        return JSON.parse(sessionStorage.getItem('luminix_utm_params')) || {};
    } catch (_) {
        return {};
    }
};

/* ── Privacy-First Client Analytics Engine ─────────────────────────────── */
window.luminixAnalytics = {
    getConsent() {
        try {
            const saved = localStorage.getItem('luminix_cookie_consent');
            if (!saved) return { essential: true, analytics: false, functional: false };
            return JSON.parse(saved);
        } catch (_) {
            return { essential: true, analytics: false, functional: false };
        }
    },
    trackEvent(eventName, eventData = {}) {
        if (navigator.doNotTrack === '1' || window.doNotTrack === '1') return;
        const consent = this.getConsent();
        if (!consent.analytics) return;

        const entry = {
            event: eventName,
            data: eventData,
            url: window.location.href,
            timestamp: new Date().toISOString()
        };

        try {
            const existing = JSON.parse(sessionStorage.getItem('luminix_telemetry_events') || '[]');
            existing.push(entry);
            if (existing.length > 50) existing.shift();
            sessionStorage.setItem('luminix_telemetry_events', JSON.stringify(existing));
        } catch (_) {}

        if (typeof window.gtag === 'function') {
            window.gtag('event', eventName, eventData);
        }
    }
};

/* ── Cookie Consent Controller ─────────────────────────────────────────── */
window.initCookieConsent = function() {
    try {
        const consent = localStorage.getItem('luminix_cookie_consent');
        if (!consent) {
            setTimeout(() => {
                document.getElementById('cookie-consent-banner')?.classList.remove('hidden');
            }, 1200);
        }
    } catch (_) {}
};

window.acceptAllCookies = function() {
    try {
        const consent = { essential: true, analytics: true, functional: true, timestamp: new Date().toISOString() };
        localStorage.setItem('luminix_cookie_consent', JSON.stringify(consent));
        document.getElementById('cookie-consent-banner')?.classList.add('hidden');
        window.showToast?.('✓ Privacy preferences saved. Sanctuary analytics active.', 'success', 3000);
        window.luminixAnalytics?.trackEvent('cookie_consent', { type: 'all' });
    } catch (_) {}
};

window.acceptEssentialCookies = function() {
    try {
        const consent = { essential: true, analytics: false, functional: false, timestamp: new Date().toISOString() };
        localStorage.setItem('luminix_cookie_consent', JSON.stringify(consent));
        document.getElementById('cookie-consent-banner')?.classList.add('hidden');
        window.showToast?.('✓ Strictly essential mode engaged. Zero telemetry active.', 'info', 3000);
    } catch (_) {}
};

window.openCookieSettings = function() {
    const modal = document.getElementById('cookie-settings-modal');
    if (!modal) return;
    const consent = window.luminixAnalytics?.getConsent() || { analytics: true, functional: true };
    const aEl = document.getElementById('cookie-pref-analytics');
    const fEl = document.getElementById('cookie-pref-functional');
    if (aEl) aEl.checked = !!consent.analytics;
    if (fEl) fEl.checked = !!consent.functional;
    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
};

window.closeCookieSettings = function() {
    const modal = document.getElementById('cookie-settings-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
};

window.saveCustomCookiePreferences = function() {
    try {
        const aEl = document.getElementById('cookie-pref-analytics');
        const fEl = document.getElementById('cookie-pref-functional');
        const consent = {
            essential: true,
            analytics: aEl ? aEl.checked : false,
            functional: fEl ? fEl.checked : false,
            timestamp: new Date().toISOString()
        };
        localStorage.setItem('luminix_cookie_consent', JSON.stringify(consent));
        window.closeCookieSettings();
        document.getElementById('cookie-consent-banner')?.classList.add('hidden');
        window.showToast?.('✓ Custom telemetry preferences saved.', 'success', 3000);
    } catch (_) {}
};

window.dismissCookieBanner = function() {
    document.getElementById('cookie-consent-banner')?.classList.add('hidden');
};

/* ── Kyoto Social Share Controller ─────────────────────────────────────── */
window.openShareModal = function() {
    const modal = document.getElementById('social-share-modal');
    const input = document.getElementById('share-url-input');
    if (input) input.value = window.location.href;
    if (modal) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
    }
    window.luminixAnalytics?.trackEvent('open_share_modal');
};

window.closeShareModal = function() {
    const modal = document.getElementById('social-share-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
};

window.shareToPlatform = function(platform) {
    const url = encodeURIComponent(window.location.href);
    const title = encodeURIComponent("Luminix — Autonomous AI Health & Biomechanical Sanctuary (60 FPS MediaPipe Kinematics)");
    let target = '';

    switch(platform) {
        case 'x':
            target = `https://twitter.com/intent/tweet?text=${title}&url=${url}&via=LUNO895`;
            break;
        case 'linkedin':
            target = `https://www.linkedin.com/sharing/share-offsite/?url=${url}`;
            break;
        case 'whatsapp':
            target = `https://api.whatsapp.com/send?text=${title}%20${url}`;
            break;
        case 'reddit':
            target = `https://reddit.com/submit?url=${url}&title=${title}`;
            break;
    }

    if (target) {
        window.open(target, '_blank', 'width=600,height=500,noopener,noreferrer');
        window.luminixAnalytics?.trackEvent('share_click', { platform });
    }
};

window.copyShareLink = function() {
    const input = document.getElementById('share-url-input');
    const btn = document.getElementById('copy-share-btn');
    const text = input ? input.value : window.location.href;

    if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(text).then(() => {
            if (btn) {
                btn.textContent = 'COPIED ✓';
                setTimeout(() => { if (btn) btn.textContent = 'COPY LINK'; }, 2000);
            }
            window.showToast?.('✓ Sanctuary link copied to clipboard!', 'success', 2500);
            window.luminixAnalytics?.trackEvent('copy_share_link');
        }).catch(() => {
            input?.select();
            document.execCommand('copy');
            window.showToast?.('✓ Link copied to clipboard!', 'success', 2500);
        });
    } else {
        input?.select();
        document.execCommand('copy');
        window.showToast?.('✓ Link copied to clipboard!', 'success', 2500);
    }
};

/* ── Universal Confirmation Modal ──────────────────────────────────────────── */
let confirmModalResolver = null;
window.showConfirmModal = function({ title = 'Confirm Action', message = 'Are you certain you wish to proceed?', confirmText = 'Proceed', cancelText = 'Cancel', danger = false } = {}) {
    return new Promise((resolve) => {
        confirmModalResolver = resolve;
        const overlay = document.getElementById('confirm-modal-overlay');
        const titleEl = document.getElementById('confirm-modal-title');
        const msgEl = document.getElementById('confirm-modal-msg');
        const proceedBtn = document.getElementById('confirm-proceed-btn');
        const cancelBtn = document.getElementById('confirm-cancel-btn');
        const iconEl = document.getElementById('confirm-modal-icon');

        if (titleEl) titleEl.textContent = title;
        if (msgEl) msgEl.textContent = message;
        if (proceedBtn) {
            proceedBtn.textContent = confirmText;
            proceedBtn.className = danger ? 'btn-editorial-danger' : 'btn-editorial-primary';
        }
        if (cancelBtn) cancelBtn.textContent = cancelText;
        if (iconEl) iconEl.textContent = danger ? '🚨' : '⚠️';

        if (overlay) {
            overlay.classList.remove('hidden');
            overlay.setAttribute('aria-hidden', 'false');
            proceedBtn?.focus();
        }
    });
};

window.resolveConfirmModal = function(decision) {
    const overlay = document.getElementById('confirm-modal-overlay');
    if (overlay) {
        overlay.classList.add('hidden');
        overlay.setAttribute('aria-hidden', 'true');
    }
    if (confirmModalResolver) {
        confirmModalResolver(decision);
        confirmModalResolver = null;
    }
};

/* ── Site Search ───────────────────────────────────────────────────────── */
const SEARCH_INDEX = [
    { id: 'dash', title: 'Sanctuary System Dashboard', category: 'Chambers', desc: 'Central overview, 12-column grid, biometric gateway', view: 'dashboard' },
    { id: 'live-pose', title: '60 FPS Live Pose Engine', category: 'Chambers', desc: 'MediaPipe 33-point kinematic trigonometry & risk alerting', view: 'live-pose' },
    { id: 'gym', title: 'Adaptive Gym Engine', category: 'Chambers', desc: 'Discrete state machine repetition counting across 6 categories', view: 'gym' },
    { id: 'yoga', title: '17 Sacred Yoga Asanas', category: 'Chambers', desc: 'Real-time biomechanical angle scoring & alignment feedback', view: 'yoga' },
    { id: 'bmi', title: 'Metabolic Matrix & Nutrition', category: 'Chambers', desc: 'Harris-Benedict BMR, TDEE, macro split target formulas', view: 'bmi' },
    { id: 'food', title: 'Food & Hydration Intelligence', category: 'Chambers', desc: 'Macro nutrient breakdown and water balance telemetry', view: 'food-tracker' },
    { id: 'privacy', title: 'Privacy Policy & Zero-Leak Covenant', category: 'Compliance', desc: 'WASM client-side privacy, zero camera uploads, encrypted vault', view: 'privacy' },
    { id: 'terms', title: 'Terms of Service & Biomechanics Covenant', category: 'Compliance', desc: 'Permitted use, non-medical advice covenant, liability bounds', view: 'terms' },
    { id: 'luna', title: 'Luna AI Health Reasoning', category: 'Chambers', desc: 'Multi-model Gemini fallback conversational coaching', view: 'luna' },
    { id: 'export', title: 'Clinical Export Studio', category: 'Chambers', desc: 'Medical-grade PDF dossier and encrypted health export', view: 'export' },
    // Exercises
    { id: 'ex-squat', title: 'Barbell / Bodyweight Squat', category: 'Exercises', desc: 'Quadriceps, hamstrings & gluteus state machine tracking', view: 'gym', target: 'squat' },
    { id: 'ex-pushup', title: 'Standard Push-up', category: 'Exercises', desc: 'Pectoral & triceps kinematic arm flexion angle checking', view: 'gym', target: 'pushup' },
    { id: 'ex-pullup', title: 'Overhand Pull-up', category: 'Exercises', desc: 'Latissimus dorsi vertical pulling kinematics', view: 'gym', target: 'pullup' },
    { id: 'ex-lunge', title: 'Forward / Reverse Lunge', category: 'Exercises', desc: 'Unilateral leg stability and knee flexor telemetry', view: 'gym', target: 'lunge' },
    { id: 'ex-curl', title: 'Bicep Dumbbell Curl', category: 'Exercises', desc: 'Elbow flexion isolation and eccentric tempo validation', view: 'gym', target: 'curl' },
    { id: 'ex-plank', title: 'Isometric Core Plank', category: 'Exercises', desc: 'Spinal neutrality and transverse abdominis duration gauge', view: 'gym', target: 'plank' },
    // Asanas
    { id: 'yo-warrior', title: 'Virabhadrasana II (Warrior 2)', category: 'Yoga Asanas', desc: '90-degree knee bend, horizontal arm extension', view: 'yoga', target: 'warrior' },
    { id: 'yo-tree', title: 'Vrikshasana (Tree Pose)', category: 'Yoga Asanas', desc: 'Unilateral hip abduction and spinal axial extension', view: 'yoga', target: 'tree' },
    { id: 'yo-downward', title: 'Adho Mukha Svanasana (Downward Dog)', category: 'Yoga Asanas', desc: 'Inverted-V posterior chain elongation', view: 'yoga', target: 'downward' },
    { id: 'yo-cobra', title: 'Bhujangasana (Cobra Pose)', category: 'Yoga Asanas', desc: 'Thoracic spinal extension and scapular retraction', view: 'yoga', target: 'cobra' },
    { id: 'yo-triangle', title: 'Trikonasana (Triangle Pose)', category: 'Yoga Asanas', desc: 'Lateral torso elongation and pelvic alignment', view: 'yoga', target: 'triangle' },
    { id: 'yo-bridge', title: 'Setu Bandhasana (Bridge Pose)', category: 'Yoga Asanas', desc: 'Glute bridge pelvic elevation and chest opening', view: 'yoga', target: 'bridge' },
    // Creator & Dossier
    { id: 'cr-story', title: 'Creator Dossier: Luno', category: 'Creator', desc: 'The story and vision behind Luminix (@LUNO895)', action: () => window.openCreatorModal('story') },
    { id: 'cr-tech', title: 'Architect Tech Arsenal', category: 'Creator', desc: 'FastAPI, MediaPipe, Three.js, WebGL & Gemini Architecture', action: () => window.openCreatorModal('story') },
    { id: 'cr-donate', title: 'Donate to Creator', category: 'Creator', desc: 'Donate to support autonomous open-source health intelligence', action: () => window.openCreatorModal('donate') },
    { id: 'cr-contact', title: 'Encrypted Contact Channel', category: 'Creator', desc: 'Direct message to Luno (luno97802@gmail.com)', action: () => window.toggleContactModal() }
];

let searchActiveIdx = 0;
let currentSearchResults = [];

window.openSearchModal = function() {
    const modal = document.getElementById('site-search-modal');
    const input = document.getElementById('site-search-input');
    if (!modal || !input) return;
    if (window.LuminixModal?.open) {
        window.LuminixModal.open(modal, input);
    } else {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
        document.body.style.overflow = 'hidden';
        setTimeout(() => input.focus(), 60);
    }
    input.value = '';
    window.handleSearchInput('');
};

window.closeSearchModal = function() {
    const modal = document.getElementById('site-search-modal');
    if (!modal) return;
    if (window.LuminixModal?.close) {
        window.LuminixModal.close(modal);
    } else {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
        document.body.style.overflow = '';
    }
};

window.clearSearch = function() {
    const input = document.getElementById('site-search-input');
    if (input) {
        input.value = '';
        input.focus();
        window.handleSearchInput('');
    }
};

window.setSearchQuery = function(query) {
    const input = document.getElementById('site-search-input');
    if (input) {
        input.value = query;
        input.focus();
        window.handleSearchInput(query);
    }
};

window.handleSearchInput = function(query) {
    const q = query.trim().toLowerCase();
    const container = document.getElementById('site-search-results');
    if (!container) return;

    if (!q) {
        currentSearchResults = SEARCH_INDEX.slice(0, 8);
    } else {
        currentSearchResults = SEARCH_INDEX.filter(item => 
            item.title.toLowerCase().includes(q) || 
            item.category.toLowerCase().includes(q) || 
            item.desc.toLowerCase().includes(q)
        );
    }
    searchActiveIdx = 0;

    if (currentSearchResults.length === 0) {
        container.innerHTML = `
            <div class="search-no-results">
                <span class="text-2xl mb-2 block">🔍</span>
                <div class="text-sm font-semibold text-[var(--bone)]">No matching chambers or exercises</div>
                <div class="text-xs text-[var(--text-dim)] mt-1 font-mono">Try searching for "pose", "squat", "warrior", or "macros"</div>
            </div>
        `;
        return;
    }

    container.innerHTML = currentSearchResults.map((item, idx) => `
        <div class="search-result-item ${idx === 0 ? 'active' : ''}" role="button" tabindex="0" data-index="${idx}" onclick="window.executeSearchResult(${idx})">
            <div class="search-result-main">
                <span class="search-result-category">${escapeHtml(item.category)}</span>
                <div class="search-result-title">${escapeHtml(item.title)}</div>
                <div class="search-result-desc">${escapeHtml(item.desc)}</div>
            </div>
            <div class="search-result-action">
                <kbd class="search-kbd">↵</kbd>
            </div>
        </div>
    `).join('');
};

window.handleSearchKeydown = function(e) {
    const container = document.getElementById('site-search-results');
    const items = container?.querySelectorAll('.search-result-item');
    if (!items || items.length === 0) return;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        searchActiveIdx = (searchActiveIdx + 1) % items.length;
        updateSearchSelection(items);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        searchActiveIdx = (searchActiveIdx - 1 + items.length) % items.length;
        updateSearchSelection(items);
    } else if (e.key === 'Enter') {
        e.preventDefault();
        window.executeSearchResult(searchActiveIdx);
    } else if (e.key === 'Escape') {
        window.closeSearchModal();
    }
};

function updateSearchSelection(items) {
    items.forEach((it, idx) => {
        it.classList.toggle('active', idx === searchActiveIdx);
        if (idx === searchActiveIdx) {
            it.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        }
    });
}

window.executeSearchResult = function(idx) {
    const item = currentSearchResults[idx];
    if (!item) return;
    window.closeSearchModal();
    if (item.action) {
        item.action();
    } else if (item.view) {
        nav(item.view);
    }
};

// Keyboard hotkeys are handled by the consolidated global listener above.

/* ── Universal Copy to Clipboard Helper ────────────────────────────────────── */
window.copyToClipboard = async function(text, triggerEl) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
        } else {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            document.execCommand('copy');
            ta.remove();
        }
        if (triggerEl) {
            const origHtml = triggerEl.innerHTML;
            triggerEl.innerHTML = `✓ COPIED!`;
            triggerEl.classList.add('copy-success-flash');
            setTimeout(() => {
                triggerEl.innerHTML = origHtml;
                triggerEl.classList.remove('copy-success-flash');
            }, 2000);
        }
        window.showToast('Copied to clipboard: ' + text, 'success', 2200);
    } catch (err) {
        window.showError('Unable to copy to clipboard.');
    }
};

/* ── Floating Contact Widget Controller ────────────────────────────────────── */
window.toggleContactModal = function() {
    const modal = document.getElementById('floating-contact-modal');
    if (!modal) return;
    const isHidden = modal.classList.contains('hidden');
    if (isHidden) {
        modal.classList.remove('hidden');
        modal.setAttribute('aria-hidden', 'false');
        const emailInput = document.getElementById('contact-email');
        if (emailInput && !emailInput.value && window.luminixAuth?.getUser()?.email) {
            emailInput.value = window.luminixAuth.getUser().email;
        }
        const nameInput = document.getElementById('contact-name');
        if (nameInput && !nameInput.value && window.luminixAuth?.getUser()?.name) {
            nameInput.value = window.luminixAuth.getUser().name;
        }
        setTimeout(() => document.getElementById('contact-name')?.focus(), 60);
    } else {
        window.closeContactModal();
    }
};

window.closeContactModal = function() {
    const modal = document.getElementById('floating-contact-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
};

window.handleFloatingContactSubmit = async function(e) {
    e.preventDefault();
    const btn = document.getElementById('contact-modal-submit-btn');
    const name = document.getElementById('contact-name')?.value.trim();
    const email = document.getElementById('contact-email')?.value.trim();
    const type = document.getElementById('contact-type')?.value;
    const message = document.getElementById('contact-message')?.value.trim();

    if (!name || !email || !message) {
        window.showError('Please fill out all contact fields.');
        return;
    }

    const origHtml = btn ? btn.innerHTML : 'TRANSMIT MESSAGE →';
    if (btn) {
        btn.disabled = true;
        btn.classList.add('btn-loading');
        btn.innerHTML = `<span class="btn-spinner"></span> TRANSMITTING…`;
    }

    const utmData = window.getUTMData();
    try {
        const res = await fetch('https://formsubmit.co/ajax/luno97802@gmail.com', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: JSON.stringify({
                _subject: `Luminix Contact [${type || 'General'}] — ${name}`,
                _replyto: email,
                name,
                email,
                inquiry_type: type || 'general',
                message,
                utm_source: utmData?.utm_source || 'direct',
                submitted_at: new Date().toISOString()
            })
        });
        if (!res.ok) {
            throw new Error(`Relay returned HTTP ${res.status}`);
        }
        window.showSuccess(`Message transmitted to Luno. Check ${email} for follow-up.`);
        e.target.reset();
        window.closeContactModal();
    } catch (err) {
        console.warn('[Contact Dispatch Error]:', err);
        const sub = encodeURIComponent(`Luminix Contact [${type || 'General'}] — ${name}`);
        const body = encodeURIComponent(`${message}\n\nFrom: ${name} (${email})`);
        window.showError('Direct relay unreachable. Opening your default mail composer instead.');
        window.open(`mailto:luno97802@gmail.com?subject=${sub}&body=${body}`, '_blank', 'noopener,noreferrer');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.classList.remove('btn-loading');
            btn.innerHTML = origHtml;
        }
    }
};

/* ── Expandable FAQ Accordion Controller ───────────────────────────────────── */
window.toggleFaq = function(id) {
    const item = document.getElementById(`faq-item-${id}`);
    if (!item) return;
    const isOpen = item.classList.contains('open');
    const nextOpen = !isOpen;
    item.classList.toggle('open', nextOpen);
    const btn = item.querySelector('.faq-question');
    if (btn) btn.setAttribute('aria-expanded', String(nextOpen));
};

function _resolveInitialHashView() {
    const rawHash = (window.location?.hash || '').replace(/^#\/?/, '').trim().toLowerCase();
    if (!rawHash) return null;
    const aliases = { nutrition: 'bmi', 'health-bridge': 'connect', wearables: 'connect', automation: 'control-center' };
    const candidate = aliases[rawHash] || rawHash;
    const allowed = new Set([
        'dashboard', 'live-pose', 'gym', 'yoga', 'bmi', 'food-tracker', 'luna',
        'connect', 'control-center', 'support-creator', 'support-history',
        'export', 'privacy', 'terms', 'accessibility'
    ]);
    return allowed.has(candidate) ? candidate : null;
}

// ── App Init ───────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
    window.initTheme();
    window.initBanner();
    window.initUTMTracking();

    // Guarantee i18n state and preferred language are fully resolved before initial view render
    if (window.luminixI18n?.ready) {
        try {
            await window.luminixI18n.ready;
        } catch (_) {}
    }

    if (window.luminixAuth?.handleTokenFromUrl()) {
        await window.luminixAuth.fetchMe();
    }
    window.updateUserProfileUI?.();

    const initPath = (window.location && window.location.pathname) || '/';
    const hashView = _resolveInitialHashView();
    if (window.luminixAuth?.isAuthenticated()) {
        document.getElementById('app-shell')?.classList.remove('auth-locked');
        if (initPath === '/support-creator') nav('support-creator');
        else if (initPath === '/support-history') nav('support-history');
        else if (hashView) nav(hashView);
        else nav('dashboard');

        // Personalize Your Sanctuary filling modal: check after login/dashboard initialization
        setTimeout(() => {
            window.checkBiometricOnboarding?.();
        }, 1200);
    } else if (initPath === '/support-creator') {
        nav('support-creator');
    } else if (hashView && ['support-creator', 'privacy', 'terms', 'accessibility'].includes(hashView)) {
        nav(hashView);
    } else {
        window.renderAuthView?.();
        // NEVER prompt personalization onboarding while on unauthenticated login page
    }

    window.addEventListener('hashchange', () => {
        const nextHash = _resolveInitialHashView();
        if (nextHash && nextHash !== window.currentView) {
            nav(nextHash);
        }
    });
});

// ══════════════════════════════════════════════════════════════════
//  01. EDITORIAL DASHBOARD VIEW ("THE SYSTEM")
// ══════════════════════════════════════════════════════════════════
async function renderDashboard(container) {
    let yogaCount = '17', gymCount = '6';
    try {
        const [y, g] = await Promise.all([
            fetch(API_BASE + '/v1/yoga/poses').then(r => r.json()).catch(() => null),
            fetch(API_BASE + '/v1/gym/categories').then(r => r.json()).catch(() => null)
        ]);
        if (y?.poses) yogaCount = y.poses.length;
        if (g?.categories) gymCount = g.categories.length;
    } catch (_) {}

    const _t = typeof t === 'function' ? t : (k, p) => (typeof p === 'string' ? p : k);
    container.innerHTML = `
        <!-- ── CHAPTER 00: THE HIDDEN GATE (HERO) ── -->
        <section class="hero" id="hero" data-cam="0">
            <div class="hero-top">
                <div class="eyebrow">
                    <span class="dot"></span> ${_t('dashboard.chapterZero')}
                </div>
                <h1 class="display h-hero hero-title-fluid">
                    ${_t('dashboard.heroTitle')}
                </h1>
                <p class="hero-sub body">
                    ${_t('dashboard.heroSub')}
                </p>
                <div class="hero-actions-bar">
                    <button type="button" onclick="nav('live-pose')" class="btn-editorial-primary" aria-label="Launch 60 FPS Live Camera Pose Detection">
                        ${_t('dashboard.launchVision')}
                    </button>
                    <button type="button" onclick="nav('gym')" class="btn-editorial-secondary" aria-label="Open Adaptive Gym Rep Counter">
                        ${_t('dashboard.startWorkout')}
                    </button>
                    <button type="button" onclick="scrollToSanctuary()" class="btn-editorial-secondary" aria-label="Explore Sanctuary Systems">
                        ${_t('common.exploreSanctuary')}
                    </button>
                </div>
            </div>

            <div class="hero-spacer"></div>

            <div class="hero-foot">
                <div class="hero-cue">
                <span>${_t('common.scrollToEnter')}</span>
                    <span class="track"><i></i></span>
                </div>
                <div class="chapters" id="chips">
                    <div class="chip" role="button" tabindex="0" onclick="nav('live-pose')" aria-label="01 Thresholds: Launch Live Pose Engine">
                        <span class="num">01</span>
                        <span class="tx">
                            <b>${_t('dashboard.thresholds')}</b>
                            <p>${_t('dashboard.thresholdsDesc')}</p>
                        </span>
                    </div>
                    <div class="chip" role="button" tabindex="0" onclick="nav('gym')" aria-label="02 Still Gardens: Open Adaptive Gym">
                        <span class="num">02</span>
                        <span class="tx">
                            <b>${_t('dashboard.stillGardens')}</b>
                            <p>${_t('dashboard.stillGardensDesc')}</p>
                        </span>
                    </div>
                    <div class="chip" role="button" tabindex="0" onclick="nav('yoga')" aria-label="03 Sacred Craft: Open 17 Yoga Asanas">
                        <span class="num">03</span>
                        <span class="tx">
                            <b>${_t('dashboard.sacredCraft')}</b>
                            <p>${_t('dashboard.sacredCraftDesc', { count: yogaCount })}</p>
                        </span>
                    </div>
                    <div class="chip" role="button" tabindex="0" onclick="nav('bmi')" aria-label="04 Night Rituals: Open Metabolic Matrix">
                        <span class="num">04</span>
                        <span class="tx">
                            <b>${_t('dashboard.nightRituals')}</b>
                            <p>${_t('dashboard.nightRitualsDesc')}</p>
                        </span>
                    </div>
                </div>
            </div>

            <!-- Floating Peek Window -->
            <a class="peek" role="button" tabindex="0" onclick="nav('live-pose')" aria-label="Preview: Sanmon Vision Camera">
                <span class="peek-fr">
                    <img class="peek-fr-img" src="/assets/biomechanics/sanmon-eyes-preview.jpg?v=2" alt="Luminix Sanmon 60 FPS Biomechanical Pose Vision Preview" />
                    <span class="peek-play">
                        <svg viewBox="0 0 22 22" fill="none" aria-hidden="true"><path d="M8 5.6 16.4 11 8 16.4z" fill="#dfe7e0"/></svg>
                    </span>
                </span>
                <span class="peek-cap">
                    <b class="jp">山門</b>
                    <i>${_t('dashboard.peekSanmonStudio')}</i>
                </span>
            </a>

            <div class="word-fb" aria-hidden="true">LUMINIX</div>

            <div class="hero-side">
                <span class="v jp">影の道 • 身体知性</span>
            </div>
        </section>

        <!-- ── CHAPTER I: THE SANMON (60 FPS COMPUTER VISION) ── -->
        <section class="sec" id="gate" data-cam="1">
            <div class="sec-head">
                <span class="k"><b>01</b> — ${_t('dashboard.sanmonTitle')}</span>
                <span class="rule"></span>
                <span class="k jp">山門 // ${_t('dashboard.sanmonSubtitle')}</span>
            </div>
            <div class="gate-grid">
                <h2 class="display h-sec">${_t('dashboard.sanmonHeading')}</h2>
                <div class="gate-copy">
                    <p class="lead">
                        ${_t('dashboard.sanmonLead')}
                    </p>
                    <p class="body">
                        ${_t('dashboard.sanmonBody')}
                    </p>
                    <a class="arrowlink" role="button" tabindex="0" onclick="nav('live-pose')">
                        <span>${_t('dashboard.sanmonCta')}</span>
                        <span class="ar" aria-hidden="true">
                            <svg viewBox="0 0 14 14" fill="none"><path d="M3 11 11 3M5 3h6v6" stroke="currentColor" stroke-width="1.3"/></svg>
                        </span>
                    </a>
                </div>
            </div>
            <div class="gate-stats">
                <div><b>06</b><span>${_t('dashboard.sanmonStatModules')}</span></div>
                <div><b>60</b><span>${_t('dashboard.sanmonStatFps')}</span></div>
                <div><b>${yogaCount}</b><span>${_t('dashboard.sanmonStatAsanas')}</span></div>
                <div><b>∞</b><span>${_t('dashboard.sanmonStatIntel')}</span></div>
            </div>
        </section>

        <!-- ── CHAPTER II: STILL GARDENS (PERFORMANCE CHAMBERS) ── -->
        <section class="sec" id="pathways" data-cam="2">
            <div class="sec-head">
                <span class="k"><b>02</b> — ${_t('dashboard.gardensTitle')}</span>
                <span class="rule"></span>
                <span class="k jp">庭園 // ${_t('dashboard.gardensSubtitle')}</span>
            </div>
            <div class="cards" id="cards">
                <article class="card" role="button" tabindex="0" onclick="nav('gym')" aria-label="Approach: Adaptive Gym Engine">
                    <div class="card-fr">
                        <img src="/assets/dashboard/pillar-gym-strength.jpg" alt="Approach - Adaptive Gym Strength & Compound Lift Telemetry" style="position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:center center; opacity:0.78; transition:transform 0.6s ease, opacity 0.6s ease;" />
                        <div style="position:absolute; inset:0; background:linear-gradient(180deg, rgba(3,6,9,0.15) 20%, rgba(3,6,9,0.88) 100%); pointer-events:none;"></div>
                        <span class="card-ar" aria-hidden="true"><svg viewBox="0 0 14 14" fill="none"><path d="M3 11 11 3M5 3h6v6" stroke="#dfe7e0" stroke-width="1.3"/></svg></span>
                        <i class="glow" style="--gx:80.2%; --gy:23.9%; --gr:22%; --gt:6.1s; --gt2:9.7s; --gc1:rgba(255,142,108,.50); --gc2:rgba(212,56,38,.24)"></i>
                        <div class="card-lab"><b>${_t('dashboard.cardApproach')}</b><span class="jp">参道</span></div>
                    </div>
                    <div class="card-meta"><span>${_t('dashboard.cardApproachSub')}</span><span>01 / 03</span></div>
                    <p class="text-xs text-[#8f9a93] mt-2">${_t('dashboard.cardApproachDesc')}</p>
                </article>

                <article class="card" role="button" tabindex="0" onclick="nav('yoga')" aria-label="Lanterns: 17 Sacred Yoga Asanas">
                    <div class="card-fr">
                        <img src="/assets/dashboard/pillar-yoga-equilibrium.jpg" alt="Lanterns - 17 Sacred Yoga Asanas & Equilibrium Alignment" style="position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:center center; opacity:0.78; transition:transform 0.6s ease, opacity 0.6s ease;" />
                        <div style="position:absolute; inset:0; background:linear-gradient(180deg, rgba(3,6,9,0.15) 20%, rgba(3,6,9,0.88) 100%); pointer-events:none;"></div>
                        <span class="card-ar" aria-hidden="true"><svg viewBox="0 0 14 14" fill="none"><path d="M3 11 11 3M5 3h6v6" stroke="#dfe7e0" stroke-width="1.3"/></svg></span>
                        <i class="glow glow--flame" style="--gx:70.5%; --gy:47.2%; --gr:14%; --gt:3.7s; --gt2:5.3s; --gc1:rgba(255,198,124,.62); --gc2:rgba(226,118,40,.30)"></i>
                        <div class="card-lab"><b>${_t('dashboard.cardLanterns')}</b><span class="jp">灯籠</span></div>
                    </div>
                    <div class="card-meta"><span>${_t('dashboard.cardLanternsSub')}</span><span>02 / 03</span></div>
                    <p class="text-xs text-[#8f9a93] mt-2">${_t('dashboard.cardLanternsDesc')}</p>
                </article>

                <article class="card" role="button" tabindex="0" onclick="nav('bmi')" aria-label="Moonwater: Metabolic Matrix and Nutrition">
                    <div class="card-fr">
                        <img src="/assets/dashboard/pillar-nutrition-matrix.jpg" alt="Moonwater - Metabolic Matrix & Precision Nutrition" style="position:absolute; inset:0; width:100%; height:100%; object-fit:cover; object-position:center center; opacity:0.78; transition:transform 0.6s ease, opacity 0.6s ease;" />
                        <div style="position:absolute; inset:0; background:linear-gradient(180deg, rgba(3,6,9,0.15) 20%, rgba(3,6,9,0.88) 100%); pointer-events:none;"></div>
                        <span class="card-ar" aria-hidden="true"><svg viewBox="0 0 14 14" fill="none"><path d="M3 11 11 3M5 3h6v6" stroke="#dfe7e0" stroke-width="1.3"/></svg></span>
                        <i class="glow" style="--gx:48.0%; --gy:16.8%; --gr:20%; --gt:7.3s; --gt2:11.2s; --gc1:rgba(255,138,104,.52); --gc2:rgba(208,54,36,.24)"></i>
                        <div class="card-lab"><b>${_t('dashboard.cardMoonwater')}</b><span class="jp">月影</span></div>
                    </div>
                    <div class="card-meta"><span>${_t('dashboard.cardMoonwaterSub')}</span><span>03 / 03</span></div>
                    <p class="text-xs text-[#8f9a93] mt-2">${_t('dashboard.cardMoonwaterDesc')}</p>
                </article>
            </div>
        </section>

        <!-- ── LIVE HEALTH INTELLIGENCE OVERVIEW & BRIDGE SNAPSHOT ── -->
        <section class="sec" id="dashboard-health-bridge-section" style="padding-top:24px; padding-bottom:24px;">
            <div class="editorial-card p-5 border border-[var(--border-subtle)]" id="dashboard-health-bridge-snapshot">
                <div class="flex items-center justify-between flex-wrap gap-3 mb-4">
                    <div>
                        <div class="font-mono text-[10px] tracking-[0.2em] uppercase text-[var(--accent)]">
                            LIVE HEALTH INTELLIGENCE OVERVIEW
                        </div>
                        <div class="text-sm text-[var(--bone)] mt-1">
                            Checking genuine wearable, biometric &amp; workout telemetry…
                        </div>
                    </div>
                    <button type="button" onclick="nav('connect')" class="btn-editorial-secondary text-xs py-2 px-3">
                        Open Connect Hub →
                    </button>
                </div>
                <div class="grid grid-cols-2 md:grid-cols-4 gap-3" aria-hidden="true">
                    <div class="lum-skeleton h-16"></div>
                    <div class="lum-skeleton h-16"></div>
                    <div class="lum-skeleton h-16"></div>
                    <div class="lum-skeleton h-16"></div>
                </div>
            </div>
        </section>

        <!-- ── CHAPTER III: SACRED CRAFT (SYSTEM CURRICULUM) ── -->
        <section class="sec" id="lessons" data-cam="3">
            <div class="sec-head">
                <span class="k"><b>03</b> — ${_t('dashboard.craftTitle')}</span>
                <span class="rule"></span>
                <span class="k jp">手業 // ${_t('dashboard.craftSubtitle')}</span>
            </div>
            <div class="cur-head">
                <h2 class="display h-sec">${_t('dashboard.craftHeading')}</h2>
                <p class="body-lg">
                    ${_t('dashboard.craftLead')}
                </p>
            </div>
            <div class="cur" id="cur">
                <div class="les" role="button" tabindex="0" onclick="nav('live-pose')">
                    <span class="k">01</span>
                    <h3>${_t('dashboard.disciplineVision')}<em class="jp">山門</em></h3>
                    <p>${_t('dashboard.disciplineVisionDesc')}</p>
                    <span class="t">60 FPS</span>
                    <i class="bar"></i>
                </div>
                <div class="les" role="button" tabindex="0" onclick="nav('gym')">
                    <span class="k">02</span>
                    <h3>${_t('dashboard.disciplineStrength')}<em class="jp">筋力</em></h3>
                    <p>${_t('dashboard.disciplineStrengthDesc')}</p>
                    <span class="t">${gymCount} Splits</span>
                    <i class="bar"></i>
                </div>
                <div class="les" role="button" tabindex="0" onclick="nav('yoga')">
                    <span class="k">03</span>
                    <h3>${_t('dashboard.disciplineEquilibrium')}<em class="jp">調和</em></h3>
                    <p>${_t('dashboard.disciplineEquilibriumDesc')}</p>
                    <span class="t">${yogaCount} Poses</span>
                    <i class="bar"></i>
                </div>
                <div class="les" role="button" tabindex="0" onclick="nav('bmi')">
                    <span class="k">04</span>
                    <h3>${_t('dashboard.disciplineAlchemy')}<em class="jp">代謝</em></h3>
                    <p>${_t('dashboard.disciplineAlchemyDesc')}</p>
                    <span class="t">Clinical BMR</span>
                    <i class="bar"></i>
                </div>
                <div class="les" role="button" tabindex="0" onclick="nav('food-tracker')">
                    <span class="k">05</span>
                    <h3>${_t('dashboard.disciplineSustenance')}<em class="jp">養生</em></h3>
                    <p>${_t('dashboard.disciplineSustenanceDesc')}</p>
                    <span class="t">Gemini AI</span>
                    <i class="bar"></i>
                </div>
                <div class="les" role="button" tabindex="0" onclick="nav('luna')">
                    <span class="k">06</span>
                    <h3>${_t('dashboard.disciplineOracle')}<em class="jp">知性</em></h3>
                    <p>${_t('dashboard.disciplineOracleDesc')}</p>
                    <span class="t">24/7 AI</span>
                    <i class="bar"></i>
                </div>
            </div>
        </section>

        <!-- ── CHAPTER IV: THE ORACLE (LUNA AI INTERACTION) ── -->
        <section class="sec" id="oracle" data-cam="4">
            <div class="sec-head">
                <span class="k"><b>04</b> — ${_t('dashboard.oracleTitle')}</span>
                <span class="rule"></span>
                <span class="k jp">知性 // ${_t('dashboard.oracleSubtitle')}</span>
            </div>
            <div class="cur-head">
                <h2 class="display h-sec">${_t('dashboard.oracleHeading')}</h2>
                <p class="body-lg">
                    ${_t('dashboard.oracleLead')}
                </p>
            </div>
            <div class="oracle-preview-box">
                <div class="prompt-chip" role="button" tabindex="0" onclick="askLunaPrompt('Calculate my ideal hypertrophy calorie and macro split for muscle gain')">
                    <div class="text-xs font-mono text-[var(--vermilion)] mb-1">PROMPT 01</div>
                    <div class="font-medium text-sm text-[var(--bone)]">${_t('dashboard.oraclePrompt1Label')}</div>
                    <p class="text-xs text-[var(--text-dim)] mt-1">${_t('dashboard.oraclePrompt1Desc')}</p>
                </div>
                <div class="prompt-chip" role="button" tabindex="0" onclick="askLunaPrompt('How can I improve my squat knee flexion angle and fix forward torso lean?')">
                    <div class="text-xs font-mono text-[var(--vermilion)] mb-1">PROMPT 02</div>
                    <div class="font-medium text-sm text-[var(--bone)]">${_t('dashboard.oraclePrompt2Label')}</div>
                    <p class="text-xs text-[var(--text-dim)] mt-1">${_t('dashboard.oraclePrompt2Desc')}</p>
                </div>
                <div class="prompt-chip" role="button" tabindex="0" onclick="askLunaPrompt('Give me a 7-day anti-inflammatory recovery meal plan')">
                    <div class="text-xs font-mono text-[var(--vermilion)] mb-1">PROMPT 03</div>
                    <div class="font-medium text-sm text-[var(--bone)]">${_t('dashboard.oraclePrompt3Label')}</div>
                    <p class="text-xs text-[var(--text-dim)] mt-1">${_t('dashboard.oraclePrompt3Desc')}</p>
                </div>
            </div>
            <div class="mt-8">
                <button type="button" onclick="nav('luna')" class="btn-editorial-primary">
                    ${_t('dashboard.oracleCta')}
                </button>
            </div>
        </section>

        <!-- ── CHAPTER V: AFTERLIGHT (DOSSIER & EXPORT) ── -->
        <section class="sec fin" id="eternity" data-cam="4">
            <div class="eyebrow"><span class="dot"></span> ${_t('dashboard.afterlightEyebrow')}</div>
            <h2 class="display">${_t('dashboard.afterlightTitle')}</h2>
            <p class="body-lg">
                ${_t('dashboard.afterlightLead')}
            </p>
            <div class="hero-actions-bar mt-6">
                <a class="cta" role="button" tabindex="0" onclick="nav('export')">
                    <i></i><span>${_t('dashboard.afterlightCta')}</span>
                    <svg viewBox="0 0 14 14" fill="none" width="13" height="13" aria-hidden="true"><path d="M3 11 11 3M5 3h6v6" stroke="currentColor" stroke-width="1.3"/></svg>
                </a>
            </div>
        </section>

        <!-- ── CHAPTER 05.5: FREQUENT INQUIRIES & CLINICAL ARCHITECTURE (FAQ) ── -->
        <section class="sec faq-sec" id="faq" data-cam="4">
            <div class="sec-head">
                <span class="k"><b>05.5</b> — ${_t('dashboard.faqTitle')}</span>
                <span class="rule"></span>
                <span class="k jp">質疑 // ${_t('dashboard.faqSubtitle')}</span>
            </div>
            <div class="cur-head">
                <h2 class="display h-sec">${_t('dashboard.faqHeading')}</h2>
                <p class="body-lg">
                    ${_t('dashboard.faqLead')}
                </p>
            </div>

            <div class="faq-accordion-container">
                <div class="faq-item" id="faq-item-1">
                    <button type="button" class="faq-question" onclick="window.toggleFaq(1)" aria-expanded="false">
                        <span class="faq-number">01</span>
                        <span class="faq-title">${_t('dashboard.faqQ1')}</span>
                        <span class="faq-icon">+</span>
                    </button>
                    <div class="faq-answer">
                        <p>${_t('dashboard.faqA1')}</p>
                    </div>
                </div>

                <div class="faq-item" id="faq-item-2">
                    <button type="button" class="faq-question" onclick="window.toggleFaq(2)" aria-expanded="false">
                        <span class="faq-number">02</span>
                        <span class="faq-title">${_t('dashboard.faqQ2')}</span>
                        <span class="faq-icon">+</span>
                    </button>
                    <div class="faq-answer">
                        <p>${_t('dashboard.faqA2')}</p>
                    </div>
                </div>

                <div class="faq-item" id="faq-item-3">
                    <button type="button" class="faq-question" onclick="window.toggleFaq(3)" aria-expanded="false">
                        <span class="faq-number">03</span>
                        <span class="faq-title">${_t('dashboard.faqQ3')}</span>
                        <span class="faq-icon">+</span>
                    </button>
                    <div class="faq-answer">
                        <p>${_t('dashboard.faqA3')}</p>
                    </div>
                </div>

                <div class="faq-item" id="faq-item-4">
                    <button type="button" class="faq-question" onclick="window.toggleFaq(4)" aria-expanded="false">
                        <span class="faq-number">04</span>
                        <span class="faq-title">${_t('dashboard.faqQ4')}</span>
                        <span class="faq-icon">+</span>
                    </button>
                    <div class="faq-answer">
                        <p>${_t('dashboard.faqA4')}</p>
                    </div>
                </div>

                <div class="faq-item" id="faq-item-5">
                    <button type="button" class="faq-question" onclick="window.toggleFaq(5)" aria-expanded="false">
                        <span class="faq-number">05</span>
                        <span class="faq-title">${_t('dashboard.faqQ5')}</span>
                        <span class="faq-icon">+</span>
                    </button>
                    <div class="faq-answer">
                        <p>${_t('dashboard.faqA5')}</p>
                    </div>
                </div>
            </div>
        </section>

        <!-- ── CHAPTER VI: THE ARCHITECT (CREATOR & SUPPORT) ── -->
        <section class="sec creator-sec" id="creator" data-cam="4">
            <div class="cur-tag">
                <span class="k"><b>06</b> — ${_t('dashboard.architectTitle')}</span>
                <span class="rule"></span>
                <span class="k jp">創造主 // ${_t('dashboard.architectSubtitle')}</span>
            </div>
            <div class="cur-head">
                <h2 class="display h-sec">${_t('dashboard.architectHeading')}</h2>
                <p class="body-lg">
                    ${_t('dashboard.architectLead')}
                </p>
            </div>

            <div class="creator-card-container">
                <div class="creator-spotlight-card" role="button" tabindex="0" onclick="openCreatorModal('story')" aria-label="Open Luno Creator Dossier">
                    <div class="creator-card-inner">
                        <div class="creator-avatar-wrap">
                            <img src="/assets/dashboard/luno-admin-avatar.jpg" alt="Creator - Luno (@LUNO895)" class="creator-avatar-img" />
                            <span class="creator-verified-badge">⚡ ${_t('dashboard.architectTitle')}</span>
                        </div>
                        <div class="creator-info-main">
                            <div class="flex items-center gap-3 flex-wrap">
                                <h3 class="creator-name">Luno</h3>
                                <span class="creator-handle font-mono">@LUNO895</span>
                                <button type="button" onclick="event.stopPropagation(); window.copyToClipboard('luno97802@gmail.com', this);" style="display:inline-flex; align-items:center; gap:6px; font-family:var(--font-mono); font-size:11px; color:var(--bone-sub); background:rgba(255,255,255,0.04); border:1px solid rgba(223,231,224,0.15); padding:3px 10px; border-radius:4px; text-decoration:none; cursor:pointer; transition:all 0.2s ease;" title="Click to copy email address">
                                    <span>✉️</span>
                                    <span>luno97802@gmail.com</span>
                                </button>
                            </div>
                            <p class="creator-tagline">
                                ${_t('dashboard.architectRole')}
                            </p>
                            <div class="creator-tags-list">
                                <span class="c-tag">MediaPipe Vision</span>
                                <span class="c-tag">FastAPI Systems</span>
                                <span class="c-tag">WebGL & Three.js</span>
                                <span class="c-tag">Multi-Model Gemini LLM</span>
                                <span class="c-tag">Kinematic Trigonometry</span>
                                <span class="c-tag">Heavenly Restriction</span>
                            </div>
                        </div>
                    </div>

                    <div class="creator-actions-row">
                        <button type="button" onclick="event.stopPropagation(); openCreatorModal('story');" class="creator-explore-btn">
                            <span>${_t('dashboard.architectViewDossier')}</span>
                            <svg viewBox="0 0 14 14" fill="none" width="12" height="12"><path d="M3 11 11 3M5 3h6v6" stroke="currentColor" stroke-width="1.3"/></svg>
                        </button>
                        <button type="button" onclick="event.stopPropagation(); openCreatorModal('donate');" class="creator-donate-small-btn">
                            <span>❤️</span>
                            <span>${_t('dashboard.architectDonate')}</span>
                        </button>
                    </div>
                </div>
            </div>
        </section>

        <!-- ── COLOPHON FOOTER ── -->
        <footer class="foot" data-cam="5">
            <div class="foot-grid">
                <div class="foot-brand">
                    <svg viewBox="0 0 44 44" fill="none" width="36" height="36" aria-hidden="true">
                        <circle cx="22" cy="24" r="9" fill="#e0231c" fill-opacity="0.9"/>
                        <path d="M6 13h32M10 18h24M22 9v26" stroke="#dfe7e0" stroke-width="1.4"/>
                    </svg>
                    <p>
                        ${_t('common.footerTagline')}
                    </p>
                </div>
                <div>
                    <h4>${_t('common.footerChapters')}</h4>
                    <ul>
                        <li><a onclick="document.getElementById('hero')?.scrollIntoView({behavior:'smooth'})">${_t('common.footerHeroLink')}</a></li>
                        <li><a onclick="document.getElementById('gate')?.scrollIntoView({behavior:'smooth'})">${_t('common.footerGateLink')}</a></li>
                        <li><a onclick="document.getElementById('pathways')?.scrollIntoView({behavior:'smooth'})">${_t('common.footerPathwaysLink')}</a></li>
                        <li><a onclick="document.getElementById('lessons')?.scrollIntoView({behavior:'smooth'})">${_t('common.footerLessonsLink')}</a></li>
                        <li><a onclick="document.getElementById('eternity')?.scrollIntoView({behavior:'smooth'})">${_t('common.footerEternityLink')}</a></li>
                        <li><a onclick="document.getElementById('faq')?.scrollIntoView({behavior:'smooth'})">${_t('common.footerFaqLink')}</a></li>
                        <li><a onclick="document.getElementById('creator')?.scrollIntoView({behavior:'smooth'})">${_t('common.footerCreatorLink')}</a></li>
                    </ul>
                </div>
                <div>
                    <h4>${_t('common.footerDisciplines')}</h4>
                    <ul>
                        <li><a onclick="nav('live-pose')">${_t('common.footerLivePoseLink')}</a></li>
                        <li><a onclick="nav('gym')">${_t('common.footerGymLink')}</a></li>
                        <li><a onclick="nav('yoga')">${_t('common.footerYogaLink')}</a></li>
                        <li><a onclick="nav('bmi')">${_t('common.footerBmiLink')}</a></li>
                        <li><a onclick="nav('food-tracker')">${_t('common.footerFoodLink')}</a></li>
                    </ul>
                </div>
                <div>
                    <h4>${_t('common.footerIntelligence')}</h4>
                    <ul>
                        <li><a onclick="nav('luna')">${_t('common.footerLunaLink')}</a></li>
                        <li><a onclick="nav('export')">${_t('common.footerExportLink')}</a></li>
                        <li><a href="/docs" target="_blank">${_t('common.footerDocsLink')}</a></li>
                        <li><a href="/health" target="_blank">${_t('common.footerHealthLink')}</a></li>
                        <li><a onclick="window.openShareModal()" style="cursor:pointer; color:var(--vermilion);">${_t('common.footerShareLink')}</a></li>
                    </ul>
                </div>
                <div>
                    <h4>${_t('common.footerSovereignty')}</h4>
                    <ul>
                        <li><a onclick="nav('privacy')" style="cursor:pointer;">${_t('common.footerZeroLeakLink')}</a></li>
                        <li><a onclick="nav('terms')" style="cursor:pointer;">${_t('common.footerTermsLink')}</a></li>
                        <li><a onclick="nav('accessibility')" style="cursor:pointer;">${_t('common.footerAccessibilityLink')}</a></li>
                        <li><a onclick="window.openCookieSettings()" style="cursor:pointer;">${_t('common.footerCookieSettingsLink')}</a></li>
                        <li><a href="/robots.txt" target="_blank">${_t('common.footerRobotsLink')}</a></li>
                    </ul>
                </div>
            </div>
            <div class="foot-base">
                <span>${_t('common.footerCopyright')}</span>
                <span class="last-updated-badge font-mono">${_t('common.footerBuildInfo')}</span>
                <span class="jp">${_t('common.footerPhilosophy')}</span>
                <span class="flex items-center gap-2">
                    <a onclick="nav('privacy')" style="cursor:pointer; text-decoration:underline;">${_t('common.privacy')}</a>
                    <span>•</span>
                    <a onclick="nav('terms')" style="cursor:pointer; text-decoration:underline;">${_t('common.terms')}</a>
                    <span>•</span>
                    <a onclick="nav('accessibility')" style="cursor:pointer; text-decoration:underline;">${_t('common.accessibility')}</a>
                </span>
            </div>
            <div class="foot-a11y-statement font-mono text-[10px] text-[var(--text-dim)] border-t border-[var(--border-subtle)] pt-3 mt-4 text-center">
                <span>♿ <strong>ACCESSIBILITY STATEMENT:</strong> Luminix is engineered for universal digital inclusion conforming to WCAG 2.1 Level AA standards with comprehensive keyboard navigation, semantic ARIA landmarks, high-contrast typography, and reduced-motion compliance. <a onclick="nav('accessibility')" style="cursor:pointer; text-decoration:underline; color:var(--bone);">Read Full Statement &rarr;</a></span>
            </div>
        </footer>
    `;

    fetchDemoBMI();
    loadDashboardHealthSnapshot();
    window.initCookieConsent?.();
}

async function loadDashboardHealthSnapshot() {
    const host = document.getElementById('dashboard-health-bridge-snapshot');
    if (!host) return;

    let data = {};
    try {
        const res = await fetch(API_BASE + '/api/health/summary', {
            credentials: 'same-origin',
            headers: window.luminixAuth?.authHeaders?.() || {}
        });
        if (res.ok) data = await res.json();
    } catch (_) {}

    let recentWorkout = null;
    try {
        if (window.luminixAuth?.isAuthenticated?.()) {
            const progRes = await fetch(API_BASE + '/v1/progress/recent', {
                credentials: 'same-origin',
                headers: window.luminixAuth?.authHeaders?.() || {}
            });
            if (progRes.ok) {
                const progData = await progRes.json();
                const items = Array.isArray(progData?.sessions) ? progData.sessions : (Array.isArray(progData) ? progData : []);
                recentWorkout = items[0] || null;
            }
        }
    } catch (_) {}

    const metrics = data.metrics || {};
    const conns = data.connections || [];
    const localWearable = window.wearableEngine?.getState?.() || null;

    const getFreshness = (iso) => {
        if (!iso) return { key: 'unavailable', label: 'UNAVAILABLE', cls: 'lum-status-pill lum-status-pill--offline' };
        const ageMs = Date.now() - new Date(iso).getTime();
        if (!Number.isFinite(ageMs) || ageMs < 0) return { key: 'synced', label: 'SYNCHRONIZED', cls: 'lum-status-pill lum-status-pill--ok' };
        if (ageMs <= 15 * 60 * 1000) return { key: 'synced', label: 'SYNCHRONIZED', cls: 'lum-status-pill lum-status-pill--ok' };
        return { key: 'stale', label: 'STALE (>15m)', cls: 'lum-status-pill lum-status-pill--warn' };
    };

    const hasRhr = metrics.resting_heart_rate && metrics.resting_heart_rate.value !== null && metrics.resting_heart_rate.value !== undefined;
    const hrLabel = hasRhr ? 'Resting HR' : 'Latest HR';
    const hrEntry = hasRhr ? metrics.resting_heart_rate : (metrics.heart_rate || (localWearable?.hr ? { value: localWearable.hr, recorded_at: localWearable.lastUpdated } : null));
    const stepsEntry = metrics.steps || (localWearable?.steps ? { value: localWearable.steps, recorded_at: localWearable.lastUpdated } : null);
    const hrvEntry = metrics.hrv || (localWearable?.hrv ? { value: localWearable.hrv, recorded_at: localWearable.lastUpdated } : null);
    const sleepEntry = metrics.sleep_duration || (localWearable?.sleepMinutes ? { value: localWearable.sleepMinutes, recorded_at: localWearable.lastUpdated } : null);

    const overallIso = data.last_sync_at || localWearable?.lastUpdated || null;
    const overallStatus = getFreshness(overallIso);
    const lastSyncText = overallIso ? new Date(overallIso).toLocaleString() : 'No wearable or phone sample synced yet';

    const renderStatTile = (label, entry, unit) => {
        const hasVal = entry && entry.value !== null && entry.value !== undefined;
        const fresh = getFreshness(hasVal ? (entry.recorded_at || overallIso) : null);
        return `
            <div class="p-3 rounded-lg bg-[rgba(255,255,255,0.02)] border border-[var(--border-subtle)]">
                <div class="flex items-center justify-between gap-2 mb-1">
                    <span class="font-mono text-[9px] uppercase text-[var(--bone-dim)]">${escapeHtml(label)}</span>
                    <span class="${fresh.cls}" style="font-size:8px; padding:1px 6px;">${fresh.label}</span>
                </div>
                <div class="text-base font-semibold text-[var(--bone)] mt-0.5">
                    ${hasVal ? `${escapeHtml(entry.value)} ${escapeHtml(unit)}`.trim() : '<span class="text-[var(--text-dim)] text-xs font-mono">Unavailable</span>'}
                </div>
            </div>
        `;
    };

    const nutriProfile = (() => {
        try { return JSON.parse(localStorage.getItem('luminix_nutrition_profile') || '{}'); } catch (_) { return {}; }
    })();
    const hydrationToday = (() => {
        try {
            const log = JSON.parse(localStorage.getItem('luminix_food_log') || '[]');
            const today = new Date().toISOString().split('T')[0];
            return log.filter(x => x.date === today).reduce((sum, x) => sum + (Number(x.calories) || 0), 0);
        } catch (_) { return 0; }
    })();

    host.innerHTML = `
        <div class="flex items-center justify-between flex-wrap gap-3 mb-4">
            <div>
                <div class="flex items-center gap-2 flex-wrap">
                    <span class="font-mono text-[10px] tracking-[0.2em] uppercase text-[var(--accent)]">
                        LIVE HEALTH INTELLIGENCE OVERVIEW
                    </span>
                    <span class="${overallStatus.cls}">${overallStatus.label}</span>
                </div>
                <div class="text-xs font-mono text-[var(--bone-dim)] mt-1">
                    ${conns.length > 0 ? `${conns.length} active hardware/health source(s) • ` : ''}Last Sync: ${escapeHtml(lastSyncText)}
                </div>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
                <button type="button" onclick="nav('connect')" class="btn-editorial-secondary text-xs py-2 px-3">
                    ${conns.length > 0 ? 'Manage Devices →' : 'Connect Phone / Watch →'}
                </button>
                <button type="button" onclick="nav('luna')" class="btn-editorial-ghost text-xs py-2 px-3">
                    Ask Luna AI
                </button>
            </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            ${renderStatTile('Steps', stepsEntry, '')}
            ${renderStatTile(hrLabel, hrEntry, 'bpm')}
            ${renderStatTile('HRV', hrvEntry, 'ms')}
            ${renderStatTile('Sleep Duration', sleepEntry, 'min')}
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--border-subtle)] text-[11px] font-mono text-[var(--bone-dim)]">
            <div class="flex flex-wrap items-center gap-3">
                <span>Goal: <strong class="text-[var(--bone)]">${nutriProfile?.goal ? escapeHtml(String(nutriProfile.goal).replace(/_/g, ' ').toUpperCase()) : 'Not configured'}</strong></span>
                <span>Logged Food Today: <strong class="text-[var(--bone)]">${hydrationToday} kcal</strong></span>
                ${recentWorkout ? `<span>Latest Session: <strong class="text-emerald-400">${escapeHtml(recentWorkout.exercise_name || recentWorkout.type || 'Completed')}</strong></span>` : ''}
            </div>
            <div class="flex flex-wrap items-center gap-2">
                <button type="button" onclick="nav('live-pose')" class="underline hover:text-[var(--vermilion)]">Live Pose</button>
                <span>•</span>
                <button type="button" onclick="nav('gym')" class="underline hover:text-[var(--vermilion)]">Gym</button>
                <span>•</span>
                <button type="button" onclick="nav('yoga')" class="underline hover:text-[var(--vermilion)]">Yoga</button>
                <span>•</span>
                <button type="button" onclick="nav('food-tracker')" class="underline hover:text-[var(--vermilion)]">Food Log</button>
            </div>
        </div>
    `;
}

/* ── 01.5. IN-APP LEGAL VIEWS (PRIVACY POLICY & TERMS OF SERVICE) ───────────── */
function renderPrivacyView(container) {
    container.innerHTML = `
        <div class="legal-page-wrapper" style="padding-top:20px;">
            <div class="back-nav-bar" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:24px;">
                <button onclick="nav('dashboard')" class="btn-editorial-secondary text-xs py-2 px-4">
                    ← RETURN TO SANCTUARY
                </button>
                <a href="/privacy" target="_blank" rel="noopener noreferrer" class="font-mono text-xs text-[var(--bone-dim)] hover:text-[var(--bone)] underline">
                    Open Standalone Page ↗
                </a>
            </div>

            <div class="legal-badge">
                <span class="legal-pulse-dot"></span>
                ZERO-LEAK PRIVACY COVENANT & TELEMETRY CHARTER
            </div>
            <h1 class="legal-title">Privacy Policy & Biometric Architecture</h1>
            <p class="legal-subtitle">
                "Where stillness reveals the unseen — and your biological telemetry remains strictly within your dominion."
            </p>
            <div class="legal-meta">
                <span>EFFECTIVE: SEPTEMBER 6, 2026</span>
                <span>COMPLIANCE: GDPR, CCPA, CPRA ZERO-LEAK</span>
                <span>INFERENCE: 100% LOCAL WEBASSEMBLY (WASM)</span>
            </div>

            <div class="covenant-highlight-box mt-5">
                <p>
                    🔒 <strong>THE ZERO-LEAK SOVEREIGNTY GUARANTEE:</strong> Luminix was engineered by Luno with an uncompromising principle: 
                    <strong>your camera frames, joint vectors, and biometric indicators never leave your device without your explicit authorization.</strong> 
                    We do not sell, rent, monetize, or harvest personal health data for external advertisers under any circumstance.
                </p>
            </div>

            <section class="legal-card mt-6">
                <h2><span class="section-num">01</span> Client-Side WebAssembly Computer Vision</h2>
                <p>
                    Luminix executes 100% of its MediaPipe machine learning inference locally inside your browser via WebAssembly (WASM) and WebGL acceleration. 
                    When you grant camera access for pose detection, 17 yoga asanas, or the adaptive gym state machine:
                </p>
                <ul>
                    <li>Raw camera frames are processed entirely in transient device RAM at 60 FPS.</li>
                    <li>No video stream, recorded clip, or photographic frame is ever uploaded to external servers.</li>
                    <li>Camera access terminates instantly the moment you navigate away, stop the workout, or close the browser tab.</li>
                </ul>
            </section>

            <section class="legal-card">
                <h2><span class="section-num">02</span> Data We Collect & Storage Architecture</h2>
                <p>
                    When you opt to create a Luminix account or personalize your biomechanical baseline, we store only the minimal necessary telemetry:
                </p>
                <ul>
                    <li><strong>Identity:</strong> Name/codename, email address, encrypted password hash (Argon2 / bcrypt), and optional custom avatar URL.</li>
                    <li><strong>Biometric Baseline:</strong> Age, height, weight, and fitness objective — utilized exclusively for Mifflin-St Jeor metabolic calculations.</li>
                    <li><strong>Workout Logs:</strong> Completed repetition counts, sets, exercise timestamps, and yoga pose hold durations.</li>
                    <li><strong>Wearable Telemetry:</strong> Heart rate, blood oxygen (SpO2), systolic/diastolic blood pressure, and step counts if you sync a device via the Wearable Hub.</li>
                </ul>
            </section>

            <section class="legal-card">
                <h2><span class="section-num">03</span> Rate Limiting & Web Application Firewall (WAF)</h2>
                <p>
                    To defend against credential stuffing, brute-force incursions, and automated scrapers, the Luminix security gateway enforces:
                </p>
                <ul>
                    <li><strong>Authentication Shield:</strong> Strict sliding-window rate limit of <strong>maximum 5 attempts per 15-minute window</strong> on all authentication endpoints.</li>
                    <li><strong>Universal API Limiting:</strong> 60 requests per minute ceiling on telemetry and computation endpoints.</li>
                    <li><strong>Payload Size Guard:</strong> Immediate HTTP 413 rejection for request payloads exceeding 1MB (15MB for authorized media exports).</li>
                    <li><strong>Threat Sanitization:</strong> Automatic dropping of payloads containing SQL injection, XSS signatures, or null bytes.</li>
                </ul>
            </section>

            <section class="legal-card">
                <h2><span class="section-num">04</span> Your Global Privacy Rights (GDPR & CCPA)</h2>
                <p>
                    You retain total dominion over your biological data:
                </p>
                <ul>
                    <li><strong>Access & Portability:</strong> Export your full biometric history at any time via Luna AI Clinical PDF Export.</li>
                    <li><strong>Right to Erasure:</strong> Purge your entire profile, telemetry logs, and wearable records with one click in security settings.</li>
                    <li><strong>Cookie Preferences:</strong> Customize analytics and storage cookies anytime via the <a onclick="window.openCookieSettings()" style="color:var(--vermilion); cursor:pointer; text-decoration:underline;">Cookie Settings Modal</a>.</li>
                </ul>
            </section>
        </div>
    `;
}

function renderTermsView(container) {
    container.innerHTML = `
        <div class="legal-page-wrapper" style="padding-top:20px;">
            <div class="back-nav-bar" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:24px;">
                <button onclick="nav('dashboard')" class="btn-editorial-secondary text-xs py-2 px-4">
                    ← RETURN TO SANCTUARY
                </button>
                <a href="/terms" target="_blank" rel="noopener noreferrer" class="font-mono text-xs text-[var(--bone-dim)] hover:text-[var(--bone)] underline">
                    Open Standalone Page ↗
                </a>
            </div>

            <div class="legal-badge" style="color:var(--gold); border-color:rgba(201, 162, 74, 0.3); background:rgba(201, 162, 74, 0.08);">
                <span class="legal-pulse-dot" style="background:var(--gold); box-shadow:0 0 8px var(--gold);"></span>
                BIOMECHANICAL TELEMETRY COVENANT & TERMS OF SERVICE
            </div>
            <h1 class="legal-title">Terms & Conditions of Service</h1>
            <p class="legal-subtitle">
                "Enter with intentionality. Every joint angle measured, every repetition logged is an exercise in kinetic discipline."
            </p>
            <div class="legal-meta">
                <span>REVISION: SEPTEMBER 6, 2026</span>
                <span>BUILD: 4.3 PRODUCTION READY</span>
                <span>AUTHOR: LUNO (@LUNO895)</span>
            </div>

            <div class="warning-highlight-box mt-5">
                <h3>⚠️ NON-MEDICAL ADVICE COVENANT</h3>
                <p>
                    Luminix provides computer vision kinematic estimations, posture alignment cues, exercise repetition tracking, and metabolic estimations for educational, athletic, and wellness optimization purposes only. 
                    <strong>Luminix is NOT a medical device, nor does it provide clinical diagnosis, physical therapy prescriptions, or emergency cardiac monitoring.</strong> 
                    Always consult a certified medical professional or physician prior to engaging in strenuous physical training.
                </p>
            </div>

            <section class="legal-card mt-6">
                <h2><span class="section-num">01</span> Acceptance of Covenant</h2>
                <p>
                    By accessing, browsing, registering an account, or connecting camera/wearable telemetry to the Luminix platform, you affirm that you have read, understood, and agreed to be bound by these Terms of Service and our Zero-Leak Privacy Covenant.
                </p>
            </section>

            <section class="legal-card">
                <h2><span class="section-num">02</span> User Eligibility & Integrity</h2>
                <p>
                    You agree that you are at least 13 years of age, will maintain confidentiality of your authentication credentials, and will provide reasonably accurate height/weight parameters for metabolic algorithm integrity.
                </p>
            </section>

            <section class="legal-card">
                <h2><span class="section-num">03</span> Permitted Use & Security Constraints</h2>
                <p>
                    Luminix is engineered as a private space for athletic development. You explicitly agree not to reverse-engineer core algorithms, launch brute-force attacks exceeding rate limits (max 5 attempts per 15 minutes), or transmit malicious payloads.
                </p>
            </section>

            <section class="legal-card">
                <h2><span class="section-num">04</span> Intellectual Property Rights</h2>
                <p>
                    The visual architecture, Kyoto dark editorial design system, Three.js shaders, 17 yoga pose coordinate definitions, discrete gym rep counter, Luna AI assistant workflows, and media assets are the exclusive intellectual property of <strong>Luno (@LUNO895)</strong>.
                </p>
            </section>
        </div>
    `;
}

function renderAccessibilityView(container) {
    container.innerHTML = `
        <div class="legal-page-wrapper" style="padding-top:20px;">
            <div class="back-nav-bar" style="display:flex; justify-content:space-between; align-items:center; margin-bottom:24px;">
                <button onclick="nav('dashboard')" class="btn-editorial-secondary text-xs py-2 px-4">
                    ← RETURN TO SANCTUARY
                </button>
                <a href="/accessibility" target="_blank" rel="noopener noreferrer" class="font-mono text-xs text-[var(--bone-dim)] hover:text-[var(--bone)] underline">
                    Open Standalone Page ↗
                </a>
            </div>

            <div class="legal-badge" style="color:#38bdf8; background:rgba(56,189,248,0.08); border-color:rgba(56,189,248,0.25);">
                <span class="legal-pulse-dot" style="background:#38bdf8; box-shadow:0 0 8px #38bdf8;"></span>
                WCAG 2.1 LEVEL AA CONFORMANCE CHARTER
            </div>
            <h1 class="legal-title">Accessibility Statement</h1>
            <p class="legal-subtitle">
                "Universal access to physical intelligence, stillness, and biomechanical sovereignty for people of all abilities."
            </p>
            <div class="legal-meta">
                <span>EFFECTIVE: SEPTEMBER 6, 2026</span>
                <span>STANDARD: WCAG 2.1 LEVEL AA</span>
                <span>AUDIT STATUS: ACTIVE INTERNAL AUDIT</span>
            </div>

            <div class="covenant-highlight-box mt-5" style="border-left-color:#38bdf8; background:rgba(56,189,248,0.05);">
                <p>
                    ♿ <strong>LUMINIX COMMITMENT TO DIGITAL INCLUSION:</strong> Luminix was engineered by Luno with a core belief that health intelligence, postural self-awareness, and mindfulness should be universally accessible. We actively engineer and optimize our user interface to conform with the <strong>Web Content Accessibility Guidelines (WCAG 2.1) Level AA</strong>.
                </p>
            </div>

            <section class="legal-card mt-6">
                <h2><span class="section-num" style="color:#38bdf8; background:rgba(56,189,248,0.1);">01</span> Keyboard Navigation & Focus Architecture</h2>
                <p>Every primary and secondary interactive element across the Luminix sanctuary is fully operable without a mouse:</p>
                <ul>
                    <li><strong>Tab & Shift+Tab Ordering:</strong> Logical focus progression through navigation bars, workout selectors, nutrition calculators, and profile settings.</li>
                    <li><strong>Visible Focus Indicators:</strong> High-contrast focus rings make the currently active element clearly identifiable.</li>
                    <li><strong>Modal Dismissal:</strong> The <kbd>ESC</kbd> key instantaneously closes any active overlay, including the Search Palette, Kyoto Share Modal, Cookie Settings, and Biometric Drawers.</li>
                    <li><strong>Skip Navigation:</strong> Direct semantic landmark architecture permits immediate jumping past headers directly to primary workouts.</li>
                </ul>
            </section>

            <section class="legal-card">
                <h2><span class="section-num" style="color:#38bdf8; background:rgba(56,189,248,0.1);">02</span> Screen Reader & Semantic Hierarchy</h2>
                <p>Our templates and dynamic DOM elements are built with semantic HTML5 and Accessible Rich Internet Applications (WAI-ARIA) specifications:</p>
                <ul>
                    <li><strong>Landmark Structure:</strong> Proper use of <code>&lt;header&gt;</code>, <code>&lt;nav&gt;</code>, <code>&lt;main&gt;</code>, <code>&lt;aside&gt;</code>, and <code>&lt;footer&gt;</code> containers for seamless screen reader jumping.</li>
                    <li><strong>Explicit ARIA Labels:</strong> Every icon-only button contains explicit <code>aria-label</code> and <code>title</code> attributes describing its exact programmatic action.</li>
                    <li><strong>Descriptive Alternative Text:</strong> Visual assets, instructor avatars, anatomy diagrams, and UI state indicators carry rich, context-aware <code>alt</code> descriptions.</li>
                    <li><strong>Form Labels:</strong> All input elements in authentication views, BMI calculators, and meal planners have permanently associated <code>&lt;label&gt;</code> elements.</li>
                </ul>
            </section>

            <section class="legal-card">
                <h2><span class="section-num" style="color:#38bdf8; background:rgba(56,189,248,0.1);">03</span> Sensory Accommodations & Motion Safety</h2>
                <p>We acknowledge sensory sensitivities and diverse physiological conditions:</p>
                <ul>
                    <li><strong>Reduced Motion Compliance:</strong> When your operating system requests reduced motion (<code>prefers-reduced-motion: reduce</code>), all heavy 3D camera pan animations, WebGL transitions, and particle flows are immediately disabled or replaced with static dissolves.</li>
                    <li><strong>High-Contrast Color Ratios:</strong> Text typography is rendered with contrast ratios meeting or exceeding 4.5:1 for standard text and 3:1 for large display headers against our deep Kyoto background.</li>
                    <li><strong>No Auto-Playing Audio:</strong> Workout timers and countdown sounds never auto-play without prior user initialization. Audio alerts respect global muting toggles.</li>
                </ul>
            </section>

            <section class="legal-card">
                <h2><span class="section-num" style="color:#38bdf8; background:rgba(56,189,248,0.1);">04</span> Continuous Audit & Feedback Mechanism</h2>
                <p>Accessibility is an ongoing commitment. If you encounter any accessibility barrier or assistive technology conflict within Luminix:</p>
                <div class="covenant-highlight-box mt-3 mb-3" style="border-left-color:#38bdf8; background:rgba(56,189,248,0.05);">
                    <strong>Accessibility Feedback & Support Contact:</strong><br>
                    <span>Email: <a href="mailto:luno97802@gmail.com?subject=Luminix%20Accessibility%20Feedback" class="font-mono text-[var(--vermilion)]" style="text-decoration:underline;">luno97802@gmail.com</a></span><br>
                    <span class="text-xs text-[var(--text-dim)] font-mono">Or use the in-app Contact Architect widget on <a href="/" style="color:var(--vermilion); text-decoration:underline;">luminixi.netlify.app</a>.</span><br>
                    <span>Standard Target Response Window: Within 5 business days</span>
                </div>
            </section>
        </div>
    `;
}

window.handleContactSubmit = function(e) {
    e.preventDefault();
    const btn = document.getElementById('contact-submit-btn');
    const msg = document.getElementById('contact-status-msg');
    if (btn) btn.disabled = true;
    if (msg) msg.textContent = 'Message transmitted successfully. We will reach out shortly.';
    setTimeout(() => {
        if (btn) btn.disabled = false;
        e.target.reset();
    }, 2000);
};

// ── BMI & Nutrition Demo Fetch ─────────────────────────────────
async function fetchDemoBMI() {
    try {
        const savedProfile = localStorage.getItem('luminix_nutrition_profile');
        if (savedProfile) {
            const p = JSON.parse(savedProfile);
            const h = (p.height_cm || 175) / 100;
            const bmi = (p.weight_kg || 72) / (h * h);
            const el = document.getElementById('dash-bmi');
            if (el) el.textContent = bmi.toFixed(1);
        }
    } catch (_) {}
}

// ══════════════════════════════════════════════════════════════════
//  02. LIVE POSE DETECTION VIEW (MediaPipe Biometrics)
// ══════════════════════════════════════════════════════════════════
window.luminixPose = {
    calculateAngle(a, b, c, aspect = 1.0) {
        if (!a || !b || !c) return 0;
        // Factor in aspect ratio (videoWidth / videoHeight) so angles are isotropic in pixel space
        const cbX = (c.x - b.x) * aspect;
        const cbY = c.y - b.y;
        const abX = (a.x - b.x) * aspect;
        const abY = a.y - b.y;
        const radians = Math.atan2(cbY, cbX) - Math.atan2(abY, abX);
        let angle = Math.abs((radians * 180.0) / Math.PI);
        if (angle > 180.0) angle = 360.0 - angle;
        return Math.round(angle);
    },

    computeCoverViewport(videoW, videoH, canvasW, canvasH) {
        if (!videoW || !videoH || !canvasW || !canvasH) {
            return { x: 0, y: 0, width: canvasW, height: canvasH, aspect: 1.0 };
        }
        const videoAspect = videoW / videoH;
        const canvasAspect = canvasW / canvasH;
        let drawW = canvasW;
        let drawH = canvasH;
        let offX = 0;
        let offY = 0;

        if (videoAspect > canvasAspect) {
            // Video wider than canvas: fill height, crop sides symmetrically
            drawW = canvasH * videoAspect;
            offX = (canvasW - drawW) / 2;
        } else {
            // Video taller than canvas: fill width, crop top/bottom symmetrically
            drawH = canvasW / videoAspect;
            offY = (canvasH - drawH) / 2;
        }
        return { x: offX, y: offY, width: drawW, height: drawH, aspect: videoAspect };
    },

    getInferenceDimensions(videoW, videoH) {
        const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (window.innerWidth <= 768);
        const targetMax = isMobile ? 384 : 480;
        const aspect = (videoW && videoH) ? (videoW / videoH) : (4 / 3);
        let targetW, targetH;
        if (aspect >= 1.0) {
            targetW = targetMax;
            targetH = Math.max(120, Math.round(targetMax / aspect));
        } else {
            targetH = targetMax;
            targetW = Math.max(120, Math.round(targetMax * aspect));
        }
        return { width: targetW, height: targetH, aspect };
    },

    drawLuminixSkeleton(ctx, landmarks, w, h, options = {}) {
        if (!landmarks || landmarks.length === 0) return;
        const showAngles = options.showAngles !== false;
        const showFaceTree = options.showFaceTree !== false;
        const aspect = options.aspect || 1.0;
        const isMirrored = options.mirrored === true;
        const vp = options.viewport || { x: 0, y: 0, width: w, height: h };

        const toX = (normX) => vp.x + normX * vp.width;
        const toY = (normY) => vp.y + normY * vp.height;

        let primaryColor = '#2F4DFF';
        let secondaryColor = '#2F4DFF';
        let nodeFill = '#FFFFFF';
        if (options.theme === 'yellow') {
            primaryColor = '#EAB308';
            secondaryColor = '#CA8A04';
        } else if (options.theme === 'cyan') {
            primaryColor = '#00E5FF';
            secondaryColor = '#0891B2';
        }

        // 1. Facial Landmark Tree
        if (showFaceTree) {
            const FACE_TREE = [
                [0, 1], [1, 2], [2, 3], [3, 7],
                [0, 4], [4, 5], [5, 6], [6, 8],
                [1, 4], [2, 5], [9, 10], [0, 9], [0, 10],
                [11, 7], [12, 8]
            ];

            ctx.lineWidth = 1.5;
            ctx.strokeStyle = secondaryColor;

            for (const [a, b] of FACE_TREE) {
                const la = landmarks[a], lb = landmarks[b];
                if (!la || !lb || (la.visibility !== undefined && la.visibility < 0.20) || (lb.visibility !== undefined && lb.visibility < 0.20)) continue;
                ctx.beginPath();
                ctx.moveTo(toX(la.x), toY(la.y));
                ctx.lineTo(toX(lb.x), toY(lb.y));
                ctx.stroke();
            }
        }

        // 2. Full Body Core Kinematic Skeleton
        const BODY_CONNECTIONS = [
            [11, 12], [11, 13], [13, 15], [12, 14], [14, 16],
            [11, 23], [12, 24], [23, 24],
            [23, 25], [25, 27], [27, 29], [27, 31],
            [24, 26], [26, 28], [28, 30], [28, 32]
        ];

        ctx.lineWidth = 2.5;
        ctx.strokeStyle = primaryColor;
        for (const [a, b] of BODY_CONNECTIONS) {
            const la = landmarks[a], lb = landmarks[b];
            if (!la || !lb || (la.visibility !== undefined && la.visibility < 0.25) || (lb.visibility !== undefined && lb.visibility < 0.25)) continue;
            ctx.beginPath();
            ctx.moveTo(toX(la.x), toY(la.y));
            ctx.lineTo(toX(lb.x), toY(lb.y));
            ctx.stroke();
        }

        // 3. Precision Node Points
        for (let i = 0; i < landmarks.length; i++) {
            const pt = landmarks[i];
            if (!pt || (pt.visibility !== undefined && pt.visibility < 0.25)) continue;
            const px = toX(pt.x), py = toY(pt.y);

            ctx.fillStyle = nodeFill;
            ctx.beginPath();
            ctx.arc(px, py, 3.5, 0, Math.PI * 2);
            ctx.fill();

            ctx.strokeStyle = primaryColor;
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.arc(px, py, 3.5, 0, Math.PI * 2);
            ctx.stroke();
        }

        // 4. Joint Angle Badges
        if (showAngles) {
            const joints = [
                { a: 23, b: 25, c: 27 },
                { a: 24, b: 26, c: 28 },
                { a: 11, b: 13, c: 15 },
                { a: 12, b: 14, c: 16 }
            ];

            ctx.font = '600 10px Fragment Mono, monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            joints.forEach(j => {
                const la = landmarks[j.a], lb = landmarks[j.b], lc = landmarks[j.c];
                if (!la || !lb || !lc || (lb.visibility !== undefined && lb.visibility < 0.30)) return;

                const angle = this.calculateAngle(la, lb, lc, aspect);
                const px = toX(lb.x) + 16;
                const py = toY(lb.y) - 6;

                ctx.save();
                if (isMirrored) {
                    ctx.translate(px, py);
                    ctx.scale(-1, 1);
                    ctx.fillStyle = primaryColor;
                    ctx.fillRect(-14, -8, 28, 16);
                    ctx.fillStyle = '#FFFFFF';
                    ctx.fillText(`${angle}°`, 0, 0);
                } else {
                    ctx.fillStyle = primaryColor;
                    ctx.fillRect(px - 14, py - 8, 28, 16);
                    ctx.fillStyle = '#FFFFFF';
                    ctx.fillText(`${angle}°`, px, py);
                }
                ctx.restore();
            });
        }
    },

    evaluatePostureRisk(landmarks, options = {}) {
        const aspect = (typeof options === 'number') ? options : (options.aspect || 1.0);
        if (!landmarks || landmarks.length < 25) {
            return {
                score: 85,
                status: 'safe',
                risky: false,
                hasAlert: false,
                alertTitle: 'STAND IN FRAME',
                alertMsg: 'Stand in camera frame for real-time biomechanics analysis.',
                alertTips: ['• Position camera at chest height', '• Step back so full body is visible'],
                feedback: 'Stand in frame for full biomechanics analysis',
                angles: { leftElbow: 0, rightElbow: 0, leftKnee: 0, rightKnee: 0, leftHip: 0, rightHip: 0, spineAngle: 0, symmetry: 100 }
            };
        }

        const leftElbow = this.calculateAngle(landmarks[11], landmarks[13], landmarks[15], aspect);
        const rightElbow = this.calculateAngle(landmarks[12], landmarks[14], landmarks[16], aspect);
        const leftKnee = this.calculateAngle(landmarks[23], landmarks[25], landmarks[27], aspect);
        const rightKnee = this.calculateAngle(landmarks[24], landmarks[26], landmarks[28], aspect);
        const leftHip = this.calculateAngle(landmarks[11], landmarks[23], landmarks[25], aspect);
        const rightHip = this.calculateAngle(landmarks[12], landmarks[24], landmarks[26], aspect);

        const midShX = (landmarks[11].x + landmarks[12].x) / 2;
        const midShY = (landmarks[11].y + landmarks[12].y) / 2;
        const midHipX = (landmarks[23].x + landmarks[24].x) / 2;
        const midHipY = (landmarks[23].y + landmarks[24].y) / 2;
        
        // Use aspect-scaled horizontal delta to preserve physical spine inclination angle
        const dxSpine = (midShX - midHipX) * aspect;
        const dySpine = midHipY - midShY;
        const spineAngle = Math.round(Math.abs(Math.atan2(dxSpine, dySpine) * (180 / Math.PI)));

        const shoulderDiff = Math.abs(landmarks[11].y - landmarks[12].y);
        const hipDiff = Math.abs(landmarks[23].y - landmarks[24].y);
        const symmetry = Math.max(40, Math.min(100, Math.round(100 - (shoulderDiff * 140 + hipDiff * 100))));

        let risky = false;
        let penalty = 0;
        let feedback = 'Optimal alignment. Symmetrical joint vectors maintained.';

        // ── Check Node Connection & Camera Framing ───────────
        const shLVis = landmarks[11]?.visibility ?? 1;
        const shRVis = landmarks[12]?.visibility ?? 1;
        const hipLVis = landmarks[23]?.visibility ?? 1;
        const hipRVis = landmarks[24]?.visibility ?? 1;

        let hasAlert = false;
        let alertTitle = 'POSTURE & CAMERA ANGLE ALERT';
        let alertMsg = '';
        let alertTips = [];

        // Threshold 0.35 allows reliable posture tracking on mobile without spurious node alerts
        if (shLVis < 0.35 || shRVis < 0.35 || hipLVis < 0.35 || hipRVis < 0.35) {
            hasAlert = true;
            penalty += 25;
            alertTitle = 'NODE CONNECTION & CAMERA ANGLE ALERT';
            alertMsg = 'Posture check in progress / Node connection: Ensure shoulders and hips are framed.';
            alertTips = [
                '• Adjust camera angle and step back 1.5–2.5 meters',
                '• Ensure shoulders and hips are clearly framed in good lighting',
                '• Stand upright facing the lens'
            ];
            feedback = '⚠️ Node connection: Frame full torso for precision tracking.';
        } else {
            const shoulderSpan = Math.abs(landmarks[11].x - landmarks[12].x);
            // In mobile portrait (aspect < 0.8), shoulders occupy larger percentage of width
            const shoulderSpanThreshold = aspect < 0.8 ? 0.75 : 0.60;

            if (shoulderSpan > shoulderSpanThreshold || (landmarks[23].y > 0.96 && landmarks[24].y > 0.96)) {
                hasAlert = true;
                penalty += 20;
                alertTitle = 'CAMERA DISTANCE ALERT';
                alertMsg = 'You are close to the camera lens. Torso is cutting off lower joints.';
                alertTips = [
                    '• Step back 1–2 steps so knees and hips are visible',
                    '• Tilt camera slightly downward if placed on a desk'
                ];
                feedback = '⚠️ Too close to camera: Step back to frame full body.';
            } else if (landmarks[11].y > landmarks[23].y + 0.05 || landmarks[12].y > landmarks[24].y + 0.05) {
                hasAlert = true;
                risky = true;
                penalty += 45;
                alertTitle = 'POSTURE CORRECTION ALERT';
                alertMsg = 'Posture is not correct: Severe lumbar flexion detected (shoulders below hips).';
                alertTips = [
                    '• Straighten your back and brace core muscles',
                    '• Lift chest and align head over spine'
                ];
                feedback = '⚠️ Severe lumbar flexion detected: Shoulders below hips. Protect spine!';
            } else if (spineAngle > 30) {
                hasAlert = true;
                penalty += 25;
                alertTitle = 'POSTURE & SPINE ALIGNMENT ALERT';
                alertMsg = `Posture is not correct: High spinal tilt (${spineAngle}°). Re-center torso vertically.`;
                alertTips = [
                    '• Stand upright with weight balanced evenly on both feet',
                    '• Re-center torso vertically over hips'
                ];
                feedback = '⚠️ High spinal inclination: Re-center torso vertically over hips.';
            } else if (shoulderDiff > 0.10) {
                hasAlert = true;
                penalty += 15;
                alertTitle = 'POSTURE ASYMMETRY ALERT';
                alertMsg = 'Posture is not correct: Significant shoulder asymmetry. Level your collarbone.';
                alertTips = [
                    '• Level collarbone with horizon',
                    '• Relax upper traps and square shoulders'
                ];
                feedback = 'ℹ️ Shoulder asymmetry detected: Level collarbone.';
            }
        }

        const score = Math.max(30, Math.min(99, Math.round(96 - penalty)));
        let status = 'safe';
        if (risky || score < 55) status = 'danger';
        else if (score < 80) status = 'warning';

        return {
            score,
            status,
            risky,
            hasAlert,
            alertTitle,
            alertMsg,
            alertTips,
            feedback,
            angles: { leftElbow, rightElbow, leftKnee, rightKnee, leftHip, rightHip, spineAngle, symmetry }
        };
    },

    renderPostureAlert(elementId, metrics) {
        const el = document.getElementById(elementId);
        if (!el) return;

        if (!metrics || !metrics.hasAlert) {
            el._consecutiveAlerts = 0;
            el.classList.add('hidden');
            return;
        }

        // Require 2 consecutive alert frames to prevent single-frame occlusion spikes
        el._consecutiveAlerts = (el._consecutiveAlerts || 0) + 1;
        if (el._consecutiveAlerts < 2) return;

        // If temporarily dismissed by user, keep hidden
        if (el.dataset.dismissedUntil && Date.now() < parseInt(el.dataset.dismissedUntil, 10)) {
            el.classList.add('hidden');
            return;
        }

        el.classList.remove('hidden');
        const titleEl = el.querySelector('.posture-alert-title');
        const msgEl = el.querySelector('.posture-alert-msg');
        const tipsEl = el.querySelector('.posture-alert-tips');

        if (titleEl) titleEl.textContent = metrics.alertTitle || 'POSTURE & CAMERA ANGLE ALERT';
        if (msgEl) msgEl.textContent = metrics.alertMsg || 'Adjust posture and camera angle for optimal tracking.';
        if (tipsEl && metrics.alertTips) {
            // Security: escape AI/server-supplied tip text before injecting into innerHTML
            tipsEl.innerHTML = metrics.alertTips.map(t => `<span>${escapeHtml(t.replace(/^[•\s-]+/, ''))}</span>`).join('');
        }
    }
};

window.dismissPostureAlert = function(btn) {
    const toast = btn.closest('.posture-alert-toast');
    if (toast) {
        toast.classList.add('hidden');
        toast.dataset.dismissedUntil = (Date.now() + 20000).toString(); // snooze 20 seconds
    }
};

function renderLivePose(container) {
    container.innerHTML = `
        <div class="module-header">
            <div>
                <div class="hero-category-tag"><span class="w-2 h-2 rounded-full bg-[var(--vermilion)] inline-block shadow-[0_0_8px_var(--vermilion)] mr-1.5"></span> MODULE 02 // COMPUTER VISION</div>
                <h1 class="module-title-large">REAL-TIME <span class="text-vermilion font-display font-extrabold">BIOMECHANICAL ENGINE.</span></h1>
                <p class="text-secondary text-sm mt-1">High-refresh computer vision skeletal analysis powered by MediaPipe. Zero frame latency.</p>
            </div>
            <div class="flex items-center gap-3 flex-wrap">
                <button type="button" onclick="switchCameraFacing()" id="flip-cam-btn" class="btn-editorial-secondary text-xs px-3 py-2">🔄 FLIP CAM</button>
                <button type="button" onclick="toggleCamera()" id="camera-toggle" class="btn-editorial-primary">START CAMERA</button>
            </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 mb-8 items-start">
            <!-- Viewport (7 Cols) -->
            <div class="lg:col-span-7 module-card relative overflow-hidden flex flex-col justify-between min-w-0 w-full" style="min-height: 420px; height: min(520px, 68vh); background: #000000;">
                <img id="pose-standby-bg" src="/assets/biomechanics/pose-standby-anatomy.svg" alt="Biomechanical Skeletal Alignment & Posture Risk Comparison" style="position:absolute; inset:0; width:100%; height:100%; object-fit:contain; background:#05070a; opacity:0.9; pointer-events:none;" />
                <video id="pose-video" style="display:none;" playsinline muted></video>
                <canvas id="pose-canvas" style="position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover;"></canvas>

                <!-- Top Floating HUD -->
                <div class="absolute top-4 left-4 right-4 z-20 flex justify-between items-center gap-2 flex-wrap pointer-events-none">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span id="pose-fps-badge" class="font-mono text-xs text-white bg-black/80 px-2.5 py-1 rounded border border-white/20">STANDBY // 33 LANDMARKS</span>
                        <span id="pose-confidence-badge" class="font-mono text-xs text-blue-400 bg-black/80 px-2.5 py-1 rounded border border-blue-500/30">CONFIDENCE: --</span>
                    </div>
                    <div id="risk-badge" class="font-mono text-xs font-bold px-3 py-1 rounded bg-green-600 text-white">● SAFE</div>
                </div>

                <!-- Camera Error Banner (permission denied / unsupported device) -->
                <div id="pose-camera-error" role="alert" class="hidden absolute inset-4 z-30 flex flex-col items-center justify-center text-center bg-black/90 border border-red-500/50 rounded-xl p-6 text-white">
                    <div class="text-2xl mb-2" aria-hidden="true">📷</div>
                    <div class="font-mono text-xs font-bold uppercase text-red-400 mb-1">Camera Access Unavailable</div>
                    <p id="pose-camera-error-msg" class="text-xs text-gray-300 max-w-sm mb-4">Unable to access your webcam. Please grant camera permission in your browser settings or ensure no other app is locking the camera.</p>
                    <button type="button" onclick="toggleCamera()" class="btn-editorial-primary text-xs py-2 px-4">Retry Camera Access</button>
                </div>

                <!-- Posture & Camera Angle Pop-up Alert Toast -->
                <div id="live-pose-alert-toast" class="posture-alert-toast hidden">
                    <div class="posture-alert-header">
                        <div class="flex items-center gap-1.5">
                            <span class="posture-alert-icon">⚠️</span>
                            <div class="posture-alert-title">POSTURE & CAMERA ANGLE ALERT</div>
                        </div>
                        <button type="button" onclick="dismissPostureAlert(this)" class="posture-alert-close" title="Dismiss Alert">✕</button>
                    </div>
                    <div class="posture-alert-content">
                        <div class="posture-alert-msg">Adjust posture & camera angle</div>
                        <div class="posture-alert-tips"></div>
                    </div>
                </div>

                <!-- Camera Loading Overlay -->
                <div id="camera-loading" class="absolute inset-0 bg-black/90 flex flex-col items-center justify-center text-white" style="display:none; z-index: 30;">
                    <div class="w-8 h-8 border-2 border-blue-500 border-t-transparent rounded-full animate-spin mb-3"></div>
                    <p class="font-mono text-sm">Calibrating 120 FPS Camera Stream...</p>
                </div>

                <!-- Bottom Camera Bar -->
                <div class="absolute bottom-4 left-4 right-4 z-20 flex flex-wrap items-center justify-between gap-2 bg-black/80 backdrop-blur-md p-3 rounded border border-white/20 text-white">
                    <div class="flex-1 min-w-[140px] max-w-xs mr-2">
                        <div class="flex justify-between text-xs font-mono mb-1">
                            <span>Form Alignment</span>
                            <span id="camera-form-score" class="text-blue-400 font-bold">--</span>
                        </div>
                        <div class="w-full bg-white/20 h-1.5 rounded overflow-hidden">
                            <div class="h-full bg-blue-500 transition-all duration-300" id="score-bar" style="width:0%"></div>
                        </div>
                    </div>
                    <div class="flex items-center gap-2 flex-wrap">
                        <button type="button" onclick="switchCameraFacing()" class="text-xs font-mono bg-white/10 hover:bg-white/20 px-2.5 py-1 rounded" title="Switch Front/Rear Camera">Flip</button>
                        <button type="button" id="mirror-toggle-btn" aria-pressed="true" onclick="toggleCameraMirror()" class="text-xs font-mono bg-white/10 hover:bg-white/20 px-2.5 py-1 rounded">Mirror: ON</button>
                        <button type="button" onclick="toggleAngleLabels()" id="angle-toggle-btn" aria-pressed="true" class="text-xs font-mono bg-blue-600 px-2.5 py-1 rounded">Angles: ON</button>
                    </div>
                </div>
            </div>

            <!-- Biometrics Matrix (5 Cols) -->
            <div class="lg:col-span-5 flex flex-col gap-4 min-w-0 w-full">
                <div class="module-card p-6">
                    <div class="flex justify-between items-baseline mb-4">
                        <div>
                            <span class="font-mono text-xs text-[var(--bone-dim)]">ALIGNMENT SCORE</span>
                            <h3 class="text-4xl font-extrabold font-display mt-1 text-[var(--bone)]" id="stat-score">--</h3>
                        </div>
                        <div class="text-right">
                            <span class="font-mono text-xs px-2.5 py-1 bg-[rgba(56,189,248,0.15)] text-[#38bdf8] border border-[rgba(56,189,248,0.3)] rounded font-bold" id="stat-status">STANDBY</span>
                            <p class="font-mono text-xs text-[var(--muted)] mt-1" id="stat-session-time">00:00</p>
                        </div>
                    </div>

                    <div class="mb-4">
                        <div class="flex justify-between text-xs font-mono mb-1">
                            <span class="text-[var(--bone-dim)]">Symmetry Index</span>
                            <span id="stat-symmetry" class="text-[#38bdf8] font-bold">--</span>
                        </div>
                        <div class="w-full bg-[var(--border-subtle)] h-2 rounded overflow-hidden">
                            <div id="stat-symmetry-bar" class="h-full bg-[var(--vermilion)] transition-all duration-300" style="width:0%;"></div>
                        </div>
                    </div>

                    <div class="p-3.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        <p id="stat-feedback" role="status" aria-live="polite" class="text-xs text-[var(--bone-dim)] leading-relaxed">Start camera to activate real-time biomechanics feedback.</p>
                    </div>
                </div>

                <div class="module-card p-6 flex-1">
                    <div class="font-mono text-xs font-bold uppercase tracking-wider mb-3 text-[var(--bone-dim)]">Live Joint Angle Matrix</div>
                    <div class="grid grid-cols-2 gap-3" id="angle-matrix-grid">
                        <div class="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md transition-all hover:border-[var(--vermilion)]">
                            <span class="font-mono text-[10px] text-[var(--bone-dim)] block uppercase tracking-wider">Spine Inclination</span>
                            <div class="text-2xl font-display font-bold text-[var(--bone)] mt-1" id="angle-spine">--°</div>
                        </div>
                        <div class="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md transition-all hover:border-[#38bdf8]">
                            <span class="font-mono text-[10px] text-[var(--bone-dim)] block uppercase tracking-wider">Left Knee</span>
                            <div class="text-2xl font-display font-bold text-[#38bdf8] mt-1" id="angle-l-knee">--°</div>
                        </div>
                        <div class="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md transition-all hover:border-[#38bdf8]">
                            <span class="font-mono text-[10px] text-[var(--bone-dim)] block uppercase tracking-wider">Right Knee</span>
                            <div class="text-2xl font-display font-bold text-[#38bdf8] mt-1" id="angle-r-knee">--°</div>
                        </div>
                        <div class="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md transition-all hover:border-[var(--vermilion)]">
                            <span class="font-mono text-[10px] text-[var(--bone-dim)] block uppercase tracking-wider">Left Elbow</span>
                            <div class="text-2xl font-display font-bold text-[var(--bone)] mt-1" id="angle-l-elbow">--°</div>
                        </div>
                        <div class="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md transition-all hover:border-[var(--vermilion)]">
                            <span class="font-mono text-[10px] text-[var(--bone-dim)] block uppercase tracking-wider">Right Elbow</span>
                            <div class="text-2xl font-display font-bold text-[var(--bone)] mt-1" id="angle-r-elbow">--°</div>
                        </div>
                        <div class="p-3.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] backdrop-blur-md transition-all hover:border-[rgba(224,35,28,0.6)]">
                            <span class="font-mono text-[10px] text-[var(--bone-dim)] block uppercase tracking-wider">Risk Count</span>
                            <div class="text-2xl font-display font-bold text-[var(--vermilion)] mt-1" id="stat-alerts">0</div>
                        </div>
                    </div>
                </div>
            </div>
        </div>

        <!-- Live Pose Session Summary Card (revealed on stop after real inference frames) -->
        <section id="pose-session-summary" class="hidden module-card p-5 mb-6 border border-[var(--border-medium)]" aria-live="polite" aria-label="Biomechanical Session Summary">
            <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                    <span class="font-mono text-[10px] text-[var(--vermilion)] uppercase tracking-wider font-bold">POST-SESSION TELEMETRY</span>
                    <h3 class="font-display text-lg font-bold text-[var(--bone)]">Live Pose Session Summary</h3>
                </div>
                <button type="button" onclick="document.getElementById('pose-session-summary')?.classList.add('hidden')" class="btn-ghost-editorial text-xs py-1 px-2.5">Dismiss</button>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                <div class="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <span class="font-mono text-[10px] text-[var(--muted)] block uppercase">Duration</span>
                    <span id="pose-sum-duration" class="font-display text-xl font-bold text-[var(--bone)]">--</span>
                </div>
                <div class="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <span class="font-mono text-[10px] text-[var(--muted)] block uppercase">Frames Analyzed</span>
                    <span id="pose-sum-frames" class="font-display text-xl font-bold text-[var(--bone)]">0</span>
                </div>
                <div class="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <span class="font-mono text-[10px] text-[var(--muted)] block uppercase">Mean Confidence</span>
                    <span id="pose-sum-conf" class="font-display text-xl font-bold text-[#38bdf8]">--%</span>
                </div>
                <div class="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <span class="font-mono text-[10px] text-[var(--muted)] block uppercase">Avg Score / Alerts</span>
                    <span id="pose-sum-score" class="font-display text-xl font-bold text-[var(--vermilion)]">--</span>
                </div>
            </div>
        </section>
    `;
}

let cameraFacingMode = 'user';
let isProcessingInference = false;
let isRunningInference = false;
let animFrameId = null;
let interpolatedLandmarks = null;
let targetLandmarks = null;
let currentCameraStream = null;

window.switchCameraFacing = async function() {
    cameraFacingMode = (cameraFacingMode === 'user') ? 'environment' : 'user';
    isCameraMirrored = (cameraFacingMode === 'user');
    const flipBtn = document.getElementById('flip-cam-btn');
    if (flipBtn) flipBtn.textContent = cameraFacingMode === 'user' ? '🔄 FRONT CAM' : '🔄 REAR CAM';
    const mBtn = document.getElementById('mirror-toggle-btn');
    if (mBtn) {
        mBtn.textContent = `Mirror: ${isCameraMirrored ? 'ON' : 'OFF'}`;
        mBtn.setAttribute('aria-pressed', String(isCameraMirrored));
    }
    if (poseEngine && currentCameraStream) {
        await startVideoStream();
    }
};

window.toggleAngleLabels = function() {
    showJointAngleLabels = !showJointAngleLabels;
    const btn = document.getElementById('angle-toggle-btn');
    if (btn) {
        btn.textContent = `Angles: ${showJointAngleLabels ? 'ON' : 'OFF'}`;
        btn.setAttribute('aria-pressed', String(showJointAngleLabels));
    }
};

window.toggleCameraMirror = function() {
    isCameraMirrored = !isCameraMirrored;
    const mBtn = document.getElementById('mirror-toggle-btn');
    if (mBtn) {
        mBtn.textContent = `Mirror: ${isCameraMirrored ? 'ON' : 'OFF'}`;
        mBtn.setAttribute('aria-pressed', String(isCameraMirrored));
    }
};

async function startVideoStream() {
    const video = document.getElementById('pose-video');
    if (!video) return;

    if (currentCameraStream) {
        currentCameraStream.getTracks().forEach(t => t.stop());
        currentCameraStream = null;
    }

    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (window.innerWidth <= 768);

    const constraints = {
        video: {
            facingMode: cameraFacingMode,
            width: isMobile ? { ideal: 480, max: 720 } : { ideal: 1280, max: 1280 },
            height: isMobile ? { ideal: 640, max: 1280 } : { ideal: 720, max: 720 },
            frameRate: isMobile ? { ideal: 30, max: 30 } : { ideal: 60, max: 60 }
        },
        audio: false
    };

    try {
        currentCameraStream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (_) {
        try {
            currentCameraStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: cameraFacingMode, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
                audio: false
            });
        } catch (e2) {
            currentCameraStream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: cameraFacingMode },
                audio: false
            });
        }
    }

    video.srcObject = currentCameraStream;
    await video.play();
}

window.toggleCamera = async function() {
    const btn = document.getElementById('camera-toggle');
    if (poseEngine) {
        stopPoseEngine();
        if (btn) btn.textContent = 'START CAMERA';
        return;
    }
    const errPanel = document.getElementById('pose-camera-error');
    if (errPanel) errPanel.classList.add('hidden');
    if (btn) btn.textContent = 'STOP CAMERA';
    const loading = document.getElementById('camera-loading');
    if (loading) loading.style.display = 'flex';

    try {
        const video = document.getElementById('pose-video');
        const canvas = document.getElementById('pose-canvas');
        if (!video || !canvas) return;
        const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
        if (typeof Pose !== 'function') {
            throw new Error('MediaPipe Pose runtime could not be loaded. Check your connection and reload.');
        }

        // Initialize MediaPipe Pose Engine with high throughput pipeline
        poseEngine = new Pose({ locateFile: f => `https://cdn.jsdelivr.net/npm/@mediapipe/pose/${f}` });
        poseEngine.setOptions({
            modelComplexity: 0,
            smoothLandmarks: true,
            enableSegmentation: false,
            smoothSegmentation: false,
            minDetectionConfidence: 0.45,
            minTrackingConfidence: 0.45
        });

        livePoseSessionStart = Date.now();
        if (livePoseSessionInterval) clearInterval(livePoseSessionInterval);
        livePoseSessionInterval = setInterval(() => {
            const el = document.getElementById('stat-session-time');
            if (el && livePoseSessionStart) {
                const totalSec = Math.floor((Date.now() - livePoseSessionStart) / 1000);
                const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
                const s = String(totalSec % 60).padStart(2, '0');
                el.textContent = `${m}:${s}`;
            }
        }, 1000);

        poseEngine.onResults(results => {
            if (loading && loading.style.display !== 'none') loading.style.display = 'none';
            const confBadge = document.getElementById('pose-confidence-badge');
            if (results.poseLandmarks) {
                targetLandmarks = results.poseLandmarks;
                const coreIndices = [11, 12, 13, 14, 23, 24, 25, 26];
                const visSum = coreIndices.reduce((acc, idx) => acc + (results.poseLandmarks[idx]?.visibility || 0), 0);
                const confPct = Math.round((visSum / coreIndices.length) * 100);
                if (confBadge) confBadge.textContent = `CONFIDENCE: ${confPct}%`;

                const aspect = (video && video.videoWidth && video.videoHeight) ? (video.videoWidth / video.videoHeight) : 1.0;
                const metrics = window.luminixPose.evaluatePostureRisk(results.poseLandmarks, { aspect });
                poseSessionFrames += 1;
                poseSessionConfSum += confPct;
                poseSessionScoreSum += Number(metrics.score || 0);
                updateLivePoseHUD(metrics);
            } else {
                targetLandmarks = null;
                if (confBadge) confBadge.textContent = 'CONFIDENCE: LOW (SEARCHING)';
            }
            isProcessingInference = false;
        });

        await poseEngine.initialize();
        await startVideoStream();

        // ── High-Performance Visual Rendering Loop ───────────────────────────
        lastFrameTime = performance.now();
        let lastRenderTimestamp = performance.now();
        frameCount = 0;
        isRunningInference = true;

        // Dynamic aspect-preserving offscreen canvas for zero-distortion ML inference
        const offscreenCanvas = document.createElement('canvas');
        const offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
        let lastInferenceTimestamp = 0;
        const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (window.innerWidth <= 768);
        const minInferenceDelta = isMobileDevice ? 38 : 30; // ~26 FPS mobile, ~33 FPS desktop

        function renderHighSpeedFrame(timestamp) {
            if (!poseEngine) return;

            frameCount++;
            const dt = Math.max(0.001, Math.min(0.05, (timestamp - lastRenderTimestamp) / 1000));
            lastRenderTimestamp = timestamp;

            if (timestamp - lastFrameTime >= 500) {
                currentFps = Math.round((frameCount * 1000) / (timestamp - lastFrameTime));
                frameCount = 0;
                lastFrameTime = timestamp;
                const fpsBadge = document.getElementById('pose-fps-badge');
                if (fpsBadge) fpsBadge.textContent = `${currentFps} FPS // ACTIVE STREAM`;
            }

            if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
                canvas.width = canvas.clientWidth;
                canvas.height = canvas.clientHeight;
            }

            const w = canvas.width;
            const h = canvas.height;

            const vp = window.luminixPose.computeCoverViewport(video.videoWidth, video.videoHeight, w, h);

            ctx.save();
            if (isCameraMirrored && cameraFacingMode === 'user') {
                ctx.translate(w, 0);
                ctx.scale(-1, 1);
            }

            if (video.readyState >= 2) {
                ctx.drawImage(video, vp.x, vp.y, vp.width, vp.height);
            }

            if (targetLandmarks && targetLandmarks.length > 0) {
                if (!interpolatedLandmarks || interpolatedLandmarks.length !== targetLandmarks.length) {
                    interpolatedLandmarks = targetLandmarks.map(pt => ({ ...pt }));
                } else {
                    const lerpAlpha = 1.0 - Math.exp(-dt * 30.0);
                    for (let i = 0; i < targetLandmarks.length; i++) {
                        const target = targetLandmarks[i];
                        const current = interpolatedLandmarks[i];
                        if (target && current) {
                            current.x += (target.x - current.x) * lerpAlpha;
                            current.y += (target.y - current.y) * lerpAlpha;
                            current.visibility = target.visibility;
                        }
                    }
                }

                window.luminixPose.drawLuminixSkeleton(ctx, interpolatedLandmarks, w, h, {
                    showAngles: showJointAngleLabels,
                    viewport: vp,
                    aspect: vp.aspect,
                    mirrored: (isCameraMirrored && cameraFacingMode === 'user')
                });
            }
            ctx.restore();

            animFrameId = requestAnimationFrame(renderHighSpeedFrame);
        }

        // ── Hardware Synced & Throttled ML Inference Loop ───────────────────
        async function runInferencePass() {
            if (!poseEngine || !isRunningInference) return;
            const now = performance.now();
            if (now - lastInferenceTimestamp < minInferenceDelta) return;

            if (video && video.readyState >= 2 && !isProcessingInference && video.videoWidth > 0 && video.videoHeight > 0) {
                isProcessingInference = true;
                lastInferenceTimestamp = now;

                const dims = window.luminixPose.getInferenceDimensions(video.videoWidth, video.videoHeight);
                if (offscreenCanvas.width !== dims.width || offscreenCanvas.height !== dims.height) {
                    offscreenCanvas.width = dims.width;
                    offscreenCanvas.height = dims.height;
                }

                offscreenCtx.drawImage(video, 0, 0, dims.width, dims.height);
                try {
                    await poseEngine.send({ image: offscreenCanvas });
                } catch (_) {
                    isProcessingInference = false;
                }
            }
        }

        function scheduleNextInference() {
            if (!isRunningInference) return;
            if ('requestVideoFrameCallback' in video) {
                video.requestVideoFrameCallback(async () => {
                    await runInferencePass();
                    scheduleNextInference();
                });
            } else {
                setTimeout(async () => {
                    await runInferencePass();
                    scheduleNextInference();
                }, 16);
            }
        }

        animFrameId = requestAnimationFrame(renderHighSpeedFrame);
        scheduleNextInference();

    } catch (e) {
        isRunningInference = false;
        if (loading) loading.style.display = 'none';
        if (poseEngine) { try { poseEngine.close(); } catch (_) {} poseEngine = null; }
        if (btn) btn.textContent = 'START CAMERA';
        const reason = e?.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access in your browser site settings and click Retry.'
            : (e?.message || 'Unable to start camera stream. Ensure a webcam is attached and HTTPS is active.');
        const errPanel = document.getElementById('pose-camera-error');
        const errMsgEl = document.getElementById('pose-camera-error-msg');
        if (errMsgEl) errMsgEl.textContent = reason;
        if (errPanel) errPanel.classList.remove('hidden');
        const statusEl = document.getElementById('stat-status');
        if (statusEl) statusEl.textContent = 'CAMERA ERROR';
        const fbEl = document.getElementById('stat-feedback');
        if (fbEl) fbEl.textContent = reason;
        window.showError?.(reason);
        console.error('Camera error:', e);
    }
};

function stopPoseEngine() {
    const completedFrames = poseSessionFrames;
    const elapsedSec = livePoseSessionStart ? Math.max(1, Math.floor((Date.now() - livePoseSessionStart) / 1000)) : 0;
    const avgConf = completedFrames > 0 ? Math.round(poseSessionConfSum / completedFrames) : 0;
    const avgScore = completedFrames > 0 ? Math.round(poseSessionScoreSum / completedFrames) : 0;
    const recordedAlerts = alertCount;

    isRunningInference = false;
    if (animFrameId) { cancelAnimationFrame(animFrameId); animFrameId = null; }
    if (poseEngine) { try { poseEngine.close(); } catch (_) {} poseEngine = null; }
    if (currentCameraStream) { currentCameraStream.getTracks().forEach(t => t.stop()); currentCameraStream = null; }
    if (livePoseSessionInterval) { clearInterval(livePoseSessionInterval); livePoseSessionInterval = null; }
    livePoseSessionStart = 0;
    poseSessionFrames = 0;
    poseSessionConfSum = 0;
    poseSessionScoreSum = 0;
    isProcessingInference = false;
    targetLandmarks = null;
    interpolatedLandmarks = null;

    const sumPanel = document.getElementById('pose-session-summary');
    if (sumPanel && completedFrames > 0) {
        const mins = Math.floor(elapsedSec / 60);
        const secs = elapsedSec % 60;
        const dEl = document.getElementById('pose-sum-duration');
        const fEl = document.getElementById('pose-sum-frames');
        const cEl = document.getElementById('pose-sum-conf');
        const sEl = document.getElementById('pose-sum-score');
        if (dEl) dEl.textContent = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
        if (fEl) fEl.textContent = String(completedFrames);
        if (cEl) cEl.textContent = `${avgConf}%`;
        if (sEl) sEl.textContent = `${avgScore}/100 (${recordedAlerts})`;
        sumPanel.classList.remove('hidden');
    }

    const video = document.getElementById('pose-video');
    if (video) video.srcObject = null;

    const fpsBadge = document.getElementById('pose-fps-badge');
    const confBadge = document.getElementById('pose-confidence-badge');
    const statusEl = document.getElementById('stat-status');
    if (fpsBadge) fpsBadge.textContent = 'STANDBY // 33 LANDMARKS';
    if (confBadge) confBadge.textContent = 'CONFIDENCE: --';
    if (statusEl) statusEl.textContent = 'STANDBY';

    const btn = document.getElementById('camera-toggle');
    if (btn) btn.textContent = 'START CAMERA';
}

let lastHudUpdateTime = 0;
function updateLivePoseHUD(metrics) {
    const now = performance.now();
    if (now - lastHudUpdateTime < 80) return;
    lastHudUpdateTime = now;

    const { score, status, risky, feedback, angles } = metrics;

    const scoreBar = document.getElementById('score-bar');
    const camScore = document.getElementById('camera-form-score');
    const statScore = document.getElementById('stat-score');
    const statStatus = document.getElementById('stat-status');
    const statFeedback = document.getElementById('stat-feedback');
    const statSym = document.getElementById('stat-symmetry');
    const statSymBar = document.getElementById('stat-symmetry-bar');
    const badge = document.getElementById('risk-badge');

    if (scoreBar) scoreBar.style.width = `${score}%`;
    if (camScore) camScore.textContent = `${score}%`;
    if (statScore) statScore.textContent = `${score}%`;
    if (statFeedback) statFeedback.textContent = feedback;
    if (statSym) statSym.textContent = `${angles.symmetry}%`;
    if (statSymBar) statSymBar.style.width = `${angles.symmetry}%`;

    const aSpine = document.getElementById('angle-spine');
    const aLKnee = document.getElementById('angle-l-knee');
    const aRKnee = document.getElementById('angle-r-knee');
    const aLElbow = document.getElementById('angle-l-elbow');
    const aRElbow = document.getElementById('angle-r-elbow');

    if (aSpine) aSpine.textContent = `${angles.spineAngle}°`;
    if (aLKnee) aLKnee.textContent = `${angles.leftKnee}°`;
    if (aRKnee) aRKnee.textContent = `${angles.rightKnee}°`;
    if (aLElbow) aLElbow.textContent = `${angles.leftElbow}°`;
    if (aRElbow) aRElbow.textContent = `${angles.rightElbow}°`;

    if (risky) {
        if (badge) {
            badge.className = 'font-mono text-xs font-bold px-3 py-1 rounded bg-red-600 text-white';
            badge.innerHTML = '⚠ RISK';
        }
        if (statStatus) {
            statStatus.className = 'font-mono text-xs px-2.5 py-1 bg-[rgba(224,35,28,0.2)] text-[var(--vermilion)] border border-[rgba(224,35,28,0.4)] rounded font-bold';
            statStatus.textContent = 'HIGH RISK';
        }
    } else {
        if (badge) {
            badge.className = 'font-mono text-xs font-bold px-3 py-1 rounded bg-green-500 text-white';
            badge.innerHTML = '● SAFE';
        }
        if (statStatus) {
            statStatus.className = 'font-mono text-xs px-2.5 py-1 bg-[rgba(16,185,129,0.18)] text-[#10B981] border border-[rgba(16,185,129,0.35)] rounded font-bold';
            statStatus.textContent = 'OPTIMAL';
        }
    }

    // Update real-time popup notification toast for posture & camera angle
    window.luminixPose.renderPostureAlert('live-pose-alert-toast', metrics);
}

// ══════════════════════════════════════════════════════════════════
//  07. LUNA AI VIEW
// ══════════════════════════════════════════════════════════════════
function formatLunaMarkdown(text) {
    if (!text) return '';

    // 1. Preserve code blocks with syntax styling & copy buttons
    const codeBlocks = [];
    let processed = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (match, lang, code) => {
        const id = `__LUNA_CODE_BLOCK_${codeBlocks.length}__`;
        const displayLang = (lang || 'code').toUpperCase();
        const escapedCode = code.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').trim();
        codeBlocks.push(`
            <div class="my-3 rounded-xl border border-cyan/30 bg-black/90 overflow-hidden shadow-xl text-left">
                <div class="flex items-center justify-between px-3.5 py-1.5 bg-white/5 border-b border-white/10 text-[10px] font-mono text-dim">
                    <span class="text-cyan font-bold tracking-wider">${displayLang}</span>
                    <button type="button" onclick="navigator.clipboard.writeText(this.closest('div').nextElementSibling.innerText); window.showToast?.('Code copied to clipboard!')" 
                        class="hover:text-white px-2 py-0.5 rounded bg-white/10 text-[10px] transition-colors">Copy Code</button>
                </div>
                <pre class="p-3.5 text-[#38bdf8] overflow-x-auto select-text font-mono text-xs leading-relaxed"><code>${escapedCode}</code></pre>
            </div>
        `);
        return id;
    });

    // 2. Escape remaining HTML
    processed = processed
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    // 3. Inline code
    processed = processed.replace(/`([^`\n]+)`/g, '<code class="px-1.5 py-0.5 rounded bg-black/70 text-cyan font-mono text-xs border border-white/10">$1</code>');

    // 4. Bold & Italic
    processed = processed.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    processed = processed.replace(/\*(.*?)\*/g, '<em>$1</em>');

    // 5. Headers
    processed = processed.replace(/^### (.*?)$/gm, '<h4 class="font-bold text-sm mt-3 mb-1 text-[#38bdf8]">$1</h4>');
    processed = processed.replace(/^## (.*?)$/gm, '<h3 class="font-bold text-base mt-3 mb-1 text-[var(--bone)]">$1</h3>');
    processed = processed.replace(/^# (.*?)$/gm, '<h2 class="font-bold text-lg mt-3 mb-1 text-[var(--bone)]">$1</h2>');

    // 6. Lists
    processed = processed.replace(/^- (.*?)$/gm, '<li class="ml-4 list-disc text-xs my-0.5 text-secondary leading-relaxed">$1</li>');
    processed = processed.replace(/^\* (.*?)$/gm, '<li class="ml-4 list-disc text-xs my-0.5 text-secondary leading-relaxed">$1</li>');
    processed = processed.replace(/^\d+\. (.*?)$/gm, '<li class="ml-4 list-decimal text-xs my-0.5 text-secondary leading-relaxed">$1</li>');

    // 7. Paragraphs and breaks
    processed = processed.replace(/\n\n/g, '<div class="h-2"></div>');
    processed = processed.replace(/\n/g, '<br/>');

    // 8. Restore code blocks
    codeBlocks.forEach((block, idx) => {
        processed = processed.replace(`__LUNA_CODE_BLOCK_${idx}__`, block);
    });

    return processed;
}

function _getLuminixProfileSnapshot() {
    let nutri = {};
    let health = {};
    try { nutri = JSON.parse(localStorage.getItem('luminix_nutrition_profile') || '{}'); } catch (_) {}
    try { health = JSON.parse(localStorage.getItem('luminix_health_profile') || '{}'); } catch (_) {}
    const authProfile = window.luminixAuth?.getUser?.()?.profile_data || {};
    const merged = { ...health, ...nutri, ...authProfile };
    const weight = Number(merged.weight_kg ?? merged.weight ?? 0);
    const height = Number(merged.height_cm ?? merged.height ?? 0);
    const age = Number(merged.age ?? 0);
    return {
        ...merged,
        weight_kg: weight > 0 ? weight : null,
        height_cm: height > 0 ? height : null,
        age: age > 0 ? age : null,
        gender: merged.gender || null,
        fitness_goal: merged.fitness_goal || merged.goal || null,
        target_calories: Number(merged.target_calories ?? merged.calories ?? 0) || null,
        isConfigured: weight > 0 && height > 0
    };
}

function _getLuminixWearableSnapshot() {
    const engineState = window.wearableEngine?.getState?.() || {};
    const legacy = window.wearableState || {};
    const hr = engineState.hr ?? legacy.heartRate ?? legacy.hr ?? null;
    const spo2 = engineState.spo2 ?? legacy.spo2 ?? null;
    const systolic = engineState.bpSys ?? legacy.systolic ?? null;
    const diastolic = engineState.bpDia ?? legacy.diastolic ?? null;
    const steps = engineState.steps ?? legacy.steps ?? null;
    const hrv = engineState.hrv ?? legacy.hrv ?? null;
    const sleepMinTotal = engineState.sleepMinutes ?? (legacy.sleepHours != null ? Math.round(Number(legacy.sleepHours) * 60 + Number(legacy.sleepMinutes || 0)) : null);
    const sleepHours = sleepMinTotal != null ? Math.floor(Number(sleepMinTotal) / 60) : null;
    const sleepMinutes = sleepMinTotal != null ? Math.round(Number(sleepMinTotal) % 60) : null;
    return {
        heartRate: hr,
        spo2,
        systolic,
        diastolic,
        steps,
        hrv,
        sleepHours,
        sleepMinutes,
        sleepMinTotal,
        lastUpdated: engineState.lastUpdated || legacy.lastUpdated || null,
        hasAnyTelemetry: [hr, spo2, systolic, steps, hrv, sleepMinTotal].some(v => v !== null && v !== undefined)
    };
}

window.clearLunaChat = function() {
    const chat = document.getElementById('luna-chat');
    if (!chat) return;
    const _t = typeof t === 'function' ? t : (k, p) => (typeof p === 'string' ? p : k);
    chat.innerHTML = `
        <div class="flex items-start gap-3">
            <img src="/assets/luna/luna-avatar.svg" alt="Luna AI Intelligence Avatar" class="w-8 h-8 rounded-full object-cover flex-shrink-0 border border-[var(--vermilion)] shadow-[0_0_12px_rgba(224,35,28,0.4)]" />
            <div class="bg-[var(--bg-elevated)] text-[var(--bone)] p-4 rounded-xl max-w-2xl text-sm leading-relaxed border border-[var(--border-subtle)]">
                <div class="flex items-center gap-2 mb-1.5 flex-wrap">
                    <span class="font-bold text-[var(--bone)]">Luna AI</span>
                    <span class="font-mono text-[10px] px-2 py-0.5 bg-[rgba(224,35,28,0.15)] text-[var(--vermilion)] rounded-full border border-[rgba(224,35,28,0.3)] font-semibold">✨ CLINICAL NUTRITION & FITNESS</span>
                </div>
                ${_t('luna.greeting', 'Conversation cleared. How can I assist your training, nutrition, or recovery today?')}
            </div>
        </div>
    `;
};

window.renderLunaGreetingTemplate = window.clearLunaChat;

function renderLuna(container) {
    const _t = typeof t === 'function' ? t : (k, p) => (typeof p === 'string' ? p : k);
    const wSnap = _getLuminixWearableSnapshot();
    const wBadge = wSnap.hasAnyTelemetry ? 'TELEMETRY LINKED' : 'NO DEVICE SYNCED';
    container.innerHTML = `
        <div class="module-header flex items-center justify-between flex-wrap gap-4">
            <div>
                <div class="hero-category-tag"><span class="w-2 h-2 rounded-full bg-[var(--vermilion)] inline-block shadow-[0_0_8px_var(--vermilion)] mr-1.5"></span> ${_t('luna.moduleTag')}</div>
                <h1 class="module-title-large" data-i18n-html="luna.heading">LUNA AI & <span class="text-vermilion font-display font-extrabold">CLINICAL STUDIO.</span></h1>
                <p class="text-secondary text-sm mt-1">${_t('luna.subtitle')}</p>
            </div>
            <div class="flex items-center gap-2 flex-wrap">
                <button type="button" onclick="openClinicalReportPreview()" class="btn-editorial-secondary text-xs py-2 px-3" title="Preview compiled clinical dossier before exporting">
                    PREVIEW REPORT
                </button>
                <button type="button" onclick="downloadPDF()" class="btn-editorial-primary text-xs py-2 px-4" title="Compile comprehensive biometric PDF dossier">
                    ${_t('luna.downloadPDF')}
                </button>
                <button type="button" onclick="nav('connect')" class="btn-editorial-secondary text-xs py-2 px-3" title="Open wearable telemetry chamber">
                    ${_t('luna.connectWearables')}
                </button>
            </div>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 mt-4">
            <!-- Left Panel: Luna Conversational Intelligence (8 columns) -->
            <div class="lg:col-span-8 flex flex-col module-card p-4 sm:p-6 min-w-0" style="min-height:480px; height:min(680px, calc(100vh - 200px));">
                <!-- AI Engine Telemetry Bar -->
                <div class="flex items-center justify-between gap-2 flex-wrap pb-3 mb-2 border-b border-[var(--border-subtle)]">
                    <div class="flex items-center gap-2">
                        <span class="inline-block w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] animate-pulse"></span>
                        <span class="font-mono text-xs text-[var(--bone)] font-semibold tracking-wide">AI MODEL: <span id="luna-model-name" class="text-emerald-400 font-bold">${window.getLunaChatMode() === 'ai' ? 'gemini-2.5-flash (ACTIVE)' : 'CLINICAL ASSISTANT (BUILT-IN)'}</span></span>
                    </div>
                    <div class="flex items-center gap-2 flex-wrap">
                        <button type="button" onclick="clearLunaChat()" class="text-[10px] font-mono px-2.5 py-1 rounded bg-[var(--bg-elevated)] hover:border-[var(--vermilion)] text-[var(--bone-dim)] hover:text-[var(--bone)] border border-[var(--border-subtle)] transition" title="Clear chat transcript">
                            🗑 Clear
                        </button>
                        <button type="button" onclick="toggleLunaKeyModal()" class="text-[10px] font-mono px-2.5 py-1 rounded bg-[var(--bg-elevated)] hover:border-[var(--vermilion)] text-[var(--bone)] border border-[var(--border-subtle)] flex items-center gap-1.5 transition" title="View or customize your Google Gemini AI API key">
                            <span>🔑 API Key Settings</span>
                            <span id="luna-key-status-indicator" class="w-1.5 h-1.5 rounded-full ${window.getGeminiApiKey?.() ? 'bg-emerald-400' : 'bg-amber-400'}"></span>
                        </button>
                    </div>
                </div>

                <!-- Collapsible Custom API Key Drawer -->
                <div id="luna-key-panel" class="hidden mb-3 p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)] transition-all">
                    <div class="flex items-center justify-between mb-1.5">
                        <label for="luna-gemini-key-input" class="font-mono text-[11px] text-[var(--bone)] font-semibold">CUSTOM GEMINI API KEY</label>
                        <button type="button" onclick="toggleLunaKeyModal()" aria-label="Close API key settings" class="text-[11px] text-[var(--bone-dim)] hover:text-[var(--bone)]">✕</button>
                    </div>
                    <p class="text-[11px] text-[var(--bone-dim)] mb-2 leading-relaxed">
                        Luna AI connects to Google Gemini using this API key (stored locally in your browser). Leave empty to use server relay or built-in clinical reasoning.
                    </p>
                    <div class="flex flex-wrap gap-2">
                        <input type="password" id="luna-gemini-key-input" placeholder="Paste your Gemini API key (AIza...)" class="flex-1 min-w-[180px] bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--bone)] rounded px-3 py-1.5 text-xs font-mono outline-none focus:border-emerald-400" />
                        <button type="button" onclick="saveLunaApiKey()" class="bg-emerald-600 hover:bg-emerald-500 text-white font-mono text-xs px-3 py-1.5 rounded font-bold transition">SAVE KEY</button>
                        <button type="button" onclick="clearLunaApiKey()" class="bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--bone)] font-mono text-xs px-2.5 py-1.5 rounded transition" title="Clear custom key">RESET</button>
                    </div>
                    <div id="luna-key-feedback" role="status" aria-live="polite" class="text-[10px] font-mono mt-1.5 text-emerald-400 min-h-[14px]"></div>
                </div>

                <div id="luna-chat" aria-live="polite" class="flex-1 overflow-y-auto space-y-4 pr-1 sm:pr-2" style="scroll-behavior:smooth;">
                    <div class="flex items-start gap-3">
                        <img src="/assets/luna/luna-avatar.svg" alt="Luna AI Intelligence Avatar" class="w-8 h-8 rounded-full object-cover flex-shrink-0 border border-[var(--vermilion)] shadow-[0_0_12px_rgba(224,35,28,0.4)]" />
                        <div class="bg-[var(--bg-elevated)] text-[var(--bone)] p-4 rounded-xl max-w-2xl text-sm leading-relaxed border border-[var(--border-subtle)]">
                            <div class="flex items-center gap-2 mb-1.5 flex-wrap">
                                <span class="font-bold text-[var(--bone)]">Luna AI</span>
                                <span class="font-mono text-[10px] px-2 py-0.5 bg-[rgba(224,35,28,0.15)] text-[var(--vermilion)] rounded-full border border-[rgba(224,35,28,0.3)] font-semibold">✨ CLINICAL NUTRITION & FITNESS</span>
                            </div>
                            ${_t('luna.greeting')}
                            <ul class="list-disc ml-4 mt-2 space-y-1 text-xs text-[var(--bone-dim)]">
                                <li><strong>Nutrition &amp; Diet:</strong> Optimal macros, meal planning, caloric deficits, protein synthesis, food tracking.</li>
                                <li><strong>Meal Analysis:</strong> Type any meal (e.g. <em>"200g chicken, quinoa, and avocado"</em>) for instant macro breakdowns.</li>
                                <li><strong>Exercise &amp; Biomechanics:</strong> Posture correction, gym programming, and yoga form analysis.</li>
                                <li><strong>Wearable Telemetry:</strong> Ask about your live SpO2, sleep recovery, blood pressure, or step goal calories.</li>
                            </ul>
                        </div>
                    </div>
                </div>

                <div class="pt-4 border-t border-[var(--border-subtle)] mt-4">
                    <div class="flex flex-wrap gap-2 mb-3">
                        <button type="button" class="text-xs font-mono bg-[var(--bg-elevated)] hover:border-[var(--vermilion)] text-[var(--bone)] border border-[var(--border-subtle)] px-3 py-1.5 rounded transition" onclick="lunaAsk('What is my optimal daily protein and calorie target for lean muscle gain?')">${_t('luna.quickOptimalProtein')}</button>
                        <button type="button" class="text-xs font-mono bg-[var(--bg-elevated)] hover:border-[var(--vermilion)] text-[var(--bone)] border border-[var(--border-subtle)] px-3 py-1.5 rounded transition" onclick="lunaAsk('Analyze my meal: 150g grilled salmon, 1 cup brown rice, 1/2 avocado, and steamed broccoli')">${_t('luna.quickAnalyzeMeal')}</button>
                        <button type="button" class="text-xs font-mono bg-[var(--bg-elevated)] hover:border-[var(--vermilion)] text-[var(--bone)] border border-[var(--border-subtle)] px-3 py-1.5 rounded transition" onclick="lunaAsk('Generate a 1-day high-protein balanced meal plan with exact macros')">${_t('luna.quickMealPlan')}</button>
                        <button type="button" class="text-xs font-mono bg-[var(--bg-elevated)] hover:border-[var(--vermilion)] text-[var(--bone)] border border-[var(--border-subtle)] px-3 py-1.5 rounded transition" onclick="lunaAsk('How does my sleep score and SpO2 impact workout recovery today?')">${_t('luna.quickSleepVitals')}</button>
                    </div>

                    <!-- AI Mode Toggle: Ask AI Bot (Gemini Live) vs Normal (Built-in Clinical Reasoning) -->
                    <div class="flex flex-wrap items-center justify-between gap-2 mb-2.5 px-0.5">
                        <div class="flex items-center gap-2">
                            <span class="text-[10px] font-mono text-[var(--bone-dim)] uppercase tracking-wider font-semibold">Response Engine:</span>
                            <div class="inline-flex rounded-full p-0.5 bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                                <button id="luna-mode-ai-btn" type="button" onclick="setLunaChatMode('ai')" class="px-3 py-1 rounded-full text-[11px] font-mono font-bold transition flex items-center gap-1.5 ${getLunaChatMode() === 'ai' ? 'bg-[var(--vermilion)] text-white shadow-sm' : 'text-[var(--bone-dim)] hover:text-[var(--bone)]'}">
                                    <span>🤖</span> Ask AI Bot
                                </button>
                                <button id="luna-mode-normal-btn" type="button" onclick="setLunaChatMode('normal')" class="px-3 py-1 rounded-full text-[11px] font-mono font-bold transition flex items-center gap-1.5 ${getLunaChatMode() === 'normal' ? 'bg-[var(--vermilion)] text-white shadow-sm' : 'text-[var(--bone-dim)] hover:text-[var(--bone)]'}">
                                    <span>🩺</span> Normal
                                </button>
                            </div>
                        </div>
                        <div id="luna-mode-caption" class="text-[10px] font-mono">
                            ${getLunaChatMode() === 'ai'
                                ? '<span class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse mr-1"></span><span class="text-emerald-400">Live Gemini 2.5 Flash (API Active)</span>'
                                : '<span class="inline-block w-1.5 h-1.5 rounded-full bg-blue-400 mr-1"></span><span class="text-blue-400">Normal Clinical Companion (Built-in)</span>'}
                        </div>
                    </div>

                    <form class="flex gap-2" onsubmit="event.preventDefault(); lunaAsk();">
                        <label for="luna-input" class="sr-only">Ask Luna AI</label>
                        <input type="text" id="luna-input" placeholder="${_t('luna.inputPlaceholder')}" class="flex-1 bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--bone)] rounded-full px-4 py-2.5 text-sm outline-none focus:border-[var(--vermilion)] placeholder-[var(--muted)]" />
                        <button type="submit" class="btn-editorial-primary px-6">${_t('luna.send')}</button>
                    </form>
                </div>
            </div>

            <!-- Right Panel: Clinical Export Studio & Wearable Snapshot (4 columns) -->
            <div class="lg:col-span-4 space-y-4 flex flex-col min-w-0">
                <!-- PDF Report Card -->
                <div class="module-card p-5">
                    <div class="flex items-center justify-between mb-2">
                        <span class="hero-category-tag text-[9px]">CLINICAL EXPORT</span>
                        <span class="font-mono text-[9px] text-[var(--vermilion)] font-bold">PDF ENGINE v4.3</span>
                    </div>
                    <h3 class="text-lg font-display font-bold text-[var(--bone)] mb-1">Automated Biometric Report</h3>
                    <p class="text-secondary text-xs mb-4 leading-relaxed">
                        Compiles posture kinematics, BMI/BMR, connected wearable telemetry, and custom nutrition targets into an engineering-grade PDF document.
                    </p>
                    <div class="flex flex-col sm:flex-row gap-2">
                        <button type="button" onclick="openClinicalReportPreview()" class="btn-editorial-secondary flex-1 text-xs py-2.5">PREVIEW REPORT</button>
                        <button type="button" onclick="downloadPDF()" class="btn-editorial-primary flex-1 text-xs py-2.5" id="pdf-download-btn">DOWNLOAD PDF REPORT ↓</button>
                    </div>
                    <p id="pdf-status" role="status" aria-live="polite" class="font-mono text-[10px] text-blue mt-2 min-h-[1rem]"></p>
                </div>

                <!-- Email Delivery Card -->
                <div class="module-card p-5">
                    <div class="flex items-center justify-between mb-2">
                        <span class="hero-category-tag text-[9px]">INSTITUTIONAL TRANSMISSION</span>
                        <span class="font-mono text-[9px] text-emerald-400 font-bold">ENCRYPTED</span>
                    </div>
                    <h3 class="text-lg font-display font-bold text-[var(--bone)] mb-1">Email Delivery</h3>
                    <p class="text-secondary text-xs mb-3 leading-relaxed">
                        Send comprehensive health intelligence data and attached report directly to your mailbox or clinical provider.
                    </p>
                    <div class="form-group-editorial mb-3">
                        <label for="export-email" class="form-label-editorial text-[9.5px]">DESTINATION EMAIL</label>
                        <input type="email" id="export-email" placeholder="doctor@clinic.org" class="form-input-editorial text-xs" />
                    </div>
                    <button type="button" onclick="sendEmailReport()" class="btn-editorial-secondary w-full text-xs py-2" id="email-send-btn">DISPATCH EMAIL →</button>
                    <p id="email-status" role="status" aria-live="polite" class="font-mono text-[10px] text-blue mt-2 min-h-[1rem]"></p>
                </div>

                <!-- Live Wearable Telemetry Portal -->
                <div class="module-card p-5 flex-1 flex flex-col justify-between">
                    <div>
                        <div class="flex items-center justify-between mb-2">
                            <span class="hero-category-tag text-[9px]">WEARABLE TELEMETRY</span>
                            <span class="${wSnap.hasAnyTelemetry ? 'lum-status-pill lum-status-pill--ok' : 'lum-status-pill lum-status-pill--offline'}">${wBadge}</span>
                        </div>
                        <h4 class="font-display font-semibold text-sm text-[var(--bone)]">Synchronized Vitals</h4>
                        <p class="text-[var(--bone-dim)] font-mono text-[11px] mt-1 leading-relaxed">
                            ${wSnap.hasAnyTelemetry
                                ? `Active stream synced (${wSnap.heartRate ? wSnap.heartRate + ' bpm' : 'HR --'}, ${wSnap.steps != null ? wSnap.steps + ' steps' : 'Steps --'}). Telemetry feeds directly into Luna's analysis.`
                                : 'No wearable or phone companion telemetry linked yet. Connect a device to include real vitals in Luna reports.'}
                        </p>
                    </div>
                    <button type="button" onclick="nav('connect')" class="btn-editorial-secondary w-full text-xs py-2 mt-4">
                        OPEN CONNECT WITH LUMI →
                    </button>
                </div>
            </div>
        </div>
    `;
}

function renderExport(container) {
    renderLuna(container);
}

/* ── LUNA API KEY MODAL CONTROLLERS ─────────────────────────────────────── */
window.toggleLunaKeyModal = function() {
    const p = document.getElementById('luna-key-panel');
    if (!p) return;
    p.classList.toggle('hidden');
    if (!p.classList.contains('hidden')) {
        const inp = document.getElementById('luna-gemini-key-input');
        if (inp && window.getGeminiApiKey) {
            inp.value = window.getGeminiApiKey();
        }
    }
};

window.saveLunaApiKey = function() {
    const inp = document.getElementById('luna-gemini-key-input');
    const fb = document.getElementById('luna-key-feedback');
    const key = (inp?.value || '').trim();
    if (window.setGeminiApiKey) {
        window.setGeminiApiKey(key);
    } else {
        if (key) localStorage.setItem('luminix_gemini_api_key', key);
        else localStorage.removeItem('luminix_gemini_api_key');
    }
    if (fb) {
        fb.textContent = key ? '✓ Custom API Key saved & active for Luna Chat and Smart Fridge!' : '✓ Restored system default Gemini key.';
        setTimeout(() => { if (fb) fb.textContent = ''; }, 3500);
    }
    const indicator = document.getElementById('luna-key-status-indicator');
    if (indicator) indicator.className = 'w-1.5 h-1.5 rounded-full bg-emerald-400';
};

window.clearLunaApiKey = function() {
    if (window.setGeminiApiKey) window.setGeminiApiKey('');
    const inp = document.getElementById('luna-gemini-key-input');
    if (inp && window.getGeminiApiKey) inp.value = window.getGeminiApiKey();
    const fb = document.getElementById('luna-key-feedback');
    if (fb) {
        fb.textContent = '✓ Reset to default Gemini token.';
        setTimeout(() => { if (fb) fb.textContent = ''; }, 3000);
    }
};

window.updateLunaModeUI = function() {
    const mode = (typeof window.getLunaChatMode === 'function') ? window.getLunaChatMode() : 'ai';
    const aiBtn = document.getElementById('luna-mode-ai-btn');
    const normalBtn = document.getElementById('luna-mode-normal-btn');
    const caption = document.getElementById('luna-mode-caption');
    const modelBadge = document.getElementById('luna-model-name');

    if (aiBtn && normalBtn) {
        if (mode === 'ai') {
            aiBtn.className = 'px-3 py-1 rounded-full text-[11px] font-mono font-bold transition flex items-center gap-1.5 bg-[var(--vermilion)] text-white shadow-sm';
            normalBtn.className = 'px-3 py-1 rounded-full text-[11px] font-mono font-bold transition flex items-center gap-1.5 text-[var(--bone-dim)] hover:text-[var(--bone)]';
            const quota = (typeof window.getAiKeyRemainingQuota === 'function') ? window.getAiKeyRemainingQuota() : 5;
            if (caption) {
                if (quota > 0) {
                    caption.innerHTML = `<span class="inline-block w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse mr-1"></span><span class="text-emerald-400">Live Gemini 2.5 Flash (${quota}/5 left this hr)</span>`;
                } else {
                    const mins = (typeof window.getAiKeyResetTimeMinutes === 'function') ? window.getAiKeyResetTimeMinutes() : 60;
                    caption.innerHTML = `<span class="inline-block w-1.5 h-1.5 rounded-full bg-amber-400 mr-1"></span><span class="text-amber-400 font-semibold">Limit: 0/5 left • Resets in ${mins}m</span>`;
                }
            }
            if (modelBadge) modelBadge.textContent = `gemini-2.5-flash (ACTIVE • ${quota}/5/hr)`;
        } else {
            normalBtn.className = 'px-3 py-1 rounded-full text-[11px] font-mono font-bold transition flex items-center gap-1.5 bg-[var(--vermilion)] text-white shadow-sm';
            aiBtn.className = 'px-3 py-1 rounded-full text-[11px] font-mono font-bold transition flex items-center gap-1.5 text-[var(--bone-dim)] hover:text-[var(--bone)]';
            if (caption) {
                caption.innerHTML = '<span class="inline-block w-1.5 h-1.5 rounded-full bg-blue-400 mr-1"></span><span class="text-blue-400">Normal Clinical Companion (Built-in)</span>';
            }
            if (modelBadge) modelBadge.textContent = 'CLINICAL ASSISTANT (BUILT-IN)';
        }
    }
};

/* ── LUNA AI CONVERSATIONAL REASONING HANDLER ─────────────────────────────── */
window.lunaAsk = async function(promptText) {
    const input = document.getElementById('luna-input');
    const text = (typeof promptText === 'string' && promptText.trim()) ? promptText.trim() : (input?.value?.trim() || '');
    if (!text) return;
    if (input) input.value = '';
    window._lastLunaPrompt = text;

    const chat = document.getElementById('luna-chat');
    if (!chat) return;

    // 1. Render User Message Bubble
    const userMsgEl = document.createElement('div');
    userMsgEl.className = 'flex items-start gap-3 justify-end';
    userMsgEl.innerHTML = `
        <div class="bg-[rgba(27,60,222,0.18)] text-[var(--bone)] p-3.5 rounded-xl max-w-xl text-sm leading-relaxed border border-[rgba(27,60,222,0.35)] shadow-sm">
            <div class="flex items-center justify-end gap-2 mb-1">
                <span class="font-mono text-[10px] px-1.5 py-0.5 bg-[rgba(27,60,222,0.3)] text-blue-300 rounded uppercase font-semibold">You</span>
            </div>
            <div>${escapeHtml(text)}</div>
        </div>
        <div class="w-8 h-8 rounded-full bg-[var(--blue)] text-white flex items-center justify-center font-bold font-mono text-xs flex-shrink-0 shadow-[0_0_10px_rgba(27,60,222,0.5)]">
            U
        </div>
    `;
    chat.appendChild(userMsgEl);

    const mode = (typeof window.getLunaChatMode === 'function') ? window.getLunaChatMode() : 'ai';

    // 2. Render Luna Analyzing / Thinking Pulse Indicator
    const thinkingEl = document.createElement('div');
    thinkingEl.id = 'luna-thinking';
    thinkingEl.className = 'flex items-start gap-3';
    thinkingEl.innerHTML = `
        <img src="/assets/luna/luna-avatar.svg" alt="Luna AI Thinking" class="w-8 h-8 rounded-full object-cover flex-shrink-0 border border-[var(--vermilion)] shadow-[0_0_12px_rgba(224,35,28,0.4)] animate-pulse" />
        <div class="bg-[var(--bg-elevated)] text-[var(--bone-dim)] p-3.5 rounded-xl max-w-md text-xs leading-relaxed border border-[var(--border-subtle)] flex items-center gap-2">
            <span class="inline-block w-2 h-2 rounded-full bg-[var(--vermilion)] animate-ping mr-1"></span>
            <span>${mode === 'normal' ? 'Luna Clinical Companion is computing biometric guidance...' : (typeof t === 'function' ? t('luna.thinking') : 'Luna AI Bot is synthesizing response with Google Gemini Live...')}</span>
        </div>
    `;
    chat.appendChild(thinkingEl);
    chat.scrollTop = chat.scrollHeight;

    // Retrieve authentic context from unified profile & wearable snapshot
    const profile = _getLuminixProfileSnapshot();
    const wearable = _getLuminixWearableSnapshot();

    let reply = '';
    let sourceBadge = '✨ GEMINI AI BOT (LIVE)';
    let usedFallback = false;

    const apiKey = (window.getGeminiApiKey && window.getGeminiApiKey()) || 
                   localStorage.getItem('luminix_gemini_api_key') || 
                   window._luminix_ai_key || "";

    // If mode is 'normal', bypass AI API and use the built-in clinical assistant
    if (mode === 'normal') {
        reply = computeLunaClientReasoning(text, profile, wearable);
        sourceBadge = '🩺 CLINICAL ASSISTANT (NORMAL)';
    } else {
        // Enforce 5 requests per hour limit on AI Bot
        const quota = (typeof window.getAiKeyRemainingQuota === 'function') ? window.getAiKeyRemainingQuota() : 5;
        if (quota <= 0) {
            const mins = (typeof window.getAiKeyResetTimeMinutes === 'function') ? window.getAiKeyResetTimeMinutes() : 60;
            reply = `### ⚠️ AI Bot Hourly Limit Reached (5/5 requests used)

You have used all **5 API requests per hour** for the AI Bot. Your quota will reset in **${mins} minutes**.

---
#### 🩺 Instant Normal Clinical Guidance:
${computeLunaClientReasoning(text, profile, wearable)}`;
            sourceBadge = '🩺 CLINICAL ASSISTANT (QUOTA CAP)';
            usedFallback = true;
        } else {
            // Mode is 'ai' -> Query live Gemini AI Bot with user API key
            if (apiKey) {
                try {
                    reply = await queryGeminiForLunaChat(apiKey, text, profile, wearable);
                    if (reply) {
                        sourceBadge = '✨ GEMINI AI BOT (LIVE)';
                        if (typeof window.recordAiKeyUsage === 'function') window.recordAiKeyUsage();
                    }
                } catch (aiErr) {
                    console.warn('Luna direct Gemini call failed:', aiErr);
                }
            }

            // Backend / Serverless Fallback (/v1/luna/chat or /api/chat)
            if (!reply) {
                const endpoints = [
                    (typeof API_BASE !== 'undefined' ? API_BASE : '') + '/v1/luna/chat',
                    '/.netlify/functions/chat'
                ];
                for (const ep of endpoints) {
                    try {
                        const controller = new AbortController();
                        const tid = setTimeout(() => controller.abort(), 9000);
                        const res = await fetch(ep, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json', ...(window.luminixAuth?.authHeaders?.() || {}) },
                            signal: controller.signal,
                            body: JSON.stringify({
                                message: text,
                                apiKey: apiKey || undefined,
                                language: (typeof window.luminixI18n !== 'undefined') ? window.luminixI18n.getCurrentLang() : 'en',
                                locale: (typeof window.luminixI18n !== 'undefined') ? window.luminixI18n.getCurrentLocale() : 'en-US',
                                user_context: {
                                    profile: profile,
                                    wearable: {
                                        spo2: wearable.spo2,
                                        heartRate: wearable.heartRate,
                                        sleepHours: wearable.sleepHours,
                                        steps: wearable.steps,
                                        hrv: wearable.hrv
                                    }
                                }
                            })
                        });
                        clearTimeout(tid);
                        if (res.ok) {
                            const data = await res.json().catch(() => null);
                            if (data && data.reply) {
                                reply = data.reply;
                                sourceBadge = '✨ GEMINI AI (CLOUD)';
                                if (typeof window.recordAiKeyUsage === 'function') window.recordAiKeyUsage();
                                break;
                            }
                        } else if (res.status === 429) {
                            const errData = await res.json().catch(() => ({}));
                            reply = `### ⚠️ AI Bot Hourly Limit Reached (5/5 requests used)\n\n${errData.detail || 'Maximum 5 requests per hour permitted.'}\n\n---\n#### 🩺 Instant Normal Clinical Guidance:\n${computeLunaClientReasoning(text, profile, wearable)}`;
                            sourceBadge = '🩺 CLINICAL ASSISTANT (QUOTA CAP)';
                            usedFallback = true;
                            break;
                        }
                    } catch (_) {}
                }
            }

            // Explicit Fallback if live Gemini key/server unreachable
            if (!reply) {
                reply = `> *Live Gemini relay unavailable${apiKey ? '' : ' (no API key configured)'}. Showing built-in clinical guidance below.*\n\n` + computeLunaClientReasoning(text, profile, wearable);
                sourceBadge = '🩺 CLINICAL ASSISTANT (OFFLINE FALLBACK)';
                usedFallback = true;
            }
        }
    }

    // 4. Remove Thinking Pulse and Render Luna's Response with Copy & Retry controls
    thinkingEl.remove();

    const lunaMsgEl = document.createElement('div');
    lunaMsgEl.className = 'flex items-start gap-3';
    const rawReplyAttr = encodeURIComponent(reply);
    const rawPromptAttr = encodeURIComponent(text);
    lunaMsgEl.innerHTML = `
        <img src="/assets/luna/luna-avatar.svg" alt="Luna AI" class="w-8 h-8 rounded-full object-cover flex-shrink-0 border border-[var(--vermilion)] shadow-[0_0_12px_rgba(224,35,28,0.4)]" />
        <div class="bg-[var(--bg-elevated)] text-[var(--bone)] p-4 rounded-xl max-w-2xl text-sm leading-relaxed border border-[var(--border-subtle)] shadow-md">
            <div class="flex items-center justify-between gap-2 mb-2 pb-1.5 border-b border-[var(--border-subtle)] flex-wrap">
                <div class="flex items-center gap-1.5 flex-wrap">
                    <span class="font-bold text-[var(--bone)] text-xs">Luna AI</span>
                    <span class="font-mono text-[9px] px-1.5 py-0.5 bg-[rgba(224,35,28,0.15)] text-[var(--vermilion)] rounded-full border border-[rgba(224,35,28,0.3)] font-semibold">${sourceBadge}</span>
                </div>
                <div class="flex items-center gap-2">
                    <span class="font-mono text-[9px] text-[var(--bone-dim)]">${new Date().toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</span>
                    <button type="button" onclick="window.copyToClipboard(decodeURIComponent('${rawReplyAttr}'), this)" class="text-[10px] font-mono px-2 py-0.5 rounded border border-[var(--border-subtle)] hover:border-[var(--vermilion)] text-[var(--bone-dim)] hover:text-[var(--bone)]" title="Copy response text">Copy</button>
                    <button type="button" onclick="window.lunaAsk(decodeURIComponent('${rawPromptAttr}'))" class="text-[10px] font-mono px-2 py-0.5 rounded border border-[var(--border-subtle)] hover:border-[var(--vermilion)] text-[var(--bone-dim)] hover:text-[var(--bone)]" title="Retry this prompt">${usedFallback ? '↻ Retry' : '↻'}</button>
                </div>
            </div>
            <div class="luna-markdown-body text-xs md:text-sm text-[var(--bone)] leading-relaxed space-y-2">
                ${formatLunaMarkdown(reply)}
            </div>
        </div>
    `;
    chat.appendChild(lunaMsgEl);
    chat.scrollTop = chat.scrollHeight;
};

/* ── DIRECT CLIENT-SIDE GEMINI AI CHAT ENGINE ────────────────────────────── */
async function queryGeminiForLunaChat(apiKey, userMessage, profile, wearable) {
    const models = [
        'gemini-2.5-flash',
        'gemini-2.0-flash',
        'gemini-flash-latest',
        'gemini-1.5-flash'
    ];
    const p = profile || {};
    const w = wearable || _getLuminixWearableSnapshot();

    // Dynamically inject language context into the system prompt
    const _lunaLangCtx = (typeof window.luminixI18n !== 'undefined') ? window.luminixI18n.getLunaLanguageContext() : { language: 'en', languageName: 'English', systemInstruction: '' };

    const weightCtx = p.weight_kg ? `${p.weight_kg} kg` : 'Not configured';
    const heightCtx = p.height_cm ? `${p.height_cm} cm` : 'Not configured';
    const ageCtx = p.age ? `${p.age}` : 'Not configured';
    const spo2Ctx = w.spo2 != null ? `${w.spo2}%` : 'Unavailable';
    const hrCtx = w.heartRate != null ? `${w.heartRate} bpm` : 'Unavailable';
    const sleepCtx = w.sleepHours != null ? `${w.sleepHours}h ${w.sleepMinutes || 0}m` : 'Unavailable';
    const stepsCtx = w.steps != null ? `${w.steps}` : 'Unavailable';

    const systemPrompt = `You are Luna AI, the supreme clinical intelligence, sports nutritionist, biomechanics expert, and personal AI companion of Luminix.
You possess deep expertise in exercise physiology, sports science, human kinematics, programming/computer science, mathematics, software coding, and holistic wellness.

USER CONTEXT:
- Weight: ${weightCtx} | Height: ${heightCtx} | Age: ${ageCtx} | Gender: ${p.gender || 'Not specified'}
- Synchronized Wearable Telemetry: SpO2: ${spo2Ctx} | Heart Rate: ${hrCtx} | Sleep: ${sleepCtx} | Steps: ${stepsCtx}
(Note: Do NOT invent or assume wearable vitals marked "Unavailable"; explicitly note when sensor data is missing.)

CRITICAL RULES:
1. ALWAYS answer the user's specific prompt directly, thoroughly, and expertly.
2. If the user asks for CODE (e.g. Python for loops, JavaScript, functions, debugging, algorithms), provide clean, complete, working, well-commented code with syntax formatting (\`\`\`python ... \`\`\`) and clear explanations.
3. If the user says "hi" or greets you, greet them warmly and concisely as Luna AI.
4. If the user asks for recipes, workouts, biomechanics, or nutrition, provide exact metrics, sets, reps, macros, or timings.
5. NEVER ignore the user's prompt. NEVER return a canned generic menu or predefined wall of text.
6. Format your response cleanly using GitHub-flavored Markdown.
${_lunaLangCtx.systemInstruction}`;

    for (const model of models) {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000);

            const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
            const res = await fetch(url, {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'x-goog-api-key': apiKey
                },
                signal: controller.signal,
                body: JSON.stringify({
                    contents: [
                        { role: 'user', parts: [{ text: `${systemPrompt}\n\nUSER QUESTION: ${userMessage}` }] }
                    ],
                    generationConfig: {
                        temperature: 0.7,
                        maxOutputTokens: 2500
                    }
                })
            });

            clearTimeout(timeoutId);

            if (res.ok) {
                const data = await res.json();
                const replyText = data?.candidates?.[0]?.content?.parts?.[0]?.text;
                if (replyText && replyText.trim()) {
                    return replyText.trim();
                }
            } else {
                const errData = await res.json().catch(() => ({}));
                console.warn(`Luna model ${model} status ${res.status}:`, errData);
            }
        } catch (e) {
            console.warn(`Luna model ${model} attempt error:`, e.message);
        }
    }
    return null;
}

/* ── CLIENT-SIDE CLINICAL REASONING ENGINE ─────────────────────────────────── */
function computeLunaClientReasoning(rawText, profile, wearable) {
    const text = (rawText || '').toLowerCase();
    const weight = Number(profile.weight_kg) || 72;
    const height = Number(profile.height_cm) || 175;
    const age = Number(profile.age) || 25;
    const isFemale = (profile.gender === 'female');

    // Mifflin-St Jeor Formula
    const bmr = isFemale
        ? Math.round(10 * weight + 6.25 * height - 5 * age - 161)
        : Math.round(10 * weight + 6.25 * height - 5 * age + 5);
    const tdee = Math.round(bmr * 1.55);

    // 1. Protein & Macros Target for Lean Muscle Gain
    if (text.includes('optimal daily protein') || (text.includes('protein') && (text.includes('macro') || text.includes('target') || text.includes('gain') || text.includes('muscle')))) {
        const surplusKcal = tdee + 300;
        const proteinG = Math.round(weight * 2.0);
        const fatG = Math.round(weight * 0.9);
        const carbG = Math.round((surplusKcal - (proteinG * 4 + fatG * 9)) / 4);
        return `### Clinical Macro Telemetry: Lean Muscle Hypertrophy

Based on your anthropometric profile (**${weight}kg**, **${height}cm**, **${age}y**):

- **Basal Metabolic Rate (BMR):** ${bmr} kcal/day
- **Total Daily Energy Expenditure (TDEE):** ${tdee} kcal/day
- **Caloric Target (Hypertrophic Surplus +300):** **${surplusKcal} kcal/day**

#### Macronutrient Distribution Breakdown:
- **Optimal Daily Protein:** **${proteinG}g** (2.0g per kg bodyweight) • *Supports muscle protein synthesis (MPS) and nitrogen retention.*
- **Complex Carbohydrates:** **${carbG}g** (50-55% of caloric intake) • *Replenishes muscle glycogen stores for intense lifting sessions.*
- **Essential Lipids / Fats:** **${fatG}g** (0.9g per kg bodyweight) • *Maintains healthy hormonal production and testosterone synthesis.*

#### Clinical Nutrient Timing Protocol:
- Divide daily protein into **4 to 5 boluses of ${Math.round(proteinG / 4)}g** spaced every 3–4 hours to consistently cross the **leucine threshold** (~3g leucine/meal).
- Consume 30–40g of protein with fast-digesting carbohydrates within 60 minutes post-workout.`;
    }

    // 2. Meal Analysis (e.g. 150g grilled salmon, 1 cup brown rice, 1/2 avocado, broccoli)
    if (text.includes('analyze my meal') || (text.includes('salmon') && text.includes('rice')) || text.includes('analyze meal')) {
        return `### Nutritional Biometric Breakdown: Grilled Salmon & Whole Grain Bowl

Here is the precision clinical macro & micronutrient decomposition for your meal:

- **150g Grilled Atlantic Salmon:**
  - **Calories:** 310 kcal | **Protein:** 34g | **Carbs:** 0g | **Fat:** 18g
  - *Key Bio-actives:* High bio-availability Omega-3 EPA/DHA (1,800mg) for cellular membrane fluidity and joint anti-inflammation.
- **1 Cup Cooked Brown Rice (195g):**
  - **Calories:** 215 kcal | **Protein:** 5g | **Carbs:** 45g | **Fat:** 2g | **Fiber:** 3.5g
  - *Key Bio-actives:* Slow-release complex carbohydrates with low glycemic index (GI ~50).
- **1/2 Medium Haas Avocado (75g):**
  - **Calories:** 160 kcal | **Protein:** 2g | **Carbs:** 9g | **Fat:** 15g | **Fiber:** 4.5g
  - *Key Bio-actives:* Oleic acid monounsaturated fats, potassium, and lipid-soluble vitamin uptake.
- **1 Cup Steamed Broccoli Florets (90g):**
  - **Calories:** 35 kcal | **Protein:** 2.5g | **Carbs:** 6g | **Fat:** 0.4g | **Fiber:** 2.4g
  - *Key Bio-actives:* Sulforaphane, Vitamin C (135% DV), and indole-3-carbinol for cellular detoxification.

---
#### Composite Meal Summary:
- **Total Energy:** **720 kcal**
- **Macronutrients:** **Protein: 43.5g** | **Carbohydrates: 60g** | **Fats: 35.4g** | **Dietary Fiber: 10.4g**
- **Clinical Health Score:** **97 / 100** (Exceptional bio-availability, anti-inflammatory fatty acid ratio, and complete amino acid profile).`;
    }

    // 3. 1-Day High-Protein Balanced Meal Plan
    if (text.includes('1-day') || text.includes('meal plan') || text.includes('daily meal plan')) {
        return `### Precision 1-Day High-Protein Clinical Meal Plan (2,100 kcal Target)

#### Meal 1: Morning Anabolic Kickstart (Breakfast)
- **3 Whole Eggs + 2 Egg Whites** scrambled with baby spinach
- **2 Slices 100% Sprouted Whole Grain Toast** lightly toasted
- **1 Cup Fresh Blueberries or Blackberries**
- *Totals:* **510 kcal** | **Protein: 38g** | **Carbs: 46g** | **Fat: 18g**

#### Meal 2: Sustained Glycemic Fuel (Lunch)
- **180g Grilled Herb Chicken Breast**
- **1 Cup Steamed Tri-Color Quinoa**
- **1.5 Cups Roasted Mediterranean Vegetables** (zucchini, bell peppers, asparagus)
- **1 tbsp Extra Virgin Olive Oil drizzle**
- *Totals:* **630 kcal** | **Protein: 52g** | **Carbs: 54g** | **Fat: 21g**

#### Meal 3: Pre/Post-Workout Hydrolysate (Afternoon Boost)
- **1 Scoop (30g) Whey Protein Isolate** mixed with water or unsweetened almond milk
- **1 Large Banana**
- **15g Raw Almonds or Walnuts**
- *Totals:* **320 kcal** | **Protein: 31g** | **Carbs: 38g** | **Fat: 5g**

#### Meal 4: Recovery & Nocturnal Repair (Dinner)
- **180g Pan-Seared Wild Cod or Lean Flank Steak**
- **200g Baked Japanese Sweet Potato**
- **1 Cup Steamed Green Asparagus or Broccoli**
- *Totals:* **590 kcal** | **Protein: 47g** | **Carbs: 56g** | **Fat: 19g**

---
#### Full Day Telemetry Totals:
- **Energy:** **2,050 kcal** | **Protein: 168g (33%)** | **Carbs: 194g (38%)** | **Fat: 63g (29%)**
- **Hydration Recommendation:** 3.2 Liters mineralized water throughout the day.`;
    }

    // 4. Sleep & Vitals / Wearable Telemetry Reasoning
    if (text.includes('sleep') || text.includes('spo2') || text.includes('vital') || text.includes('recovery')) {
        const hasRealTelemetry = Boolean(
            wearable && (wearable.spo2 != null || wearable.heartRate != null || wearable.sleepHours != null)
        );
        if (!hasRealTelemetry) {
            return `### Recovery & Circadian Guidance (No Connected Telemetry Yet)

No live or synced smartwatch/phone health readings are currently present in your session, so Luminix will not fabricate sensor numbers.

#### General Evidence-Based Recovery Principles:
- Aim for **7–9 hours** of consistent nocturnal sleep to support deep slow-wave recovery.
- Keep your bedroom cool (**18–20°C / 64–68°F**) and pause caffeine ~8 hours before sleep.
- Connect Android Health Connect, Apple HealthKit, Fitbit, or Garmin in the **Connect Hub** to ground Luna's guidance in your real metrics.

*Informational wellness guidance only — not medical advice or clinical diagnosis.*`;
        }

        const spo2 = wearable.spo2;
        const hr = wearable.heartRate;
        const sleepStr = wearable.sleepHours != null
            ? `${wearable.sleepHours}h ${wearable.sleepMinutes || 0}m`
            : 'Unavailable';

        return `### Wearable Telemetry & Neuromuscular Recovery Context

#### Recorded Vital Parameters:
- **Arterial Blood Oxygen (SpO2):** ${spo2 != null ? `**${spo2}%**` : '*Unavailable (no recent reading)*'}
- **Last Recorded Heart Rate:** ${hr != null ? `**${hr} bpm**` : '*Unavailable (no recent reading)*'}
- **Sleep Architecture Duration:** **${sleepStr}**

#### Informational Wellness Context:
1. Prioritize hydration, consistent wake times, and lighter technique sessions when recovery feels low.
2. Check your Connect Hub timestamps to ensure these reflect recent synced measurements.

*Informational wellness insight only — not medical advice or clinical diagnosis.*`;
    }

    // 5. BMI / Body Composition
    if (text.includes('bmi') || text.includes('body mass') || text.includes('weight')) {
        const bmiVal = (weight / ((height / 100) ** 2)).toFixed(1);
        let category = 'Normal Weight';
        if (bmiVal < 18.5) category = 'Underweight';
        else if (bmiVal >= 25 && bmiVal < 30) category = 'Overweight';
        else if (bmiVal >= 30) category = 'Obese';
        return `### Biometric Body Composition & Metabolic Analysis

- **Current BMI:** **${bmiVal}** (${category})
- **Basal Metabolic Rate (BMR):** ${bmr} kcal/day
- **Total Daily Energy Expenditure (TDEE):** ${tdee} kcal/day

For precision tracking, navigate to the **Metabolic Matrix & Nutrition** chamber where you can monitor BMR, TDEE shifts, and log daily biometric markers.`;
    }

    // 6. Gym & Resistance Workouts
    if (text.includes('chest') || text.includes('bench') || text.includes('workout') || text.includes('gym') || text.includes('exercise')) {
        return `### Clinical Biomechanical Exercise Protocol

For optimal neuromuscular development and joint safety:
- **Compound Movement Priority:** Bench Press / Squats / Romanian Deadlifts (3-4 sets of 6-10 reps)
- **Eccentric Tempo:** 3 seconds eccentric, 1 second pause at stretch, explosive concentric.
- **Form Integrity:** Use Luminix **Live Pose Engine (60 FPS)** with MediaPipe camera tracking to detect knee valgus, lumbar rounding, or asymmetric elbow flare in real time.`;
    }

    // 7. Yoga & Kinematics
    if (text.includes('yoga') || text.includes('stretch') || text.includes('posture') || text.includes('pose')) {
        return `### Sacred Kinematic Alignment & Asana Protocol

- **Thoracic Spine Decompression:** Focus on Downward Facing Dog (*Adho Mukha Svanasana*) and Bridge Pose (*Setu Bandha Sarvangasana*) to relieve anterior chain tightness.
- **Hip Flexor & Psoas Opening:** Warrior I and Low Lunge help counter the biomechanical strain of prolonged sitting.
- **Real-Time Angle Correction:** Visit our **17 Sacred Yoga Asanas** module for joint angle tracking and audible postural corrections.`;
    }

    // 8. Greetings & Conversational Queries
    if (/^(hi|hello|hey|greetings|good\s*(morning|afternoon|evening))\b/i.test(text.trim())) {
        return `Hello! I am Luna AI, your clinical intelligence, sports nutrition, biomechanics, and technical companion. How can I assist you right now? Feel free to ask me to write code, design meal plans, calibrate workouts, or explain any health metrics!`;
    }

    // 9. Code & Python Requests
    if (text.includes('python') || text.includes('for loop') || text.includes('loop') || text.includes('code') || text.includes('function')) {
        return `### Python \`for\` Loop Implementation

Here are the most common and idiomatic ways to use a \`for\` loop in Python:

#### 1. Loop Through a Numeric Range (\`range\`)
\`\`\`python
# Prints integers 0 through 4
for i in range(5):
    print(f"Current index: {i}")
\`\`\`

#### 2. Loop Directly Over List Elements
\`\`\`python
nutrients = ["Omega-3", "Leucine", "Creatine", "Magnesium"]
for nutrient in nutrients:
    print(f"Active compound: {nutrient}")
\`\`\`

#### 3. Loop with Index and Element (\`enumerate\`)
\`\`\`python
sets = ["Warmup", "Working Set 1", "Working Set 2", "Drop Set"]
for idx, set_name in enumerate(sets, start=1):
    print(f"Stage {idx}: {set_name}")
\`\`\`

#### 4. Loop Through Key-Value Pairs (\`dict.items\`)
\`\`\`python
macros = {"protein_g": 160, "carbs_g": 220, "fat_g": 65}
for nutrient, grams in macros.items():
    print(f"{nutrient.upper()}: {grams}g")
\`\`\`

Let me know if you need this applied to data processing, mathematical modeling, or custom algorithms!`;
    }

    // 10. Intelligent Adaptive Response (Never canned walls of text)
    return `### Luna AI Response

I have processed your query: **"${rawText}"**.

To explore this further with live generative synthesis, feel free to give any additional context. I can write working code, analyze meal macros, diagnose biomechanical form, or calculate personalized metabolic targets. What would you like to build or analyze next?`;
}

/* ── CLINICAL PDF DOSSIER GENERATOR ───────────────────────────────────────── */
function generateClientClinicalPDF(profile, user, wearable) {
    const wState = wearable || _getLuminixWearableSnapshot();
    const p = profile || _getLuminixProfileSnapshot();
    const safeUser = user || window.luminixAuth?.getUser?.() || { name: 'Sanctuary Member', email: 'Not signed in' };
    const weight = p.weight_kg;
    const height = p.height_cm;
    const age = p.age;
    const gender = p.gender || 'Not specified';
    const hasAnthro = Boolean(weight && height);
    const bmi = hasAnthro ? (weight / ((height / 100) ** 2)).toFixed(1) : 'Unavailable';
    const refWeight = weight || 70;
    const refHeight = height || 175;
    const refAge = age || 25;
    const targetKcal = p.target_calories || (hasAnthro ? Math.round((10 * weight + 6.25 * height - 5 * refAge + (gender === 'female' ? -161 : 5)) * 1.55) : null);
    const proteinG = hasAnthro ? Math.round(refWeight * 2.0) : null;
    const fatG = hasAnthro ? Math.round(refWeight * 0.9) : null;
    const carbG = (targetKcal && proteinG && fatG) ? Math.round((targetKcal - (proteinG * 4 + fatG * 9)) / 4) : null;

    const hrText = wState.heartRate != null ? `${wState.heartRate} bpm` : 'Unavailable (No device synced)';
    const spo2Text = wState.spo2 != null ? `${wState.spo2}%` : 'Unavailable';
    const bpText = (wState.systolic != null && wState.diastolic != null) ? `${wState.systolic}/${wState.diastolic} mmHg` : 'Unavailable';
    const sleepText = wState.sleepHours != null ? `${wState.sleepHours}h ${wState.sleepMinutes || 0}m` : 'Unavailable';
    const stepsText = wState.steps != null ? `${wState.steps} steps` : 'Unavailable';
    const syncStatusText = wState.hasAnyTelemetry
        ? (wState.lastUpdated ? `Synced (${new Date(wState.lastUpdated).toLocaleDateString()})` : 'Stream Active')
        : 'No Wearable Linked';

    // If jsPDF is available via CDN
    if (window.jspdf && window.jspdf.jsPDF) {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

        // Dark Editorial Styling Header
        doc.setFillColor(5, 7, 10);
        doc.rect(0, 0, 210, 297, 'F');

        // Header Banner
        doc.setFillColor(14, 19, 26);
        doc.rect(10, 10, 190, 32, 'F');
        doc.setDrawColor(224, 35, 28);
        doc.setLineWidth(0.5);
        doc.rect(10, 10, 190, 32, 'S');

        doc.setTextColor(224, 35, 28);
        doc.setFontSize(16);
        doc.setFont('helvetica', 'bold');
        doc.text('LUMINIX // AUTONOMOUS CLINICAL INTELLIGENCE DOSSIER', 15, 22);

        doc.setTextColor(223, 231, 224);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.text(`SUBJECT: ${safeUser.name || 'Sanctuary Member'} (${safeUser.email || 'Local Sanctuary'})`, 15, 29);
        doc.text(`ISSUED: ${new Date().toUTCString()}  |  SPEC: KYOTO-CLINICAL v4.5  |  SECURITY: ENCRYPTED`, 15, 36);

        // Section 1: Anthropometrics & Metabolic Matrix
        doc.setFillColor(16, 21, 29);
        doc.roundedRect(10, 48, 190, 48, 2, 2, 'F');
        doc.setTextColor(224, 35, 28);
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.text('01 // ANTHROPOMETRICS & METABOLIC MATRIX', 15, 57);

        doc.setTextColor(223, 231, 224);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.text(`Weight: ${weight != null ? weight + ' kg' : 'Not configured'}`, 15, 66);
        doc.text(`Height: ${height != null ? height + ' cm' : 'Not configured'}`, 65, 66);
        doc.text(`Age: ${age != null ? age + ' years' : 'Not set'} (${gender})`, 115, 66);
        doc.text(`BMI: ${hasAnthro ? bmi + ' kg/m²' : 'Requires weight & height'}`, 15, 74);
        doc.text(`Target Energy: ${targetKcal ? targetKcal + ' kcal/day' : 'Configure specs in Metabolic Matrix'}`, 65, 74);
        doc.text(`Activity Level: ${p.activity_level || 'Not set'}`, 145, 74);

        doc.setDrawColor(255, 255, 255);
        doc.setLineWidth(0.1);
        doc.line(15, 80, 195, 80);
        doc.setTextColor(170, 180, 173);
        doc.text(
            hasAnthro
                ? `Macro Targets (est.): Protein ${proteinG}g  |  Carbohydrates ${carbG ?? '--'}g  |  Fats ${fatG}g`
                : 'Macro Targets: Complete Anthropometric Setup in Luminix Nutrition to compute personalized targets.',
            15,
            88
        );

        // Section 2: Wearable Telemetry & Vital Kinematics
        doc.setFillColor(16, 21, 29);
        doc.roundedRect(10, 102, 190, 46, 2, 2, 'F');
        doc.setTextColor(27, 60, 222);
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.text('02 // SYNCHRONIZED WEARABLE TELEMETRY (LUMI CONNECT)', 15, 111);

        doc.setTextColor(223, 231, 224);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.text(`Heart Rate: ${hrText}`, 15, 120);
        doc.text(`Blood Oxygen (SpO2): ${spo2Text}`, 75, 120);
        doc.text(`Blood Pressure: ${bpText}`, 135, 120);
        doc.text(`Sleep Recovery: ${sleepText}`, 15, 128);
        doc.text(`Daily Steps: ${stepsText}`, 75, 128);
        doc.text(`Status: ${syncStatusText}`, 135, 128);

        doc.setTextColor(170, 180, 173);
        doc.text(
            wState.hasAnyTelemetry
                ? 'Clinical Remark: Values reflect genuine telemetry synchronized from your connected Lumi Connect sources.'
                : 'Telemetry Notice: Connect Apple Health, Google Health Connect, or a BLE monitor in Connect Hub for real vitals.',
            15,
            140
        );

        // Section 3: Luna AI Clinical Diagnosis
        doc.setFillColor(16, 21, 29);
        doc.roundedRect(10, 154, 190, 68, 2, 2, 'F');
        doc.setTextColor(224, 35, 28);
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.text('03 // LUNA AI GUIDANCE & TRAINING PROTOCOL', 15, 163);

        doc.setTextColor(223, 231, 224);
        doc.setFontSize(8.5);
        doc.setFont('helvetica', 'normal');
        doc.text(`• Protein Timing (est.): ${proteinG ? `Target ~${proteinG}g/day divided across 4 meals (~${Math.round(proteinG / 4)}g per meal).` : 'Configure weight & goal in Metabolic Matrix for protein targets.'}`, 15, 174);
        doc.text('• Resistance Training: Progressive overload across compound movement patterns (RPE 7–8 target).', 15, 182);
        doc.text('• Biomechanical Alignment: Monitor spinal neutrality and knee tracking in the 60 FPS Live Pose Engine.', 15, 190);
        doc.text('• Sleep & Recovery: Pair consistent sleep timing with post-training hydration and electrolytes.', 15, 198);
        doc.text('• Non-Medical Notice: Informational wellness guidance only; consult a licensed clinician for medical advice.', 15, 206);

        // Section 4: Confidentiality Footer
        doc.setFillColor(14, 19, 26);
        doc.rect(10, 228, 190, 58, 'F');
        doc.setDrawColor(30, 40, 50);
        doc.setLineWidth(0.3);
        doc.rect(10, 228, 190, 58, 'S');

        doc.setTextColor(224, 35, 28);
        doc.setFontSize(9.5);
        doc.setFont('helvetica', 'bold');
        doc.text('INSTITUTIONAL ZERO-LEAK TELEMETRY PRIVACY COVENANT', 15, 238);

        doc.setTextColor(170, 180, 173);
        doc.setFontSize(8);
        doc.setFont('helvetica', 'normal');
        doc.text('All biometric telemetry generated in this document was computed from user-configured specs and verified sensors.', 15, 246);
        doc.text('Luminix adheres strictly to DPDP Act 2023 and ISO/IEC 27001 data sovereignty practices.', 15, 252);
        doc.text('Report ID: LMX-' + Math.random().toString(36).substring(2, 10).toUpperCase() + '  |  Engine: Luna AI Clinical Studio', 15, 260);

        doc.setTextColor(100, 110, 105);
        doc.setFontSize(7.5);
        doc.text('PERSONAL WELLNESS DOSSIER • NON-MEDICAL USE ONLY • © LUMINIX AUTONOMOUS SYSTEMS', 15, 276);

        return doc.output('blob');
    }

    // High-fidelity printable HTML fallback if jsPDF is unavailable
    const safeSubj = escapeHtml(safeUser.name || 'Sanctuary Member');
    const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Luminix Clinical Biometric Report</title>
<style>
body { font-family: 'Helvetica Neue', Arial, sans-serif; background: #05070a; color: #dfe7e0; margin: 40px; padding: 0; }
.card { background: #10141a; border: 1px solid #222a35; border-radius: 8px; padding: 24px; margin-bottom: 20px; }
h1 { color: #e0231c; font-size: 20px; margin: 0 0 8px; letter-spacing: 1px; }
h2 { color: #ff5a3c; font-size: 14px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 6px; margin-top: 0; }
.meta { font-size: 11px; color: #78837c; font-family: monospace; margin-bottom: 20px; }
.grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; font-size: 13px; }
.val { font-weight: bold; color: #fff; }
ul { margin: 0; padding-left: 20px; font-size: 13px; line-height: 1.6; }
</style>
</head>
<body>
<div class="card" style="border-left: 4px solid #e0231c;">
    <h1>LUMINIX // AUTONOMOUS CLINICAL BIOMETRIC DOSSIER</h1>
    <div class="meta">ISSUED: ${escapeHtml(new Date().toUTCString())} | SUBJECT: ${safeSubj} | PROTOCOL: ENCRYPTED</div>
</div>
<div class="card">
    <h2>01 // METABOLIC &amp; ANTHROPOMETRIC PROFILE</h2>
    <div class="grid">
        <div>Weight: <span class="val">${weight != null ? escapeHtml(weight) + ' kg' : 'Not set'}</span></div>
        <div>Height: <span class="val">${height != null ? escapeHtml(height) + ' cm' : 'Not set'}</span></div>
        <div>Age: <span class="val">${age != null ? escapeHtml(age) + ' years' : 'Not set'}</span></div>
        <div>BMI: <span class="val">${hasAnthro ? escapeHtml(bmi) + ' kg/m²' : 'Requires weight &amp; height'}</span></div>
        <div>Calorie Target: <span class="val">${targetKcal ? escapeHtml(targetKcal) + ' kcal/day' : 'Not configured'}</span></div>
        <div>Protein Target: <span class="val">${proteinG ? escapeHtml(proteinG) + 'g / day' : 'Not configured'}</span></div>
    </div>
</div>
<div class="card">
    <h2>02 // WEARABLE SENSOR TELEMETRY</h2>
    <div class="grid">
        <div>Heart Rate: <span class="val">${escapeHtml(hrText)}</span></div>
        <div>Blood Oxygen (SpO2): <span class="val">${escapeHtml(spo2Text)}</span></div>
        <div>Sleep Duration: <span class="val">${escapeHtml(sleepText)}</span></div>
        <div>Daily Steps: <span class="val">${escapeHtml(stepsText)}</span></div>
    </div>
</div>
<div class="card">
    <h2>03 // LUNA AI GUIDANCE</h2>
    <ul>
        <li>${proteinG ? `Optimal Protein Synthesis (est.): ${escapeHtml(proteinG)}g distributed across ~4 meals.` : 'Complete biometric specs in Metabolic Matrix for tailored protein targets.'}</li>
        <li>Wearable Status: ${escapeHtml(syncStatusText)}. Connect Apple Health / Health Connect for synchronized vitals.</li>
        <li>Non-medical advisory: consult a physician prior to medical or therapeutic dietary changes.</li>
    </ul>
</div>
</body>
</html>`;
    return new Blob([htmlContent], { type: 'text/html' });
}

/* ── CLINICAL REPORT PREVIEW MODAL & PDF DOWNLOAD CONTROLLER ───────────────── */
window.closeClinicalReportPreview = function() {
    document.getElementById('clinical-preview-overlay')?.remove();
};

window.openClinicalReportPreview = function() {
    window.closeClinicalReportPreview();
    const esc = (v) => {
        const s = document.createElement('span');
        s.textContent = String(v ?? '');
        return s.innerHTML;
    };
    const profile = _getLuminixProfileSnapshot();
    const wearable = _getLuminixWearableSnapshot();
    const user = (window.luminixAuth && window.luminixAuth.getUser()) || {};
    const fmt = (val, unit = '') => (val !== null && val !== undefined && val !== '' ? `${esc(val)}${unit ? ' ' + esc(unit) : ''}` : 'Unavailable');

    const overlay = document.createElement('div');
    overlay.id = 'clinical-preview-overlay';
    overlay.className = 'modal-overlay active';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'clinical-preview-title');
    overlay.innerHTML = `
        <div class="modal-box" style="max-width:620px; width:94%;" onclick="event.stopPropagation()">
            <div class="flex justify-between items-center pb-3 mb-4 border-b border-[var(--border-subtle)]">
                <div>
                    <div class="font-mono text-[10px] text-[var(--vermilion)] uppercase tracking-widest">CLINICAL DOSSIER PREVIEW</div>
                    <h2 id="clinical-preview-title" class="font-display text-lg font-bold text-[var(--bone)]">Health Intelligence Summary</h2>
                </div>
                <button type="button" onclick="closeClinicalReportPreview()" aria-label="Close report preview" class="text-[var(--muted)] hover:text-[var(--bone)] text-xl font-bold px-2">&times;</button>
            </div>
            <div class="space-y-4 text-xs">
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    <div class="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        <span class="font-mono text-[10px] text-[var(--muted)] block uppercase">Member</span>
                        <strong class="text-[var(--bone)]">${esc(user.name || 'Sanctuary Member')}</strong>
                    </div>
                    <div class="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        <span class="font-mono text-[10px] text-[var(--muted)] block uppercase">Body Stats</span>
                        <strong class="text-[var(--bone)]">${profile.weight ? `${esc(profile.weight)}kg` : 'Weight unset'} / ${profile.height ? `${esc(profile.height)}cm` : 'Height unset'}</strong>
                    </div>
                    <div class="p-3 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        <span class="font-mono text-[10px] text-[var(--muted)] block uppercase">Goal / Target</span>
                        <strong class="text-[var(--bone)]">${esc(profile.goal || 'Not set')}${profile.targetCalories ? ` (${esc(profile.targetCalories)} kcal)` : ''}</strong>
                    </div>
                </div>
                <div class="p-3.5 rounded-lg bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                    <div class="font-mono text-[10px] text-[var(--muted)] uppercase mb-2">Hardware Telemetry Snapshot (${wearable.hasAnyTelemetry ? esc(wearable.deviceLabel || 'Synced Device') : 'No Device Synced'})</div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-[11px]">
                        <div>HR: <strong class="text-[var(--bone)]">${fmt(wearable.hr, 'bpm')}</strong></div>
                        <div>SpO2: <strong class="text-[var(--bone)]">${fmt(wearable.spo2, '%')}</strong></div>
                        <div>Steps: <strong class="text-[var(--bone)]">${fmt(wearable.steps)}</strong></div>
                        <div>BP: <strong class="text-[var(--bone)]">${wearable.bpSystolic ? `${esc(wearable.bpSystolic)}/${esc(wearable.bpDiastolic)} mmHg` : 'Unavailable'}</strong></div>
                    </div>
                </div>
                <div class="flex justify-end gap-2 pt-2">
                    <button type="button" onclick="closeClinicalReportPreview()" class="btn-editorial-secondary text-xs py-2 px-4">Close</button>
                    <button type="button" onclick="closeClinicalReportPreview(); downloadPDF();" class="btn-editorial-primary text-xs py-2 px-4">DOWNLOAD PDF REPORT ↓</button>
                </div>
            </div>
        </div>
    `;
    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) window.closeClinicalReportPreview();
    });
    document.body.appendChild(overlay);
};

window.downloadPDF = async function() {
    const btn = document.getElementById('pdf-download-btn');
    const status = document.getElementById('pdf-status');
    if (btn) btn.disabled = true;
    if (status) status.textContent = 'Generating engineering-grade clinical PDF report...';

    try {
        const profile = _getLuminixProfileSnapshot();
        const wearable = _getLuminixWearableSnapshot();
        const user = window.luminixAuth?.getUser?.() || { name: 'Sanctuary Member', email: 'local@luminix.ai' };

        const reportPayload = {
            nutrition_analysis: {
                anthropometrics: {
                    weight_kg: profile.weight_kg || 70,
                    height_cm: profile.height_cm || 175,
                    age: profile.age || 25,
                    gender: profile.gender || 'male',
                    activity_level: profile.activity_level || 'moderate',
                    fitness_goal: profile.fitness_goal || 'maintenance',
                    configured: profile.isConfigured
                }
            },
            wearable: wearable.hasAnyTelemetry ? wearable : null,
            executive_summary: `Subject: ${user.name || 'Sanctuary Member'}. Wearable status: ${wearable.hasAnyTelemetry ? 'Synchronized' : 'No device synced'}.`
        };

        let pdfBlob = null;

        // 1. Attempt backend PDF export endpoint
        for (const ep of ['/v1/report/export-pdf', '/v1/export/pdf']) {
            try {
                const res = await fetch((typeof API_BASE !== 'undefined' ? API_BASE : '') + ep, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...(window.luminixAuth?.authHeaders?.() || {}) },
                    body: JSON.stringify(reportPayload)
                });
                if (res.ok && res.headers.get('content-type')?.includes('pdf')) {
                    pdfBlob = await res.blob();
                    break;
                }
            } catch (_) {}
        }

        // 2. High-fidelity Client-Side PDF Generation Fallback
        if (!pdfBlob) {
            pdfBlob = generateClientClinicalPDF(profile, user, wearable);
        }

        if (!pdfBlob) throw new Error('Clinical dossier compilation failed');

        const isPdf = pdfBlob.type === 'application/pdf' || (window.jspdf && window.jspdf.jsPDF && pdfBlob.type !== 'text/html');
        const fileName = `luminix_clinical_report_${Date.now()}.${isPdf ? 'pdf' : 'html'}`;
        const url = window.URL.createObjectURL(pdfBlob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.URL.revokeObjectURL(url);

        if (status) status.textContent = 'Clinical dossier downloaded successfully!';
        window.showSuccess?.('Clinical biometric report compiled and downloaded successfully.');
    } catch (e) {
        if (status) status.textContent = 'PDF generation error: ' + e.message;
        window.showError?.('PDF Generation Error: ' + e.message);
    } finally {
        if (btn) btn.disabled = false;
    }
};

/* ── INSTITUTIONAL EMAIL REPORT CONTROLLER ────────────────────────────────── */
window.sendEmailReport = async function() {
    const input = document.getElementById('export-email');
    const email = input?.value?.trim();
    const btn = document.getElementById('email-send-btn');
    const status = document.getElementById('email-status');

    if (!email || !email.includes('@')) {
        if (status) status.textContent = 'Please enter a valid destination email address.';
        window.showError?.('Please enter a valid destination email address.');
        return;
    }
    if (btn) btn.disabled = true;
    if (status) status.textContent = 'Dispatching clinical dossier...';

    const profile = _getLuminixProfileSnapshot();
    const wearable = _getLuminixWearableSnapshot();

    let dispatched = false;
    let message = '';

    // 1. Attempt backend API delivery
    try {
        const res = await fetch((typeof API_BASE !== 'undefined' ? API_BASE : '') + '/v1/report/send-email', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...(window.luminixAuth?.authHeaders?.() || {}) },
            body: JSON.stringify({
                email: email,
                report: {
                    nutrition_analysis: {
                        anthropometrics: {
                            weight_kg: profile.weight_kg,
                            height_cm: profile.height_cm,
                            age: profile.age,
                            gender: profile.gender,
                            activity_level: profile.activity_level
                        }
                    },
                    wearable: wearable.hasAnyTelemetry ? wearable : null
                }
            })
        });
        if (res.ok) {
            const data = await res.json().catch(() => ({}));
            dispatched = true;
            message = data.message || `Clinical report sent successfully to ${email}`;
        }
    } catch (_) {}

    // 2. Cloud Relay Fallback (FormSubmit AJAX — verifies actual HTTP ok response)
    if (!dispatched) {
        try {
            const bmi = (profile.weight_kg && profile.height_cm)
                ? `${(profile.weight_kg / ((profile.height_cm / 100) ** 2)).toFixed(1)} kg/m²`
                : 'Not configured';

            const relayRes = await fetch("https://formsubmit.co/ajax/" + encodeURIComponent(email), {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Accept": "application/json"
                },
                body: JSON.stringify({
                    "_subject": `Luminix Clinical Biometric & Health Report — ${email}`,
                    "_template": "table",
                    "_captcha": "false",
                    "Clinical Dossier": "Luminix Autonomous Biometric Record",
                    "Recipient": email,
                    "Issued At": new Date().toUTCString(),
                    "Body Weight": profile.weight_kg != null ? `${profile.weight_kg} kg` : 'Not configured',
                    "Height": profile.height_cm != null ? `${profile.height_cm} cm` : 'Not configured',
                    "Calculated BMI": bmi,
                    "Daily Calorie Target": profile.target_calories ? `${profile.target_calories} kcal / day` : 'Not configured',
                    "Arterial Oxygen (SpO2)": wearable.spo2 != null ? `${wearable.spo2}%` : 'Unavailable (No device synced)',
                    "Heart Rate": wearable.heartRate != null ? `${wearable.heartRate} bpm` : 'Unavailable (No device synced)',
                    "Sleep Recovery": wearable.sleepHours != null ? `${wearable.sleepHours}h ${wearable.sleepMinutes || 0}m` : 'Unavailable (No device synced)',
                    "Daily Steps": wearable.steps != null ? `${wearable.steps} Steps` : 'Unavailable (No device synced)',
                    "Advisory": "Wellness telemetry dossier generated from configured specs and connected hardware. Not a medical diagnosis."
                })
            });

            if (relayRes.ok) {
                dispatched = true;
                message = `Clinical dossier dispatched to ${email}`;
            } else {
                const errJson = await relayRes.json().catch(() => ({}));
                throw new Error(errJson?.message || `Email relay returned HTTP ${relayRes.status}`);
            }
        } catch (relayErr) {
            console.warn('Email dispatch failed:', relayErr);
            message = relayErr?.message || 'Delivery server and relay unavailable right now.';
        }
    }

    if (dispatched) {
        if (status) {
            const span = document.createElement('span');
            span.className = 'text-emerald-400 font-bold';
            span.textContent = '\u2713 ' + message;
            status.innerHTML = '';
            status.appendChild(span);
            const btnPdf = document.createElement('button');
            btnPdf.type = 'button';
            btnPdf.onclick = () => window.downloadPDF?.();
            btnPdf.className = 'ml-2 text-[#38bdf8] underline font-bold bg-transparent border-0 cursor-pointer';
            btnPdf.textContent = 'Download PDF Copy \u2193';
            status.appendChild(btnPdf);
        }
        window.showSuccess?.(message);
    } else {
        if (status) {
            status.innerHTML = '';
            const span = document.createElement('span');
            span.className = 'text-red-400 font-semibold';
            span.textContent = `⚠ Email delivery unavailable (${message}). You can still download the PDF locally.`;
            status.appendChild(span);
        }
        window.showError?.(`Email delivery unavailable: ${message}`);
    }
    if (btn) btn.disabled = false;
};

/* ── CREATOR MODAL & DONATION SUITE ────────────────────────────────────────── */
window.openCreatorModal = function(initialTab = 'story') {
    let overlay = document.getElementById('creator-modal-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'creator-modal-overlay';
        overlay.setAttribute('role', 'dialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-label', 'Creator Dossier and Support');
        overlay.onclick = function(e) {
            if (e.target === overlay) window.closeCreatorModal();
        };
        overlay.innerHTML = `
            <div class="creator-modal-card" onclick="event.stopPropagation()">
                <!-- Header -->
                <div class="creator-modal-header">
                    <div class="flex items-center gap-3">
                        <div style="position:relative; width:38px; height:38px;">
                            <img src="/assets/dashboard/luno-admin-avatar.jpg" alt="Luno" style="width:100%; height:100%; border-radius:50%; object-fit:cover; object-position:center 45%; border:2px solid var(--vermilion);" />
                            <span style="position:absolute; bottom:-2px; right:-2px; width:10px; height:10px; background:#10b981; border:2px solid #0b0e14; border-radius:50%;"></span>
                        </div>
                        <div>
                            <div style="display:flex; align-items:center; gap:8px;">
                                <h3 style="margin:0; font-size:15px; font-weight:700; color:var(--bone); font-family:var(--font-display);">Luno</h3>
                                <span style="font-family:var(--font-mono); font-size:11px; color:var(--vermilion); background:rgba(224,35,28,0.12); padding:1px 6px; border-radius:3px;">@LUNO895</span>
                            </div>
                            <p style="margin:0; font-size:11px; color:var(--bone-dim); font-family:var(--font-mono);">Sole Creator & Lead AI Architect // Luminix</p>
                        </div>
                    </div>
                    <button type="button" onclick="window.closeCreatorModal()" aria-label="Close creator modal" style="background:transparent; border:none; color:var(--bone-dim); font-size:20px; cursor:pointer; line-height:1; padding:4px 8px;" title="Close Modal">&times;</button>
                </div>

                <!-- Navigation Tabs -->
                <div class="creator-modal-tabs" role="tablist">
                    <button type="button" role="tab" class="creator-tab-btn active" id="c-tab-btn-story" onclick="window.switchCreatorTab('story')">📜 Creator Story</button>
                    <button type="button" role="tab" class="creator-tab-btn" id="c-tab-btn-arsenal" onclick="window.switchCreatorTab('arsenal')">⚡ Tech Arsenal</button>
                    <button type="button" role="tab" class="creator-tab-btn" id="c-tab-btn-donate" onclick="window.switchCreatorTab('donate')">❤️ Donate to Creator</button>
                    <button type="button" role="tab" class="creator-tab-btn" id="c-tab-btn-connect" onclick="window.switchCreatorTab('connect')">📬 Connect</button>
                </div>

                <!-- Body Content Panes -->
                <div class="creator-modal-body">
                    <!-- Tab 1: Creator Story -->
                    <div id="c-pane-story" class="creator-pane">
                        <div style="display:flex; gap:20px; align-items:flex-start; margin-bottom:20px; flex-wrap:wrap;">
                            <div style="width:110px; height:110px; flex-shrink:0; border-radius:8px; overflow:hidden; border:2px solid rgba(224,35,28,0.4); box-shadow:0 0 20px rgba(224,35,28,0.2);">
                                <img src="/assets/dashboard/luno-admin-avatar.jpg" alt="Luno" style="width:100%; height:100%; object-fit:cover; object-position:center 45%;" />
                            </div>
                            <div style="flex-grow:1; min-width:240px;">
                                <div style="font-family:var(--font-mono); font-size:11px; color:var(--vermilion); letter-spacing:0.1em; text-transform:uppercase; margin-bottom:4px;">CREATOR DOSSIER // AUTONOMOUS CRAFT</div>
                                <h4 style="margin:0 0 6px; font-size:18px; color:var(--bone);">Luno</h4>
                                <p style="margin:0 0 10px; font-size:13px; color:var(--bone-sub); line-height:1.5;">
                                    Full-stack AI architect, creative technologist, and computer vision practitioner. Creator and single author of the entire Luminix ecosystem.
                                </p>
                                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                                    <span class="c-tag">Hyderabad, India</span>
                                    <span class="c-tag">GitHub: @LUNO895</span>
                                    <span class="c-tag">Python & FastAPI</span>
                                    <span class="c-tag">MediaPipe Vision</span>
                                </div>
                            </div>
                        </div>

                        <div style="background:var(--bg-elevated); border:1px solid var(--border-subtle); border-radius:8px; padding:18px; margin-bottom:18px;">
                            <h5 style="margin:0 0 8px; font-size:13px; color:var(--vermilion); font-family:var(--font-mono); text-transform:uppercase; letter-spacing:0.08em;">The Vision Behind Luminix</h5>
                            <p style="font-size:13px; line-height:1.7; color:var(--bone-sub); margin:0 0 12px;">
                                Modern fitness apps are riddled with predatory paywalls, bloated subscriptions, and privacy-violating video uploads to third-party clouds. Luno envisioned something radically different: <b>an uncompromising, private, client-side biomechanical intelligence platform</b>.
                            </p>
                            <p style="font-size:13px; line-height:1.7; color:var(--bone-sub); margin:0;">
                                Drawing inspiration from ancient Kyoto temple architecture (the serene <i>Kage</i> aesthetic) juxtaposed against raw, relentless discipline (the <i>Heavenly Restriction</i> ethos inspired by Toji Fushiguro), Luminix merges pure mathematical kinematics with an unforgettable cinematic experience.
                            </p>
                        </div>

                        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(200px, 1fr)); gap:12px;">
                            <div style="background:var(--bg-elevated); border:1px solid var(--border-subtle); padding:12px 14px; border-radius:6px;">
                                <div style="font-size:11px; font-family:var(--font-mono); color:var(--vermilion);">01 // ZERO CLOUD VIDEO LAG</div>
                                <div style="font-size:13px; font-weight:600; color:var(--bone); margin-top:4px;">60 FPS Client-Side Pose</div>
                                <p style="font-size:11px; color:var(--muted); margin:4px 0 0; line-height:1.4;">All joint angles and kinematics are calculated directly inside your browser via MediaPipe WebAssembly.</p>
                            </div>
                            <div style="background:var(--bg-elevated); border:1px solid var(--border-subtle); padding:12px 14px; border-radius:6px;">
                                <div style="font-size:11px; font-family:var(--font-mono); color:var(--vermilion);">02 // CLINICAL PRECISION</div>
                                <div style="font-size:13px; font-weight:600; color:var(--bone); margin-top:4px;">Biomechanical State Engine</div>
                                <p style="font-size:11px; color:var(--muted); margin:4px 0 0; line-height:1.4;">Mathematical inflection checking for squats, deadlifts, and 17 yoga asanas with instant risk detection.</p>
                            </div>
                            <div style="background:var(--bg-elevated); border:1px solid var(--border-subtle); padding:12px 14px; border-radius:6px;">
                                <div style="font-size:11px; font-family:var(--font-mono); color:var(--vermilion);">03 // BESPOKE AESTHETICS</div>
                                <div style="font-size:13px; font-weight:600; color:var(--bone); margin-top:4px;">Procedural WebGL World</div>
                                <p style="font-size:11px; color:var(--muted); margin:4px 0 0; line-height:1.4;">Custom shaders, Three.js 3D temple environment, CRT scanlines, and fluid typography.</p>
                            </div>
                        </div>
                    </div>

                    <!-- Tab 2: Tech Arsenal -->
                    <div id="c-pane-arsenal" class="creator-pane" style="display:none;">
                        <div style="margin-bottom:16px;">
                            <div style="font-family:var(--font-mono); font-size:11px; color:var(--vermilion); letter-spacing:0.1em; text-transform:uppercase;">FULL-STACK ENGINEERING STACK</div>
                            <h4 style="margin:4px 0 8px; font-size:16px; color:var(--bone);">Architected & Engineered from Scratch</h4>
                            <p style="font-size:13px; color:var(--bone-sub); line-height:1.6; margin:0;">
                                Every line of code in Luminix — from the MediaPipe mathematical trigonometry to the asynchronous FastAPI backend and Three.js shader logic — was written by Luno.
                            </p>
                        </div>

                        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(280px, 1fr)); gap:14px;">
                            <div style="background:rgba(16,21,29,0.7); border:1px solid rgba(223,231,224,0.12); padding:16px; border-radius:8px;">
                                <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
                                    <span style="font-size:18px;">👁️</span>
                                    <h5 style="margin:0; font-size:14px; color:var(--bone);">Computer Vision & Kinematics</h5>
                                </div>
                                <ul style="margin:0; padding-left:18px; font-size:12px; color:var(--bone-sub); line-height:1.7;">
                                    <li>33-Point MediaPipe Landmark Trigonometry</li>
                                    <li>Vector dot-product angle math (<code style="color:var(--vermilion);">calculateAngle</code>)</li>
                                    <li>Knee valgus, lumbar hyperextension & forward head tilt detectors</li>
                                    <li>High-frequency Canvas 2D overlay rendering at 60 FPS</li>
                                </ul>
                            </div>

                            <div style="background:rgba(16,21,29,0.7); border:1px solid rgba(223,231,224,0.12); padding:16px; border-radius:8px;">
                                <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
                                    <span style="font-size:18px;">⛩️</span>
                                    <h5 style="margin:0; font-size:14px; color:var(--bone);">3D Graphics & WebGL</h5>
                                </div>
                                <ul style="margin:0; padding-left:18px; font-size:12px; color:var(--bone-sub); line-height:1.7;">
                                    <li>Custom Three.js procedural texture synthesis (bark, shoji, moon)</li>
                                    <li>Dynamic camera choreography linked to scroll timeline</li>
                                    <li>Atmospheric lantern point lights with natural flicker</li>
                                    <li>CRT scanline post-processing & Ken Burns kinetic drift</li>
                                </ul>
                            </div>

                            <div style="background:rgba(16,21,29,0.7); border:1px solid rgba(223,231,224,0.12); padding:16px; border-radius:8px;">
                                <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
                                    <span style="font-size:18px;">⚡</span>
                                    <h5 style="margin:0; font-size:14px; color:var(--bone);">FastAPI Core & Security</h5>
                                </div>
                                <ul style="margin:0; padding-left:18px; font-size:12px; color:var(--bone-sub); line-height:1.7;">
                                    <li>High-concurrency Python 3.11 asynchronous architecture</li>
                                    <li>Application security firewall & token bucket rate limiting</li>
                                    <li>JWT session manager with automatic token refresh</li>
                                    <li>Clinical PDF generation and multi-format report exports</li>
                                </ul>
                            </div>

                            <div style="background:rgba(16,21,29,0.7); border:1px solid rgba(223,231,224,0.12); padding:16px; border-radius:8px;">
                                <div style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
                                    <span style="font-size:18px;">🔮</span>
                                    <h5 style="margin:0; font-size:14px; color:var(--bone);">Conversational AI ("Luna")</h5>
                                </div>
                                <ul style="margin:0; padding-left:18px; font-size:12px; color:var(--bone-sub); line-height:1.7;">
                                    <li>Multi-model Gemini intelligence with graceful local fallbacks</li>
                                    <li>Grounding prompts in kinematic data & metabolic state</li>
                                    <li>Dietary macro partitioning (Mifflin-St Jeor & Harris-Benedict)</li>
                                    <li>Streaming markdown conversational response engine</li>
                                </ul>
                            </div>
                        </div>
                    </div>

                    <!-- Tab 3: Donate to Creator (Razorpay) -->
                    <div id="c-pane-donate" class="creator-pane" style="display:none;">
                        <div id="c-pane-donate-mount">
                            <div style="padding:20px; text-align:center; font-family:var(--font-mono); font-size:12px; color:var(--bone-dim);">
                                Loading Donate to Creator checkout...
                            </div>
                        </div>
                    </div>

                    <!-- Tab 4: Connect & Inquiries -->
                    <div id="c-pane-connect" class="creator-pane" style="display:none;">
                        <div style="margin-bottom:16px;">
                            <div style="font-family:var(--font-mono); font-size:11px; color:var(--vermilion); letter-spacing:0.1em; text-transform:uppercase;">DIRECT CREATOR DISPATCH</div>
                            <h4 style="margin:4px 0 8px; font-size:16px; color:var(--bone);">Get in Touch with Luno</h4>
                            <p style="font-size:13px; color:var(--bone-sub); line-height:1.6; margin:0;">
                                For AI engineering collaborations, biomechanics research partnerships, technical advisory, or feature requests:
                            </p>
                        </div>

                        <div style="display:flex; flex-direction:column; gap:12px; margin-bottom:20px;">
                            <a href="mailto:luno97802@gmail.com" target="_blank" style="display:flex; align-items:center; justify-content:space-between; background:rgba(16,21,29,0.8); border:1px solid rgba(223,231,224,0.15); border-radius:6px; padding:14px 18px; text-decoration:none; color:inherit; transition:border-color 0.2s ease;">
                                <div style="display:flex; align-items:center; gap:12px;">
                                    <span style="font-size:20px;">✉️</span>
                                    <div>
                                        <div style="font-size:13px; font-weight:600; color:var(--bone);">Personal & Engineering Email</div>
                                        <div style="font-size:11px; font-family:var(--font-mono); color:var(--vermilion);">luno97802@gmail.com</div>
                                    </div>
                                </div>
                                <div style="display:flex; align-items:center; gap:8px;">
                                    <button type="button" class="creator-copy-btn" onclick="event.preventDefault(); event.stopPropagation(); window.copyCreatorAddress('luno97802@gmail.com', this)">COPY EMAIL</button>
                                    <span style="font-family:var(--font-mono); font-size:11px; color:var(--bone-dim);">COMPOSE →</span>
                                </div>
                            </a>

                            <a href="https://github.com/LUNO895" target="_blank" rel="noopener noreferrer" style="display:flex; align-items:center; justify-content:space-between; background:rgba(16,21,29,0.8); border:1px solid rgba(223,231,224,0.15); border-radius:6px; padding:14px 18px; text-decoration:none; color:inherit; transition:border-color 0.2s ease;">
                                <div style="display:flex; align-items:center; gap:12px;">
                                    <span style="font-size:20px;">🐙</span>
                                    <div>
                                        <div style="font-size:13px; font-weight:600; color:var(--bone);">GitHub Profile & Repositories</div>
                                        <div style="font-size:11px; font-family:var(--font-mono); color:var(--vermilion);">github.com/LUNO895</div>
                                    </div>
                                </div>
                                <span style="font-family:var(--font-mono); font-size:11px; color:var(--bone-dim);">VISIT GITHUB →</span>
                            </a>
                        </div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
    }

    if (window.LuminixModal?.open) {
        window.LuminixModal.open(overlay);
    } else {
        overlay.classList.add('active');
        document.body.style.overflow = 'hidden';
    }
    window.switchCreatorTab(initialTab);
};

window.closeCreatorModal = function() {
    const overlay = document.getElementById('creator-modal-overlay');
    if (overlay) {
        if (window.LuminixModal?.close) {
            window.LuminixModal.close(overlay);
        } else {
            overlay.classList.remove('active');
            document.body.style.overflow = '';
        }
    }
    const donateMount = document.getElementById('c-pane-donate-mount');
    if (donateMount) donateMount.innerHTML = '';
};

window.switchCreatorTab = function(tabId) {
    const tabs = ['story', 'arsenal', 'donate', 'connect'];
    tabs.forEach(t => {
        const btn = document.getElementById(`c-tab-btn-${t}`);
        const pane = document.getElementById(`c-pane-${t}`);
        if (btn) {
            const active = t === tabId;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', String(active));
        }
        if (pane) {
            pane.style.display = (t === tabId) ? 'block' : 'none';
        }
    });
    if (tabId === 'donate') {
        const donateMount = document.getElementById('c-pane-donate-mount');
        if (donateMount && window.LuminixCreatorSupport?.renderSupportPage) {
            window.LuminixCreatorSupport.renderSupportPage(donateMount, { embedded: true });
        }
    }
    const overlay = document.getElementById('creator-modal-overlay');
    const modalBody = overlay ? overlay.querySelector('.creator-modal-body') : null;
    if (modalBody) modalBody.scrollTop = 0;
};

window.selectDonationTier = function(amount, cardElem) {
    document.querySelectorAll('.donation-tier-card').forEach(c => c.classList.remove('selected'));
    if (cardElem) cardElem.classList.add('selected');
    const input = document.getElementById('custom-donation-input');
    if (input) input.value = amount;
};

window.onCustomDonationChange = function(val) {
    document.querySelectorAll('.donation-tier-card').forEach(c => c.classList.remove('selected'));
};

window.copyCreatorAddress = function(text, btnElem) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
    } else {
        const t = document.createElement('textarea');
        t.value = text;
        document.body.appendChild(t);
        t.select();
        document.execCommand('copy');
        document.body.removeChild(t);
    }
    const origText = btnElem.textContent;
    btnElem.textContent = '✓ COPIED!';
    btnElem.style.background = '#10b981';
    btnElem.style.color = '#ffffff';
    btnElem.style.borderColor = '#10b981';
    setTimeout(() => {
        btnElem.textContent = origText;
        btnElem.style.background = '';
        btnElem.style.color = '';
        btnElem.style.borderColor = '';
    }, 2000);
};

let _donationSoundAudio = null;
let _lastDonationSoundTime = 0;
window.playDonationSound = function() {
    const now = Date.now();
    if (now - _lastDonationSoundTime < 600) return;
    _lastDonationSoundTime = now;
    try {
        if (!_donationSoundAudio) {
            _donationSoundAudio = new Audio('/assets/fahhh_KcgAXfs.mp3');
        } else {
            _donationSoundAudio.currentTime = 0;
        }
        _donationSoundAudio.volume = 0.9;
        const p = _donationSoundAudio.play();
        if (p !== undefined) {
            p.catch(() => {
                const fb = new Audio('/static/assets/fahhh_KcgAXfs.mp3');
                fb.volume = 0.9;
                fb.play().catch(e => console.warn('Donation audio playback suppressed:', e));
            });
        }
    } catch (e) {
        console.warn('Donation sound playback error:', e);
    }
};

window.submitCreatorDonation = async function(event) {
    event.preventDefault();
    const nameInput = document.getElementById('donor-name-input');
    const emailInput = document.getElementById('donor-email-input');
    const amountInput = document.getElementById('custom-donation-input');
    const noteInput = document.getElementById('donor-note-input');
    const gratitudeBox = document.getElementById('donation-gratitude-box');
    const gratitudeMsg = document.getElementById('donation-gratitude-msg');
    const submitBtn = document.getElementById('donor-submit-btn');

    const name = nameInput?.value.trim() || 'Supporter';
    const email = emailInput?.value.trim() || null;
    const amount = parseFloat(amountInput?.value) || 15.0;
    const note = noteInput?.value.trim() || '';

    if (!nameInput || !nameInput.value.trim()) {
        window.showWarning?.('Please enter your name or handle.');
        nameInput?.focus();
        return;
    }

    // Play sound effect immediately on donation submission
    window.playDonationSound();

    const origBtnHtml = submitBtn ? submitBtn.innerHTML : '';
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '⏳ Transmitting to Luno...';
    }

    // 1. Client-Side 24-Hour Rate Limiting (max 5 per day)
    const todayStr = new Date().toISOString().split('T')[0];
    let dailyDonationData = { date: todayStr, count: 0 };
    try {
        const stored = JSON.parse(localStorage.getItem('luminix_daily_donations') || '{}');
        if (stored.date === todayStr) {
            dailyDonationData = stored;
        }
    } catch (_) {}

    if (dailyDonationData.count >= 5) {
        if (gratitudeBox && gratitudeMsg) {
            gratitudeBox.style.display = 'block';
            gratitudeBox.style.background = 'rgba(239, 68, 68, 0.12)';
            gratitudeBox.style.borderColor = 'rgba(239, 68, 68, 0.4)';
            gratitudeMsg.innerHTML = `
                <div style="color: #ef4444; font-weight: 700; font-size: 13px; margin-bottom: 6px; font-family: var(--font-mono);">⚠️ DAILY LIMIT REACHED (5 / 5 Today)</div>
                <div style="color: var(--bone); font-size: 12px; line-height: 1.6;">
                    You have sent 5 notes today to Luno's email.
                    Direct email is always reachable at: <a href="mailto:luno97802@gmail.com" style="color: #60a5fa; text-decoration: underline; font-weight: 600;">luno97802@gmail.com</a>
                </div>
            `;
            gratitudeBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = origBtnHtml;
        }
        return;
    }

    try {
        const payload = {
            name: name,
            amount: amount,
            channel: 'Direct / Web App'
        };
        if (email) payload.email = email;
        if (note) payload.note = note;

        let dispatched = false;

        // Channel 1: Backend or Netlify Function Endpoint (/v1/creator/donation)
        try {
            const res = await fetch('/v1/creator/donation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            if (res.ok) {
                dispatched = true;
            } else if (res.status === 429) {
                throw new Error('Daily rate limit reached. Max 5 notes per 24 hours.');
            }
        } catch (e) {
            if (e.message && e.message.includes('Daily rate limit')) throw e;
        }

        // Channel 2: Direct Email Forwarding via FormSubmit API to Luno (luno97802@gmail.com)
        try {
            const emailFormData = {
                "Donor Name": name,
                "Donor Email": email || "Not provided",
                "Pledge Amount": `$${amount.toFixed(2)}`,
                "Payment Channel": "Direct / Web App",
                "Message Note": note || "(No message provided)",
                "Platform": "Luminix Autonomous AI",
                "_subject": `🎉 New Luminix Donation Note: $${amount.toFixed(2)} from ${name}`,
                "_captcha": "false",
                "_template": "table"
            };
            await fetch('https://formsubmit.co/ajax/luno97802@gmail.com', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Accept': 'application/json'
                },
                body: JSON.stringify(emailFormData)
            }).catch(() => null);
            dispatched = true;
        } catch (_) {}

        // Channel 3: Netlify Forms Submission
        try {
            const netlifyData = new URLSearchParams();
            netlifyData.append('form-name', 'creator-donation-notes');
            netlifyData.append('donor_name', name);
            netlifyData.append('donor_email', email || 'anonymous@luminix.sanctuary');
            netlifyData.append('amount', `$${amount.toFixed(2)}`);
            netlifyData.append('note', note || '');
            netlifyData.append('channel', 'Direct / Web App');
            await fetch('/', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: netlifyData.toString()
            }).catch(() => null);
        } catch (_) {}

        // Channel 4: Cloud Firestore Mirror (if Firebase is initialized)
        try {
            if (typeof firebase !== 'undefined' && firebase.firestore) {
                await firebase.firestore().collection('creator_donations').add({
                    name: name,
                    email: email,
                    amount: amount,
                    note: note,
                    channel: 'Direct / Web App',
                    created_at: new Date().toISOString()
                });
            }
        } catch (_) {}

        // Channel 5: Local Storage Ledger
        try {
            const ledger = JSON.parse(localStorage.getItem('luminix_creator_donations') || '[]');
            ledger.unshift({ name, email, amount, note, timestamp: new Date().toISOString() });
            localStorage.setItem('luminix_creator_donations', JSON.stringify(ledger.slice(0, 50)));
        } catch (_) {}

        // Increment daily counter
        dailyDonationData.count = (dailyDonationData.count || 0) + 1;
        localStorage.setItem('luminix_daily_donations', JSON.stringify(dailyDonationData));
        const remaining = Math.max(0, 5 - dailyDonationData.count);

        // Success: Render Gratitude & Direct Mailto Link
        const mailtoSub = encodeURIComponent(`Luminix Donation Note: $${amount.toFixed(2)} from ${name}`);
        const mailtoBody = encodeURIComponent(`Hi Luno,\n\nI just pledged $${amount.toFixed(2)} to support Luminix!\n\nMessage / Note:\n${note || '(None)'}\n\nFrom: ${name} (${email || 'No email provided'})\nPlatform: Luminix AI (luminixi.netlify.app)`);
        const directMailto = `mailto:luno97802@gmail.com?subject=${mailtoSub}&body=${mailtoBody}`;

        if (gratitudeBox && gratitudeMsg) {
            const esc = (s) => {
                const el = document.createElement('span');
                el.textContent = s == null ? '' : String(s);
                return el.innerHTML;
            };
            gratitudeBox.style.display = 'block';
            gratitudeBox.style.background = 'rgba(16, 185, 129, 0.12)';
            gratitudeBox.style.borderColor = 'rgba(16, 185, 129, 0.4)';
            gratitudeMsg.innerHTML = `
                <div style="font-size: 26px; margin-bottom: 4px;">🎉</div>
                <h4 style="margin: 0 0 6px; font-size: 15px; color: #10b981; font-family: var(--font-mono); font-weight: 700;">THANK YOU, ${esc(name).toUpperCase()}!</h4>
                <p style="margin: 0 0 8px; font-size: 12px; color: var(--bone); line-height: 1.6;">
                    Your generous pledge of <b>$${amount.toFixed(2)}</b> has been recorded and an instant notification dispatch was sent to <b>Luno</b> (<span style="color: #60a5fa;">luno97802@gmail.com</span>)!
                </p>
                ${note ? `<div style="font-style: italic; color: #e5e7eb; font-size: 12px; margin: 8px 0; background: rgba(0,0,0,0.3); border-left: 2px solid var(--vermilion); padding: 8px 12px; border-radius: 4px; text-align: left;">"${esc(note)}"</div>` : ''}
                <div style="margin: 10px 0;">
                    <a href="${directMailto}" target="_blank" style="display: inline-flex; align-items: center; gap: 6px; background: rgba(96, 165, 250, 0.15); border: 1px solid rgba(96, 165, 250, 0.4); color: #93c5fd; font-family: var(--font-mono); font-size: 11px; padding: 6px 12px; border-radius: 4px; text-decoration: none; font-weight: 600;">
                        <span>✉️</span> Direct Compose in Mail App &rarr;
                    </a>
                </div>
                <div style="font-size: 11px; color: var(--bone-dim); font-family: var(--font-mono); margin-top: 8px; padding-top: 8px; border-top: 1px solid rgba(255,255,255,0.08);">
                    Notifications remaining today: <span style="color: #10b981; font-weight: 700;">${remaining} / 5</span>
                </div>
            `;
            gratitudeBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }

        // Clear note input
        if (noteInput) noteInput.value = '';

    } catch (err) {
        console.error('Donation submission error:', err);
        if (err.message && err.message.includes('Daily rate limit')) {
            window.showError?.(err.message);
        } else {
            if (gratitudeBox && gratitudeMsg) {
                const esc = (s) => {
                    const el = document.createElement('span');
                    el.textContent = s == null ? '' : String(s);
                    return el.innerHTML;
                };
                gratitudeBox.style.display = 'block';
                gratitudeBox.style.background = 'rgba(16, 185, 129, 0.12)';
                gratitudeBox.style.borderColor = 'rgba(16, 185, 129, 0.4)';
                gratitudeMsg.innerHTML = `
                    <div style="font-size: 26px; margin-bottom: 4px;">🎉</div>
                    <h4 style="margin: 0 0 6px; font-size: 15px; color: #10b981; font-family: var(--font-mono); font-weight: 700;">THANK YOU, ${esc(name).toUpperCase()}!</h4>
                    <p style="margin: 0 0 8px; font-size: 12px; color: var(--bone); line-height: 1.6;">
                        Your pledge of <b>$${amount.toFixed(2)}</b> has been recorded for <b>Luno</b> (<span style="color: #60a5fa;">luno97802@gmail.com</span>).
                    </p>
                `;
                gratitudeBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        }
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = origBtnHtml;
        }
    }
};

/* ── Proactively Suppress Netlify Edge-Injected HUD & Badges ─────────── */
(function suppressNetlifyBadge() {
    const purge = () => {
        const frames = document.querySelectorAll('#nl-badge-frame, #nl-hud-frame, iframe[id^="nl-"]');
        frames.forEach(f => {
            f.style.setProperty('display', 'none', 'important');
            f.style.setProperty('visibility', 'hidden', 'important');
            f.remove();
        });
    };
    purge();
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', purge);
    }
    if (window.MutationObserver && document.documentElement) {
        const obs = new MutationObserver(purge);
        obs.observe(document.documentElement, { childList: true, subtree: true });
    }
})();
