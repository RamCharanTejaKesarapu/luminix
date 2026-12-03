import AuthManager from '../Authentication/AuthManager';

class WebSocketManager {
  constructor() {
    this.ws = null;
    this.isConnected = false;
    this.listeners = new Set();
    this.reconnectTimer = null;
    this.backoffMs = 3000;
  }

  connect() {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    const url = AuthManager.getWebSocketUrl();
    try {
      this.ws = new WebSocket(url);
      this.ws.onopen = () => {
        this.isConnected = true;
        this.backoffMs = 3000;
        this.notifyListeners({ event: 'ws_connected' });
      };
      this.ws.onmessage = (evt) => {
        try {
          const data = JSON.parse(evt.data);
          this.notifyListeners(data);
        } catch (_e) {
          // Ignore malformed WS payloads
        }
      };
      this.ws.onerror = (err) => {
        this.notifyListeners({ event: 'ws_error', message: err?.message || 'WebSocket connection issue' });
      };
      this.ws.onclose = () => {
        this.isConnected = false;
        this.notifyListeners({ event: 'ws_disconnected' });
        this.scheduleReconnect();
      };
    } catch (_e) {
      this.scheduleReconnect();
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.backoffMs = Math.min(30000, this.backoffMs * 2);
      this.connect();
    }, this.backoffMs);
  }

  send(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  disconnect() {
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
    this.isConnected = false;
  }

  addListener(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notifyListeners(data) {
    this.listeners.forEach((cb) => {
      try {
        cb(data);
      } catch (_e) {
        // Ignore subscriber error
      }
    });
  }
}

export default new WebSocketManager();
