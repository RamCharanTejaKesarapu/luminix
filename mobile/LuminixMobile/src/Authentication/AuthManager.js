import AsyncStorage from '@react-native-async-storage/async-storage';

let Keychain = null;
try {
  Keychain = require('react-native-keychain');
} catch (_e) {
  Keychain = null;
}

const DEV_FALLBACK_TOKEN_KEY = 'luminix_dev_memory_fallback_token';
const USER_STORAGE_KEY = 'luminix_mobile_user_id';
const EMAIL_STORAGE_KEY = 'luminix_mobile_user_email';
const BASE_URL_KEY = 'luminix_mobile_api_base';
const KEYCHAIN_SERVICE = 'com.luminixmobile.auth';

function isLocalDevHttp(url) {
  return /^http:\/\/(localhost|127\.0\.0\.1|10\.0\.2\.2)(:\d+)?(\/|$)/i.test(url);
}

class AuthManager {
  constructor() {
    this.token = null;
    this.userId = 'default_user';
    this.email = null;
    this.apiBaseUrl = 'http://10.0.2.2:8000';
  }

  _hasKeychain() {
    return Boolean(Keychain && typeof Keychain.setGenericPassword === 'function' && typeof Keychain.getGenericPassword === 'function');
  }

  _decodeJwtPayload(token) {
    try {
      const parts = String(token || '').split('.');
      if (parts.length !== 3) return null;
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const json = typeof atob === 'function'
        ? atob(pad)
        : Buffer.from(pad, 'base64').toString('utf8');
      return JSON.parse(json);
    } catch (_e) {
      return null;
    }
  }

  getTokenExpirationMs() {
    const payload = this._decodeJwtPayload(this.token);
    if (!payload || typeof payload.exp !== 'number') return null;
    return payload.exp * 1000;
  }

  isTokenExpired(bufferSeconds = 0) {
    if (!this.token) return true;
    const expMs = this.getTokenExpirationMs();
    if (!expMs) return false;
    return Date.now() >= expMs - bufferSeconds * 1000;
  }

  async initialize() {
    try {
      const [storedUser, storedEmail, storedUrl] = await Promise.all([
        AsyncStorage.getItem(USER_STORAGE_KEY),
        AsyncStorage.getItem(EMAIL_STORAGE_KEY),
        AsyncStorage.getItem(BASE_URL_KEY),
      ]);

      let storedToken = null;
      if (this._hasKeychain()) {
        try {
          const creds = await Keychain.getGenericPassword({ service: KEYCHAIN_SERVICE });
          if (creds && creds.password) {
            storedToken = creds.password;
          }
        } catch (_e) {
          storedToken = null;
        }
      }
      if (!storedToken && !this._hasKeychain()) {
        storedToken = await AsyncStorage.getItem(DEV_FALLBACK_TOKEN_KEY);
      }

      if (storedToken) this.token = storedToken;
      if (storedUser) this.userId = storedUser;
      if (storedEmail) this.email = storedEmail;
      if (storedUrl) this.apiBaseUrl = storedUrl;
    } catch (e) {
      console.warn('AuthManager init error:', e);
    }
    return this.getSessionStatus();
  }

  async setApiBaseUrl(url) {
    const cleaned = String(url || '').trim().replace(/\/+$/, '');
    if (!cleaned) return this.apiBaseUrl;
    if (!cleaned.startsWith('https://') && !isLocalDevHttp(cleaned)) {
      throw new Error('Insecure remote HTTP transport is forbidden. Use HTTPS for non-local Luminix servers.');
    }
    this.apiBaseUrl = cleaned;
    await AsyncStorage.setItem(BASE_URL_KEY, this.apiBaseUrl);
    return this.apiBaseUrl;
  }

  async setSession(token, userId, email = null) {
    this.token = token || null;
    this.userId = userId || 'default_user';
    this.email = email || this.email;

    if (this._hasKeychain()) {
      // Never mirror sensitive tokens into unencrypted AsyncStorage when Keychain/Keystore is present
      await AsyncStorage.removeItem(DEV_FALLBACK_TOKEN_KEY);
      if (this.token) {
        await Keychain.setGenericPassword(String(this.userId), this.token, {
          service: KEYCHAIN_SERVICE,
        });
      } else if (typeof Keychain.resetGenericPassword === 'function') {
        await Keychain.resetGenericPassword({ service: KEYCHAIN_SERVICE }).catch(() => null);
      }
    } else if (this.token) {
      await AsyncStorage.setItem(DEV_FALLBACK_TOKEN_KEY, this.token);
    } else {
      await AsyncStorage.removeItem(DEV_FALLBACK_TOKEN_KEY);
    }

    await AsyncStorage.setItem(USER_STORAGE_KEY, String(this.userId));
    if (this.email) {
      await AsyncStorage.setItem(EMAIL_STORAGE_KEY, String(this.email));
    }
  }

  async loginWithCredentials(email, password) {
    const endpoint = `${this.apiBaseUrl}/v1/auth/login`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: String(email || '').trim(), password: String(password || '') }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(payload.detail || `Luminix sign-in failed (HTTP ${response.status})`);
    }
    const token = payload.access_token || payload.token;
    const user = payload.user || {};
    const uid = user.id || payload.user_id || 'default_user';
    if (!token) {
      throw new Error('Authentication server did not return an access token.');
    }
    await this.setSession(token, uid, user.email || email);
    return {
      authenticated: true,
      userId: this.userId,
      email: this.email,
      user,
    };
  }

  async refreshToken() {
    if (!this.token || this.isTokenExpired(0)) {
      throw new Error('Authentication token expired (401). Sign in again.');
    }
    const res = await fetch(`${this.apiBaseUrl}/v1/auth/refresh`, {
      method: 'POST',
      headers: this.getHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Token refresh failed (HTTP ${res.status})`);
    }
    const body = await res.json();
    if (body.access_token) {
      await this.setSession(body.access_token, this.userId, this.email);
    }
    return this.getSessionStatus();
  }

  async ensureValidSession() {
    if (!this.token) {
      throw new Error('Authentication missing (401). Sign in before uploading health records.');
    }
    if (this.isTokenExpired(0)) {
      throw new Error('Authentication token expired (401). Re-authenticate to resume sync.');
    }
    if (this.isTokenExpired(300)) {
      await this.refreshToken().catch(() => null);
    }
    return true;
  }

  async verifySession() {
    if (!this.token || this.isTokenExpired(0)) {
      return { authenticated: false, userId: this.userId, reason: 'expired_or_missing_token' };
    }
    const response = await fetch(`${this.apiBaseUrl}/v1/auth/me`, {
      headers: this.getHeaders(),
    });
    if (!response.ok) {
      return { authenticated: false, status: response.status, reason: 'token_rejected' };
    }
    const user = await response.json();
    if (user && user.id) {
      this.userId = String(user.id);
      this.email = user.email || this.email;
    }
    return { authenticated: true, userId: this.userId, email: this.email, user };
  }

  async logout() {
    this.token = null;
    this.userId = 'default_user';
    this.email = null;
    if (Keychain && typeof Keychain.resetGenericPassword === 'function') {
      try {
        await Keychain.resetGenericPassword({ service: KEYCHAIN_SERVICE });
      } catch (_e) {
        // Ignore keychain reset failures
      }
    }
    await AsyncStorage.multiRemove([DEV_FALLBACK_TOKEN_KEY, USER_STORAGE_KEY, EMAIL_STORAGE_KEY]);
  }

  getSessionStatus() {
    return {
      authenticated: Boolean(this.token) && !this.isTokenExpired(0),
      userId: this.userId,
      email: this.email,
      apiBaseUrl: this.apiBaseUrl,
      secureStorage: this._hasKeychain(),
      tokenExpiresAt: this.getTokenExpirationMs() ? new Date(this.getTokenExpirationMs()).toISOString() : null,
    };
  }

  getHeaders() {
    const headers = {
      'Content-Type': 'application/json',
    };
    if (this.token) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    return headers;
  }

  getWebSocketUrl() {
    const wsProtocol = this.apiBaseUrl.startsWith('https') ? 'wss' : 'ws';
    const host = this.apiBaseUrl.replace(/^https?:\/\//, '');
    const tokenQuery = this.token ? `?token=${encodeURIComponent(this.token)}` : '';
    return `${wsProtocol}://${host}/api/v1/health/live/ws${tokenQuery}`;
  }
}

export default new AuthManager();
