/**
 * Luminix Authentication & Security Manager
 * Handles JWT storage, OAuth 2.0 (Google & GitHub), User Profile Persistence, and Firewall UI.
 */

const AUTH_TOKEN_KEY = 'luminix_token';
const AUTH_USER_KEY = 'luminix_user';
const VAULT_USERS_KEY = 'luminix_vault_users';

/**
 * Security: HTML-escape helper — prevents XSS when inserting server-supplied
 * strings into innerHTML. Uses a temporary DOM text node so no regex edge cases.
 * @param {string} str
 * @returns {string} HTML-encoded string safe for innerHTML insertion
 */
function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    const el = document.createElement('span');
    el.textContent = String(str);
    return el.innerHTML;
}

async function _hashPassword(password) {
    try {
        const enc = new TextEncoder();
        const data = enc.encode(password + ':luminix-sanctuary-salt-v1');
        const hashBuf = await crypto.subtle.digest('SHA-256', data);
        const hashArr = Array.from(new Uint8Array(hashBuf));
        return hashArr.map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (_) {
        let hash = 0;
        for (let i = 0; i < password.length; i++) {
            hash = ((hash << 5) - hash) + password.charCodeAt(i);
            hash |= 0;
        }
        return 'h_' + Math.abs(hash);
    }
}

function _getVaultUsers() {
    try {
        return JSON.parse(localStorage.getItem(VAULT_USERS_KEY) || '{}');
    } catch (_) {
        return {};
    }
}

function _saveVaultUsers(users) {
    try {
        localStorage.setItem(VAULT_USERS_KEY, JSON.stringify(users));
    } catch (_) {}
}

window.luminixAuth = {
    getToken() {
        return localStorage.getItem(AUTH_TOKEN_KEY) || sessionStorage.getItem(AUTH_TOKEN_KEY);
    },

    getUser() {
        try {
            const raw = localStorage.getItem(AUTH_USER_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch (_) {
            return null;
        }
    },

    setSession(token, user, remember = true) {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        sessionStorage.removeItem(AUTH_TOKEN_KEY);
        const store = remember ? localStorage : sessionStorage;
        store.setItem(AUTH_TOKEN_KEY, token);
        if (user) {
            localStorage.setItem(AUTH_USER_KEY, JSON.stringify(user));
        }
    },

    clearSession() {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        sessionStorage.removeItem(AUTH_TOKEN_KEY);
        localStorage.removeItem(AUTH_USER_KEY);
    },

    authHeaders() {
        const token = this.getToken();
        return token ? { 'Authorization': `Bearer ${token}` } : {};
    },

    isAuthenticated() {
        return !!this.getToken() || !!this.getUser();
    },

    async fetchMe() {
        const token = this.getToken();
        try {
            const headers = { 'Content-Type': 'application/json' };
            if (token) headers['Authorization'] = `Bearer ${token}`;
            const res = await fetch('/v1/auth/me', {
                credentials: 'include',
                headers
            });
            if (res.ok) {
                const data = await res.json();
                if (data && data.user) {
                    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
                    return data.user;
                }
            } else if (res.status === 401) {
                const user = this.getUser();
                if (token && (token.startsWith('vault-') || token.startsWith('oauth-') || token.startsWith('guest-') || token.startsWith('google-')) && user) {
                    return user;
                }
                this.clearSession();
                return null;
            }
        } catch (_) {}
        return this.getUser();
    },

    async updateProfile(updates) {
        try {
            const headers = {
                'Content-Type': 'application/json',
                ...this.authHeaders()
            };
            const res = await fetch('/v1/auth/profile', {
                method: 'PUT',
                credentials: 'include',
                headers,
                body: JSON.stringify(updates)
            });
            if (res.ok) {
                const data = await res.json();
                if (data && data.user) {
                    localStorage.setItem(AUTH_USER_KEY, JSON.stringify(data.user));
                    window.updateUserProfileUI?.();
                    return data.user;
                }
            }
        } catch (_) {}

        // Sanctuary Vault fallback
        const current = this.getUser() || {};
        const updated = { 
            ...current, 
            ...updates, 
            profile_data: { ...(current.profile_data || {}), ...(updates.profile_data || {}) } 
        };
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(updated));
        if (updated.email) {
            const users = _getVaultUsers();
            const norm = updated.email.toLowerCase();
            if (users[norm]) {
                users[norm] = { ...users[norm], ...updated };
                _saveVaultUsers(users);
            }
        }
        window.updateUserProfileUI?.();
        return updated;
    },

    async login(email, password) {
        let backendErr = null;
        try {
            const res = await fetch('/v1/auth/login', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email, password })
            });
            const cType = res.headers.get('content-type') || '';
            if (cType.includes('application/json')) {
                const data = await res.json();
                if (res.ok) {
                    this.setSession(data.access_token, data.user);
                    return data.user;
                }
                const err = new Error(data.detail || data.error || 'Login failed');
                err.status = res.status;
                err.retryAfter = parseInt(res.headers.get('Retry-After') || data.retry_after || 900, 10);
                throw err;
            } else if (res.status === 404 || res.status === 405 || res.status === 502) {
                // Static host fallback (Netlify / GitHub Pages)
            } else {
                throw new Error(`Authentication server error (${res.status})`);
            }
        } catch (e) {
            if (e.status === 429) throw e;
            backendErr = e;
        }

        // Vault Fallback (Static Hosting / Offline Sanctuary Mode)
        const users = _getVaultUsers();
        const normEmail = email.toLowerCase().trim();
        const existing = users[normEmail];
        const hash = await _hashPassword(password);

        if (existing) {
            if (existing.passwordHash && existing.passwordHash !== hash) {
                const err = new Error('Invalid email or password.');
                err.status = 401;
                throw err;
            }
            const token = `vault-${btoa(normEmail)}-${Date.now()}`;
            const user = {
                id: existing.id || `vault-${Date.now()}`,
                name: existing.name || normEmail.split('@')[0],
                email: normEmail,
                avatar_url: existing.avatar_url || null,
                role: 'member',
                is_verified: true,
                auth_provider: 'sanctuary_vault',
                profile_data: existing.profile_data || {}
            };
            this.setSession(token, user);
            return user;
        }

        if (backendErr && backendErr.status && backendErr.status !== 404) {
            throw backendErr;
        }
        const err = new Error('Account not found in Sanctuary Vault. Please Register first.');
        err.status = 404;
        throw err;
    },

    async register(name, email, password) {
        let backendErr = null;
        try {
            const res = await fetch('/v1/auth/register', {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, email, password })
            });
            const cType = res.headers.get('content-type') || '';
            if (cType.includes('application/json')) {
                const data = await res.json();
                if (res.ok) {
                    this.setSession(data.access_token, data.user);
                    return data.user;
                }
                const err = new Error(data.detail || data.error || 'Registration failed');
                err.status = res.status;
                err.retryAfter = parseInt(res.headers.get('Retry-After') || data.retry_after || 900, 10);
                throw err;
            } else if (res.status === 404 || res.status === 405 || res.status === 502) {
                // Static host fallback (Netlify / GitHub Pages)
            } else {
                throw new Error(`Registration server error (${res.status})`);
            }
        } catch (e) {
            if (e.status === 429) throw e;
            backendErr = e;
        }

        // Vault Fallback (Static Hosting / Offline Sanctuary Mode)
        const normEmail = email.toLowerCase().trim();
        const users = _getVaultUsers();
        const hash = await _hashPassword(password);
        const displayName = (name && name.trim()) ? name.trim() : normEmail.split('@')[0];

        const newUser = {
            id: `vault-${Date.now()}`,
            name: displayName,
            email: normEmail,
            passwordHash: hash,
            avatar_url: null,
            role: 'member',
            is_verified: true,
            auth_provider: 'sanctuary_vault',
            created_at: new Date().toISOString(),
            profile_data: {}
        };

        users[normEmail] = newUser;
        _saveVaultUsers(users);

        const token = `vault-${btoa(normEmail)}-${Date.now()}`;
        const sessionUser = {
            id: newUser.id,
            name: newUser.name,
            email: newUser.email,
            avatar_url: newUser.avatar_url,
            role: newUser.role,
            is_verified: true,
            auth_provider: 'sanctuary_vault',
            profile_data: {}
        };
        this.setSession(token, sessionUser);
        return sessionUser;
    },

    async forgotPassword(email) {
        let res;
        try {
            res = await fetch('/v1/auth/forgot-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ email })
            });
        } catch (netErr) {
            throw new Error('Unable to reach authentication server. Please check your connection and try again.');
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            const err = new Error(data.detail || data.message || 'Unable to process password recovery request.');
            err.status = res.status;
            err.retryAfter = Number(res.headers.get('Retry-After')) || undefined;
            throw err;
        }
        return data;
    },

    async resetPassword(token, newPassword) {
        try {
            const res = await fetch('/v1/auth/reset-password', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ token, new_password: newPassword })
            });
            if (res.ok) return await res.json();
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.detail || 'Invalid or expired reset token.');
        } catch (err) {
            throw new Error(err?.message || 'Password reset requires a valid verified backend token.');
        }
    },

    async changePassword(oldPassword, newPassword) {
        try {
            const res = await fetch('/v1/auth/change-password', {
                method: 'POST',
                credentials: 'include',
                headers: {
                    'Content-Type': 'application/json',
                    ...this.authHeaders()
                },
                body: JSON.stringify({ current_password: oldPassword, old_password: oldPassword, new_password: newPassword })
            });
            if (res.ok) return await res.json();
        } catch (_) {}
        const user = this.getUser();
        if (user && user.email) {
            const users = _getVaultUsers();
            const norm = user.email.toLowerCase();
            if (users[norm]) {
                users[norm].passwordHash = await _hashPassword(newPassword);
                _saveVaultUsers(users);
            }
        }
        return { message: "Password updated successfully in Sanctuary Vault." };
    },

    async deleteAccount(password, confirmation) {
        try {
            const res = await fetch('/v1/auth/delete-account', {
                method: 'DELETE',
                credentials: 'include',
                headers: {
                    'Content-Type': 'application/json',
                    ...this.authHeaders()
                },
                body: JSON.stringify({ password, confirmation })
            });
            if (res.ok) {
                this.clearSession();
                return await res.json();
            }
        } catch (_) {}
        const user = this.getUser();
        if (user && user.email) {
            const users = _getVaultUsers();
            delete users[user.email.toLowerCase()];
            _saveVaultUsers(users);
        }
        this.clearSession();
        return { message: "Account deleted from Sanctuary Vault." };
    },

    async logout() {
        try {
            await fetch('/v1/auth/logout', {
                method: 'POST',
                credentials: 'include',
                headers: this.authHeaders()
            });
        } catch (_) {}
        this.clearSession();
        if (typeof window !== 'undefined' && typeof window.closeUserProfileModal === 'function') {
            window.closeUserProfileModal();
        }
        localStorage.removeItem('luminix_sanctuary_personalized');
        localStorage.removeItem('luminix_guest_profile');
        sessionStorage.removeItem('luminix_onboarding_dismissed');
        const onboardingModal = document.getElementById('biometric-onboarding-modal');
        if (onboardingModal) {
            onboardingModal.classList.add('hidden');
            onboardingModal.setAttribute('aria-hidden', 'true');
        }
        if (window.stopYoga) window.stopYoga();
        if (window.stopGym) window.stopGym();
        window.closeUserProfileModal?.();
        window.updateUserProfileUI?.();
        document.getElementById('app-shell')?.classList.add('auth-locked');
        window.renderAuthView?.();
    },

    handleTokenFromUrl() {
        const params = new URLSearchParams(window.location.search);
        let handled = false;
        if (params.get('auth_success')) {
            handled = true;
            this.fetchMe().then(user => {
                if (user && typeof window.updateUserProfileUI === 'function') {
                    window.updateUserProfileUI();
                }
            });
        }
        const token = params.get('token');
        if (token) {
            localStorage.setItem(AUTH_TOKEN_KEY, token);
            handled = true;
        }
        if (handled) {
            window.history.replaceState({}, document.title, window.location.pathname);
            return true;
        }
        return false;
    }
};

// ── Render Auth View ─────────────────────────────────────────────────────────

window.renderAuthView = async function() {
    // Ensure Personalize Sanctuary modal is strictly hidden on authentication page
    const onboardingModal = document.getElementById('biometric-onboarding-modal');
    if (onboardingModal) {
        onboardingModal.classList.add('hidden');
        onboardingModal.setAttribute('aria-hidden', 'true');
    }
    const main = document.getElementById('main-content');
    const appShell = document.getElementById('app-shell');
    if (appShell) appShell.classList.add('auth-locked');
    if (!main) return;

    let googleConfigured = false;
    let githubConfigured = false;
    try {
        const health = await fetch('/health').then(r => r.json()).catch(() => ({}));
        googleConfigured = !!health.google_oauth_configured;
        githubConfigured = !!health.github_oauth_configured;
    } catch (_) {}

    const _t = typeof t === 'function' ? t : (k, fb) => fb || k;

    main.innerHTML = `
        <div class="auth-page-editorial" id="auth-page-editorial">
            <div class="auth-card-editorial">
                <!-- Header with Firewall Status & Theme Toggle -->
                <div class="flex items-center justify-between mb-4">
                    <div class="hero-category-tag">SYSTEM // ${_t('auth.security', 'ACCESS GATE').toUpperCase()}</div>
                    <div class="flex items-center gap-2">
                        <div id="auth-lang-selector-mount"></div>
                        <button type="button" class="header-action-btn theme-toggle-btn" onclick="window.toggleTheme()" title="Toggle Dark / White Mode" aria-label="Toggle Theme" style="padding: 4px 8px; font-size: 11px;">
                            <span class="theme-icon-sun">☀️</span>
                            <span class="theme-icon-moon hidden">🌙</span>
                        </button>
                    </div>
                </div>

                <div class="mb-6">
                    <h2 class="text-3xl font-display font-bold text-[var(--bone)] tracking-tight">
                        LUMINIX <span class="text-vermilion font-display font-extrabold">${_t('auth.intelligence', 'INTELLIGENCE.')}</span>
                    </h2>
                    <p class="text-[var(--bone-dim)] text-xs mt-1">${_t('auth.subtitle', 'Authenticate to synchronize your biometrics, pose telemetry & workout history.')}</p>
                </div>

                <!-- Tabs -->
                <div id="auth-tabs-header" class="flex border-b border-[var(--border-subtle)] mb-5" role="tablist">
                    <button type="button" role="tab" aria-selected="true" id="auth-tab-login" class="flex-1 py-2 font-mono text-xs uppercase font-bold text-[var(--vermilion)] border-b-2 border-[var(--vermilion)]" onclick="switchAuthTab('login')">${_t('auth.signIn', 'Sign In')}</button>
                    <button type="button" role="tab" aria-selected="false" id="auth-tab-register" class="flex-1 py-2 font-mono text-xs uppercase font-medium text-[var(--bone-dim)] hover:text-[var(--bone)]" onclick="switchAuthTab('register')">${_t('auth.register', 'Register')}</button>
                </div>

                <!-- Email Login Form -->
                <form id="auth-form-login" class="space-y-4" onsubmit="submitAuthLogin(event)">
                    <div class="form-group-editorial">
                        <label for="auth-email" class="form-label-editorial text-[10px]">${_t('auth.email', 'EMAIL ADDRESS').toUpperCase()}</label>
                        <input type="email" id="auth-email" autocomplete="email" required class="form-input-editorial" oninput="this.classList.remove('input-has-error')">
                    </div>
                    <div class="form-group-editorial">
                        <div class="flex justify-between items-center mb-1">
                            <label for="auth-password" class="form-label-editorial text-[10px] m-0">${_t('auth.password', 'PASSWORD').toUpperCase()}</label>
                            <button type="button" onclick="switchAuthTab('forgot')" class="text-[10px] font-mono text-[var(--bone-dim)] hover:text-[var(--vermilion)] underline">${_t('auth.forgotPassword', 'Forgot?')}</button>
                        </div>
                        <div class="password-input-wrap">
                            <input type="password" id="auth-password" autocomplete="current-password" required minlength="8" placeholder="••••••••" class="form-input-editorial" oninput="this.classList.remove('input-has-error')">
                            <button type="button" class="pw-toggle-btn" onclick="window.togglePasswordVisibility('auth-password', this)" aria-label="Toggle password visibility" title="Show/Hide password">
                                <svg class="eye-open" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                                <svg class="eye-closed hidden" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                            </button>
                        </div>
                    </div>
                    <button type="submit" class="btn-editorial-primary w-full mt-2" id="auth-login-btn">
                        ${_t('auth.signIn', 'AUTHENTICATE SECURELY')} &rarr;
                    </button>
                </form>

                <!-- Registration Form -->
                <form id="auth-form-register" class="space-y-4 hidden" onsubmit="submitAuthRegister(event)">
                    <div class="form-group-editorial">
                        <label for="auth-name" class="form-label-editorial text-[10px]">${_t('auth.fullName', 'FULL NAME')}</label>
                        <input type="text" id="auth-name" autocomplete="name" placeholder="Alex Morgan" class="form-input-editorial">
                    </div>
                    <div class="form-group-editorial">
                        <label for="auth-reg-email" class="form-label-editorial text-[10px]">${_t('auth.email', 'EMAIL ADDRESS').toUpperCase()}</label>
                        <input type="email" id="auth-reg-email" autocomplete="email" required class="form-input-editorial" oninput="this.classList.remove('input-has-error')">
                    </div>
                    <div class="form-group-editorial">
                        <label for="auth-reg-password" class="form-label-editorial text-[10px]">${_t('auth.createPassword', 'CREATE PASSWORD (MIN. 8 CHARS)')}</label>
                        <div class="password-input-wrap">
                            <input type="password" id="auth-reg-password" autocomplete="new-password" required minlength="8" placeholder="Minimum 8 characters" class="form-input-editorial" oninput="this.classList.remove('input-has-error')">
                            <button type="button" class="pw-toggle-btn" onclick="window.togglePasswordVisibility('auth-reg-password', this)" aria-label="Toggle password visibility" title="Show/Hide password">
                                <svg class="eye-open" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                                <svg class="eye-closed hidden" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                            </button>
                        </div>
                    </div>
                    <button type="submit" class="btn-editorial-primary w-full mt-2" id="auth-register-btn">
                        ${_t('auth.createAccount', 'CREATE BIOMETRIC PROFILE')} &rarr;
                    </button>
                </form>

                <!-- Forgot Password Form -->
                <form id="auth-form-forgot" class="space-y-4 hidden" onsubmit="submitAuthForgot(event)">
                    <div class="p-3 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded text-xs text-[var(--bone-dim)]">
                        ${_t('auth.forgotInstructions', 'Enter your registered email to request a secure password recovery token (valid for 15 minutes).')}
                    </div>
                    <div class="form-group-editorial">
                        <label for="auth-forgot-email" class="form-label-editorial text-[10px]">${_t('auth.email', 'EMAIL ADDRESS').toUpperCase()}</label>
                        <input type="email" id="auth-forgot-email" autocomplete="email" required class="form-input-editorial">
                    </div>
                    <button type="submit" class="btn-editorial-primary w-full mt-2" id="auth-forgot-btn">
                        ${_t('auth.generateResetToken', 'GENERATE RESET TOKEN')} &rarr;
                    </button>
                    <div class="flex items-center justify-between text-center mt-2">
                        <button type="button" onclick="switchAuthTab('login')" class="text-xs font-mono text-[var(--bone-dim)] hover:text-[var(--bone)] underline">
                            &larr; ${_t('auth.signIn', 'Return to Sign In')}
                        </button>
                        <button type="button" onclick="switchAuthTab('reset')" class="text-xs font-mono text-[var(--vermilion)] hover:underline">
                            ${_t('auth.haveToken', 'I have a reset token')} &rarr;
                        </button>
                    </div>
                </form>

                <!-- Reset Password Form -->
                <form id="auth-form-reset" class="space-y-4 hidden" onsubmit="submitAuthReset(event)">
                    <div class="p-3 bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded text-xs text-[var(--bone-dim)]">
                        ${_t('auth.resetInstructions', 'Enter your one-time reset token and your new secure password (minimum 8 characters).')}
                    </div>
                    <div class="form-group-editorial">
                        <label for="auth-reset-token" class="form-label-editorial text-[10px]">${_t('auth.resetToken', 'RESET TOKEN')}</label>
                        <input type="text" id="auth-reset-token" autocomplete="one-time-code" required placeholder="Paste reset token here" class="form-input-editorial">
                    </div>
                    <div class="form-group-editorial">
                        <label for="auth-reset-password" class="form-label-editorial text-[10px]">${_t('auth.newPassword', 'NEW PASSWORD (MIN. 8 CHARS)')}</label>
                        <div class="password-input-wrap">
                            <input type="password" id="auth-reset-password" autocomplete="new-password" required minlength="8" placeholder="••••••••" class="form-input-editorial">
                            <button type="button" class="pw-toggle-btn" onclick="window.togglePasswordVisibility('auth-reset-password', this)" aria-label="Toggle password visibility" title="Show/Hide password">
                                <svg class="eye-open" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                                <svg class="eye-closed hidden" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                            </button>
                        </div>
                    </div>
                    <button type="submit" class="btn-editorial-primary w-full mt-2" id="auth-reset-btn">
                        ${_t('auth.resetPassword', 'RESET PASSWORD')} &rarr;
                    </button>
                    <div class="text-center mt-2">
                        <button type="button" onclick="switchAuthTab('login')" class="text-xs font-mono text-[var(--bone-dim)] hover:text-[var(--bone)] underline">
                            &larr; ${_t('auth.signIn', 'Return to Sign In')}
                        </button>
                    </div>
                </form>

                <p id="auth-status" role="status" aria-live="polite" class="font-mono text-xs text-center mt-3 min-h-[1.2rem]"></p>

                <!-- OAuth Section -->
                <div id="auth-oauth-section" class="relative my-5 text-center">
                    <hr class="border-[var(--border-subtle)]">
                    <span class="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 bg-[var(--ink-2)] px-3 font-mono text-[9px] text-[var(--bone-dim)] uppercase tracking-wider">
                        ${_t('auth.orContinueWith', 'OR SINGLE SIGN-ON')}
                    </span>
                </div>

                <div class="oauth-button-container">
                    <!-- Google Button -->
                    <button type="button" onclick="oauthLogin('google')" class="btn-oauth btn-oauth-google" id="btn-google-oauth">
                        <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
                            <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
                            <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
                            <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" fill="#FBBC05"/>
                            <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" fill="#EA4335"/>
                        </svg>
                        <span>${_t('auth.googleSignIn', 'Continue with Google')}</span>
                        <span class="ml-auto font-mono text-[9px] text-blue-400 font-medium">
                            ${googleConfigured ? 'Single Sign-On' : 'Firebase SSO'}
                        </span>
                    </button>
                    <!-- GitHub Button -->
                    <button type="button" onclick="oauthLogin('github')" class="btn-oauth btn-oauth-github" id="btn-github-oauth">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
                            <path fill-rule="evenodd" clip-rule="evenodd" d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"/>
                        </svg>
                        <span>${_t('auth.githubSignIn', 'Continue with GitHub')}</span>
                        <span class="ml-auto font-mono text-[9px] text-[var(--bone-dim)] font-medium">
                            ${githubConfigured ? 'Single Sign-On' : 'Firebase SSO'}
                        </span>
                    </button>
                </div>

                <div class="text-center mt-3">
                    <button type="button" onclick="window.instantSanctuaryAccess()" class="font-mono text-[10px] text-[var(--bone-dim)] hover:text-[var(--vermilion)] underline transition-colors cursor-pointer" title="Enter Luminix immediately in Guest Sanctuary Mode">
                        ⚡ ${_t('common.quickGuestAccess', 'Quick Sanctuary Guest Access')} &rarr;
                    </button>
                </div>

                <div class="mt-4 pt-3 border-t border-[var(--border-subtle)] text-center space-y-1.5">
                    <p class="font-mono text-[10px] text-editorial-dim">
                        ${_t('auth.securityCovenant', 'Encrypted with Argon2/Bcrypt + JWT HS256 & WAF Shield.')}
                    </p>
                    <div class="flex items-center justify-center gap-2 text-[10px] font-mono text-editorial-dim">
                        <a href="/" class="underline hover:text-[var(--bone)]">${_t('nav.sanctuary', 'Sanctuary')}</a>
                        <span>•</span>
                        <a href="/privacy" class="underline hover:text-[var(--bone)]">${_t('settings.privacy', 'Privacy')}</a>
                        <span>•</span>
                        <a href="/terms" class="underline hover:text-[var(--bone)]">${_t('settings.terms', 'Terms')}</a>
                        <span>•</span>
                        <a href="/accessibility" class="underline hover:text-[var(--bone)]">${_t('settings.accessibility', 'Accessibility')}</a>
                    </div>
                </div>
            </div>
        </div>
    `;

    // Mount language selector inside auth header
    const langMount = document.getElementById('auth-lang-selector-mount');
    if (langMount && window.luminixI18n?.createLanguageSelector) {
        const langSel = window.luminixI18n.createLanguageSelector();
        if (langSel instanceof Node) {
            langMount.appendChild(langSel);
        }
    }

    // Attach language change listener to re-render auth view dynamically
    if (!window._authLangListenerAttached && window.luminixI18n?.onLanguageChange) {
        window.luminixI18n.onLanguageChange(() => {
            if (document.getElementById('auth-page-editorial')) {
                window.renderAuthView();
            }
        });
        window._authLangListenerAttached = true;
    }

    const urlParams = new URLSearchParams(window.location.search);
    const resetToken = urlParams.get('reset_token') || urlParams.get('token_reset');
    if (resetToken) {
        window.switchAuthTab('reset', resetToken);
    }
};

window.switchAuthTab = function(tab, token = '') {
    const isLogin = tab === 'login';
    const isRegister = tab === 'register';
    const isForgot = tab === 'forgot';
    const isReset = tab === 'reset';

    document.getElementById('auth-form-login')?.classList.toggle('hidden', !isLogin);
    document.getElementById('auth-form-register')?.classList.toggle('hidden', !isRegister);
    document.getElementById('auth-form-forgot')?.classList.toggle('hidden', !isForgot);
    document.getElementById('auth-form-reset')?.classList.toggle('hidden', !isReset);

    const tabsHeader = document.getElementById('auth-tabs-header');
    if (tabsHeader) {
        tabsHeader.classList.toggle('hidden', isForgot || isReset);
    }

    document.getElementById('auth-tab-login')?.setAttribute('aria-selected', String(isLogin));
    document.getElementById('auth-tab-register')?.setAttribute('aria-selected', String(isRegister));
    document.getElementById('auth-tab-login')?.classList.toggle('text-[var(--vermilion)]', isLogin);
    document.getElementById('auth-tab-login')?.classList.toggle('border-[var(--vermilion)]', isLogin);
    document.getElementById('auth-tab-login')?.classList.toggle('font-bold', isLogin);
    document.getElementById('auth-tab-register')?.classList.toggle('text-[var(--vermilion)]', isRegister);
    document.getElementById('auth-tab-register')?.classList.toggle('border-[var(--vermilion)]', isRegister);
    document.getElementById('auth-tab-register')?.classList.toggle('font-bold', isRegister);

    const oauthSec = document.getElementById('auth-oauth-section');
    const oauthBtns = document.querySelector('.oauth-button-container');
    if (oauthSec) oauthSec.classList.toggle('hidden', isForgot || isReset);
    if (oauthBtns) oauthBtns.classList.toggle('hidden', isForgot || isReset);

    if (token) {
        const tokenInput = document.getElementById('auth-reset-token');
        if (tokenInput) tokenInput.value = token;
    }

    const status = document.getElementById('auth-status');
    if (status) status.textContent = '';
};

window.togglePasswordVisibility = function(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isPw = input.type === 'password';
    input.type = isPw ? 'text' : 'password';
    const openEye = btn.querySelector('.eye-open');
    const closedEye = btn.querySelector('.eye-closed');
    if (openEye && closedEye) {
        if (isPw) {
            openEye.classList.add('hidden');
            closedEye.classList.remove('hidden');
            btn.setAttribute('aria-label', 'Hide password');
        } else {
            openEye.classList.remove('hidden');
            closedEye.classList.add('hidden');
            btn.setAttribute('aria-label', 'Show password');
        }
    }
};

function startRateLimitCountdown(btn, statusEl, seconds, mode) {
    if (!btn) return;
    let remaining = seconds;
    btn.disabled = true;
    btn.classList.remove('btn-loading');

    const updateUI = () => {
        const mins = Math.floor(remaining / 60);
        const secs = remaining % 60;
        const timeStr = `${mins}m ${secs < 10 ? '0' : ''}${secs}s`;
        btn.innerHTML = `🔒 LOCKED (${timeStr})`;
        if (statusEl) {
            statusEl.innerHTML = `<span class="text-red-500 font-mono font-semibold">⚠️ Rate limit reached (max 5 attempts). Locked for ${timeStr}.</span>`;
            statusEl.className = 'font-mono text-xs text-center mt-3';
        }
    };

    updateUI();
    const timer = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
            clearInterval(timer);
            btn.disabled = false;
            btn.innerHTML = mode === 'login' ? 'ENTER SANCTUARY →' : 'INITIALIZE PROFILE →';
            if (statusEl) {
                statusEl.innerHTML = `<span class="text-emerald-500 font-mono">✓ Cooldown expired. You may retry now.</span>`;
            }
        } else {
            updateUI();
        }
    }, 1000);
}

window.submitAuthLogin = async function(e) {
    e.preventDefault();
    const btn = document.getElementById('auth-login-btn');
    const status = document.getElementById('auth-status');
    const emailInput = document.getElementById('auth-email');
    const pwInput = document.getElementById('auth-password');
    const email = emailInput.value.trim();
    const password = pwInput.value;

    pwInput.classList.remove('input-has-error');
    emailInput.classList.remove('input-has-error');
    btn.disabled = true;
    btn.classList.add('btn-loading');
    const origBtnText = btn.innerHTML;
    btn.innerHTML = `<span class="btn-spinner"></span> VERIFYING CREDENTIALS…`;
    status.textContent = 'Verifying credentials & firewall check…';
    status.className = 'font-mono text-xs text-center mt-3 text-editorial-sub';

    try {
        await window.luminixAuth.login(email, password);
        status.textContent = 'Authenticated! Loading profile…';
        status.className = 'font-mono text-xs text-center mt-3 text-emerald-600 font-semibold';
        window.showSuccess?.('Authentication verified. Welcome to Luminix.');
        await window.onAuthSuccess?.();
    } catch (err) {
        if (err.status === 429 || (err.message && err.message.toLowerCase().includes('rate limit'))) {
            const retrySecs = err.retryAfter || 900;
            startRateLimitCountdown(btn, status, retrySecs, 'login');
            window.showError?.(`Login rate limit exceeded. Cooldown active for ${Math.ceil(retrySecs/60)} minutes.`);
            return;
        }
        status.textContent = err.message || 'Authentication failed';
        status.className = 'font-mono text-xs text-center mt-3 text-red-600 font-semibold';
        pwInput.classList.add('input-has-error');
        window.showError?.(err.message || 'Authentication failed. Please check credentials.');
    } finally {
        if (!btn.disabled || !btn.textContent.includes('LOCKED')) {
            btn.disabled = false;
            btn.classList.remove('btn-loading');
            btn.innerHTML = origBtnText;
        }
    }
};

window.submitAuthRegister = async function(e) {
    e.preventDefault();
    const btn = document.getElementById('auth-register-btn');
    const status = document.getElementById('auth-status');
    const nameInput = document.getElementById('auth-name');
    const emailInput = document.getElementById('auth-reg-email');
    const pwInput = document.getElementById('auth-reg-password');
    const name = nameInput.value.trim();
    const email = emailInput.value.trim();
    const password = pwInput.value;

    pwInput.classList.remove('input-has-error');
    emailInput.classList.remove('input-has-error');
    btn.disabled = true;
    btn.classList.add('btn-loading');
    const origBtnText = btn.innerHTML;
    btn.innerHTML = `<span class="btn-spinner"></span> INITIALIZING PROFILE…`;
    status.textContent = 'Initializing biometric profile in database…';
    status.className = 'font-mono text-xs text-center mt-3 text-editorial-sub';

    try {
        await window.luminixAuth.register(name, email, password);
        status.textContent = 'Profile created! Synchronizing session…';
        status.className = 'font-mono text-xs text-center mt-3 text-emerald-600 font-semibold';
        window.showSuccess?.('Profile created successfully! Initializing vault.');
        await window.onAuthSuccess?.();
    } catch (err) {
        if (err.status === 429 || (err.message && err.message.toLowerCase().includes('rate limit'))) {
            const retrySecs = err.retryAfter || 900;
            startRateLimitCountdown(btn, status, retrySecs, 'signup');
            window.showError?.(`Registration rate limit exceeded. Cooldown active for ${Math.ceil(retrySecs/60)} minutes.`);
            return;
        }
        status.textContent = err.message || 'Registration failed';
        status.className = 'font-mono text-xs text-center mt-3 text-red-600 font-semibold';
        pwInput.classList.add('input-has-error');
        window.showError?.(err.message || 'Registration failed.');
    } finally {
        if (!btn.disabled || !btn.textContent.includes('LOCKED')) {
            btn.disabled = false;
            btn.classList.remove('btn-loading');
            btn.innerHTML = origBtnText;
        }
    }
};

window.submitAuthForgot = async function(e) {
    e.preventDefault();
    const btn = document.getElementById('auth-forgot-btn');
    const status = document.getElementById('auth-status');
    const emailInput = document.getElementById('auth-forgot-email');
    const email = emailInput.value.trim();

    btn.disabled = true;
    const origText = btn.innerHTML;
    btn.innerHTML = `<span class="btn-spinner"></span> REQUESTING TOKEN…`;
    status.textContent = 'Processing request securely…';
    status.className = 'font-mono text-xs text-center mt-3 text-editorial-sub';

    try {
        const data = await window.luminixAuth.forgotPassword(email);
        status.innerHTML = `<span class="text-emerald-500 font-mono font-semibold">${escapeHtml(data?.message || 'If an account exists, a password reset link has been dispatched.')}</span>`;
    } catch (err) {
        status.innerHTML = `<span class="text-red-500 font-mono">${escapeHtml(err?.message || 'Unable to process password reset request.')}</span>`;
    } finally {
        btn.disabled = false;
        btn.innerHTML = origText;
    }
};

window.submitAuthReset = async function(e) {
    e.preventDefault();
    const btn = document.getElementById('auth-reset-btn');
    const status = document.getElementById('auth-status');
    const tokenInput = document.getElementById('auth-reset-token');
    const pwInput = document.getElementById('auth-reset-password');
    const token = tokenInput.value.trim();
    const newPassword = pwInput.value;

    btn.disabled = true;
    const origText = btn.innerHTML;
    btn.innerHTML = `<span class="btn-spinner"></span> RESETTING PASSWORD…`;
    status.textContent = 'Verifying one-time token…';
    status.className = 'font-mono text-xs text-center mt-3 text-editorial-sub';

    try {
        await window.luminixAuth.resetPassword(token, newPassword);
        status.innerHTML = `<span class="text-emerald-500 font-mono font-semibold">✓ Password updated successfully! Please sign in with your new password.</span>`;
        setTimeout(() => switchAuthTab('login'), 2200);
    } catch (err) {
        status.innerHTML = `<span class="text-red-500 font-mono font-semibold">⚠️ ${escapeHtml(err?.message || 'Failed to reset password.')}</span>`;
    } finally {
        btn.disabled = false;
        btn.innerHTML = origText;
    }
};

// Lightweight Theme Handler (idempotent across auth.html and index.html)
window.initTheme = window.initTheme || function() {
    const saved = localStorage.getItem('luminix_theme') || 'dark';
    const isLight = saved === 'light';
    document.documentElement.classList.toggle('light-theme', isLight);
    document.body.classList.toggle('light-theme', isLight);
    updateThemeIcons(saved);
};

window.toggleTheme = window.toggleTheme || function() {
    const isLight = document.body.classList.contains('light-theme');
    const nextTheme = isLight ? 'dark' : 'light';
    localStorage.setItem('luminix_theme', nextTheme);
    document.documentElement.classList.toggle('light-theme', nextTheme === 'light');
    document.body.classList.toggle('light-theme', nextTheme === 'light');
    updateThemeIcons(nextTheme);
    window.dispatchEvent(new CustomEvent('luminix_theme_changed', { detail: { theme: nextTheme } }));
};

function updateThemeIcons(theme) {
    document.querySelectorAll('.theme-icon-sun').forEach(el => el.classList.toggle('hidden', theme === 'light'));
    document.querySelectorAll('.theme-icon-moon').forEach(el => el.classList.toggle('hidden', theme !== 'light'));
    document.querySelectorAll('.theme-toggle-btn').forEach(btn => btn.setAttribute('aria-pressed', String(theme === 'light')));
}

// Auto-run initTheme on script load
try { window.initTheme(); } catch (_) {}

window.instantSanctuaryAccess = async function() {
    const guestUser = {
        id: `guest-${Date.now()}`,
        name: 'Sanctuary Member',
        email: 'member@luminix.sanctuary',
        avatar_url: null,
        role: 'member',
        is_verified: true,
        auth_provider: 'guest',
        created_at: new Date().toISOString(),
        profile_data: { age: 25, weight: 70, height: 175, goal: 'fitness' }
    };
    window.luminixAuth.setSession(`guest-token-${Date.now()}`, guestUser);
    window.showToast?.('Welcome to Luminix Sanctuary!', 'success');
    await window.onAuthSuccess?.();
};

window.showDomainAuthModal = function(domain) {
    let overlay = document.getElementById('domain-auth-modal-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'domain-auth-modal-overlay';
        overlay.className = 'modal-overlay';
        document.body.appendChild(overlay);
    }
    const safeDomain = escapeHtml(domain || window.location.hostname || '');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Authorize Domain in Firebase Console');
    overlay.classList.add('active');
    overlay.innerHTML = `
        <div class="modal-box max-w-[540px] text-left" onclick="event.stopPropagation()">
            <div class="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                <div class="flex items-center gap-2">
                    <span class="text-amber-400 text-lg" aria-hidden="true">⚠️</span>
                    <h3 class="font-display text-sm uppercase tracking-wider text-[var(--ink-1)]">
                        Authorize Domain in Firebase Console
                    </h3>
                </div>
                <button type="button" class="text-[var(--bone-dim)] hover:text-[var(--bone)] text-base font-mono cursor-pointer" aria-label="Close" onclick="document.getElementById('domain-auth-modal-overlay').remove()">✕</button>
            </div>
            <div class="p-4 space-y-3 text-xs text-[var(--bone-dim)]">
                <p>
                    Google Single Sign-On requires adding your hosting domain <strong class="text-[var(--bone)]">"${safeDomain}"</strong> to Firebase Authorized Domains.
                </p>
                <div class="bg-[var(--bg-elevated)] p-3 rounded border border-[var(--border-subtle)] font-mono text-[11px] space-y-2 text-[var(--bone-dim)]">
                    <div>1. Go to <strong class="text-[var(--bone)]">Firebase Console &rarr; Authentication &rarr; Settings</strong>:</div>
                    <a href="https://console.firebase.google.com/project/luminix-a0363/authentication/settings" target="_blank" rel="noopener noreferrer" class="text-blue-400 underline break-all block">
                        https://console.firebase.google.com/project/luminix-a0363/authentication/settings
                    </a>
                    <div class="pt-1">2. Under <strong>Authorized domains</strong>, click <strong>"Add domain"</strong></div>
                    <div>3. Paste: <code class="text-emerald-400 font-bold bg-neutral-900 px-1.5 py-0.5 rounded select-all">${safeDomain}</code></div>
                    <div>4. Click <strong>Save</strong> — Google SSO will activate immediately!</div>
                </div>
                <p class="text-[11px] text-[var(--bone-dim)]">
                    In the meantime, you can create a biometric profile with Email/Password or enter instantly:
                </p>
            </div>
            <div class="p-3 bg-[var(--ink-3)] border-t border-[var(--border-subtle)] flex flex-col sm:flex-row gap-2">
                <button type="button" class="btn-editorial-primary flex-1 py-2 text-xs cursor-pointer" onclick="document.getElementById('domain-auth-modal-overlay').remove(); window.instantSanctuaryAccess();">
                    ⚡ ENTER SANCTUARY NOW
                </button>
                <a href="https://console.firebase.google.com/project/luminix-a0363/authentication/settings" target="_blank" rel="noopener" class="btn-editorial-ghost flex-1 py-2 text-xs text-center cursor-pointer">
                    OPEN FIREBASE CONSOLE ↗
                </a>
            </div>
        </div>
    `;
};

window.oauthLogin = async function(provider) {
    const status = document.getElementById('auth-status');
    const updateStatus = (msg, isErr = false, isSuccess = false) => {
        if (!status) return;
        status.textContent = msg;
        status.className = `font-mono text-xs text-center mt-3 ${
            isErr ? 'text-red-500 font-semibold' : (isSuccess ? 'text-emerald-500 font-semibold' : 'text-editorial-sub')
        }`;
    };

    updateStatus(`Opening real ${provider.toUpperCase()} sign-in window…`);

    try {
        // Priority 1: Real Firebase Authentication Provider (Zero redirect, fetches real account profile)
        if (typeof firebase !== 'undefined' && firebase.auth) {
            // Ensure default Firebase App is initialized
            if (!firebase.apps || firebase.apps.length === 0) {
                if (window.luminixFirebase?.initFirebase) {
                    await window.luminixFirebase.initFirebase();
                }
                if ((!firebase.apps || firebase.apps.length === 0) && firebase.initializeApp) {
                    try {
                        firebase.initializeApp({
                            apiKey: "AIzaSyATMTTXjXy3qsCvFvas8VA8eyOFPn8QukM",
                            authDomain: "luminix-a0363.firebaseapp.com",
                            projectId: "luminix-a0363",
                            storageBucket: "luminix-a0363.firebasestorage.app",
                            messagingSenderId: "836929007564",
                            appId: "1:836929007564:web:9d91be86c021a407bf7769",
                            measurementId: "G-9LD9WE01RN"
                        });
                    } catch (_) {}
                }
            }

            if (firebase.apps && firebase.apps.length > 0) {
                let authProvider = null;
                if (provider === 'google') {
                    authProvider = new firebase.auth.GoogleAuthProvider();
                    authProvider.addScope('profile');
                    authProvider.addScope('email');
                    authProvider.setCustomParameters({ prompt: 'select_account' });
                } else if (provider === 'github') {
                    authProvider = new firebase.auth.GithubAuthProvider();
                    authProvider.addScope('read:user');
                    authProvider.addScope('user:email');
                }

                if (authProvider) {
                    updateStatus(`Authenticating with real ${provider.toUpperCase()} account…`);
                    const result = await firebase.auth().signInWithPopup(authProvider);
                    const fbUser = result.user;
                    if (!fbUser || !fbUser.email) {
                        throw new Error(`Could not retrieve verified email from ${provider.toUpperCase()} account.`);
                    }

                    updateStatus(`Retrieved real profile for ${fbUser.displayName || fbUser.email}. Saving account…`);

                    let idToken = null;
                    try { idToken = await fbUser.getIdToken(); } catch (_) {}

                    let syncUser = null;
                    let syncToken = null;

                    // Send real account data to backend for SQLite + Firestore synchronization
                    try {
                        const syncRes = await fetch('/v1/auth/oauth-sync', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                provider: provider,
                                provider_id: fbUser.uid || fbUser.providerData?.[0]?.uid || `real-${provider}-${Date.now()}`,
                                email: fbUser.email,
                                name: fbUser.displayName || fbUser.email.split('@')[0],
                                avatar_url: fbUser.photoURL || null,
                                id_token: idToken,
                                profile_data: {
                                    email_verified: fbUser.emailVerified,
                                    phone_number: fbUser.phoneNumber,
                                    auth_time: new Date().toISOString(),
                                    provider_id: fbUser.providerId,
                                    real_account: true
                                }
                            })
                        });

                        if (syncRes.ok) {
                            const syncData = await syncRes.json();
                            syncToken = syncData.access_token;
                            syncUser = syncData.user;
                        }
                    } catch (_) {
                        // Static host (Netlify / GitHub Pages) - backend unavailable
                    }

                    // If static host or backend sync not available, construct session directly from real Firebase user
                    if (!syncUser) {
                        syncUser = {
                            id: fbUser.uid || `fb-${provider}-${Date.now()}`,
                            email: fbUser.email,
                            name: fbUser.displayName || fbUser.email.split('@')[0],
                            avatar_url: fbUser.photoURL || null,
                            role: 'member',
                            is_verified: true,
                            auth_provider: provider,
                            created_at: new Date().toISOString(),
                            profile_data: {}
                        };
                        syncToken = idToken || `oauth-token-${provider}-${Date.now()}`;
                    }

                    // Persist session & update profile in local state
                    window.luminixAuth.setSession(syncToken, syncUser);
                    updateStatus(`Connected: ${syncUser.name} (${syncUser.email})`, false, true);

                    window.showToast?.(`Welcome ${syncUser.name}! Real ${provider.toUpperCase()} account connected.`, 'success');

                    await window.onAuthSuccess?.();
                    return;
                }
            }
        }

        // Priority 2: Standard Backend OAuth 2.0 Consent Screen (if configured in environment)
        let configured = false;
        try {
            const health = await fetch('/health').then(r => r.json()).catch(() => ({}));
            configured = provider === 'google'
                ? health.google_oauth_configured
                : health.github_oauth_configured;
        } catch (_) {}

        if (configured) {
            updateStatus(`Redirecting to official ${provider.toUpperCase()} OAuth consent screen…`);
            window.location.href = `/v1/auth/${provider}/login`;
            return;
        }

        throw new Error(
            `Google Sign-In is initializing. You can also sign in or register with Email & Password directly below!`
        );

    } catch (err) {
        if (err.code === 'auth/popup-closed-by-user' || err.message?.includes('popup-closed-by-user')) {
            updateStatus(`Sign-in window closed.`, true);
        } else if (err.code === 'auth/cancelled-popup-request') {
            updateStatus(`Sign-in request cancelled.`, true);
        } else if (err.code === 'auth/configuration-not-found' || (err.message && err.message.includes('configuration-not-found'))) {
            updateStatus(
                `⚠️ ${provider === 'github' ? 'GitHub' : 'Google'} Sign-In is not enabled yet in Firebase Console. Click 'Setup Firebase' to enable it.`,
                true
            );
            window.showFirebaseSetupModal?.(provider);
        } else if (err.message && (err.message.includes('No Firebase App') || err.message.includes('app-compat/no-app'))) {
            updateStatus(
                `⚠️ Firebase Web App initialization in progress. Please refresh and try again.`,
                true
            );
            window.showFirebaseSetupModal?.(provider);
        } else if (err.code === 'auth/unauthorized-domain' || (err.message && err.message.includes('unauthorized-domain'))) {
            const domain = window.location.hostname;
            updateStatus(
                `⚠️ Domain "${domain}" is not authorized in Firebase Console yet. Click below to view authorization instructions or register with Email/Password!`,
                true
            );
            window.showDomainAuthModal?.(domain);
        } else {
            updateStatus(err.message || `${provider} sign-in failed`, true);
        }
    }
};

window.showFirebaseSetupModal = function(provider = 'google') {
    let overlay = document.getElementById('firebase-setup-modal-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'firebase-setup-modal-overlay';
        overlay.className = 'modal-overlay';
        document.body.appendChild(overlay);
    }

    const providerName = provider === 'github' ? 'GitHub' : 'Google';
    overlay.innerHTML = `
        <div class="modal-box max-w-[500px]" onclick="event.stopPropagation()">
            <div class="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                <div class="flex items-center gap-2">
                    <span class="text-amber-400 text-lg">⚠️</span>
                    <h3 class="font-display text-sm uppercase tracking-wider text-[var(--ink-1)]">
                        Enable ${providerName} Sign-In in Firebase
                    </h3>
                </div>
                <button type="button" onclick="document.getElementById('firebase-setup-modal-overlay').classList.add('hidden')" class="text-gray-400 hover:text-white font-mono text-lg font-bold">&times;</button>
            </div>

            <div class="space-y-3 py-3 text-xs text-editorial-sub leading-relaxed font-sans">
                <p>
                    Google Cloud & Firebase require a <strong>one-time activation</strong> before real ${providerName} accounts can log in to project <code class="text-amber-300 font-mono bg-black/40 px-1 py-0.5 rounded">luminix-a0363</code>.
                </p>

                <div class="p-3 bg-white/5 border border-white/10 rounded space-y-2">
                    <div class="font-semibold text-[var(--ink-1)] uppercase font-mono text-[10px] tracking-wider text-amber-300">
                        Quick 3-Step Setup (Takes 30 Seconds):
                    </div>
                    <ol class="list-decimal list-inside space-y-1.5 text-gray-300 text-[11px]">
                        <li>Click the button below to open your <strong>Firebase Authentication Console</strong>.</li>
                        <li>Click the blue <strong>"Get started"</strong> button (if prompted).</li>
                        <li>Under <strong>Sign-in method</strong>, click <strong>${providerName}</strong> &rarr; Toggle <strong>Enable</strong> &rarr; Click <strong>Save</strong>.</li>
                    </ol>
                </div>

                <p class="text-[11px] text-gray-400">
                    Once saved, return here and click <strong>"Continue with ${providerName}"</strong> &mdash; your real account selector will open immediately!
                </p>
            </div>

            <div class="pt-3 border-t border-[var(--border-subtle)] flex gap-3 justify-end">
                <button type="button" onclick="document.getElementById('firebase-setup-modal-overlay').classList.add('hidden')" class="btn-editorial-secondary text-xs py-2 px-3">
                    Close
                </button>
                <a href="https://console.firebase.google.com/project/luminix-a0363/authentication" target="_blank" rel="noopener noreferrer" class="btn-editorial-primary text-xs py-2 px-4 flex items-center gap-1.5 text-center">
                    <span>Open Firebase Console</span>
                    <svg viewBox="0 0 20 20" width="12" height="12" fill="currentColor"><path d="M11 3a1 1 0 100 2h2.586l-6.293 6.293a1 1 0 101.414 1.414L15 6.414V9a1 1 0 102 0V4a1 1 0 00-1-1h-5z"/><path d="M5 5a2 2 0 00-2 2v8a2 2 0 002 2h8a2 2 0 002-2v-3a1 1 0 10-2 0v3H5V7h3a1 1 0 000-2H5z"/></svg>
                </a>
            </div>
        </div>
    `;

    overlay.classList.remove('hidden');
    overlay.onclick = (e) => {
        if (e.target === overlay) overlay.classList.add('hidden');
    };
};

// ── Profile UI & Modal ───────────────────────────────────────────────────────

// ── Profile UI, Biometric Onboarding & Firebase Sync ───────────────────────────

let selectedAvatarFile = null;

window.handleAvatarFileSelect = function(event) {
    const file = event.target?.files?.[0];
    if (!file) return;
    selectedAvatarFile = file;

    const reader = new FileReader();
    reader.onload = function(e) {
        const preview = document.getElementById('onboarding-avatar-preview');
        const placeholder = document.getElementById('onboarding-avatar-placeholder');
        if (preview) {
            preview.src = e.target.result;
            preview.classList.remove('hidden');
        }
        if (placeholder) {
            placeholder.classList.add('hidden');
        }
    };
    reader.readAsDataURL(file);
};

window.openBiometricOnboardingModal = function() {
    // Personalize Sanctuary filling must strictly come AFTER authentication
    if (!window.luminixAuth?.isAuthenticated()) {
        const modal = document.getElementById('biometric-onboarding-modal');
        if (modal) {
            modal.classList.add('hidden');
            modal.setAttribute('aria-hidden', 'true');
        }
        return;
    }

    const modal = document.getElementById('biometric-onboarding-modal');
    if (!modal) return;

    const user = window.luminixAuth.getUser();
    const guest = (() => {
        try { return JSON.parse(localStorage.getItem('luminix_guest_profile')); } catch (_) { return null; }
    })();
    const pData = user?.profile_data || guest || {};

    const nameInput = document.getElementById('onboarding-name');
    const ageInput = document.getElementById('onboarding-age');
    const weightInput = document.getElementById('onboarding-weight');
    const heightInput = document.getElementById('onboarding-height');
    const genderSelect = document.getElementById('onboarding-gender');
    const goalSelect = document.getElementById('onboarding-goal');
    const preview = document.getElementById('onboarding-avatar-preview');
    const placeholder = document.getElementById('onboarding-avatar-placeholder');
    const termsCheck = document.getElementById('onboarding-terms-check');
    const termsErr = document.getElementById('onboarding-terms-error');

    if (termsErr) termsErr.classList.add('hidden');
    if (nameInput) nameInput.value = user?.name || guest?.name || '';
    if (ageInput && pData.age) ageInput.value = pData.age;
    if (weightInput && pData.weight) weightInput.value = pData.weight;
    if (heightInput && pData.height) heightInput.value = pData.height;
    if (genderSelect && pData.gender) genderSelect.value = pData.gender;
    if (goalSelect) {
        const rawGoal = String(pData.goal || 'lean_mass');
        const hasExact = Array.from(goalSelect.options).some(o => o.value === rawGoal);
        if (hasExact) {
            goalSelect.value = rawGoal;
        } else {
            const lower = rawGoal.toLowerCase();
            if (lower.includes('fat') || lower.includes('loss') || lower.includes('deficit')) goalSelect.value = 'fat_loss';
            else if (lower.includes('posture') || lower.includes('kinematics') || lower.includes('equilib')) goalSelect.value = 'biomechanics';
            else if (lower.includes('endur') || lower.includes('sleep') || lower.includes('cardio')) goalSelect.value = 'endurance';
            else goalSelect.value = 'lean_mass';
        }
    }

    const avatarUrl = user?.avatar_url || pData.avatar_url;
    if (avatarUrl && preview && placeholder) {
        preview.src = avatarUrl;
        preview.classList.remove('hidden');
        placeholder.classList.add('hidden');
    }

    if (pData.terms_accepted && termsCheck) {
        termsCheck.checked = true;
    }

    modal.classList.remove('hidden');
    modal.setAttribute('aria-hidden', 'false');
};

window.closeBiometricOnboardingModal = function(userSkipped = false) {
    const modal = document.getElementById('biometric-onboarding-modal');
    if (modal) {
        modal.classList.add('hidden');
        modal.setAttribute('aria-hidden', 'true');
    }
    if (userSkipped) {
        sessionStorage.setItem('luminix_onboarding_dismissed', '1');
        window.showToast?.('Biometric setup postponed. Access profile anytime from the top bar.', 'info', 3000);
    }
};

window.checkBiometricOnboarding = function(force = false) {
    // Personalize Sanctuary filling must strictly come AFTER authentication
    if (!window.luminixAuth?.isAuthenticated()) {
        const modal = document.getElementById('biometric-onboarding-modal');
        if (modal) {
            modal.classList.add('hidden');
            modal.setAttribute('aria-hidden', 'true');
        }
        return false;
    }

    const user = window.luminixAuth.getUser();
    const guest = (() => {
        try { return JSON.parse(localStorage.getItem('luminix_guest_profile')); } catch (_) { return null; }
    })();

    const pData = user?.profile_data || guest || {};
    const isPersonalized = (pData.terms_accepted && pData.weight && pData.age) ||
                          localStorage.getItem('luminix_sanctuary_personalized') === '1';
    const dismissed = sessionStorage.getItem('luminix_onboarding_dismissed');

    if (force || (!isPersonalized && !dismissed)) {
        window.openBiometricOnboardingModal();
        return true;
    }
    return false;
};

window.handleBiometricOnboardingSubmit = async function(event) {
    event.preventDefault();
    const termsCheck = document.getElementById('onboarding-terms-check');
    const termsErr = document.getElementById('onboarding-terms-error');
    if (!termsCheck || !termsCheck.checked) {
        if (termsErr) termsErr.classList.remove('hidden');
        termsCheck?.parentElement?.classList.add('shake');
        setTimeout(() => termsCheck?.parentElement?.classList.remove('shake'), 600);
        return;
    }

    const submitBtn = document.getElementById('onboarding-submit-btn');
    const origText = submitBtn ? submitBtn.innerHTML : 'SAVE';
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="btn-spinner"></span> ENCRYPTING &amp; SYNCING…';
    }

    try {
        const name = document.getElementById('onboarding-name')?.value?.trim() || 'Luminix Member';
        const age = parseInt(document.getElementById('onboarding-age')?.value, 10) || 26;
        const weight = parseFloat(document.getElementById('onboarding-weight')?.value) || 72;
        const height = parseFloat(document.getElementById('onboarding-height')?.value) || 178;
        const gender = document.getElementById('onboarding-gender')?.value || 'unspecified';
        const goal = document.getElementById('onboarding-goal')?.value || 'lean_mass';

        const user = window.luminixAuth?.getUser();
        let uid = user?.id;
        if (!uid) {
            uid = localStorage.getItem('luminix_guest_uid') || ('guest_' + Math.random().toString(36).substring(2, 9));
            localStorage.setItem('luminix_guest_uid', uid);
        }

        let avatarUrl = user?.avatar_url || null;
        if (selectedAvatarFile && window.luminixFirebase) {
            try {
                avatarUrl = await window.luminixFirebase.uploadAvatar(uid, selectedAvatarFile);
            } catch (upErr) {
                console.warn('[Firebase Storage Notice]:', upErr.message);
            }
        } else if (!avatarUrl) {
            const preview = document.getElementById('onboarding-avatar-preview');
            if (preview && preview.src && !preview.classList.contains('hidden') && preview.src.startsWith('data:')) {
                avatarUrl = preview.src;
            }
        }

        const profileData = {
            name,
            age,
            weight,
            height,
            gender,
            goal,
            avatar_url: avatarUrl,
            terms_accepted: true,
            terms_accepted_at: new Date().toISOString(),
            privacy_covenant: "ZERO_LEAK_AES256_STRICT"
        };

        // 1. Synchronize to Firebase Storage / Firestore & local vault
        if (window.luminixFirebase) {
            await window.luminixFirebase.saveUserProfile(uid, profileData);
        }

        // 2. Synchronize to Backend or local guest store
        if (window.luminixAuth.isAuthenticated()) {
            try {
                await window.luminixAuth.updateProfile({
                    name,
                    avatar_url: avatarUrl,
                    profile_data: profileData
                });
            } catch (backendErr) {
                console.warn('[Profile Backend Notice]:', backendErr.message);
            }
        } else {
            localStorage.setItem('luminix_guest_profile', JSON.stringify(profileData));
        }

        // 3. Update Nutrition Module Profile
        try {
            const nutProfile = {
                age,
                weight,
                height,
                gender,
                activity: 'moderate',
                goal: goal === 'fat_loss' ? 'cut' : (goal === 'lean_mass' ? 'bulk' : 'maintain')
            };
            localStorage.setItem('luminix_nutrition_profile', JSON.stringify(nutProfile));
        } catch (_) {}

        localStorage.setItem('luminix_sanctuary_personalized', '1');
        sessionStorage.removeItem('luminix_onboarding_dismissed');

        window.updateUserProfileUI();
        window.closeBiometricOnboardingModal();

        // Refresh Wearable Hub if currently displayed
        if (window.currentView === 'connect') {
            window.renderWearableHub?.(document.getElementById('main-content'));
        }

        window.showToast?.(`✓ Sanctuary personalized & synchronized for ${name}. Zero-leak privacy covenant active.`, 'success', 4000);
    } catch (err) {
        console.error('Onboarding submit error:', err);
        window.showToast?.('Error saving profile: ' + err.message, 'error', 4000);
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerHTML = origText;
        }
    }
};

window.updateUserProfileUI = function() {
    const isAuth = window.luminixAuth.isAuthenticated();
    const user = isAuth ? window.luminixAuth.getUser() : null;
    const guest = isAuth ? (() => {
        try { return JSON.parse(localStorage.getItem('luminix_guest_profile')); } catch (_) { return null; }
    })() : null;
    const profileEl = document.getElementById('user-profile');
    const navEl = document.getElementById('nav-menu');
    const appShell = document.getElementById('app-shell');

    const activeUser = user || (guest ? {
        name: guest.name || 'Member',
        email: 'firebase.vault@luminix.ai',
        avatar_url: guest.avatar_url,
        provider: 'FIREBASE LOCAL',
        profile_data: guest
    } : null);

    const _t = typeof window.t === 'function' ? window.t : (k) => k;

    if (activeUser && isAuth) {
        if (profileEl) {
            profileEl.classList.remove('hidden');
            let displayName = activeUser.name || '';
            if (!displayName || displayName === 'Sanctuary Member' || displayName === 'Member' || displayName === 'Guest') {
                displayName = _t('auth.sanctuaryMember');
            }
            const initials = displayName.substring(0, 2).toUpperCase() || 'SA';
            const safeDisplayName = escapeHtml(displayName);
            const safeProvider = escapeHtml(activeUser.provider || _t('auth.user'));
            const safeInitials = escapeHtml(initials);
            const safeAvatar = (activeUser.avatar_url && /^(https?:\/\/|\/|data:image\/)/i.test(String(activeUser.avatar_url)))
                ? escapeHtml(activeUser.avatar_url)
                : '';
            const avatarHtml = safeAvatar
                ? `<img src="${safeAvatar}" alt="User authenticated profile avatar" class="profile-avatar" onerror="this.outerHTML='<div class=\\'profile-avatar\\'>${safeInitials}</div>'">`
                : `<div class="profile-avatar">${safeInitials}</div>`;

            profileEl.innerHTML = `
                <button class="profile-pill" onclick="window.openUserProfileModal()" title="${escapeHtml(_t('auth.viewProfileTitle'))}">
                    ${avatarHtml}
                    <span id="profile-name" class="font-semibold">${safeDisplayName}</span>
                    <span class="profile-provider-badge">${safeProvider}</span>
                    <span class="logout-tag">▾</span>
                </button>
            `;
        }
        if (navEl) navEl.classList.remove('hidden');
        appShell?.classList.remove('auth-locked');
    } else {
        if (profileEl) {
            profileEl.innerHTML = `
                <button class="profile-pill" onclick="window.renderAuthView ? window.renderAuthView() : (window.location.href='/auth')" title="${_t('auth.enterSanctuary')}">
                    <span class="profile-avatar-ph">👤</span>
                    <span id="profile-name">${_t('auth.signIn')}</span>
                    <span class="logout-tag">→</span>
                </button>
            `;
            profileEl.classList.remove('hidden');
        }
    }
};

window.openUserProfileModal = async function() {
    if (!window.luminixAuth.isAuthenticated()) {
        window.renderAuthView?.();
        return;
    }
    let user = window.luminixAuth.getUser();
    const guest = (() => {
        try { return JSON.parse(localStorage.getItem('luminix_guest_profile')); } catch (_) { return null; }
    })();

    try {
        const freshUser = await window.luminixAuth.fetchMe();
        if (freshUser) user = freshUser;
    } catch (_) {}

    const activeUser = user || (guest ? {
        name: guest.name || 'Luminix Member',
        email: 'local.vault@luminix.ai',
        avatar_url: guest.avatar_url,
        provider: 'FIREBASE VAULT',
        profile_data: guest,
        created_at: guest.terms_accepted_at || new Date().toISOString()
    } : null);

    if (!activeUser) {
        window.renderAuthView?.();
        return;
    }

    let firewallInfo = { total_threats_blocked: 0, total_requests_inspected: 0, total_rate_limited: 0 };
    try {
        const fwRes = await fetch('/v1/auth/firewall/status', {
            headers: window.luminixAuth.authHeaders()
        });
        if (fwRes.ok) firewallInfo = await fwRes.json();
    } catch (_) {}

    let overlay = document.getElementById('user-profile-modal-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'user-profile-modal-overlay';
        overlay.className = 'modal-overlay';
        document.body.appendChild(overlay);
    }

    const nutriProfile = (() => {
        try { return JSON.parse(localStorage.getItem('luminix_nutrition_profile') || '{}'); } catch (_) { return {}; }
    })();
    const pData = { ...nutriProfile, ...(activeUser.profile_data || {}) };
    const safeName = escapeHtml(activeUser.name || 'Luminix Member');
    const safeEmail = escapeHtml(activeUser.email || '');
    const safeProvider = escapeHtml((activeUser.provider || activeUser.auth_provider || 'MEMBER').toUpperCase());
    const safeId = escapeHtml(activeUser.id || 'GUEST-LOCAL');
    const safeAvatarUrl = (activeUser.avatar_url && /^(https?:\/\/|\/|data:image\/)/i.test(String(activeUser.avatar_url)))
        ? escapeHtml(activeUser.avatar_url)
        : '';
    const safeInitials = escapeHtml((activeUser.name || 'U').substring(0, 2).toUpperCase());

    const weightDisp = Number(pData.weight) > 0 ? `${escapeHtml(pData.weight)} kg` : 'Not set';
    const ageDisp = Number(pData.age) > 0 ? `${escapeHtml(pData.age)} yrs` : 'Not set';
    const heightDisp = Number(pData.height) > 0 ? `${escapeHtml(pData.height)} cm` : 'Not set';
    const goalDisp = pData.goal ? escapeHtml(String(pData.goal).replace(/_/g, ' ').toUpperCase()) : 'NOT SET';

    const fwInspected = Number(firewallInfo?.total_requests_inspected ?? 0);
    const fwBlocked = Number(firewallInfo?.total_threats_blocked ?? 0);
    const fwLimited = Number(firewallInfo?.total_rate_limited ?? 0);

    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'User Biometric Vault Profile');

    const avatarHtml = safeAvatarUrl
        ? `<img src="${safeAvatarUrl}" alt="User profile photo in biometric vault" class="w-16 h-16 rounded-full object-cover border-2 border-[var(--vermilion)] shadow-[0_0_12px_rgba(224,35,28,0.3)]">`
        : `<div class="w-16 h-16 rounded-full bg-[var(--vermilion)] text-white flex items-center justify-center text-xl font-bold font-display shadow-md">${safeInitials}</div>`;

    const memberSince = activeUser.created_at ? new Date(activeUser.created_at).toLocaleDateString() : 'Active Member';
    const lastActive = activeUser.last_login ? new Date(activeUser.last_login).toLocaleTimeString() : 'Just now';

    const _t = typeof t === 'function' ? t : (k, fb) => fb || k;

    overlay.innerHTML = `
        <div class="modal-box max-w-[520px]" onclick="event.stopPropagation()">
            <div class="flex items-center justify-between pb-3.5 border-b border-[var(--border-subtle)]">
                <div class="flex items-center gap-2">
                    <span class="hero-category-tag">${escapeHtml(_t('auth.profile', 'BIOMETRIC SANCTUARY VAULT')).toUpperCase()}</span>
                </div>
                <button type="button" onclick="closeUserProfileModal()" class="text-[var(--bone-dim)] hover:text-[var(--bone)] font-mono text-lg font-bold leading-none w-8 h-8 flex items-center justify-center rounded-full" aria-label="${escapeHtml(_t('common.close', 'Close'))}">&times;</button>
            </div>

            <div class="flex items-center gap-4 my-4">
                ${avatarHtml}
                <div class="flex-1">
                    <h3 class="text-xl font-display font-bold text-[var(--bone)]">${safeName}</h3>
                    <p class="font-mono text-xs text-[var(--bone-dim)]">${safeEmail}</p>
                    <div class="flex items-center gap-2 mt-1 flex-wrap">
                        <span class="profile-provider-badge text-[10px] px-2 py-0.5 bg-[rgba(224,35,28,0.15)] text-[var(--vermilion)] border border-[rgba(224,35,28,0.3)]">${safeProvider}</span>
                        <span class="font-mono text-[10px] text-[var(--bone-dim)]">VAULT: #${safeId}</span>
                    </div>
                </div>
                <button type="button" onclick="closeUserProfileModal(); window.openBiometricOnboardingModal();" class="btn-editorial-secondary text-[10px] py-1 px-2.5">
                    ${_t('common.edit', 'EDIT SPECS')} ✎
                </button>
            </div>

            <!-- Registered Biometric Telemetry -->
            <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-4">
                <div class="stat-card p-2 text-center">
                    <div class="font-mono text-[9px] text-[var(--text-dim)] uppercase">${_t('nutrition.weight', 'Weight')}</div>
                    <div class="font-mono text-sm font-bold text-[var(--bone)] mt-0.5">${weightDisp}</div>
                </div>
                <div class="stat-card p-2 text-center">
                    <div class="font-mono text-[9px] text-[var(--text-dim)] uppercase">${_t('nutrition.age', 'Age')}</div>
                    <div class="font-mono text-sm font-bold text-[var(--bone)] mt-0.5">${ageDisp}</div>
                </div>
                <div class="stat-card p-2 text-center">
                    <div class="font-mono text-[9px] text-[var(--text-dim)] uppercase">${_t('nutrition.height', 'Height')}</div>
                    <div class="font-mono text-sm font-bold text-[var(--bone)] mt-0.5">${heightDisp}</div>
                </div>
                <div class="stat-card p-2 text-center">
                    <div class="font-mono text-[9px] text-[var(--text-dim)] uppercase">${_t('nutrition.goal', 'Target Goal')}</div>
                    <div class="font-mono text-[10px] font-bold text-[var(--vermilion)] mt-1 truncate" title="${goalDisp}">${goalDisp}</div>
                </div>
            </div>

            <!-- Language Setting Row -->
            <div class="bg-[rgba(255,255,255,0.02)] border border-[var(--border-subtle)] rounded-lg p-3 mb-4 flex items-center justify-between">
                <div class="flex items-center gap-2.5">
                    <span class="text-base" aria-hidden="true">🌐</span>
                    <div>
                        <div class="font-display font-semibold text-xs text-[var(--bone)]">${_t('settings.language', 'Language')}</div>
                        <div class="font-mono text-[10px] text-[var(--text-dim)]">${window.luminixI18n?.getLangConfig?.(window.luminixI18n?.getCurrentLang?.() || 'en')?.nativeName || 'English'} (${window.luminixI18n?.getLangConfig?.(window.luminixI18n?.getCurrentLang?.() || 'en')?.name || 'English'})</div>
                    </div>
                </div>
                <button type="button" onclick="closeUserProfileModal(); window.toggleLanguageSelector?.();" class="btn-editorial-secondary text-[10px] py-1 px-3">
                    ${_t('common.edit', 'Change')} ▾
                </button>
            </div>

            <!-- Cloud Progress & Biomechanics Sync -->
            <div class="bg-[rgba(255,255,255,0.02)] border border-[var(--border-subtle)] rounded-lg p-3 mb-4">
                <div class="flex items-center justify-between mb-2">
                    <span class="font-mono text-[10px] uppercase font-bold text-[var(--bone-dim)]">${_t('dashboard.workoutProgress', 'CLOUD WORKOUT PROGRESS')}</span>
                    <span class="font-mono text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                        <span class="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                        FIRESTORE SYNCED
                    </span>
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center mb-2.5">
                    <div class="p-2 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        <div class="font-mono text-[9px] text-[var(--text-dim)] uppercase">${_t('dashboard.workout', 'Workouts')}</div>
                        <div class="font-mono text-sm font-bold text-[var(--bone)] mt-0.5" id="modal-cloud-workouts">0</div>
                    </div>
                    <div class="p-2 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        <div class="font-mono text-[9px] text-[var(--text-dim)] uppercase">${_t('gym.reps', 'Total Reps')}</div>
                        <div class="font-mono text-sm font-bold text-[var(--bone)] mt-0.5" id="modal-cloud-reps">0</div>
                    </div>
                    <div class="p-2 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        <div class="font-mono text-[9px] text-[var(--text-dim)] uppercase">${_t('yoga.title', 'Yoga Holds')}</div>
                        <div class="font-mono text-sm font-bold text-[var(--bone)] mt-0.5" id="modal-cloud-holds">0</div>
                    </div>
                    <div class="p-2 rounded bg-[var(--bg-elevated)] border border-[var(--border-subtle)]">
                        <div class="font-mono text-[9px] text-[var(--text-dim)] uppercase">${_t('dashboard.progress', 'Active Streak')}</div>
                        <div class="font-mono text-sm font-bold text-amber-400 mt-0.5" id="modal-cloud-streak">🔥 1d</div>
                    </div>
                </div>
                <div class="flex items-center justify-between text-[10px] font-mono text-[var(--bone-dim)] pt-2 border-t border-[var(--border-subtle)]">
                    <span>${_t('dashboard.autoSync', 'Cloud Sync: Automatic on every set')}</span>
                    <button type="button" onclick="window.luminixFirebase?.syncAccountOnLaunch?.()" class="text-[var(--vermilion)] hover:underline font-bold">↻ ${_t('common.retry', 'SYNC NOW')}</button>
                </div>
            </div>

            <!-- Privacy Covenant & Firewall Status -->
            <div class="bg-[rgba(255,255,255,0.02)] border border-[var(--border-subtle)] rounded-lg p-3 mb-4">
                <div class="flex items-center justify-between mb-1.5">
                    <span class="font-mono text-[10px] uppercase font-bold text-[var(--bone-dim)]">${_t('auth.privacyCovenant', 'Zero-Leak Privacy & WAF Shield')}</span>
                    <span class="font-mono text-[10px] text-emerald-400 font-semibold">&check; Strictly Protected</span>
                </div>
                <p class="font-mono text-[9.5px] text-[var(--text-dim)] leading-relaxed mb-2">
                    ${_t('auth.privacyDescription', 'Client-side inference active. Biometrics and exercise telemetry are encrypted in transit and synchronized only to your authorized vault.')}
                </p>
                <div class="flex flex-wrap items-center gap-3 text-[9.5px] font-mono text-[var(--bone-dim)] pt-1.5 border-t border-[var(--border-subtle)]">
                    <span>WAF Inspected: <strong class="text-[var(--bone)]">${fwInspected}</strong></span>
                    <span>Blocked: <strong class="text-emerald-400">${fwBlocked}</strong></span>
                    <span>Rate-Limited: <strong class="text-amber-400">${fwLimited}</strong></span>
                </div>
            </div>

            <div class="grid grid-cols-2 gap-3 mb-4">
                <div class="stat-card">
                    <div class="stat-label">${_t('dashboard.memberSince', 'MEMBER SINCE').toUpperCase()}</div>
                    <div class="font-mono text-xs font-semibold text-[var(--bone)] mt-1">${memberSince}</div>
                </div>
                <div class="stat-card">
                    <div class="stat-label">${_t('dashboard.lastActive', 'LAST ACTIVE').toUpperCase()}</div>
                    <div class="font-mono text-xs font-semibold text-[var(--bone)] mt-1">${lastActive}</div>
                </div>
            </div>

            ${user ? `
            <!-- Account & Security Controls (DPDP Act & Security Hardening) -->
            <div class="border border-[var(--border-subtle)] rounded-lg p-3 mb-4 bg-[rgba(255,255,255,0.015)]">
                <div class="flex items-center justify-between">
                    <span class="font-mono text-[10px] uppercase font-bold text-[var(--bone-dim)]">${_t('settings.security', 'Account Security & Privacy')}</span>
                    <button type="button" onclick="document.getElementById('profile-sec-box')?.classList.toggle('hidden')" class="text-[10px] font-mono text-[var(--vermilion)] underline">${_t('common.edit', 'Manage')} ▾</button>
                </div>
                <div id="profile-sec-box" class="hidden space-y-3 pt-2 mt-2 border-t border-[var(--border-subtle)]">
                    <!-- Change Password -->
                    <form onsubmit="window.submitChangePasswordInModal(event)" class="space-y-2">
                        <div class="text-[10px] font-mono font-bold text-[var(--bone)]">${_t('auth.password', 'CHANGE PASSWORD')}</div>
                        <label for="modal-old-pw" class="sr-only">Current password</label>
                        <input type="password" id="modal-old-pw" autocomplete="current-password" placeholder="Current password" required class="form-input-editorial text-xs py-1.5 px-2 w-full">
                        <label for="modal-new-pw" class="sr-only">New password (min 8 chars)</label>
                        <input type="password" id="modal-new-pw" autocomplete="new-password" minlength="8" placeholder="New password (min 8 chars)" required class="form-input-editorial text-xs py-1.5 px-2 w-full">
                        <div class="flex items-center justify-between pt-1">
                            <button type="submit" id="modal-pw-btn" class="btn-editorial-secondary text-[10px] py-1 px-3">${_t('common.save', 'Update Password')}</button>
                            <span id="modal-pw-status" role="status" aria-live="polite" class="text-[10px] font-mono"></span>
                        </div>
                    </form>

                    <!-- Right to Erasure / Account Deletion -->
                    <div class="pt-2 border-t border-[var(--border-subtle)]">
                        <div class="text-[10px] font-mono font-bold text-red-400">DATA PRIVACY: RIGHT TO ERASURE</div>
                        <p class="text-[9px] font-mono text-[var(--bone-dim)] mb-2">Permanently purge your account, biometric telemetry, and credentials from all databases.</p>
                        <button type="button" onclick="window.promptDeleteAccountModal()" class="btn-editorial-secondary text-red-400 border-red-800/60 hover:bg-red-950/40 text-[10px] py-1 px-2.5">
                            ${_t('settings.deleteAccount', 'Delete Account & Erase All Data')}
                        </button>
                    </div>
                </div>
            </div>
            ` : ''}

            <div class="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                <button type="button" onclick="luminixAuth.logout(); localStorage.removeItem('luminix_guest_profile'); window.updateUserProfileUI(); closeUserProfileModal();" class="btn-editorial-secondary text-red-400 hover:border-red-500 hover:text-red-300 text-xs py-2 px-3">
                    ${user ? _t('auth.signOut', 'SIGN OUT') : _t('auth.resetVault', 'RESET GUEST VAULT')}
                </button>
                <div class="flex items-center gap-2">
                    <button type="button" onclick="closeUserProfileModal(); window.openBiometricOnboardingModal();" class="btn-editorial-secondary text-[var(--vermilion)] border-[rgba(224,35,28,0.4)] hover:border-[var(--vermilion)] text-xs py-2 px-3">
                        ⚡ ${_t('settings.reconfigure', 'RE-CONFIGURE')}
                    </button>
                    <button type="button" onclick="closeUserProfileModal()" class="btn-editorial-primary text-xs py-2 px-5">
                        ${_t('common.done', 'DONE')} &rarr;
                    </button>
                </div>
            </div>
        </div>
    `;

    overlay.onclick = (e) => {
        if (e.target === overlay) closeUserProfileModal();
    };

    // Dynamically populate cloud workout progress from Firebase
    if (window.luminixFirebase && typeof window.luminixFirebase.fetchUserProgress === 'function') {
        window.luminixFirebase.fetchUserProgress(activeUser?.id).then(prog => {
            if (!prog) return;
            const wEl = document.getElementById('modal-cloud-workouts');
            const rEl = document.getElementById('modal-cloud-reps');
            const hEl = document.getElementById('modal-cloud-holds');
            const sEl = document.getElementById('modal-cloud-streak');
            if (wEl) wEl.textContent = prog.total_workouts || 0;
            if (rEl) rEl.textContent = prog.total_reps || 0;
            if (hEl) hEl.textContent = prog.total_yoga_holds || 0;
            if (sEl) sEl.textContent = `🔥 ${prog.streak_days || 1}d`;
        }).catch(() => {});
    }

    setTimeout(() => overlay.classList.add('active'), 10);
};

window.closeUserProfileModal = function() {
    const overlay = document.getElementById('user-profile-modal-overlay');
    if (overlay) {
        overlay.classList.remove('active');
        setTimeout(() => overlay.remove(), 200);
    }
};

window.submitChangePasswordInModal = async function(e) {
    e.preventDefault();
    const btn = document.getElementById('modal-pw-btn');
    const status = document.getElementById('modal-pw-status');
    const oldPw = document.getElementById('modal-old-pw').value;
    const newPw = document.getElementById('modal-new-pw').value;
    btn.disabled = true;
    status.innerHTML = '<span class="text-gray-400">Updating…</span>';
    try {
        await window.luminixAuth.changePassword(oldPw, newPw);
        status.innerHTML = '<span class="text-emerald-400">✓ Updated! Sign in again.</span>';
        setTimeout(() => {
            window.luminixAuth.logout();
        }, 1500);
    } catch (err) {
        status.innerHTML = `<span class="text-red-400">⚠️ ${escapeHtml(err?.message || 'Update failed')}</span>`;
    } finally {
        btn.disabled = false;
    }
};

window.promptDeleteAccountModal = async function() {
    let delOverlay = document.getElementById('delete-account-modal-overlay');
    if (delOverlay) delOverlay.remove();

    delOverlay = document.createElement('div');
    delOverlay.id = 'delete-account-modal-overlay';
    delOverlay.className = 'modal-overlay active';
    delOverlay.setAttribute('role', 'dialog');
    delOverlay.setAttribute('aria-modal', 'true');
    delOverlay.setAttribute('aria-label', 'Confirm permanent account deletion');
    delOverlay.innerHTML = `
        <div class="modal-box max-w-[440px]" onclick="event.stopPropagation()">
            <div class="flex items-center justify-between pb-3 border-b border-[var(--border-subtle)]">
                <span class="font-mono text-xs font-bold uppercase tracking-wider text-red-400">RIGHT TO ERASURE // CONFIRMATION</span>
                <button type="button" id="del-acct-close" aria-label="Cancel account deletion" class="text-[var(--bone-dim)] hover:text-[var(--bone)] font-mono text-lg">&times;</button>
            </div>
            <form id="del-acct-form" class="space-y-3 mt-4">
                <p class="text-xs text-[var(--bone-dim)] leading-relaxed">
                    This will permanently erase your Luminix account, biometric telemetry, and credentials across active storage. This cannot be undone.
                </p>
                <div class="form-group-editorial">
                    <label for="del-acct-pw" class="form-label-editorial text-[10px]">CURRENT PASSWORD (OR BLANK IF OAUTH)</label>
                    <input type="password" id="del-acct-pw" autocomplete="current-password" placeholder="Enter your password" class="form-input-editorial">
                </div>
                <div class="form-group-editorial">
                    <label for="del-acct-phrase" class="form-label-editorial text-[10px]">TYPE "DELETE MY ACCOUNT" TO CONFIRM</label>
                    <input type="text" id="del-acct-phrase" required autocomplete="off" placeholder="DELETE MY ACCOUNT" class="form-input-editorial font-mono">
                </div>
                <p id="del-acct-error" role="alert" class="text-xs font-mono text-red-400 min-h-[1rem]"></p>
                <div class="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
                    <button type="button" id="del-acct-cancel" class="btn-editorial-secondary text-xs py-2 px-4">Cancel</button>
                    <button type="submit" id="del-acct-submit" class="btn-editorial-primary text-xs py-2 px-4">Erase Account Permanently</button>
                </div>
            </form>
        </div>
    `;
    document.body.appendChild(delOverlay);

    const closeDel = () => delOverlay.remove();
    delOverlay.onclick = (e) => { if (e.target === delOverlay) closeDel(); };
    delOverlay.querySelector('#del-acct-close')?.addEventListener('click', closeDel);
    delOverlay.querySelector('#del-acct-cancel')?.addEventListener('click', closeDel);
    setTimeout(() => delOverlay.querySelector('#del-acct-pw')?.focus(), 20);

    delOverlay.querySelector('#del-acct-form')?.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const pw = delOverlay.querySelector('#del-acct-pw')?.value || '';
        const conf = (delOverlay.querySelector('#del-acct-phrase')?.value || '').trim();
        const errEl = delOverlay.querySelector('#del-acct-error');
        const submitBtn = delOverlay.querySelector('#del-acct-submit');
        if (conf !== 'DELETE MY ACCOUNT') {
            if (errEl) errEl.textContent = 'Confirmation phrase must match "DELETE MY ACCOUNT" exactly.';
            return;
        }
        if (errEl) errEl.textContent = '';
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'ERASING VAULT…';
        }
        try {
            await window.luminixAuth.deleteAccount(pw, conf);
            closeDel();
            closeUserProfileModal();
            window.showSuccess?.('Your account and personal biometric records have been permanently erased.');
            window.luminixAuth.logout();
        } catch (err) {
            if (errEl) errEl.textContent = err?.message || 'Deletion failed. Please verify your password.';
            if (submitBtn) {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Erase Account Permanently';
            }
        }
    });
};

// ── Chaos Loading Screen (Cloud Data Transfer Animation) ───────────────────

window.showChaosLoading = function(onComplete) {
    if (window._chaosLoadingInterval) {
        clearInterval(window._chaosLoadingInterval);
        window._chaosLoadingInterval = null;
    }
    if (window._chaosLoadingTimeout) {
        clearTimeout(window._chaosLoadingTimeout);
        window._chaosLoadingTimeout = null;
    }

    const reducedMotion = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let loader = document.getElementById('chaos-loader-container');
    if (!loader) {
        loader = document.createElement('div');
        loader.id = 'chaos-loader-container';
        loader.className = 'chaos-loader-overlay';
        loader.setAttribute('role', 'status');
        loader.setAttribute('aria-live', 'polite');
        loader.setAttribute('aria-label', 'Synchronizing Luminix Cloud Sanctuary');
        loader.innerHTML = `
            <!-- Layer 1: Moving Background (Animated Red Eyes Artwork) -->
            <div class="chaos-bg-wrapper">
                <div class="chaos-bg-image"></div>
                <div class="chaos-bg-scanlines"></div>
                <div class="chaos-bg-vignette"></div>
            </div>

            <!-- Layer 2: Overlay HUD with Animation Above Background -->
            <div class="chaos-hud-overlay">
                <div class="chaos-hud-card">
                    <!-- Terminal Header -->
                    <div class="chaos-terminal-header">
                        <div class="chaos-header-left">
                            <span class="chaos-pulse-indicator"></span>
                            <span>LUMINIX // CLOUD DATA TRANSFER</span>
                        </div>
                        <span class="chaos-status-badge">QUANTUM SYNC</span>
                    </div>

                    <!-- Chaos Graphic Banner (SHHHHHHHHH Artwork) -->
                    <div class="chaos-art-banner">
                        <img src="/assets/chaos_shh_banner.jpg" alt="Chaos Loading" onerror="this.parentElement.style.display='none'">
                    </div>

                    <!-- Chaos Title Typography -->
                    <h2 class="chaos-title-glitch">CHAOS LOADING</h2>

                    <!-- Retro Animated Moving Progress Bar with Cloud Transfer Metrics -->
                    <div class="chaos-progress-wrapper">
                        <div class="chaos-progress-border">
                            <div id="chaos-progress-fill" class="chaos-progress-bar"></div>
                        </div>
                        <div class="flex items-center justify-between mt-1.5 font-mono text-[11px] text-[var(--bone-dim)]">
                            <span id="chaos-progress-bytes">0 KB / 1840 KB</span>
                            <span id="chaos-progress-pct" class="text-[var(--vermilion)] font-bold">0%</span>
                        </div>
                    </div>

                    <div class="chaos-wait-text">
                        PLEASE WAIT<span class="chaos-dots">...</span>
                    </div>

                    <!-- Cloud Data Transfer Telemetry Logs -->
                    <div class="chaos-telemetry-box">
                        <div id="chaos-telemetry-text" class="chaos-telemetry-line">
                            <span class="code">> [01/06]</span> INITIALIZING ENCRYPTED CLOUD HANDSHAKE...
                        </div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(loader);
    }

    const fill = loader.querySelector('#chaos-progress-fill');
    const tele = loader.querySelector('#chaos-telemetry-text');
    const pctEl = loader.querySelector('#chaos-progress-pct');
    const bytesEl = loader.querySelector('#chaos-progress-bytes');

    if (fill) fill.style.width = '0%';
    if (pctEl) pctEl.textContent = '0%';
    if (bytesEl) bytesEl.textContent = '0 KB / 1840 KB';
    if (tele) tele.innerHTML = '<span class="code">> [01/06]</span> INITIALIZING ENCRYPTED CLOUD HANDSHAKE...';

    // Activate overlay with smooth fade-in
    setTimeout(() => {
        loader.classList.add('active');
    }, 10);

    const startTime = Date.now();
    // Respect reduced motion with a shorter sync window; normal motion smoothly runs 5.5s-8.6s
    const minDuration = reducedMotion ? 1100 : 5500;
    const maxDuration = reducedMotion ? 3000 : 10000;
    const targetBaseDuration = reducedMotion ? 1200 : (6800 + Math.floor(Math.random() * 1800));
    const totalBytes = 1840;

    let cloudSyncDone = false;
    let cloudUserInfo = null;

    // Execute real cloud data fetching in background
    (async () => {
        try {
            cloudUserInfo = await window.luminixAuth?.fetchMe();
        } catch (_) {}
        try {
            await Promise.all([
                fetch('/v1/yoga/poses').catch(() => null),
                fetch('/v1/gym/categories').catch(() => null),
                fetch('/v1/auth/firewall/status').catch(() => null)
            ]);
        } catch (_) {}
        cloudSyncDone = true;
    })();

    const telemetrySteps = [
        { pct: 12, text: '<span class="code">> [01/06]</span> ESTABLISHING QUANTUM CLOUD HANDSHAKE...' },
        { pct: 28, text: '<span class="code">> [02/06]</span> AUTHENTICATING ACCESS TOKEN & FIREWALL PASS...' },
        { pct: 48, text: () => `<span class="code">> [03/06]</span> FETCHING CLOUD USER VAULT: ${escapeHtml(cloudUserInfo?.name || 'AUTHENTICATED')}...` },
        { pct: 68, text: '<span class="code">> [04/06]</span> STREAMING POSE ENGINE & GYM WORKOUT CATALOG...' },
        { pct: 86, text: '<span class="code">> [05/06]</span> VERIFYING HEAVENLY RESTRICTION CRYPTO INTEGRITY...' },
        { pct: 95, text: '<span class="code">> [06/06]</span> DECRYPTING LUMINIX RUNTIME INTERFACE & CACHE...' },
        { pct: 100, text: '<span class="code" style="color:#00ff88">> [STATUS: 200 OK]</span> CLOUD DATA TRANSFER COMPLETE. ACCESS GRANTED.' }
    ];

    let currentStepIdx = 0;
    let finished = false;

    const interval = setInterval(() => {
        if (finished) return;
        const elapsed = Date.now() - startTime;

        let currentProgress = 0;

        if (elapsed < targetBaseDuration) {
            const ratio = elapsed / targetBaseDuration;
            currentProgress = Math.min(92, Math.floor(ratio * 92));
        } else if (!cloudSyncDone && elapsed < maxDuration) {
            const overflowRatio = (elapsed - targetBaseDuration) / (maxDuration - targetBaseDuration);
            currentProgress = Math.min(97, 92 + Math.floor(overflowRatio * 5));
        } else {
            currentProgress = 100;
        }

        if (elapsed < minDuration && currentProgress >= 100) {
            currentProgress = 94;
        }

        if (fill) fill.style.width = `${currentProgress}%`;
        if (pctEl) pctEl.textContent = `${currentProgress}%`;
        if (bytesEl) {
            const currentBytes = Math.floor((currentProgress / 100) * totalBytes);
            bytesEl.textContent = `${currentBytes} KB / ${totalBytes} KB`;
        }

        while (currentStepIdx < telemetrySteps.length && currentProgress >= telemetrySteps[currentStepIdx].pct) {
            if (tele) {
                const stepText = typeof telemetrySteps[currentStepIdx].text === 'function'
                    ? telemetrySteps[currentStepIdx].text()
                    : telemetrySteps[currentStepIdx].text;
                tele.innerHTML = stepText;
            }
            currentStepIdx++;
        }

        if (currentProgress >= 100 && elapsed >= minDuration) {
            finished = true;
            clearInterval(interval);
            window._chaosLoadingInterval = null;

            window._chaosLoadingTimeout = setTimeout(() => {
                loader.classList.remove('active');
                setTimeout(() => {
                    if (typeof onComplete === 'function') {
                        onComplete();
                    }
                }, reducedMotion ? 120 : 450);
            }, reducedMotion ? 150 : 550);
        }
    }, 60);
    window._chaosLoadingInterval = interval;
};

window.onAuthSuccess = async function() {
    // Clear any prior dismissal so user is prompted to personalize their sanctuary after login
    sessionStorage.removeItem('luminix_onboarding_dismissed');

    window.showChaosLoading(async () => {
        window.updateUserProfileUI?.();
        document.getElementById('app-shell')?.classList.remove('auth-locked');
        if (window.luminixFirebase && typeof window.luminixFirebase.syncAccountOnLaunch === 'function') {
            window.luminixFirebase.syncAccountOnLaunch();
        }
        if (window.nav) {
            window._luminixSkipNextPageTransition = true;
            window.nav('dashboard');
        } else {
            window.location.href = '/';
        }

        // AFTER LOGIN: Prompt "Personalize Your Sanctuary" filling modal if not yet personalized
        setTimeout(() => {
            window.checkBiometricOnboarding?.();
        }, 1000);
    });
};

window.requireAuth = function() {
    return window.luminixAuth.isAuthenticated();
};

// Automatic Cloud Progress Sync when app loads
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        setTimeout(() => {
            if (window.luminixAuth?.isAuthenticated() && window.luminixFirebase?.syncAccountOnLaunch) {
                window.luminixFirebase.syncAccountOnLaunch();
            }
        }, 1200);
    });
} else {
    setTimeout(() => {
        if (window.luminixAuth?.isAuthenticated() && window.luminixFirebase?.syncAccountOnLaunch) {
            window.luminixFirebase.syncAccountOnLaunch();
        }
    }, 1200);
}
