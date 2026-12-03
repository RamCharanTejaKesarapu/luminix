import AuthManager from '../Authentication/AuthManager';
import WebSocketManager from '../WebSocketManager/WebSocketManager';

class LiveMonitoringManager {
  constructor() {
    this.isStreaming = false;
    this.sessionId = null;
    this.sessionType = 'monitoring';
    this.startedAt = null;
  }

  async startLiveSession(sessionType = 'monitoring') {
    this.sessionType = sessionType;
    try {
      const response = await fetch(`${AuthManager.apiBaseUrl}/api/v1/health/live/start`, {
        method: 'POST',
        headers: AuthManager.getHeaders(),
        body: JSON.stringify({
          user_id: AuthManager.userId,
          session_type: sessionType,
        }),
      });
      if (response.ok) {
        const data = await response.json();
        this.sessionId = data.session?.session_id || null;
      }
      this.isStreaming = true;
      this.startedAt = new Date().toISOString();
      WebSocketManager.connect();
      return true;
    } catch (_e) {
      return false;
    }
  }

  async stopLiveSession() {
    if (!this.isStreaming) return false;
    try {
      await fetch(`${AuthManager.apiBaseUrl}/api/v1/health/live/stop`, {
        method: 'POST',
        headers: AuthManager.getHeaders(),
        body: JSON.stringify({
          user_id: AuthManager.userId,
          session_id: this.sessionId,
        }),
      });
    } catch (_e) {
      // Ignore stop error on offline teardown
    }
    this.isStreaming = false;
    this.sessionId = null;
    return true;
  }
}

export default new LiveMonitoringManager();
