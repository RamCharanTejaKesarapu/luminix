import React, { useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import HealthKitAdapter from '../HealthKitAdapter/HealthKitAdapter';
import PermissionManager from '../HealthPermissions/PermissionManager';
import LocalHealthDB from '../LocalHealthDatabase/LocalHealthDB';
import SyncManager from '../SyncManager/SyncManager';
import { COLORS, SHARED_STYLES } from '../theme';

export default function AppleHealthScreen({ navigate }) {
  const [statusMsg, setStatusMsg] = useState('');
  const [reqStatus, setReqStatus] = useState('unknown');
  const [anchorCount, setAnchorCount] = useState(0);
  const available = HealthKitAdapter.isAvailable();

  const refresh = async () => {
    const [reqInfo, anchors] = await Promise.all([
      HealthKitAdapter.getAuthorizationRequestStatus().catch(() => ({ requestStatus: 'unknown' })),
      LocalHealthDB.getHealthKitAnchors().catch(() => ({})),
    ]);
    setReqStatus(reqInfo?.requestStatus || 'unknown');
    setAnchorCount(Object.keys(anchors || {}).length);
  };

  useEffect(() => {
    refresh();
  }, []);

  const handleAuthorize = async () => {
    const res = await PermissionManager.requestPermissions(HealthKitAdapter);
    if (res.initialized) {
      setStatusMsg(
        'Apple Health authorization sheet completed & HKObserverQuery registered. Remember: iOS conceals individual read denials.'
      );
      await SyncManager.ensureNativeConnectionRegistered().catch(() => null);
      refresh();
    } else {
      setStatusMsg(res.error || 'Apple HealthKit requires a physical iPhone with HealthKit entitlements.');
    }
  };

  const handleEnableObservers = async () => {
    const obs = await HealthKitAdapter.registerBackgroundObservers();
    setStatusMsg(
      obs?.supported
        ? `Background HKObserverQuery enabled for ${obs.registered_types || 0} HealthKit types.`
        : obs?.reason || 'Background observers require iOS HealthKit.'
    );
  };

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Apple HealthKit Bridge</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Connects iPhone & Apple Watch metrics using Swift HKHealthStore, HKAnchoredObjectQuery deltas, and HKObserverQuery wakeups.
      </Text>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Availability & iOS Privacy Model</Text>
        <Text style={SHARED_STYLES.valueText}>{available ? 'HealthKit Supported' : 'Physical iPhone Required'}</Text>
        <Text style={[SHARED_STYLES.metaText, { marginTop: 6 }]}>
          Request Sheet State: {reqStatus} • Stored Anchors: {anchorCount}
        </Text>
        <Text style={[SHARED_STYLES.metaText, { marginTop: 6 }]}>
          Apple deliberately obscures read denial on iOS — Luminix never assumes every record comes from Apple Watch and never fakes missing vitals.
        </Text>
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Authorization & Background Delivery</Text>
        {Boolean(statusMsg) && (
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.cyan, marginBottom: 8 }]}>{statusMsg}</Text>
        )}
        <TouchableOpacity style={SHARED_STYLES.btnPrimary} onPress={handleAuthorize}>
          <Text style={SHARED_STYLES.btnPrimaryText}>Authorize Apple Health Categories</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={handleEnableObservers}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Enable Background Observers (HKObserverQuery)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => HealthKitAdapter.openAppleHealthApp()}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Open Apple Health &gt; Sharing Settings</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => navigate('DataSync')}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Proceed to Anchored Sync & Batch Status</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}
