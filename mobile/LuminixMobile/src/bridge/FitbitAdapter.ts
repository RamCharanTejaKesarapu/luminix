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

const FITBIT_METRICS: MetricType[] = [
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
];

export class FitbitAdapter implements HealthProviderAdapter {
  readonly providerId = 'fitbit' as const;
  readonly platform = 'web' as const;
  private authorized = false;

  async checkAvailability(): Promise<ProviderAvailability> {
    try {
      const res = (await ExternalProviderBridge.getFitbitAuthorizeUrl()) as {
        configured?: boolean;
        authorize_url?: string | null;
      };
      const configured = Boolean(res?.configured);
      return {
        available: configured,
        platform: 'web',
        provider: 'fitbit',
        status: configured ? 'FITBIT_OAUTH_READY' : 'FITBIT_CREDENTIALS_MISSING',
        actionRequired: configured ? null : 'CONFIGURE_FITBIT_CLIENT_CREDENTIALS',
      };
    } catch (_e) {
      return {
        available: false,
        platform: 'web',
        provider: 'fitbit',
        status: 'FITBIT_STATUS_UNAVAILABLE',
        actionRequired: 'CHECK_BACKEND_CONNECTIVITY',
      };
    }
  }

  async initialize(): Promise<boolean> {
    const avail = await this.checkAvailability();
    return avail.available;
  }

  async requestPermissions(_metricsOrCategories?: string[]): Promise<PermissionRequestResult> {
    const res = (await ExternalProviderBridge.getFitbitAuthorizeUrl()) as {
      configured?: boolean;
      authorize_url?: string | null;
    };
    if (!res?.configured || !res.authorize_url) {
      return {
        granted: false,
        error: 'Fitbit OAuth client credentials are not configured on backend.',
      };
    }
    this.authorized = true;
    return {
      granted: true,
      grantedRecords: FITBIT_METRICS,
    };
  }

  async getPermissionStatus(): Promise<PermissionStatusResult> {
    const res = (await ExternalProviderBridge.getConnections()) as {
      connections?: Array<{ provider?: string; status?: string }>;
    };
    const fitbitConn = (res?.connections || []).find((c) => c.provider === 'fitbit');
    const active = Boolean(fitbitConn && fitbitConn.status === 'connected');
    return {
      granted: active || this.authorized,
      revoked: fitbitConn && fitbitConn.status === 'revoked' ? [...FITBIT_METRICS] : [],
      requestStatus: active ? 'connected' : 'not_connected',
    };
  }

  getSupportedMetrics(): MetricType[] {
    return [...FITBIT_METRICS];
  }

  async fetchRecords(sinceIso?: string | null): Promise<CanonicalHealthRecord[]> {
    const query = sinceIso ? `?source=fitbit&start_date=${encodeURIComponent(sinceIso)}` : '?source=fitbit';
    const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/steps${query}`, {
      headers: AuthManager.getHeaders(),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { records?: CanonicalHealthRecord[] };
    return data.records || [];
  }
}

export default new FitbitAdapter();
