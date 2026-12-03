import AsyncStorage from '@react-native-async-storage/async-storage';

const QUEUE_KEY = 'luminix_health_queue_v2';
const SYNC_WATERMARK_KEY = 'luminix_last_sync_watermark_v2';
const CHANGES_TOKEN_KEY = 'luminix_hc_changes_token_v2';
const DELETION_QUEUE_KEY = 'luminix_health_deletions_v2';
const RETRY_STATE_KEY = 'luminix_sync_retry_state_v2';

class LocalHealthDB {
  async enqueueRecords(records) {
    if (!Array.isArray(records) || !records.length) return 0;
    const existingRaw = await AsyncStorage.getItem(QUEUE_KEY);
    const existing = existingRaw ? JSON.parse(existingRaw) : [];
    const seen = new Set(existing.map((r) => `${r.metric_type}:${r.timestamp}:${r.source}`));
    const merged = [...existing];
    for (const r of records) {
      const key = `${r.metric_type}:${r.timestamp}:${r.source}`;
      if (!seen.has(key)) {
        merged.push(r);
        seen.add(key);
      }
    }
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(merged.slice(-1500)));
    return merged.length;
  }

  async getUnsyncedRecords(limit = 150) {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    const queue = raw ? JSON.parse(raw) : [];
    return queue.slice(0, limit);
  }

  async getQueueStats() {
    const [raw, delRaw, watermark, retry] = await Promise.all([
      AsyncStorage.getItem(QUEUE_KEY),
      AsyncStorage.getItem(DELETION_QUEUE_KEY),
      AsyncStorage.getItem(SYNC_WATERMARK_KEY),
      this.getRetryState(),
    ]);
    return {
      queuedCount: raw ? JSON.parse(raw).length : 0,
      pendingDeletionsCount: delRaw ? JSON.parse(delRaw).length : 0,
      lastWatermark: watermark,
      retryState: retry,
    };
  }

  async acknowledgeSynced(count, syncWatermark) {
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    const queue = raw ? JSON.parse(raw) : [];
    const remaining = queue.slice(count);
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(remaining));
    if (syncWatermark) {
      await AsyncStorage.setItem(SYNC_WATERMARK_KEY, syncWatermark);
    }
  }

  async getLastSyncWatermark() {
    return AsyncStorage.getItem(SYNC_WATERMARK_KEY);
  }

  async saveChangesToken(token) {
    if (token) await AsyncStorage.setItem(CHANGES_TOKEN_KEY, token);
  }

  async getChangesToken() {
    return AsyncStorage.getItem(CHANGES_TOKEN_KEY);
  }

  async enqueueDeletions(deletedIds) {
    if (!deletedIds || !deletedIds.length) return;
    const raw = await AsyncStorage.getItem(DELETION_QUEUE_KEY);
    const queue = raw ? JSON.parse(raw) : [];
    const merged = Array.from(new Set([...queue, ...deletedIds]));
    await AsyncStorage.setItem(DELETION_QUEUE_KEY, JSON.stringify(merged));
  }

  async getPendingDeletions() {
    const raw = await AsyncStorage.getItem(DELETION_QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  }

  async clearPendingDeletions() {
    await AsyncStorage.setItem(DELETION_QUEUE_KEY, JSON.stringify([]));
  }

  async saveRetryState(state) {
    await AsyncStorage.setItem(RETRY_STATE_KEY, JSON.stringify(state));
  }

  async getRetryState() {
    const raw = await AsyncStorage.getItem(RETRY_STATE_KEY);
    return raw ? JSON.parse(raw) : { attempts: 0, nextRetryAt: 0 };
  }

  async clearLocalCache() {
    await AsyncStorage.multiRemove([QUEUE_KEY, SYNC_WATERMARK_KEY, CHANGES_TOKEN_KEY, DELETION_QUEUE_KEY, RETRY_STATE_KEY]);
  }
}

export default new LocalHealthDB();
