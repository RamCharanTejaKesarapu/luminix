import React, { useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import HealthKitAdapter from '../HealthKitAdapter/HealthKitAdapter';
import PermissionManager from '../HealthPermissions/PermissionManager';
import SyncManager from '../SyncManager/SyncManager';
import { COLORS, SHARED_STYLES } from '../theme';

export default function AppleHealthScreen({ navigate }) {
  const [statusMsg, setStatusMsg] = useState('');
  const available = HealthKitAdapter.isAvailable();

  const handleAuthorize = async () => {
    const res = await PermissionManager.requestPermissions(HealthKitAdapter);
    if (res.initialized) {
      setStatusMsg(
        'Apple Health authorization sheet completed. Note: iOS hides individual read denial for privacy — empty categories return 0 samples.'
      );
      await SyncManager.ensureNativeConnectionRegistered().catch(() => null);
    } else {
      setStatusMsg(res.error || 'Apple HealthKit requires an iOS device with HealthKit entitlement.');
    }
  };

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Apple HealthKit Bridge</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Connects iPhone & Apple Watch metrics using HKHealthStore read permissions and background observers.
      </Text>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Availability & iOS Privacy Model</Text>
        <Text style={SHARED_STYLES.valueText}>{available ? 'HealthKit Supported' : 'iOS Device Required'}</Text>
        <Text style={[SHARED_STYLES.metaText, { marginTop: 6 }]}>
          Apple deliberately conceals whether a user denied read access on iOS. Luminix clearly distinguishes
          no samples returned vs confirmed connection health.
        </Text>
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Authorization Controls</Text>
        {Boolean(statusMsg) && (
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.cyan, marginBottom: 8 }]}>{statusMsg}</Text>
        )}
        <TouchableOpacity style={SHARED_STYLES.btnPrimary} onPress={handleAuthorize}>
          <Text style={SHARED_STYLES.btnPrimaryText}>Authorize Apple Health Categories</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => HealthKitAdapter.openAppleHealthApp()}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Open Apple Health App Privacy Settings</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => navigate('DataSync')}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Proceed to Sync & Observer Status</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}
