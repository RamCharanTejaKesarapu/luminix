import AsyncStorage from '@react-native-async-storage/async-storage';

const QUEUE_KEY = 'luminix_health_queue_v2';
const PENDING_BATCHES_KEY = 'luminix_pending_batches_v1';
const SYNC_WATERMARK_KEY = 'luminix_last_sync_watermark_v2';
const CHANGES_TOKEN_KEY = 'luminix_hc_changes_token_v2';
const DELETION_QUEUE_KEY = 'luminix_health_deletions_v2';
const RETRY_STATE_KEY = 'luminix_sync_retry_state_v2';
const HK_ANCHORS_KEY = 'luminix_healthkit_anchors_v2';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

class LocalHealthDB {
  async enqueueRecords(records) {
    if (!Array.isArray(records) || !records.length) return 0;
    const now = Date.now();
    const existingRaw = await AsyncStorage.getItem(QUEUE_KEY);
    const existing = existingRaw ? JSON.parse(existingRaw) : [];
    const seen = new Set(existing.map((r) => `${r.metric_type}:${r.timestamp}:${r.source}`));
    const merged = existing.filter((r) => !r._queuedAtMs || now - r._queuedAtMs <= SEVEN_DAYS_MS);
    for (const r of records) {
      const key = `${r.metric_type}:${r.timestamp}:${r.source}`;
      if (!seen.has(key)) {
        merged.push({ ...r, _queuedAtMs: now });
        seen.add(key);
      }
    }
    await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(merged.slice(-1500)));
    return merged.length;
  }

  async getUnsyncedRecords(limit = 150) {
    const now = Date.now();
    const raw = await AsyncStorage.getItem(QUEUE_KEY);
    const queue = (raw ? JSON.parse(raw) : []).filter(
      (r) => !r._queuedAtMs || now - r._queuedAtMs <= SEVEN_DAYS_MS
    );
    return queue.slice(0, limit).map(({ _queuedAtMs, ...rec }) => rec);
  }

  async savePendingBatch(batchId, payload) {
    const raw = await AsyncStorage.getItem(PENDING_BATCHES_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[batchId] = { payload, savedAtMs: Date.now() };
    await AsyncStorage.setItem(PENDING_BATCHES_KEY, JSON.stringify(map));
  }

  async getPendingBatches() {
    const raw = await AsyncStorage.getItem(PENDING_BATCHES_KEY);
    const map = raw ? JSON.parse(raw) : {};
    return Object.entries(map).map(([batchId, entry]) => ({
      batchId,
      payload: entry.payload,
      savedAtMs: entry.savedAtMs,
    }));
  }

  async removePendingBatch(batchId) {
    const raw = await AsyncStorage.getItem(PENDING_BATCHES_KEY);
    const map = raw ? JSON.parse(raw) : {};
    delete map[batchId];
    await AsyncStorage.setItem(PENDING_BATCHES_KEY, JSON.stringify(map));
  }

  async getQueueStats() {
    const [raw, delRaw, batchRaw, watermark, retry] = await Promise.all([
      AsyncStorage.getItem(QUEUE_KEY),
      AsyncStorage.getItem(DELETION_QUEUE_KEY),
      AsyncStorage.getItem(PENDING_BATCHES_KEY),
      AsyncStorage.getItem(SYNC_WATERMARK_KEY),
      this.getRetryState(),
    ]);
    return {
      queuedCount: raw ? JSON.parse(raw).length : 0,
      pendingBatchesCount: batchRaw ? Object.keys(JSON.parse(batchRaw)).length : 0,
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

  async saveHealthKitAnchors(anchorsMap) {
    if (anchorsMap && typeof anchorsMap === 'object') {
      await AsyncStorage.setItem(HK_ANCHORS_KEY, JSON.stringify(anchorsMap));
    }
  }

  async getHealthKitAnchors() {
    const raw = await AsyncStorage.getItem(HK_ANCHORS_KEY);
    return raw ? JSON.parse(raw) : {};
  }

  async clearLocalCache() {
    await AsyncStorage.multiRemove([
      QUEUE_KEY,
      PENDING_BATCHES_KEY,
      SYNC_WATERMARK_KEY,
      CHANGES_TOKEN_KEY,
      DELETION_QUEUE_KEY,
      RETRY_STATE_KEY,
      HK_ANCHORS_KEY,
    ]);
  }
}

export default new LocalHealthDB();
