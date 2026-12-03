import { NativeEventEmitter, NativeModules, Platform } from 'react-native';
import LocalHealthDB from '../LocalHealthDatabase/LocalHealthDB';
import ExternalProviderBridge from '../Providers/ExternalProviderBridge';
import SyncManager from '../SyncManager/SyncManager';
import AndroidHealthProvider from './AndroidHealthProvider';
import AppleHealthProvider from './AppleHealthProvider';
import FitbitAdapter from './FitbitAdapter';
import GarminAdapter from './GarminAdapter';
import { normalizeNativeError } from './NativeErrorMapper';
import SecureTransferManager from './SecureTransferManager';
import type {
  CanonicalHealthRecord,
  HealthPlatformOS,
  HealthProviderAdapter,
  HealthProviderId,
  MetricType,
  NormalizedBridgeError,
  PermissionRequestResult,
  PermissionStatusResult,
  ProviderAvailability,
  SynchronizationStatusSnapshot,
  SyncProgressEvent,
  UniversalHealthBridgeContract,
} from '../types/healthBridge';

export class UniversalHealthBridge implements UniversalHealthBridgeContract {
  private nativeSubscription: { remove: () => void } | null = null;
  private syncListeners: Set<(event: SyncProgressEvent) => void> = new Set();
  private lastError: NormalizedBridgeError | null = null;
  private revokedPermissions: string[] = [];

  constructor() {
    SyncManager.setProgressListener((evt: SyncProgressEvent) => {
      this.syncListeners.forEach((cb) => {
        try {
          cb(evt);
        } catch (_e) {
          // Ignore subscriber exception
        }
      });
    });
  }

  getPlatform(): HealthPlatformOS {
    if (Platform.OS === 'android') return 'android';
    if (Platform.OS === 'ios') return 'ios';
    return 'web';
  }

  getProviderAdapter(providerId?: HealthProviderId): HealthProviderAdapter | null {
    if (providerId === 'health_connect') return AndroidHealthProvider;
    if (providerId === 'healthkit') return AppleHealthProvider;
    if (providerId === 'fitbit') return FitbitAdapter;
    if (providerId === 'garmin') return GarminAdapter;
    if (Platform.OS === 'android') return AndroidHealthProvider;
    if (Platform.OS === 'ios') return AppleHealthProvider;
    return null;
  }

  async checkAvailability(): Promise<ProviderAvailability> {
    const adapter = this.getProviderAdapter();
    if (!adapter) {
      return {
        available: false,
        platform: this.getPlatform(),
        provider: 'health_connect',
        status: 'UNSUPPORTED_PLATFORM',
      };
    }
    try {
      return await adapter.checkAvailability();
    } catch (e) {
      this.lastError = normalizeNativeError(e, this.getPlatform());
      throw this.lastError;
    }
  }

  async initializeProvider(): Promise<boolean> {
    const adapter = this.getProviderAdapter();
    if (!adapter) return false;
    try {
      return await adapter.initialize();
    } catch (e) {
      this.lastError = normalizeNativeError(e, this.getPlatform());
      throw this.lastError;
    }
  }

  async requestPermissions(metrics?: string[]): Promise<PermissionRequestResult> {
    const adapter = this.getProviderAdapter();
    if (!adapter) return { granted: false };
    try {
      return await adapter.requestPermissions(metrics);
    } catch (e) {
      this.lastError = normalizeNativeError(e, this.getPlatform());
      return { granted: false, error: this.lastError.message };
    }
  }

  async getPermissionStatus(): Promise<PermissionStatusResult> {
    const adapter = this.getProviderAdapter();
    if (!adapter) return { granted: false, revoked: [] };
    try {
      const status = await adapter.getPermissionStatus();
      this.revokedPermissions = status.revoked || [];
      return status;
    } catch (e) {
      this.lastError = normalizeNativeError(e, this.getPlatform());
      return { granted: false, revoked: [] };
    }
  }

  getAvailableMetrics(): MetricType[] {
    const adapter = this.getProviderAdapter();
    return adapter ? adapter.getSupportedMetrics() : [];
  }

  async fetchHealthRecords(sinceIso?: string | null): Promise<CanonicalHealthRecord[]> {
    const adapter = this.getProviderAdapter();
    if (!adapter) return [];
    try {
      return await adapter.fetchRecords(sinceIso);
    } catch (e) {
      this.lastError = normalizeNativeError(e, this.getPlatform());
      throw this.lastError;
    }
  }

  async fetchHistoricalRecords(daysBack: number = 30): Promise<CanonicalHealthRecord[]> {
    const sinceIso = new Date(Date.now() - Math.max(1, daysBack) * 86400000).toISOString();
    return this.fetchHealthRecords(sinceIso);
  }

  async startSynchronization(syncMode: 'incremental' | 'manual' | 'backfill' | 'background' = 'manual'): Promise<Record<string, unknown>> {
    this.lastError = null;
    try {
      if (syncMode === 'backfill') {
        return (await SyncManager.backfill30Days(7)) as Record<string, unknown>;
      }
      return (await SyncManager.syncNow(syncMode)) as Record<string, unknown>;
    } catch (e) {
      this.lastError = normalizeNativeError(e, this.getPlatform());
      throw this.lastError;
    }
  }

  async getSynchronizationStatus(): Promise<SynchronizationStatusSnapshot> {
    const adapter = this.getProviderAdapter();
    const qStats = await LocalHealthDB.getQueueStats();
    return {
      isSyncing: Boolean(SyncManager.isSyncing),
      platform: this.getPlatform(),
      provider: adapter ? adapter.providerId : 'health_connect',
      lastSyncedAt: qStats.lastWatermark || null,
      pendingOfflineCount: qStats.queuedCount || 0,
      pendingDeletionsCount: qStats.pendingDeletionsCount || 0,
      lastError: this.lastError,
      revokedPermissions: this.revokedPermissions,
    };
  }

  cancelSynchronization(): void {
    SecureTransferManager.cancelActiveTransfer();
  }

  async getConnectedSources(): Promise<Array<Record<string, unknown>>> {
    const res = await ExternalProviderBridge.getConnections();
    return (res.connections || []) as Array<Record<string, unknown>>;
  }

  async disconnectProvider(connectionId: string): Promise<boolean> {
    await ExternalProviderBridge.disconnectConnection(connectionId);
    return true;
  }

  subscribeSyncEvents(listener: (event: SyncProgressEvent) => void): () => void {
    this.syncListeners.add(listener);
    return () => {
      this.syncListeners.delete(listener);
    };
  }

  subscribeNativeHealthUpdates(onUpdate: (evt?: unknown) => void): () => void {
    if (this.nativeSubscription) {
      this.nativeSubscription.remove();
      this.nativeSubscription = null;
    }
    if (Platform.OS === 'ios' && NativeModules.LuminixHealthKitObserver) {
      const emitter = new NativeEventEmitter(NativeModules.LuminixHealthKitObserver);
      this.nativeSubscription = emitter.addListener('LuminixHealthKitSampleUpdated', onUpdate);
      return () => {
        this.nativeSubscription?.remove();
        this.nativeSubscription = null;
      };
    }
    return () => {};
  }
}

export default new UniversalHealthBridge();
