import React, { useState } from 'react';
import { ScrollView, Text, TextInput, TouchableOpacity, View } from 'react-native';
import AuthManager from '../Authentication/AuthManager';
import SyncManager from '../SyncManager/SyncManager';
import WebSocketManager from '../WebSocketManager/WebSocketManager';
import { COLORS, SHARED_STYLES } from '../theme';

export default function LoginScreen({ navigate, sessionStatus, onSessionUpdated }) {
  const [apiBaseUrl, setApiBaseUrl] = useState(sessionStatus?.apiBaseUrl || AuthManager.apiBaseUrl);
  const [email, setEmail] = useState(sessionStatus?.email || '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const handleLogin = async () => {
    setBusy(true);
    setError('');
    try {
      await AuthManager.setApiBaseUrl(apiBaseUrl);
      const status = await AuthManager.loginWithCredentials(email, password);
      onSessionUpdated(AuthManager.getSessionStatus());
      await SyncManager.ensureNativeConnectionRegistered().catch(() => null);
      WebSocketManager.connect();
      if (status.authenticated) {
        navigate('HealthOverview');
      }
    } catch (e) {
      setError(e.message || 'Sign-in failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.cardTitle}>Luminix Account Authentication</Text>
      <Text style={SHARED_STYLES.title}>Sign In to Sync Health Data</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Connects directly to your existing Luminix FastAPI backend ({AuthManager.apiBaseUrl}).
      </Text>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.metaText}>Backend API Base URL</Text>
        <TextInput
          style={SHARED_STYLES.input}
          value={apiBaseUrl}
          onChangeText={setApiBaseUrl}
          autoCapitalize="none"
          placeholder="http://10.0.2.2:8000"
          placeholderTextColor={COLORS.muted}
        />

        <Text style={SHARED_STYLES.metaText}>Luminix Email</Text>
        <TextInput
          style={SHARED_STYLES.input}
          value={email}
          onChangeText={setEmail}
          autoCapitalize="none"
          keyboardType="email-address"
          placeholder="you@example.com"
          placeholderTextColor={COLORS.muted}
        />

        <Text style={SHARED_STYLES.metaText}>Password</Text>
        <TextInput
          style={SHARED_STYLES.input}
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          placeholder="Enter password"
          placeholderTextColor={COLORS.muted}
        />

        {Boolean(error) && (
          <Text style={[SHARED_STYLES.metaText, { color: COLORS.red, marginBottom: 8 }]}>{error}</Text>
        )}

        <TouchableOpacity style={SHARED_STYLES.btnPrimary} onPress={handleLogin} disabled={busy}>
          <Text style={SHARED_STYLES.btnPrimaryText}>{busy ? 'Authenticating...' : 'Sign In & Pair Device'}</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => navigate('HealthOverview')}>
        <Text style={SHARED_STYLES.btnSecondaryText}>Back to Overview</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
