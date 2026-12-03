import React, { useEffect, useState } from 'react';
import { RefreshControl, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import ExternalProviderBridge from '../Providers/ExternalProviderBridge';
import SyncManager from '../SyncManager/SyncManager';
import { COLORS, SHARED_STYLES } from '../theme';

export default function HealthOverviewScreen({ navigate, sessionStatus, platformOs, syncProgress }) {
  const [summary, setSummary] = useState(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadSummary = async () => {
    setRefreshing(true);
    try {
      const data = await ExternalProviderBridge.getHealthSummary();
      setSummary(data);
    } catch (_e) {
      setSummary(null);
    } finally {
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadSummary();
  }, []);

  const metrics = summary?.metrics || {};
  const val = (key, suffix = '') => {
    const entry = metrics[key];
    return entry && entry.value !== null && entry.value !== undefined ? `${entry.value}${suffix}` : '— (No Data)';
  };

  return (
    <ScrollView
      style={SHARED_STYLES.screen}
      contentContainerStyle={SHARED_STYLES.content}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={loadSummary} tintColor={COLORS.gold} />}
    >
      <Text style={SHARED_STYLES.title}>Health Bridge Overview</Text>
      <Text style={SHARED_STYLES.subtitle}>
        User: {sessionStatus?.email || sessionStatus?.userId || 'Guest'} • Last Sync:{' '}
        {summary?.last_sync_at ? new Date(summary.last_sync_at).toLocaleString() : 'Never'}
      </Text>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Platform Health Source</Text>
        <Text style={SHARED_STYLES.metaText}>
          {platformOs === 'ios'
            ? 'Configure Apple HealthKit categories and background delivery.'
            : 'Configure Android Health Connect permissions and 30-day history.'}
        </Text>
        <TouchableOpacity
          style={SHARED_STYLES.btnPrimary}
          onPress={() => navigate(platformOs === 'ios' ? 'AppleHealth' : 'AndroidHealthConnect')}
        >
          <Text style={SHARED_STYLES.btnPrimaryText}>
            {platformOs === 'ios' ? 'Open Apple HealthKit Setup' : 'Open Android Health Connect Setup'}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => navigate('PermissionManagement')}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Manage Permission Categories</Text>
        </TouchableOpacity>
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Latest Genuine Synced Metrics</Text>
        <View style={[SHARED_STYLES.rowBetween, { marginBottom: 8 }]}>
          <Text style={SHARED_STYLES.metaText}>Steps</Text>
          <Text style={SHARED_STYLES.valueText}>{val('steps')}</Text>
        </View>
        <View style={[SHARED_STYLES.rowBetween, { marginBottom: 8 }]}>
          <Text style={SHARED_STYLES.metaText}>Resting HR</Text>
          <Text style={SHARED_STYLES.valueText}>{val('resting_heart_rate', ' bpm')}</Text>
        </View>
        <View style={[SHARED_STYLES.rowBetween, { marginBottom: 8 }]}>
          <Text style={SHARED_STYLES.metaText}>HRV (SDNN/RMSSD)</Text>
          <Text style={SHARED_STYLES.valueText}>{val('hrv', ' ms')}</Text>
        </View>
        <View style={SHARED_STYLES.rowBetween}>
          <Text style={SHARED_STYLES.metaText}>Sleep Duration</Text>
          <Text style={SHARED_STYLES.valueText}>{val('sleep_duration', ' min')}</Text>
        </View>
        <Text style={[SHARED_STYLES.metaText, { marginTop: 10 }]}>
          Missing fields remain empty until synced from an authorized source.
        </Text>
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Quick Sync Actions</Text>
        {Boolean(syncProgress?.message) && (
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.cyan, marginBottom: 6 }]}>
            {syncProgress.message} ({syncProgress.percent || 0}%)
          </Text>
        )}
        <TouchableOpacity style={SHARED_STYLES.btnPrimary} onPress={() => SyncManager.syncNow('manual').then(loadSummary)}>
          <Text style={SHARED_STYLES.btnPrimaryText}>Sync Now</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => navigate('ConnectionStatus')}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Inspect Connection & Token Health</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}
