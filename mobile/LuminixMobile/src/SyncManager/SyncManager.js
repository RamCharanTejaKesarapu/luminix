/**
 * Luminix Mobile Health Bridge — Sync Manager
 * Orchestrates open/foreground/periodic incremental sync, change tokens,
 * deletion reconciliation, exponential backoff retries, and auth halt recovery.
 */

import { AppState, Platform } from 'react-native';
import AuthManager from '../Authentication/AuthManager';
import HealthConnectAdapter from '../HealthConnectAdapter/HealthConnectAdapter';
import HealthDataReader from '../HealthDataReader/HealthDataReader';
import LocalHealthDB from '../LocalHealthDatabase/LocalHealthDB';

class SyncManager {
  constructor() {
    this.isSyncing = false;
    this.syncIntervalId = null;
    this.retryTimerId = null;
    this.appStateSubscription = null;
    this.lastAttemptEpoch = 0;
    this.onSyncProgressCallback = null;
  }

  setProgressListener(cb) {
    this.onSyncProgressCallback = cb;
  }

  emitProgress(stage, message, percent) {
    if (this.onSyncProgressCallback) {
      this.onSyncProgressCallback({ stage, message, percent });
    }
  }

  /**
   * Initializes automatic sync on app open, foreground return, and OS-supported periodic polling.
   * Never promises continuous OS background execution when throttled by iOS/Android.
   */
  initializeAutoSync(intervalMinutes = 15) {
    this.teardownAutoSync();
    // 1. Immediate sync on application open
    this.syncNow();

    // 2. Sync whenever app returns to foreground
    this.appStateSubscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        const now = Date.now();
        if (now - this.lastAttemptEpoch > 30000) {
          this.syncNow();
        }
      }
    });

    // 3. Foreground/active periodic sync (for background OS tasks, register BGAppRefreshTask / WorkManager in native shell)
    this.startBackgroundSync(intervalMinutes);
  }

  teardownAutoSync() {
    this.stopBackgroundSync();
    if (this.retryTimerId) {
      clearTimeout(this.retryTimerId);
      this.retryTimerId = null;
    }
    if (this.appStateSubscription && this.appStateSubscription.remove) {
      this.appStateSubscription.remove();
      this.appStateSubscription = null;
    }
  }

  /**
   * Executes an incremental synchronization pass with cursor, deletions, and error recovery.
   */
  async syncNow() {
    if (this.isSyncing) return { status: 'already_running' };
    this.isSyncing = true;
    this.lastAttemptEpoch = Date.now();

    try {
      const retryState = await LocalHealthDB.getRetryState();
      if (retryState.halted) {
        this.emitProgress('ACTION_REQUIRED', 'Authorization expired or revoked. Reconnect permissions to resume.', 0);
        this.isSyncing = false;
        return { success: false, status: 'action_required' };
      }

      const watermark = await LocalHealthDB.getLastSyncWatermark();
      const provider = Platform.OS === 'ios' ? 'healthkit' : 'health_connect';

      this.emitProgress('CONNECT', 'Checking native health store changes...', 15);
      if (Platform.OS === 'android') {
        const token = await LocalHealthDB.getChangesToken();
        const changes = await HealthConnectAdapter.readChanges(token);
        if (changes.deletedIds && changes.deletedIds.length > 0) {
          await LocalHealthDB.enqueueDeletions(changes.deletedIds);
        }
        if (changes.nextChangesToken) {
          await LocalHealthDB.saveChangesToken(changes.nextChangesToken);
        }
      }

      const newRecords = await HealthDataReader.readAllCurrentVitals(AuthManager.userId, watermark);

      this.emitProgress('CACHE', `Caching ${newRecords.length} normalized samples locally...`, 35);
      await LocalHealthDB.enqueueRecords(newRecords);

      const pendingBatch = await LocalHealthDB.getUnsyncedRecords(100);
      const pendingDeletions = await LocalHealthDB.getPendingDeletions();

      if (pendingBatch.length === 0 && pendingDeletions.length === 0) {
        this.emitProgress('COMPLETE', 'All health records are up to date.', 100);
        this.isSyncing = false;
        return { success: true, count: 0 };
      }

      this.emitProgress('UPLINK', `Syncing ${pendingBatch.length} records to Luminix...`, 70);
      const res = await fetch(`${AuthManager.apiBaseUrl}/api/v1/automation/sync/${provider}`, {
        method: 'POST',
        headers: AuthManager.getHeaders(),
        body: JSON.stringify({
          userId: AuthManager.userId,
          cursor_token: watermark,
          samples: pendingBatch,
          deleted_ids: pendingDeletions,
        }),
      });

      if (res.status === 401 || res.status === 403) {
        // Permanent authorization error: stop retrying until user re-authenticates
        await LocalHealthDB.saveRetryState({ attempts: 0, nextRetryAt: null, halted: true });
        this.emitProgress('ACTION_REQUIRED', 'Authorization required to continue syncing.', 0);
        this.isSyncing = false;
        return { success: false, status: 'action_required', code: res.status };
      }

      if (!res.ok) {
        throw new Error(`Sync API responded with HTTP status ${res.status}`);
      }

      const resData = await res.json();
      await LocalHealthDB.acknowledgeSynced(pendingBatch.length, resData.cursor_token || new Date().toISOString());
      if (pendingDeletions.length > 0) {
        await LocalHealthDB.clearPendingDeletions();
      }
      await LocalHealthDB.saveRetryState({ attempts: 0, nextRetryAt: null, halted: false });

      this.emitProgress('COMPLETE', `Synced ${resData.inserted || 0} new / ${resData.updated || 0} updated records.`, 100);
      this.isSyncing = false;
      return { success: true, count: resData.inserted || 0, data: resData };
    } catch (err) {
      const prev = await LocalHealthDB.getRetryState();
      const attempts = (prev.attempts || 0) + 1;
      const delayMs = Math.min(300000, 5000 * Math.pow(2, attempts - 1));
      await LocalHealthDB.saveRetryState({ attempts, nextRetryAt: Date.now() + delayMs, halted: false });

      if (this.retryTimerId) clearTimeout(this.retryTimerId);
      this.retryTimerId = setTimeout(() => {
        this.syncNow();
      }, delayMs);

      this.emitProgress('RETRYING', `Sync paused (${err.message}). Retrying in ${Math.round(delayMs / 1000)}s.`, 0);
      this.isSyncing = false;
      return { success: false, error: err.message, retryInMs: delayMs };
    }
  }

  async clearAuthHaltAndSync() {
    await LocalHealthDB.saveRetryState({ attempts: 0, nextRetryAt: null, halted: false });
    return await this.syncNow();
  }

  startBackgroundSync(intervalMinutes = 15) {
    if (this.syncIntervalId) clearInterval(this.syncIntervalId);
    this.syncIntervalId = setInterval(() => {
      this.syncNow();
    }, intervalMinutes * 60 * 1000);
  }

  stopBackgroundSync() {
    if (this.syncIntervalId) {
      clearInterval(this.syncIntervalId);
      this.syncIntervalId = null;
    }
  }
}

export default new SyncManager();
