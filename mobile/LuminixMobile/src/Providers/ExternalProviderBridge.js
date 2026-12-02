/**
 * Luminix Mobile Health Bridge — Cloud Wearable Provider Bridge (Fitbit & Garmin)
 * Coordinates OAuth readiness checks and incremental backend sync requests.
 * Requires FITBIT_CLIENT_ID/SECRET or Garmin Partner API credentials on the backend.
 */

import AuthManager from '../Authentication/AuthManager';

class ExternalProviderBridge {
  async getProviderStatus() {
    const res = await fetch(
      `${AuthManager.apiBaseUrl}/api/v1/automation/providers/oauth-status?user_id=${encodeURIComponent(AuthManager.userId || 'default')}`,
      { headers: AuthManager.getHeaders() }
    );
    if (!res.ok) {
      throw new Error(`Provider status error: HTTP ${res.status}`);
    }
    return await res.json();
  }

  async syncProvider(provider, samples = [], cursorToken = null) {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/v1/automation/sync/${encodeURIComponent(provider)}`, {
      method: 'POST',
      headers: AuthManager.getHeaders(),
      body: JSON.stringify({
        userId: AuthManager.userId || 'default',
        cursor_token: cursorToken,
        samples,
      }),
    });
    return await res.json();
  }
}

export default new ExternalProviderBridge();
