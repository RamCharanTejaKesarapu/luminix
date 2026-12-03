import React, { useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import AuthManager from '../Authentication/AuthManager';
import LocalHealthDB from '../LocalHealthDatabase/LocalHealthDB';
import ExternalProviderBridge from '../Providers/ExternalProviderBridge';
import { COLORS, SHARED_STYLES } from '../theme';

export default function PrivacySettingsScreen({ navigate, onSessionUpdated }) {
  const [statusMsg, setStatusMsg] = useState('');

  const handleExport = async () => {
    try {
      const dump = await ExternalProviderBridge.exportMyHealthData();
      setStatusMsg(
        `Export ready: ${(dump.samples || []).length} samples, ${(dump.connections || []).length} connections.`
      );
    } catch (e) {
      setStatusMsg(`Export failed: ${e.message}`);
    }
  };

  const handleErase = async () => {
    try {
      const res = await ExternalProviderBridge.eraseMyHealthData();
      await LocalHealthDB.clearLocalCache();
      setStatusMsg(`Erased backend & local health records: ${JSON.stringify(res.deleted_counts || {})}`);
    } catch (e) {
      setStatusMsg(`Erasure failed: ${e.message}`);
    }
  };

  const handleSignOut = async () => {
    await AuthManager.logout();
    onSessionUpdated(AuthManager.getSessionStatus());
    navigate('Welcome');
  };

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Privacy & DPDP Controls</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Purpose limitation, encrypted token storage, data portability (JSON export), and full account health erasure.
      </Text>

      {Boolean(statusMsg) && (
        <View style={SHARED_STYLES.card}>
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.cyan }]}>{statusMsg}</Text>
        </View>
      )}

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Your Data Rights</Text>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => navigate('PermissionManagement')}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Review Permission Categories</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnPrimary} onPress={handleExport}>
          <Text style={SHARED_STYLES.btnPrimaryText}>Export My Health Bridge Data (JSON)</Text>
        </TouchableOpacity>
        <TouchableOpacity style={SHARED_STYLES.btnDanger} onPress={handleErase}>
          <Text style={SHARED_STYLES.btnDangerText}>Permanently Delete All Synced Health Data</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={handleSignOut}>
        <Text style={SHARED_STYLES.btnSecondaryText}>Sign Out of Mobile Bridge</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
