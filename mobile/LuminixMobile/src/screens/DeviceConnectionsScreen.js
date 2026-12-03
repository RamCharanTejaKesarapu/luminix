import React, { useEffect, useState } from 'react';
import { Linking, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import ExternalProviderBridge from '../Providers/ExternalProviderBridge';
import { COLORS, SHARED_STYLES } from '../theme';

export default function DeviceConnectionsScreen({ navigate }) {
  const [providers, setProviders] = useState([]);
  const [connections, setConnections] = useState([]);
  const [notice, setNotice] = useState('');

  const load = async () => {
    try {
      const [provRes, connRes] = await Promise.all([
        ExternalProviderBridge.getProviderStatus(),
        ExternalProviderBridge.getConnections(),
      ]);
      setProviders(provRes.providers || []);
      setConnections(connRes.connections || []);
    } catch (e) {
      setNotice(e.message || 'Unable to reach Luminix Health Bridge API.');
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleConnectProvider = async (provider) => {
    setNotice('');
    if (provider.id === 'health_connect') {
      navigate('AndroidHealthConnect');
      return;
    }
    if (provider.id === 'healthkit') {
      navigate('AppleHealth');
      return;
    }
    if (provider.id === 'fitbit') {
      const res = await ExternalProviderBridge.getFitbitAuthorizeUrl();
      if (res.configured && res.auth_url) {
        await Linking.openURL(res.auth_url);
      } else {
        setNotice(`Fitbit OAuth requires server env vars: ${(res.external_requirements || []).join(', ')}`);
      }
      return;
    }
    if (provider.id === 'garmin') {
      const res = await ExternalProviderBridge.getGarminStatus();
      if (!res.configured) {
        setNotice(`Garmin Partner API unconfigured: ${(res.external_requirements || []).join(', ')}`);
      }
    }
  };

  const handleDisconnect = async (id) => {
    await ExternalProviderBridge.disconnectConnection(id);
    load();
  };

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Connected Sources & Wearables</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Manage smartphone hubs and official manufacturer cloud connections. Only real authorized connections appear below.
      </Text>

      {Boolean(notice) && (
        <View style={SHARED_STYLES.card}>
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.gold }]}>{notice}</Text>
        </View>
      )}

      {providers.map((p) => (
        <View key={p.id} style={SHARED_STYLES.card}>
          <View style={SHARED_STYLES.rowBetween}>
            <Text style={SHARED_STYLES.valueText}>{p.name}</Text>
            <Text style={[SHARED_STYLES.metaText, { color: p.configured ? COLORS.emerald : COLORS.gold }]}>
              {p.configured ? 'Configured' : 'Setup / Env Required'}
            </Text>
          </View>
          <Text style={[SHARED_STYLES.metaText, { marginTop: 4 }]}>
            Mode: {p.connection_mode} {p.rate_limit ? `• Limit: ${p.rate_limit}` : ''}
          </Text>
          <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => handleConnectProvider(p)}>
            <Text style={SHARED_STYLES.btnSecondaryText}>Configure {p.name}</Text>
          </TouchableOpacity>
        </View>
      ))}

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Active User Connections ({connections.length})</Text>
        {connections.length === 0 ? (
          <Text style={SHARED_STYLES.metaText}>No devices or providers registered yet.</Text>
        ) : (
          connections.map((c) => (
            <View key={c.connection_id || c.id} style={[SHARED_STYLES.rowBetween, { marginTop: 8 }]}>
              <View>
                <Text style={{ color: COLORS.text, fontWeight: '700' }}>{c.device_name}</Text>
                <Text style={SHARED_STYLES.metaText}>
                  {c.provider} • {c.status} • {c.last_sync_at ? new Date(c.last_sync_at).toLocaleString() : 'Never synced'}
                </Text>
              </View>
              <TouchableOpacity onPress={() => handleDisconnect(c.connection_id)}>
                <Text style={{ color: COLORS.red, fontWeight: '700', fontSize: 12 }}>Revoke</Text>
              </TouchableOpacity>
            </View>
          ))
        )}
      </View>
    </ScrollView>
  );
}
