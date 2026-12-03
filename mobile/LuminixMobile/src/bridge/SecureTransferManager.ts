import AuthManager from '../Authentication/AuthManager';
import LocalHealthDB from '../LocalHealthDatabase/LocalHealthDB';
import type { CanonicalHealthRecord, SyncBatchPayload, SyncBatchResult } from '../types/healthBridge';

const DEFAULT_MAX_BATCH_SIZE = 100;

function generateId(prefix: string): string {
  const rand = Math.random().toString(16).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export class SecureTransferManager {
  private activeAbortController: AbortController | null = null;
  private maxBatchSize: number = DEFAULT_MAX_BATCH_SIZE;

  setBatchSize(size: number): void {
    this.maxBatchSize = Math.max(10, Math.min(500, size));
  }

  cancelActiveTransfer(): void {
    if (this.activeAbortController) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  async fetchCheckpoint(provider: string): Promise<{ cursor_token: string | null; anchor_value: string | null } | null> {
    const res = await fetch(
      `${AuthManager.apiBaseUrl}/api/health/sync/checkpoint?provider=${encodeURIComponent(provider)}`,
      { headers: AuthManager.getHeaders() }
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { latest?: { cursor_token?: string | null; anchor_value?: string | null } | null };
    return body.latest
      ? {
          cursor_token: body.latest.cursor_token || null,
          anchor_value: body.latest.anchor_value || null,
        }
      : null;
  }

  /**
   * Recover any batch that was interrupted between /sync/batches and /sync/confirm
   * (e.g., app crash or dropped connection) using its original idempotency key.
   */
  async recoverInterruptedBatches(): Promise<number> {
    const pending = await LocalHealthDB.getPendingBatches();
    if (!pending.length) return 0;
    await AuthManager.ensureValidSession();
    let recovered = 0;

    for (const entry of pending) {
      const payload = entry.payload as SyncBatchPayload;
      const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync/batches`, {
        method: 'POST',
        headers: {
          ...AuthManager.getHeaders(),
          'Idempotency-Key': payload.idempotency_key,
        },
        body: JSON.stringify(payload),
      });
      if (res.status === 401 || res.status === 403) {
        throw new Error(`Authentication rejected during recovery (HTTP ${res.status})`);
      }
      if (!res.ok) continue;

      const confirmRes = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync/confirm`, {
        method: 'POST',
        headers: AuthManager.getHeaders(),
        body: JSON.stringify({ batch_id: payload.batch_id }),
      });
      if (confirmRes.ok) {
        await LocalHealthDB.removePendingBatch(payload.batch_id);
        await LocalHealthDB.acknowledgeSynced(payload.record_count, new Date().toISOString());
        recovered += 1;
      }
    }
    return recovered;
  }

  async uploadChunkedBatches(params: {
    provider: string;
    records: CanonicalHealthRecord[];
    deletedIds?: string[];
    cursor?: string | null;
    anchor?: string | null;
    syncMode?: 'incremental' | 'backfill' | 'manual' | 'background';
    onProgress?: (pct: number, message: string) => void;
  }): Promise<{
    status: 'completed' | 'partial' | 'auth_error' | 'cancelled' | 'no_records';
    batches: SyncBatchResult[];
    totalInserted: number;
    totalDeduplicated: number;
    totalRejected: number;
  }> {
    await AuthManager.ensureValidSession();
    await this.recoverInterruptedBatches();

    const records = params.records || [];
    const deletedIds = params.deletedIds || [];
    if (!records.length && !deletedIds.length) {
      return {
        status: 'no_records',
        batches: [],
        totalInserted: 0,
        totalDeduplicated: 0,
        totalRejected: 0,
      };
    }

    const totalChunks = Math.max(1, Math.ceil(records.length / this.maxBatchSize));
    const results: SyncBatchResult[] = [];
    let totalInserted = 0;
    let totalDeduplicated = 0;
    let totalRejected = 0;

    this.activeAbortController = new AbortController();

    try {
      for (let i = 0; i < totalChunks; i += 1) {
        const slice = records.slice(i * this.maxBatchSize, (i + 1) * this.maxBatchSize);
        const batchId = generateId('batch');
        const payload: SyncBatchPayload = {
          provider: params.provider,
          schema_version: '1.0',
          batch_id: batchId,
          idempotency_key: `${params.provider}:${batchId}`,
          record_count: slice.length,
          records: slice,
          deleted_ids: i === 0 ? deletedIds : [],
          cursor: i === totalChunks - 1 ? params.cursor || null : null,
          anchor: i === totalChunks - 1 ? params.anchor || null : null,
          sync_mode: params.syncMode || 'incremental',
        };

        await LocalHealthDB.savePendingBatch(batchId, payload);

        const response = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync/batches`, {
          method: 'POST',
          headers: {
            ...AuthManager.getHeaders(),
            'Idempotency-Key': payload.idempotency_key,
          },
          body: JSON.stringify(payload),
          signal: this.activeAbortController.signal,
        });

        if (response.status === 401 || response.status === 403) {
          return {
            status: 'auth_error',
            batches: results,
            totalInserted,
            totalDeduplicated,
            totalRejected,
          };
        }

        if (!response.ok) {
          throw new Error(`Batch upload HTTP ${response.status}`);
        }

        const batchResult = (await response.json()) as SyncBatchResult;
        results.push(batchResult);
        totalInserted += batchResult.inserted || 0;
        totalDeduplicated += batchResult.deduplicated || 0;
        totalRejected += batchResult.rejected || 0;

        // Explicit backend confirmation required BEFORE dequeuing records
        const confirmRes = await fetch(`${AuthManager.apiBaseUrl}/api/health/sync/confirm`, {
          method: 'POST',
          headers: AuthManager.getHeaders(),
          body: JSON.stringify({ batch_id: batchResult.batch_id }),
          signal: this.activeAbortController.signal,
        });

        if (!confirmRes.ok) {
          throw new Error(`Batch confirmation failed (HTTP ${confirmRes.status})`);
        }

        await LocalHealthDB.removePendingBatch(batchId);
        await LocalHealthDB.acknowledgeSynced(slice.length, new Date().toISOString());

        if (params.onProgress) {
          const pct = Math.round(((i + 1) / totalChunks) * 100);
          params.onProgress(pct, `Confirmed batch ${i + 1}/${totalChunks}`);
        }
      }

      if (deletedIds.length) {
        await fetch(`${AuthManager.apiBaseUrl}/api/health/sync/reconcile`, {
          method: 'POST',
          headers: AuthManager.getHeaders(),
          body: JSON.stringify({
            provider: params.provider,
            deleted_ids: deletedIds,
            updated_records: [],
            metric: 'steps',
          }),
        }).catch(() => null);
        await LocalHealthDB.clearPendingDeletions();
      }

      return {
        status: totalRejected > 0 ? 'partial' : 'completed',
        batches: results,
        totalInserted,
        totalDeduplicated,
        totalRejected,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('abort')) {
        return {
          status: 'cancelled',
          batches: results,
          totalInserted,
          totalDeduplicated,
          totalRejected,
        };
      }
      throw err;
    } finally {
      this.activeAbortController = null;
    }
  }
}

export default new SecureTransferManager();
