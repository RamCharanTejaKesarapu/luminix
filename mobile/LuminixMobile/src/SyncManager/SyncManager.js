import { AppState, Platform } from 'react-native';
import AuthManager from '../Authentication/AuthManager';
import HealthConnectAdapter from '../HealthConnectAdapter/HealthConnectAdapter';
import HealthDataReader from '../HealthDataReader/HealthDataReader';
import HealthDataValidator from '../HealthDataValidator/HealthDataValidator';
import HealthKitAdapter from '../HealthKitAdapter/HealthKitAdapter';
import LocalHealthDB from '../LocalHealthDatabase/LocalHealthDB';

let NetInfo = null;
try {
  NetInfo = require('@react-native-community/netinfo');
} catch (_e) {
  NetInfo = null;
}

class SyncManager {
  constructor() {
    this.isSyncing = false;
    this.syncInterval = null;
    this.authHalted = false;
    this.appStateSubscription = null;
    this.netInfoSubscription = null;
    this.onProgressCallback = null;
    this.lastSyncResult = null;
  }

  setProgressListener(cb) {
    this.onProgressCallback = cb;
  }

  emitProgress(stage, message, percent = 0) {
    if (typeof this.onProgressCallback === 'function') {
      this.onProgressCallback({ stage, message, percent, timestamp: new Date().toISOString() });
    }
  }

  _activeProviderId() {
    return Platform.OS === 'ios' ? 'healthkit' : 'health_connect';
  }

  async ensureNativeConnectionRegistered() {
    const provider = this._activeProviderId();
    const deviceName = Platform.OS === 'ios' ? 'iPhone / Apple HealthKit' : 'Android Health Connect';
    const response = await fetch(`${AuthManager.apiBaseUrl}/api/health/connections`, {
      method: 'POST',
      headers: AuthManager.getHeaders(),
      body: JSON.stringify({
        user_id: AuthManager.userId,
        provider,
        device_name: deviceName,
        device_type: 'smartphone_health_hub',
        platform: Platform.OS,
      }),
    });
    if (!response.ok) {
      throw new Error(`Connection registration failed (HTTP ${response.status})`);
    }
    return response.json();
  }

  initializeAutoSync(intervalMinutes = 15) {
    this.startBackgroundSync(intervalMinutes);
    if (!this.appStateSubscription) {
      this.appStateSubscription = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active' && !this.authHalted) {
          this.syncNow().catch(() => null);
        }
      });
    }
    if (!this.netInfoSubscription && NetInfo && typeof NetInfo.addEventListener === 'function') {
      this.netInfoSubscription = NetInfo.addEventListener((state) => {
        if (state?.isConnected && !this.authHalted) {
          this.flushQueuedOfflineRecords().catch(() => null);
        }
      });
    }
  }

  teardownAutoSync() {
    this.stopBackgroundSync();
    if (this.appStateSubscription) {
      this.appStateSubscription.remove();
      this.appStateSubscription = null;
    }
    if (this.netInfoSubscription) {
      this.netInfoSubscription();
      this.netInfoSubscription = null;
    }
  }

  async syncNow(syncMode = 'incremental') {
    if (this.isSyncing) return { status: 'already_syncing' };
    if (this.authHalted) return { status: 'auth_halted', reason: 'Sign in required before syncing.' };

    const retryState = await LocalHealthDB.getRetryState();
    if (retryState?.nextRetryAt && Date.now() < retryState.nextRetryAt) {
      return { status: 'backoff_active', nextRetryAt: new Date(retryState.nextRetryAt).toISOString() };
    }

    this.isSyncing = true;
    const provider = this._activeProviderId();
    try {
      this.emitProgress('reading', 'Reading permitted health records...', 20);
      const watermark = await LocalHealthDB.getLastSyncWatermark();
      const rawRecords = await HealthDataReader.readAllCurrentVitals(AuthManager.userId, watermark);

      this.emitProgress('validating', 'Validating & normalizing metrics...', 45);
      const { valid, rejected } = HealthDataValidator.filterValidRecords(rawRecords);
      if (valid.length) {
        await LocalHealthDB.enqueueRecords(valid);
      }

      if (Platform.OS === 'android') {
        const prevToken = await LocalHealthDB.getChangesToken();
        const delta = await HealthConnectAdapter.readChanges(prevToken);
        if (delta.nextChangesToken) {
          await LocalHealthDB.saveChangesToken(delta.nextChangesToken);
        }
        const deletedIds = (delta.changes || [])
          .filter((c) => c.type === 'Deletion' || c.recordId)
          .map((c) => c.recordId)
          .filter(Boolean);
        if (deletedIds.length) {
          await LocalHealthDB.enqueueDeletions(deletedIds);
        }
      }

      this.emitProgress('uploading', 'Synchronizing with Luminix Health Bridge...', 75);
      const queued = await LocalHealthDB.getUnsyncedRecords(150);
      const pendingDeletions = await LocalHealthDB.getPendingDeletions();
      const cursorToken = Platform.OS === 'android' ? await LocalHealthDB.getChangesToken() : null;

      if (!queued.length && !pendingDeletions.length) {
        this.emitProgress('idle', 'No new health records found since last watermark.', 100);
        return {
          status: 'no_new_records',
          provider,
          rejectedLocally: rejected.length,
          syncedAt: new Date().toISOString(),
        };
      }

      const response = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync`, {
        method: 'POST',
        headers: AuthManager.getHeaders(),
        body: JSON.stringify({
          user_id: AuthManager.userId,
          provider,
          samples: queued,
          deleted_ids: pendingDeletions,
          cursor_token: cursorToken,
          sync_mode: syncMode,
        }),
      });

      if (response.status === 401 || response.status === 403) {
        this.authHalted = true;
        throw new Error(`Authentication error (${response.status})`);
      }
      if (!response.ok) {
        const errBody = await response.text();
        throw new Error(`Sync HTTP ${response.status}: ${errBody}`);
      }

      const data = await response.json();
      await LocalHealthDB.acknowledgeSynced(queued.length, data.synced_at || new Date().toISOString());
      if (pendingDeletions.length) {
        await LocalHealthDB.clearPendingDeletions();
      }
      await LocalHealthDB.saveRetryState({ attempts: 0, nextRetryAt: 0 });
      this.lastSyncResult = data;
      this.emitProgress('complete', `Synced ${data.inserted || 0} new / ${data.deduplicated || 0} deduped records`, 100);
      return data;
    } catch (e) {
      const prev = await LocalHealthDB.getRetryState();
      const attempts = (prev?.attempts || 0) + 1;
      const backoffMs = Math.min(30 * 60 * 1000, Math.pow(2, attempts) * 5000);
      await LocalHealthDB.saveRetryState({ attempts, nextRetryAt: Date.now() + backoffMs });
      this.emitProgress('error', e.message, 0);
      return { status: 'failed', error: e.message };
    } finally {
      this.isSyncing = false;
    }
  }

  async flushQueuedOfflineRecords() {
    return this.syncNow('incremental');
  }

  async backfill30Days(chunkDays = 7) {
    if (this.isSyncing) return { status: 'already_syncing' };
    const provider = this._activeProviderId();
    const totalSummary = { status: 'completed', chunks: 0, inserted: 0, deduplicated: 0, rejected: 0 };
    const now = Date.now();
    const totalDays = 30;

    for (let offset = totalDays; offset > 0; offset -= chunkDays) {
      const startMs = now - offset * 86400000;
      const startIso = new Date(startMs).toISOString();
      const pct = Math.round(((totalDays - offset + chunkDays) / totalDays) * 90);
      this.emitProgress('backfill', `Backfilling history (${offset}d ago)...`, Math.min(95, pct));
      const records = await HealthDataReader.readAllCurrentVitals(AuthManager.userId, startIso);
      const { valid } = HealthDataValidator.filterValidRecords(records);
      if (valid.length) {
        const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync`, {
          method: 'POST',
          headers: AuthManager.getHeaders(),
          body: JSON.stringify({
            user_id: AuthManager.userId,
            provider,
            samples: valid,
            sync_mode: 'backfill',
          }),
        });
        if (res.ok) {
          const data = await res.json();
          totalSummary.inserted += data.inserted || 0;
          totalSummary.deduplicated += data.deduplicated || 0;
          totalSummary.rejected += data.rejected || 0;
        }
      }
      totalSummary.chunks += 1;
    }
    this.emitProgress('complete', `30-day backfill complete: +${totalSummary.inserted} records`, 100);
    return totalSummary;
  }

  async clearAuthHaltAndSync() {
    this.authHalted = false;
    await LocalHealthDB.saveRetryState({ attempts: 0, nextRetryAt: 0 });
    return this.syncNow();
  }

  startBackgroundSync(intervalMinutes = 15) {
    this.stopBackgroundSync();
    if (Platform.OS === 'ios' && HealthKitAdapter.isAvailable()) {
      HealthKitAdapter.registerBackgroundObservers(() => {
        if (!this.authHalted) {
          this.syncNow('background').catch(() => null);
        }
      }).catch(() => null);
    }
    this.syncInterval = setInterval(() => {
      if (!this.authHalted) {
        this.syncNow('background').catch(() => null);
      }
    }, Math.max(1, intervalMinutes) * 60 * 1000);
  }

  stopBackgroundSync() {
    if (this.syncInterval) {
      clearInterval(this.syncInterval);
      this.syncInterval = null;
    }
  }
}

export default new SyncManager();
