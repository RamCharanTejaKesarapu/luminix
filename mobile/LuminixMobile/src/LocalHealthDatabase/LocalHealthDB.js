/**
 * Luminix Mobile Health Bridge — Local Health Database
 * Provides offline-first persistence for health samples, managing unsynced queues
 * and sync watermarks.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

const UNSYNCED_RECORDS_KEY = '@luminix_unsynced_health_records';
const LAST_SYNC_WATERMARK_KEY = '@luminix_last_sync_timestamp';
const CHANGES_TOKEN_KEY = '@luminix_changes_token';
const PENDING_DELETIONS_KEY = '@luminix_pending_deletions';
const RETRY_STATE_KEY = '@luminix_sync_retry_state';

class LocalHealthDB {
  /**
   * Enqueues validated records for cloud synchronization.
   */
  async enqueueRecords(records) {
    if (!records || records.length === 0) return;
    try {
      const existingRaw = await AsyncStorage.getItem(UNSYNCED_RECORDS_KEY);
      const queue = existingRaw ? JSON.parse(existingRaw) : [];
      queue.push(...records);

      // Keep max 5000 items in offline cache
      const capped = queue.slice(-5000);
      await AsyncStorage.setItem(UNSYNCED_RECORDS_KEY, JSON.stringify(capped));
    } catch (e) {
      console.warn('[LocalHealthDB] enqueueRecords error:', e);
    }
  }

  /**
   * Retrieves pending unsynced records up to limit.
   */
  async getUnsyncedRecords(limit = 100) {
    try {
      const raw = await AsyncStorage.getItem(UNSYNCED_RECORDS_KEY);
      if (!raw) return [];
      const queue = JSON.parse(raw);
      return queue.slice(0, limit);
    } catch (e) {
      return [];
    }
  }

  /**
   * Acknowledges successfully synced records and marks watermark.
   */
  async acknowledgeSynced(count, syncWatermark) {
    try {
      const raw = await AsyncStorage.getItem(UNSYNCED_RECORDS_KEY);
      if (!raw) return;
      const queue = JSON.parse(raw);
      const remaining = queue.slice(count);
      await AsyncStorage.setItem(UNSYNCED_RECORDS_KEY, JSON.stringify(remaining));

      if (syncWatermark) {
        await AsyncStorage.setItem(LAST_SYNC_WATERMARK_KEY, syncWatermark);
      }
    } catch (e) {
      console.warn('[LocalHealthDB] acknowledgeSynced error:', e);
    }
  }

  async getLastSyncWatermark() {
    return await AsyncStorage.getItem(LAST_SYNC_WATERMARK_KEY);
  }

  async saveChangesToken(token) {
    if (token) {
      await AsyncStorage.setItem(CHANGES_TOKEN_KEY, token);
    }
  }

  async getChangesToken() {
    return await AsyncStorage.getItem(CHANGES_TOKEN_KEY);
  }

  async enqueueDeletions(deletedIds) {
    if (!deletedIds || deletedIds.length === 0) return;
    const raw = await AsyncStorage.getItem(PENDING_DELETIONS_KEY);
    const current = raw ? JSON.parse(raw) : [];
    const merged = Array.from(new Set([...current, ...deletedIds]));
    await AsyncStorage.setItem(PENDING_DELETIONS_KEY, JSON.stringify(merged));
  }

  async getPendingDeletions() {
    const raw = await AsyncStorage.getItem(PENDING_DELETIONS_KEY);
    return raw ? JSON.parse(raw) : [];
  }

  async clearPendingDeletions() {
    await AsyncStorage.removeItem(PENDING_DELETIONS_KEY);
  }

  async saveRetryState(state) {
    await AsyncStorage.setItem(RETRY_STATE_KEY, JSON.stringify(state));
  }

  async getRetryState() {
    const raw = await AsyncStorage.getItem(RETRY_STATE_KEY);
    return raw ? JSON.parse(raw) : { attempts: 0, nextRetryAt: null, halted: false };
  }
}

export default new LocalHealthDB();
