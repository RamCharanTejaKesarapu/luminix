import React, { useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import HealthConnectAdapter from '../HealthConnectAdapter/HealthConnectAdapter';
import PermissionManager from '../HealthPermissions/PermissionManager';
import SyncManager from '../SyncManager/SyncManager';
import { COLORS, SHARED_STYLES } from '../theme';

export default function AndroidHealthConnectScreen({ navigate }) {
  const [sdkInfo, setSdkInfo] = useState({ available: false, status: 'CHECKING' });
  const [grantedList, setGrantedList] = useState([]);
  const [revokedList, setRevokedList] = useState([]);
  const [statusMessage, setStatusMessage] = useState('');

  const refresh = async () => {
    const info = await HealthConnectAdapter.checkSdkAvailability();
    setSdkInfo(info);
    if (info.available) {
      await HealthConnectAdapter.initialize();
      const granted = await HealthConnectAdapter.getGrantedPermissions();
      setGrantedList(granted);
      const rev = await HealthConnectAdapter.detectRevokedPermissions(['Steps', 'HeartRate', 'SleepSession']);
      setRevokedList(rev?.revoked || []);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  const handleGrant = async () => {
    const res = await PermissionManager.requestPermissions(HealthConnectAdapter);
    if (res.granted) {
      setStatusMessage(`Granted ${res.grantedRecords?.length || 0} Health Connect record types.`);
      await SyncManager.ensureNativeConnectionRegistered().catch(() => null);
    } else {
      setStatusMessage(res.error || 'Permissions were not granted in Health Connect.');
    }
    refresh();
  };

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Android Health Connect</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Unified Android health hub reading Wear OS, Samsung Health, Google Fit, and supported wearables.
      </Text>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>SDK Availability</Text>
        <Text style={SHARED_STYLES.valueText}>{sdkInfo.status}</Text>
        <Text style={SHARED_STYLES.metaText}>
          {sdkInfo.available
            ? `Ready. Granted record types: ${grantedList.length}`
            : 'Requires Android device with Health Connect SDK available or updated.'}
        </Text>
        {revokedList.length > 0 && (
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.gold, marginTop: 6 }]}>
            Permissions missing or revoked: {revokedList.join(', ')}. Re-authorize below.
          </Text>
        )}
        {sdkInfo.actionRequired === 'install_or_update_health_connect_play_store' && (
          <TouchableOpacity
            style={SHARED_STYLES.btnSecondary}
            onPress={() => HealthConnectAdapter.openPlayStoreHealthConnect()}
          >
            <Text style={SHARED_STYLES.btnSecondaryText}>Install / Update Health Connect on Play Store</Text>
          </TouchableOpacity>
        )}
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Permissions & Setup</Text>
        {Boolean(statusMessage) && (
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.cyan, marginBottom: 8 }]}>{statusMessage}</Text>
        )}
        <TouchableOpacity style={SHARED_STYLES.btnPrimary} onPress={handleGrant}>
          <Text style={SHARED_STYLES.btnPrimaryText}>Request Health Connect Permissions</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={SHARED_STYLES.btnSecondary}
          onPress={() => HealthConnectAdapter.openHealthConnectSettings()}
        >
          <Text style={SHARED_STYLES.btnSecondaryText}>Open Android Health Connect Settings</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => navigate('DataSync')}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Go to Sync & 30-Day Backfill</Text>
        </TouchableOpacity>
      </View>
    </ScrollView>
  );
}
