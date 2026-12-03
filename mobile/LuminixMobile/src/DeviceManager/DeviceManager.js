import AuthManager from '../Authentication/AuthManager';
import HealthDataNormalizer from '../HealthDataNormalizer/HealthDataNormalizer';
import HealthDataValidator from '../HealthDataValidator/HealthDataValidator';

let BleManager = null;
try {
  BleManager = require('react-native-ble-plx').BleManager;
} catch (_e) {
  BleManager = null;
}

class DeviceManager {
  constructor() {
    this.pairedDevices = [];
    this.bleManager = BleManager ? new BleManager() : null;
  }

  async fetchPairedDevicesFromBackend() {
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/connections`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) return this.pairedDevices;
    const data = await res.json();
    this.pairedDevices = data.connections || [];
    return this.pairedDevices;
  }

  getPairedDevices() {
    return this.pairedDevices;
  }

  parseBloodPressureGATT(buffer) {
    if (!buffer || buffer.length < 7) return null;
    const flags = buffer[0];
    const isKpa = (flags & 0x01) !== 0;
    const sRaw = buffer[1] | (buffer[2] << 8);
    const dRaw = buffer[3] | (buffer[4] << 8);
    const kpaToMmHg = 7.50062;
    const systolic = isKpa ? Math.round(sRaw * kpaToMmHg) : sRaw;
    const diastolic = isKpa ? Math.round(dRaw * kpaToMmHg) : dRaw;
    return { systolic, diastolic, timestamp: new Date().toISOString() };
  }

  async recordDirectBPMeasurement(systolic, diastolic, deviceId = 'ble-cuff') {
    const normalized = HealthDataNormalizer.normalizeDirectBP(systolic, diastolic, deviceId, AuthManager.userId);
    const { valid } = HealthDataValidator.filterValidRecords(normalized);
    if (!valid.length) {
      throw new Error('Blood pressure values failed physiological validation.');
    }
    const response = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync`, {
      method: 'POST',
      headers: AuthManager.getHeaders(),
      body: JSON.stringify({
        user_id: AuthManager.userId,
        provider: 'health_connect',
        samples: valid,
        sync_mode: 'manual',
      }),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return response.json();
  }
}

export default new DeviceManager();
