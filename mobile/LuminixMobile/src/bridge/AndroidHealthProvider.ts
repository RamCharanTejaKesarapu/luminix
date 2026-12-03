import HealthConnectAdapter from '../HealthConnectAdapter/HealthConnectAdapter';
import HealthDataReader from '../HealthDataReader/HealthDataReader';
import type {
  CanonicalHealthRecord,
  HealthProviderAdapter,
  MetricType,
  PermissionRequestResult,
  PermissionStatusResult,
  ProviderAvailability,
} from '../types/healthBridge';

const ANDROID_METRICS: MetricType[] = [
  'steps',
  'distance',
  'active_calories',
  'total_calories',
  'basal_metabolic_rate',
  'floors_climbed',
  'heart_rate',
  'resting_heart_rate',
  'hrv',
  'spo2',
  'blood_pressure_systolic',
  'blood_pressure_diastolic',
  'sleep_duration',
  'workout_duration',
  'weight',
  'height',
  'body_fat',
  'body_temperature',
  'blood_glucose',
  'hydration',
  'nutrition_calories',
  'respiratory_rate',
  'menstrual_cycle',
];

export class AndroidHealthProvider implements HealthProviderAdapter {
  readonly providerId = 'health_connect' as const;
  readonly platform = 'android' as const;

  async checkAvailability(): Promise<ProviderAvailability> {
    const sdk = await HealthConnectAdapter.checkSdkAvailability();
    return {
      available: Boolean(sdk.available),
      platform: 'android',
      provider: 'health_connect',
      status: sdk.status || 'UNKNOWN',
      actionRequired: sdk.actionRequired || null,
    };
  }

  async initialize(): Promise<boolean> {
    return HealthConnectAdapter.initialize();
  }

  async requestPermissions(recordTypes?: string[]): Promise<PermissionRequestResult> {
    const res = await HealthConnectAdapter.requestPermissions(recordTypes);
    return {
      granted: Boolean(res?.granted),
      grantedRecords: res?.grantedRecords || [],
      deniedPermissions: res?.deniedPermissions || [],
      error: res?.error,
    };
  }

  async getPermissionStatus(): Promise<PermissionStatusResult> {
    const [granted, rev] = await Promise.all([
      HealthConnectAdapter.hasPermissions(),
      HealthConnectAdapter.detectRevokedPermissions(),
    ]);
    return {
      granted: Boolean(granted),
      revoked: rev?.revoked || [],
      readAuthorizationOpaque: false,
    };
  }

  getSupportedMetrics(): MetricType[] {
    return [...ANDROID_METRICS];
  }

  async fetchRecords(sinceIso?: string | null): Promise<CanonicalHealthRecord[]> {
    return HealthDataReader.readAllCurrentVitals(undefined, sinceIso || undefined) as Promise<CanonicalHealthRecord[]>;
  }

  async fetchDeltaChanges(changesToken?: unknown): Promise<Record<string, unknown>> {
    return HealthConnectAdapter.readChanges(typeof changesToken === 'string' ? changesToken : null);
  }
}

export const AndroidHealthConnectAdapter = AndroidHealthProvider;
export default new AndroidHealthProvider();
