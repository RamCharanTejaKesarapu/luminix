import React, { useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import UniversalHealthBridge from '../bridge/UniversalHealthBridge';
import LocalHealthDB from '../LocalHealthDatabase/LocalHealthDB';
import ExternalProviderBridge from '../Providers/ExternalProviderBridge';
import SyncManager from '../SyncManager/SyncManager';
import { COLORS, SHARED_STYLES } from '../theme';

export default function DataSyncScreen({ syncProgress }) {
  const [queueStats, setQueueStats] = useState(null);
  const [history, setHistory] = useState([]);
  const [batches, setBatches] = useState([]);
  const [lastOutcome, setLastOutcome] = useState('');

  const loadStatus = async () => {
    const q = await LocalHealthDB.getQueueStats();
    setQueueStats(q);
    try {
      const [h, b] = await Promise.all([
        ExternalProviderBridge.getSyncHistory(10),
        fetch(`${require('../Authentication/AuthManager').default.apiBaseUrl}/api/health/sync/batches?limit=8`, {
          headers: require('../Authentication/AuthManager').default.getHeaders(),
        })
          .then((r) => (r.ok ? r.json() : { batches: [] }))
          .catch(() => ({ batches: [] })),
      ]);
      setHistory(h.history || []);
      setBatches(b.batches || []);
    } catch (_e) {
      setHistory([]);
      setBatches([]);
    }
  };

  useEffect(() => {
    loadStatus();
  }, []);

  const handleSync = async () => {
    const res = await SyncManager.syncNow('manual');
    setLastOutcome(JSON.stringify(res));
    loadStatus();
  };

  const handleBackfill = async () => {
    const res = await SyncManager.backfill30Days(7);
    setLastOutcome(`30-day backfill: +${res.inserted || 0} new records, ${res.deduplicated || 0} deduped.`);
    loadStatus();
  };

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Synchronization Engine</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Incremental delta sync, offline encrypted storage queue, exponential backoff, and 30-day paginated backfill.
      </Text>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Queue & Watermark Status</Text>
        <Text style={SHARED_STYLES.metaText}>
          Pending Offline Queue: {queueStats?.queuedCount ?? 0} records • Deletions: {queueStats?.pendingDeletionsCount ?? 0}
        </Text>
        <Text style={SHARED_STYLES.metaText}>
          Last Watermark: {queueStats?.lastWatermark || 'None yet'}
        </Text>
        {Boolean(syncProgress?.message) && (
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.cyan, marginTop: 6 }]}>
            {syncProgress.stage?.toUpperCase()}: {syncProgress.message} ({syncProgress.percent || 0}%)
          </Text>
        )}
        {Boolean(lastOutcome) && (
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.emerald, marginTop: 6 }]} numberOfLines={4}>
            {lastOutcome}
          </Text>
        )}
        <TouchableOpacity style={SHARED_STYLES.btnPrimary} onPress={handleSync}>
          <Text style={SHARED_STYLES.btnPrimaryText}>Sync Incremental Changes Now</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={handleBackfill}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Backfill Last 30 Days (Paginated)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnDanger} onPress={() => UniversalHealthBridge.cancelSynchronization()}>
          <Text style={SHARED_STYLES.btnDangerText}>Cancel Active Upload Batch</Text>
        </TouchableOpacity>
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Chunked Batch Transfers ({batches.length})</Text>
        {batches.length === 0 ? (
          <Text style={SHARED_STYLES.metaText}>No batch uploads recorded yet.</Text>
        ) : (
          batches.map((b) => (
            <View key={b.batch_id} style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: COLORS.border }}>
              <Text style={{ color: COLORS.text, fontWeight: '700' }}>
                {b.provider} • {b.status.toUpperCase()} ({b.record_count} sent)
              </Text>
              <Text style={SHARED_STYLES.metaText}>
                +{b.inserted} persisted, {b.deduplicated} deduped, {b.rejected} rejected
              </Text>
            </View>
          ))
        )}
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Recent Backend Sync Jobs</Text>
        {history.length === 0 ? (
          <Text style={SHARED_STYLES.metaText}>No sync jobs recorded yet.</Text>
        ) : (
          history.map((job) => (
            <View key={job.job_id || job.id} style={{ marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: COLORS.border }}>
              <Text style={{ color: COLORS.text, fontWeight: '700' }}>
                {job.provider} • {job.status} ({job.sync_mode})
              </Text>
              <Text style={SHARED_STYLES.metaText}>
                +{job.records_inserted ?? 0} inserted, {job.records_deduplicated ?? 0} deduped, {job.records_rejected ?? 0} rejected
              </Text>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}
