import { Platform } from 'react-native';
import AuthManager from '../Authentication/AuthManager';

export const HEALTH_PERMISSION_CATEGORIES = [
  {
    key: 'activity',
    label: 'Activity & Workouts',
    description: 'Steps, distance, active/total calories, and workout sessions.',
    metrics: ['steps', 'distance', 'active_calories', 'total_calories', 'workout_duration'],
  },
  {
    key: 'heart',
    label: 'Heart & Oxygen Metrics',
    description: 'Heart rate, resting HR, HRV, SpO2, and blood pressure.',
    metrics: ['heart_rate', 'resting_heart_rate', 'hrv', 'spo2', 'blood_pressure'],
  },
  {
    key: 'sleep',
    label: 'Sleep & Recovery',
    description: 'Sleep duration and light/deep/REM/awake sleep stages.',
    metrics: ['sleep_duration', 'sleep_stages'],
  },
  {
    key: 'body',
    label: 'Body Measurements',
    description: 'Weight, height, body fat percentage, temperature, and respiratory rate.',
    metrics: ['weight', 'height', 'body_fat', 'body_temperature', 'respiratory_rate'],
  },
  {
    key: 'other',
    label: 'Metabolic & Hydration',
    description: 'Blood glucose and daily hydration intake.',
    metrics: ['blood_glucose', 'hydration'],
  },
];

class PermissionManager {
  constructor() {
    this.isGranted = false;
    this.lastChecked = null;
    this.categoryState = {
      activity: true,
      heart: true,
      sleep: true,
      body: true,
      other: false,
    };
  }

  getActiveProviderId() {
    return Platform.OS === 'ios' ? 'healthkit' : 'health_connect';
  }

  getCategoryCatalog() {
    return HEALTH_PERMISSION_CATEGORIES;
  }

  async checkPermissions(healthAdapter) {
    try {
      const granted = await healthAdapter.hasPermissions();
      this.isGranted = Boolean(granted);
      this.lastChecked = new Date().toISOString();
      return {
        granted: this.isGranted,
        readAuthorizationOpaque: Platform.OS === 'ios',
        lastChecked: this.lastChecked,
      };
    } catch (_e) {
      this.isGranted = false;
      return { granted: false, readAuthorizationOpaque: Platform.OS === 'ios' };
    }
  }

  async requestPermissions(healthAdapter) {
    try {
      const result = await healthAdapter.requestPermissions();
      const ok = typeof result === 'object' ? Boolean(result.granted ?? result.initialized) : Boolean(result);
      this.isGranted = ok;
      this.lastChecked = new Date().toISOString();
      await this.syncPermissionsToBackend(this.categoryState).catch(() => null);
      return typeof result === 'object' ? result : { granted: ok };
    } catch (_e) {
      this.isGranted = false;
      return { granted: false };
    }
  }

  async setCategoryConsent(categoryKey, enabled) {
    this.categoryState[categoryKey] = Boolean(enabled);
    return this.syncPermissionsToBackend(this.categoryState);
  }

  async syncPermissionsToBackend(categories = this.categoryState) {
    const response = await fetch(`${AuthManager.apiBaseUrl}/api/health/permissions`, {
      method: 'POST',
      headers: AuthManager.getHeaders(),
      body: JSON.stringify({
        user_id: AuthManager.userId,
        provider: this.getActiveProviderId(),
        categories,
      }),
    });
    if (!response.ok) {
      throw new Error(`Permission sync HTTP ${response.status}`);
    }
    return response.json();
  }

  async fetchBackendPermissionStatus() {
    const provider = this.getActiveProviderId();
    const res = await fetch(
      `${AuthManager.apiBaseUrl}/api/health/permissions/status?provider=${encodeURIComponent(provider)}`,
      { headers: AuthManager.getHeaders() }
    );
    if (!res.ok) return null;
    return res.json();
  }

  getRequiredMetricKeys() {
    return HEALTH_PERMISSION_CATEGORIES.flatMap((c) => (this.categoryState[c.key] ? c.metrics : []));
  }
}

export default new PermissionManager();
