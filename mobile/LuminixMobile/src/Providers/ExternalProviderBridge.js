import AuthManager from '../Authentication/AuthManager';

class ExternalProviderBridge {
  async getProviderStatus() {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/providers`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) {
      throw new Error(`Providers check failed (HTTP ${res.status})`);
    }
    return res.json();
  }

  async getConnections() {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/connections`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) throw new Error(`Connections fetch failed (HTTP ${res.status})`);
    return res.json();
  }

  async registerConnection({ provider, deviceName, deviceId = null, deviceType = 'smartwatch', platform = null }) {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/connections`, {
      method: 'POST',
      headers: AuthManager.getHeaders(),
      body: JSON.stringify({
        user_id: AuthManager.userId,
        provider,
        device_name: deviceName,
        device_id: deviceId,
        device_type: deviceType,
        platform,
      }),
    });
    if (!res.ok) throw new Error(`Register connection failed (HTTP ${res.status})`);
    return res.json();
  }

  async disconnectConnection(connectionId) {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/connections/${connectionId}`, {
      method: 'DELETE',
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) throw new Error(`Disconnect failed (HTTP ${res.status})`);
    return res.json();
  }

  async getFitbitAuthorizeUrl() {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/oauth/fitbit/authorize`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) throw new Error(`Fitbit OAuth check failed (HTTP ${res.status})`);
    return res.json();
  }

  async getGarminStatus() {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/oauth/garmin/status`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) throw new Error(`Garmin status check failed (HTTP ${res.status})`);
    return res.json();
  }

  async getHealthSummary() {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/summary`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) throw new Error(`Summary fetch failed (HTTP ${res.status})`);
    return res.json();
  }

  async getSyncStatus() {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync/status`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) throw new Error(`Sync status failed (HTTP ${res.status})`);
    return res.json();
  }

  async getSyncHistory(limit = 20) {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync/history?limit=${limit}`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) throw new Error(`Sync history failed (HTTP ${res.status})`);
    return res.json();
  }

  async exportMyHealthData() {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/data/export`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) throw new Error(`Data export failed (HTTP ${res.status})`);
    return res.json();
  }

  async eraseMyHealthData() {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/data?confirm_erase=true`, {
      method: 'DELETE',
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) throw new Error(`Data erasure failed (HTTP ${res.status})`);
    return res.json();
  }

  async syncProvider(provider, samples = [], cursorToken = null) {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync`, {
      method: 'POST',
      headers: AuthManager.getHeaders(),
      body: JSON.stringify({
        user_id: AuthManager.userId,
        provider,
        samples,
        cursor_token: cursorToken,
      }),
    });
    if (!res.ok) throw new Error(`Sync failed for ${provider}: ${res.status}`);
    return res.json();
  }
}

export default new ExternalProviderBridge();
