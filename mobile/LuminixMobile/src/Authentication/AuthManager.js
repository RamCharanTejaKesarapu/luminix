import AsyncStorage from '@react-native-async-storage/async-storage';

let Keychain = null;
try {
  Keychain = require('react-native-keychain');
} catch (_e) {
  Keychain = null;
}

const TOKEN_STORAGE_KEY = 'luminix_mobile_auth_token';
const USER_STORAGE_KEY = 'luminix_mobile_user_id';
const EMAIL_STORAGE_KEY = 'luminix_mobile_user_email';
const BASE_URL_KEY = 'luminix_mobile_api_base';
const KEYCHAIN_SERVICE = 'com.luminixmobile.auth';

class AuthManager {
  constructor() {
    this.token = null;
    this.userId = 'default_user';
    this.email = null;
    this.apiBaseUrl = 'http://10.0.2.2:8000';
  }

  async initialize() {
    try {
      const [storedUser, storedEmail, storedUrl] = await Promise.all([
        AsyncStorage.getItem(USER_STORAGE_KEY),
        AsyncStorage.getItem(EMAIL_STORAGE_KEY),
        AsyncStorage.getItem(BASE_URL_KEY),
      ]);

      let storedToken = null;
      if (Keychain && typeof Keychain.getGenericPassword === 'function') {
        try {
          const creds = await Keychain.getGenericPassword({ service: KEYCHAIN_SERVICE });
          if (creds && creds.password) {
            storedToken = creds.password;
          }
        } catch (_e) {
          storedToken = null;
        }
      }
      if (!storedToken) {
        storedToken = await AsyncStorage.getItem(TOKEN_STORAGE_KEY);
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
    this.apiBaseUrl = cleaned;
    await AsyncStorage.setItem(BASE_URL_KEY, this.apiBaseUrl);
    return this.apiBaseUrl;
  }

  async setSession(token, userId, email = null) {
    this.token = token || null;
    this.userId = userId || 'default_user';
    this.email = email || this.email;

    if (Keychain && typeof Keychain.setGenericPassword === 'function' && this.token) {
      try {
        await Keychain.setGenericPassword(String(this.userId), this.token, {
          service: KEYCHAIN_SERVICE,
        });
      } catch (_e) {
        // Fallback to AsyncStorage below
      }
    }

    if (this.token) {
      await AsyncStorage.setItem(TOKEN_STORAGE_KEY, this.token);
    } else {
      await AsyncStorage.removeItem(TOKEN_STORAGE_KEY);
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

  async verifySession() {
    if (!this.token) {
      return { authenticated: false, userId: this.userId, reason: 'missing_token' };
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
    await AsyncStorage.multiRemove([TOKEN_STORAGE_KEY, USER_STORAGE_KEY, EMAIL_STORAGE_KEY]);
  }

  getSessionStatus() {
    return {
      authenticated: Boolean(this.token),
      userId: this.userId,
      email: this.email,
      apiBaseUrl: this.apiBaseUrl,
      secureStorage: Boolean(Keychain && typeof Keychain.setGenericPassword === 'function'),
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
