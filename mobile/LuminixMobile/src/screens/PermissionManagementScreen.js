import React, { useState } from 'react';
import { ScrollView, Switch, Text, TouchableOpacity, View } from 'react-native';
import PermissionManager, { HEALTH_PERMISSION_CATEGORIES } from '../HealthPermissions/PermissionManager';
import { COLORS, SHARED_STYLES } from '../theme';

export default function PermissionManagementScreen({ navigate }) {
  const [state, setState] = useState({ ...PermissionManager.categoryState });
  const [savedMsg, setSavedMsg] = useState('');

  const handleToggle = async (key, val) => {
    const next = { ...state, [key]: val };
    setState(next);
    try {
      await PermissionManager.setCategoryConsent(key, val);
      setSavedMsg(`Updated consent for ${key} on Luminix backend.`);
    } catch (e) {
      setSavedMsg(`Saved locally (backend offline): ${e.message}`);
    }
  };

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Permission Categories</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Choose exactly which health domains Luminix may synchronize and store.
      </Text>

      {Boolean(savedMsg) && (
        <View style={SHARED_STYLES.card}>
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.cyan }]}>{savedMsg}</Text>
        </View>
      )}

      {HEALTH_PERMISSION_CATEGORIES.map((cat) => (
        <View key={cat.key} style={SHARED_STYLES.card}>
          <View style={SHARED_STYLES.rowBetween}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={{ color: COLORS.text, fontWeight: '700', fontSize: 15 }}>{cat.label}</Text>
              <Text style={[SHARED_STYLES.metaText, { marginTop: 4 }]}>{cat.description}</Text>
            </View>
            <Switch
              value={Boolean(state[cat.key])}
              onValueChange={(v) => handleToggle(cat.key, v)}
              trackColor={{ false: '#334155', true: COLORS.gold }}
            />
          </View>
        </View>
      ))}

      <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => navigate('DataSync')}>
        <Text style={SHARED_STYLES.btnSecondaryText}>Run Incremental Sync with Current Scope</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
