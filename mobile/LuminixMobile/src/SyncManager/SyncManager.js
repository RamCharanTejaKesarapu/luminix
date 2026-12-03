import { AppState, Platform } from 'react-native';
import AuthManager from '../Authentication/AuthManager';
import SecureTransferManager from '../bridge/SecureTransferManager';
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
          this.syncNow('incremental').catch(() => null);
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
      this.emitProgress('reading', 'Checking permissions & reading health records...', 20);
      const checkpoint = await SecureTransferManager.fetchCheckpoint(provider).catch(() => null);
      const watermark = (await LocalHealthDB.getLastSyncWatermark()) || null;
      const rawRecords = await HealthDataReader.readAllCurrentVitals(AuthManager.userId, watermark);

      this.emitProgress('validating', 'Validating & normalizing records...', 45);
      const { valid, rejected } = HealthDataValidator.filterValidRecords(rawRecords);
      if (valid.length) {
        await LocalHealthDB.enqueueRecords(valid);
      }

      let cursorToken = checkpoint?.cursor_token || null;
      let anchorPayload = checkpoint?.anchor_value || null;
      if (Platform.OS === 'android') {
        const prevToken = (await LocalHealthDB.getChangesToken()) || cursorToken;
        const delta = await HealthConnectAdapter.readChanges(prevToken);
        if (delta.nextChangesToken) {
          cursorToken = delta.nextChangesToken;
          await LocalHealthDB.saveChangesToken(delta.nextChangesToken);
        }
        if (Array.isArray(delta.deletedRecordIds) && delta.deletedRecordIds.length) {
          await LocalHealthDB.enqueueDeletions(delta.deletedRecordIds);
        }
        if (Array.isArray(delta.changes) && delta.changes.length && delta.changes[0]?.metric_type) {
          const { valid: deltaValid } = HealthDataValidator.filterValidRecords(delta.changes);
          if (deltaValid.length) await LocalHealthDB.enqueueRecords(deltaValid);
        }
      } else if (Platform.OS === 'ios') {
        let prevAnchors = await LocalHealthDB.getHealthKitAnchors();
        if ((!prevAnchors || !Object.keys(prevAnchors).length) && checkpoint?.anchor_value) {
          try {
            prevAnchors = JSON.parse(checkpoint.anchor_value);
          } catch (_e) {
            prevAnchors = {};
          }
        }
        const delta = await HealthKitAdapter.fetchAnchoredDeltaAll(prevAnchors);
        if (delta.nextAnchors && Object.keys(delta.nextAnchors).length) {
          anchorPayload = JSON.stringify(delta.nextAnchors);
          await LocalHealthDB.saveHealthKitAnchors(delta.nextAnchors);
        }
        if (Array.isArray(delta.deletedRecordIds) && delta.deletedRecordIds.length) {
          await LocalHealthDB.enqueueDeletions(delta.deletedRecordIds);
        }
        if (Array.isArray(delta.upsertedRecords) && delta.upsertedRecords.length) {
          const { valid: deltaValid } = HealthDataValidator.filterValidRecords(delta.upsertedRecords);
          if (deltaValid.length) await LocalHealthDB.enqueueRecords(deltaValid);
        }
      }

      this.emitProgress('uploading', 'Transferring bounded batches to Luminix...', 70);
      const queued = await LocalHealthDB.getUnsyncedRecords(300);
      const pendingDeletions = await LocalHealthDB.getPendingDeletions();

      if (!queued.length && !pendingDeletions.length) {
        this.emitProgress('idle', 'No new health records found since last checkpoint.', 100);
        return {
          status: 'no_new_records',
          provider,
          rejectedLocally: rejected.length,
          syncedAt: new Date().toISOString(),
        };
      }

      const transfer = await SecureTransferManager.uploadChunkedBatches({
        provider,
        records: queued,
        deletedIds: pendingDeletions,
        cursor: cursorToken,
        anchor: anchorPayload,
        syncMode,
        onProgress: (pct, msg) => this.emitProgress('uploading', msg, 70 + Math.round(pct * 0.28)),
      });

      if (transfer.status === 'auth_error') {
        this.authHalted = true;
        throw new Error('Authentication rejected or expired (401/403). Sign in again to resume sync.');
      }

      await LocalHealthDB.saveRetryState({ attempts: 0, nextRetryAt: 0 });
      this.lastSyncResult = transfer;
      this.emitProgress(
        'complete',
        `Transferred +${transfer.totalInserted} new / ${transfer.totalDeduplicated} deduped`,
        100
      );
      return {
        status: transfer.status,
        provider,
        inserted: transfer.totalInserted,
        deduplicated: transfer.totalDeduplicated,
        rejected: transfer.totalRejected + rejected.length,
        batches: transfer.batches,
        synced_at: new Date().toISOString(),
      };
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
        const res = await SecureTransferManager.uploadChunkedBatches({
          provider,
          records: valid,
          syncMode: 'backfill',
        });
        totalSummary.inserted += res.totalInserted || 0;
        totalSummary.deduplicated += res.totalDeduplicated || 0;
        totalSummary.rejected += res.totalRejected || 0;
      }
      totalSummary.chunks += 1;
    }
    this.emitProgress('complete', `30-day backfill complete: +${totalSummary.inserted} records`, 100);
    return totalSummary;
  }

  async clearAuthHaltAndSync() {
    this.authHalted = false;
    await LocalHealthDB.saveRetryState({ attempts: 0, nextRetryAt: 0 });
    return this.syncNow('manual');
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
