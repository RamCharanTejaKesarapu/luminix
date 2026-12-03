/**
 * Canonical TypeScript contracts for Luminix Universal Health Data Bridge
 * across Android Health Connect (Kotlin) and Apple HealthKit (Swift).
 */

export type HealthPlatformOS = 'android' | 'ios' | 'web';

export type HealthProviderId = 'health_connect' | 'healthkit' | 'fitbit' | 'garmin';

export type PermissionCategoryKey = 'activity' | 'heart' | 'sleep' | 'body' | 'other';

export type BridgeNativeErrorCode =
  | 'PROVIDER_UNAVAILABLE'
  | 'PROVIDER_UPDATE_REQUIRED'
  | 'ACTIVITY_REQUIRED'
  | 'NOT_INITIALIZED'
  | 'UNSUPPORTED_METRIC'
  | 'PERMISSION_DENIED'
  | 'QUERY_FAILED'
  | 'TOKEN_EXPIRED'
  | 'NETWORK_ERROR'
  | 'CANCELLED'
  | 'UNKNOWN';

export interface NormalizedBridgeError {
  code: BridgeNativeErrorCode;
  nativeCode?: string;
  platform: HealthPlatformOS;
  message: string;
  recoverable: boolean;
  actionRequired?: string | null;
}

export type MetricType =
  | 'steps'
  | 'distance'
  | 'active_calories'
  | 'total_calories'
  | 'basal_metabolic_rate'
  | 'floors_climbed'
  | 'heart_rate'
  | 'resting_heart_rate'
  | 'walking_heart_rate_avg'
  | 'hrv'
  | 'spo2'
  | 'blood_pressure_systolic'
  | 'blood_pressure_diastolic'
  | 'sleep_duration'
  | 'workout_duration'
  | 'weight'
  | 'height'
  | 'body_fat'
  | 'body_temperature'
  | 'blood_glucose'
  | 'hydration'
  | 'nutrition_calories'
  | 'respiratory_rate'
  | 'menstrual_cycle';

export interface CanonicalHealthRecord {
  metric_type: MetricType | string;
  value: number;
  unit: string;
  source: string;
  source_app?: string | null;
  source_device?: string | null;
  source_record_id?: string | null;
  start_time: string;
  end_time?: string | null;
  timestamp: string;
  timezone_name: string;
  metadata?: Record<string, unknown>;
}

export interface ProviderAvailability {
  available: boolean;
  platform: HealthPlatformOS;
  provider: HealthProviderId;
  status: string;
  actionRequired?: string | null;
  readAuthorizationOpaque?: boolean;
}

export interface PermissionRequestResult {
  granted: boolean;
  grantedRecords?: unknown[];
  deniedPermissions?: unknown[];
  readAuthorizationOpaque?: boolean;
  error?: string;
}

export interface PermissionStatusResult {
  granted: boolean;
  revoked: string[];
  readAuthorizationOpaque?: boolean;
  requestStatus?: string;
}

export interface HealthProviderAdapter {
  readonly providerId: HealthProviderId;
  readonly platform: HealthPlatformOS;
  checkAvailability(): Promise<ProviderAvailability>;
  initialize(): Promise<boolean>;
  requestPermissions(metricsOrCategories?: string[]): Promise<PermissionRequestResult>;
  getPermissionStatus(): Promise<PermissionStatusResult>;
  getSupportedMetrics(): MetricType[];
  fetchRecords(sinceIso?: string | null): Promise<CanonicalHealthRecord[]>;
  fetchDeltaChanges?(cursorOrAnchor?: unknown): Promise<Record<string, unknown>>;
}

export interface SyncProgressEvent {
  stage: string;
  message: string;
  percent: number;
  timestamp: string;
}

export interface SyncBatchPayload {
  provider: HealthProviderId | string;
  schema_version: string;
  batch_id: string;
  idempotency_key: string;
  record_count: number;
  records: CanonicalHealthRecord[];
  deleted_ids: string[];
  cursor?: string | null;
  anchor?: string | null;
  sync_mode: 'incremental' | 'backfill' | 'manual' | 'background';
}

export interface SyncBatchResult {
  batch_id: string;
  provider: string;
  record_count: number;
  inserted: number;
  updated: number;
  deduplicated: number;
  rejected: number;
  status: 'persisted' | 'partial' | 'confirmed' | 'failed';
  idempotent_replay?: boolean;
  errors?: Array<{
    record_index?: number;
    error_code?: string;
    error_message?: string;
  }>;
}

export interface SynchronizationStatusSnapshot {
  isSyncing: boolean;
  platform: HealthPlatformOS;
  provider: HealthProviderId;
  lastSyncedAt: string | null;
  pendingOfflineCount: number;
  pendingDeletionsCount: number;
  lastError: NormalizedBridgeError | null;
  revokedPermissions: string[];
}

export interface UniversalHealthBridgeContract {
  getPlatform(): HealthPlatformOS;
  getProviderAdapter(providerId?: HealthProviderId): HealthProviderAdapter | null;
  checkAvailability(): Promise<ProviderAvailability>;
  initializeProvider(): Promise<boolean>;
  requestPermissions(metrics?: string[]): Promise<PermissionRequestResult>;
  getPermissionStatus(): Promise<PermissionStatusResult>;
  getAvailableMetrics(): MetricType[];
  fetchHealthRecords(sinceIso?: string | null): Promise<CanonicalHealthRecord[]>;
  fetchHistoricalRecords(daysBack?: number): Promise<CanonicalHealthRecord[]>;
  startSynchronization(syncMode?: 'incremental' | 'manual' | 'backfill' | 'background'): Promise<Record<string, unknown>>;
  getSynchronizationStatus(): Promise<SynchronizationStatusSnapshot>;
  cancelSynchronization(): void;
  getConnectedSources(): Promise<Array<Record<string, unknown>>>;
  disconnectProvider(connectionId: string): Promise<boolean>;
  subscribeSyncEvents(listener: (event: SyncProgressEvent) => void): () => void;
}
