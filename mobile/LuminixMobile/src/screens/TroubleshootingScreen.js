import React, { useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import AuthManager from '../Authentication/AuthManager';
import HealthConnectAdapter from '../HealthConnectAdapter/HealthConnectAdapter';
import HealthKitAdapter from '../HealthKitAdapter/HealthKitAdapter';
import SyncManager from '../SyncManager/SyncManager';
import { COLORS, SHARED_STYLES } from '../theme';

export default function TroubleshootingScreen({ platformOs }) {
  const [diagLog, setDiagLog] = useState('');

  const runDiagnostics = async () => {
    const lines = [];
    const session = AuthManager.getSessionStatus();
    lines.push(`Auth Token Present: ${session.authenticated}`);
    try {
      const res = await fetch(`${AuthManager.apiBaseUrl}/api/health/providers`, {
        headers: AuthManager.getHeaders(),
      });
      lines.push(`Backend Reachability: HTTP ${res.status}`);
    } catch (e) {
      lines.push(`Backend Reachability: FAILED (${e.message})`);
    }
    if (platformOs === 'android') {
      const sdk = await HealthConnectAdapter.checkSdkAvailability();
      lines.push(`Health Connect SDK: ${sdk.status}`);
    } else if (platformOs === 'ios') {
      lines.push(`Apple HealthKit Available: ${HealthKitAdapter.isAvailable()}`);
    }
    setDiagLog(lines.join('\n'));
  };

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Health Bridge Diagnostics</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Troubleshoot SDK availability, read permissions, network connectivity, and auth halts.
      </Text>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Live Self-Check</Text>
        <Text style={[SHARED_STYLES.metaText, { color: COLORS.cyan }]}>
          {diagLog || 'Tap Run Diagnostics to inspect backend & platform health SDK.'}
        </Text>
        <TouchableOpacity style={SHARED_STYLES.btnPrimary} onPress={runDiagnostics}>
          <Text style={SHARED_STYLES.btnPrimaryText}>Run Diagnostics</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => SyncManager.clearAuthHaltAndSync()}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Reset Backoff & Retry Sync</Text>
        </TouchableOpacity>
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Common Resolution Guide</Text>
        <Text style={SHARED_STYLES.metaText}>
          • Android Health Connect missing? Install Health Connect from Google Play and grant permissions.{"\n"}
          • Apple Health returns empty metrics? Open Apple Health &gt; Sharing &gt; Apps &gt; Luminix to confirm categories.{"\n"}
          • Physical Android emulator API URL? Use http://10.0.2.2:8000 or LAN HTTPS URL.
        </Text>
      </View>
    </ScrollView>
  );
}
