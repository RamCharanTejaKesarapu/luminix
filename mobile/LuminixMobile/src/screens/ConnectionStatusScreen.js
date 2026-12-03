import React, { useEffect, useState } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import ExternalProviderBridge from '../Providers/ExternalProviderBridge';
import WebSocketManager from '../WebSocketManager/WebSocketManager';
import { COLORS, SHARED_STYLES } from '../theme';

export default function ConnectionStatusScreen({ sessionStatus, wsEvents }) {
  const [syncStatus, setSyncStatus] = useState(null);

  const load = async () => {
    try {
      const data = await ExternalProviderBridge.getSyncStatus();
      setSyncStatus(data);
    } catch (_e) {
      setSyncStatus(null);
    }
  };

  useEffect(() => {
    load();
  }, []);

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.title}>Connection & Telemetry Health</Text>
      <Text style={SHARED_STYLES.subtitle}>Real-time session, WebSocket channel, and backend sync status.</Text>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Luminix Auth & WebSocket</Text>
        <Text style={SHARED_STYLES.metaText}>Authenticated: {sessionStatus?.authenticated ? 'Yes' : 'No'}</Text>
        <Text style={SHARED_STYLES.metaText}>API Base URL: {sessionStatus?.apiBaseUrl}</Text>
        <Text style={SHARED_STYLES.metaText}>
          WebSocket Live Channel: {WebSocketManager.isConnected ? 'Connected' : 'Reconnecting / Idle'}
        </Text>
        <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => WebSocketManager.connect()}>
          <Text style={SHARED_STYLES.btnSecondaryText}>Reconnect WebSocket</Text>
        </TouchableOpacity>
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Backend Sync Snapshot</Text>
        <Text style={SHARED_STYLES.metaText}>
          Active Connections: {syncStatus?.connections?.length ?? 0}
        </Text>
        <Text style={SHARED_STYLES.metaText}>
          Last Sync: {syncStatus?.last_sync_at || 'Never'}
        </Text>
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Recent WebSocket Events ({wsEvents.length})</Text>
        {wsEvents.length === 0 ? (
          <Text style={SHARED_STYLES.metaText}>No events received in this session.</Text>
        ) : (
          wsEvents.slice(0, 6).map((evt, idx) => (
            <Text key={idx} style={[SHARED_STYLES.metaText, { color: COLORS.cyan, marginTop: 4 }]}>
              {evt.event || evt.type}: {JSON.stringify(evt.data || evt.payload || {})}
            </Text>
          ))
        )}
      </View>
    </ScrollView>
  );
}
