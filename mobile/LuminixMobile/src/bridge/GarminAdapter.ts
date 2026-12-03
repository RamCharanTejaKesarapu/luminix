import ExternalProviderBridge from '../Providers/ExternalProviderBridge';
import AuthManager from '../Authentication/AuthManager';
import type {
  CanonicalHealthRecord,
  HealthProviderAdapter,
  MetricType,
  PermissionRequestResult,
  PermissionStatusResult,
  ProviderAvailability,
} from '../types/healthBridge';

const GARMIN_METRICS: MetricType[] = [
  'steps',
  'distance',
  'active_calories',
  'floors_climbed',
  'heart_rate',
  'resting_heart_rate',
  'hrv',
  'spo2',
  'sleep_duration',
  'workout_duration',
  'weight',
  'body_fat',
  'respiratory_rate',
];

export class GarminAdapter implements HealthProviderAdapter {
  readonly providerId = 'garmin' as const;
  readonly platform = 'web' as const;

  async checkAvailability(): Promise<ProviderAvailability> {
    try {
      const res = (await ExternalProviderBridge.getGarminStatus()) as {
        configured?: boolean;
        status?: string;
      };
      const configured = Boolean(res?.configured);
      return {
        available: configured,
        platform: 'web',
        provider: 'garmin',
        status: configured ? 'GARMIN_PARTNER_READY' : 'GARMIN_PARTNER_APPROVAL_REQUIRED',
        actionRequired: configured ? null : 'CONFIGURE_GARMIN_CONSUMER_CREDENTIALS',
      };
    } catch (_e) {
      return {
        available: false,
        platform: 'web',
        provider: 'garmin',
        status: 'GARMIN_STATUS_UNAVAILABLE',
        actionRequired: 'CHECK_BACKEND_CONNECTIVITY',
      };
    }
  }

  async initialize(): Promise<boolean> {
    const avail = await this.checkAvailability();
    return avail.available;
  }

  async requestPermissions(): Promise<PermissionRequestResult> {
    const avail = await this.checkAvailability();
    if (!avail.available) {
      return {
        granted: false,
        error: 'Garmin Health Partner API credentials are not configured on backend.',
      };
    }
    return {
      granted: true,
      grantedRecords: GARMIN_METRICS,
    };
  }

  async getPermissionStatus(): Promise<PermissionStatusResult> {
    const res = (await ExternalProviderBridge.getConnections()) as {
      connections?: Array<{ provider?: string; status?: string }>;
    };
    const garminConn = (res?.connections || []).find((c) => c.provider === 'garmin');
    return {
      granted: Boolean(garminConn && garminConn.status === 'connected'),
      revoked: garminConn && garminConn.status === 'revoked' ? [...GARMIN_METRICS] : [],
      requestStatus: garminConn?.status || 'not_connected',
    };
  }

  getSupportedMetrics(): MetricType[] {
    return [...GARMIN_METRICS];
  }

  async fetchRecords(sinceIso?: string | null): Promise<CanonicalHealthRecord[]> {
    const query = sinceIso ? `?source=garmin&start_date=${encodeURIComponent(sinceIso)}` : '?source=garmin';
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/steps${query}`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { records?: CanonicalHealthRecord[] };
    return data.records || [];
  }
}

export default new GarminAdapter();
