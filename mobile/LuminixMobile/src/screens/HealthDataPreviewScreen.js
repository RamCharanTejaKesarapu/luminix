import React, { useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import AuthManager from '../Authentication/AuthManager';
import ExternalProviderBridge from '../Providers/ExternalProviderBridge';
import { COLORS, SHARED_STYLES } from '../theme';

export default function HealthDataPreviewScreen() {
  const [summary, setSummary] = useState(null);
  const [reconciliation, setReconciliation] = useState(null);

  const load = async () => {
    try {
      const [sum, rec] = await Promise.all([
        ExternalProviderBridge.getHealthSummary(),
        fetch(`${AuthManager.apiBaseUrl}/api/health/sources-comparison?metric=steps`, {
          headers: AuthManager.getHeaders(),
        }).then((r) => (r.ok ? r.json() : null)),
      ]);
      setSummary(sum);
      setReconciliation(rec);
    } catch (_e) {
      setSummary(null);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const metricEntries = Object.entries(summary?.metrics || {});

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Synced Health Data Preview</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Genuine normalized values with unit, source attribution, and exact timestamp.
      </Text>

      <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={load}>
        <Text style={SHARED_STYLES.btnSecondaryText}>Refresh Latest Records</Text>
      </TouchableOpacity>

      <View style={[SHARED_STYLES.card, { marginTop: 14 }]}>
        <Text style={SHARED_STYLES.cardTitle}>Canonical Metrics ({metricEntries.length})</Text>
        {metricEntries.length === 0 ? (
          <Text style={SHARED_STYLES.metaText}>No synchronized records available yet.</Text>
        ) : (
          metricEntries.map(([name, info]) => (
            <View key={name} style={[SHARED_STYLES.rowBetween, { marginTop: 10 }]}>
              <View>
                <Text style={{ color: COLORS.text, fontWeight: '700' }}>{name}</Text>
                <Text style={SHARED_STYLES.metaText}>
                  {info ? `${info.source} • ${new Date(info.recorded_at).toLocaleString()}` : 'No recorded sample'}
                </Text>
              </View>
              <Text style={SHARED_STYLES.valueText}>
                {info && info.value !== null ? `${info.value} ${info.unit || ''}` : '—'}
              </Text>
            </View>
          ))
        )}
      </View>

      {Boolean(reconciliation?.explanation) && (
        <View style={SHARED_STYLES.card}>
          <Text style={SHARED_STYLES.cardTitle}>Multi-Device Step Reconciliation</Text>
          <Text style={SHARED_STYLES.metaText}>{reconciliation.explanation}</Text>
        </View>
      )}
    </ScrollView>
  );
}
