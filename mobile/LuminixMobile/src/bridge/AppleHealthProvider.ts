import HealthDataReader from '../HealthDataReader/HealthDataReader';
import HealthKitAdapter from '../HealthKitAdapter/HealthKitAdapter';
import type {
  CanonicalHealthRecord,
  HealthProviderAdapter,
  MetricType,
  PermissionRequestResult,
  PermissionStatusResult,
  ProviderAvailability,
} from '../types/healthBridge';

const IOS_METRICS: MetricType[] = [
  'steps',
  'distance',
  'active_calories',
  'basal_metabolic_rate',
  'floors_climbed',
  'heart_rate',
  'resting_heart_rate',
  'walking_heart_rate_avg',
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

export class AppleHealthProvider implements HealthProviderAdapter {
  readonly providerId = 'healthkit' as const;
  readonly platform = 'ios' as const;

  async checkAvailability(): Promise<ProviderAvailability> {
    const native = await HealthKitAdapter.checkNativeAvailability();
    return {
      available: Boolean(native?.available),
      platform: 'ios',
      provider: 'healthkit',
      status: native?.available ? 'HEALTHKIT_AVAILABLE' : 'HEALTHKIT_UNAVAILABLE',
      readAuthorizationOpaque: true,
    };
  }

  async initialize(): Promise<boolean> {
    const res = await HealthKitAdapter.requestPermissions();
    return Boolean((res as { initialized?: boolean }).initialized);
  }

  async requestPermissions(categories?: string[]): Promise<PermissionRequestResult> {
    const res = await HealthKitAdapter.requestPermissions(categories);
    return {
      granted: Boolean((res as { initialized?: boolean }).initialized),
      readAuthorizationOpaque: true,
      error: (res as { error?: string }).error,
    };
  }

  async getPermissionStatus(): Promise<PermissionStatusResult> {
    const [hasPerm, req] = await Promise.all([
      HealthKitAdapter.hasPermissions(),
      HealthKitAdapter.getAuthorizationRequestStatus(),
    ]);
    return {
      granted: Boolean(hasPerm),
      revoked: [],
      readAuthorizationOpaque: true,
      requestStatus: (req as { requestStatus?: string }).requestStatus,
    };
  }

  getSupportedMetrics(): MetricType[] {
    return [...IOS_METRICS];
  }

  async fetchRecords(sinceIso?: string | null): Promise<CanonicalHealthRecord[]> {
    return HealthDataReader.readAllCurrentVitals(undefined, sinceIso || undefined) as Promise<CanonicalHealthRecord[]>;
  }

  async fetchDeltaChanges(anchorsMap?: unknown): Promise<Record<string, unknown>> {
    const map = typeof anchorsMap === 'object' && anchorsMap !== null ? (anchorsMap as Record<string, string>) : {};
    return HealthKitAdapter.fetchAnchoredDeltaAll(map);
  }
}

export const AppleHealthKitAdapter = AppleHealthProvider;
export default new AppleHealthProvider();
