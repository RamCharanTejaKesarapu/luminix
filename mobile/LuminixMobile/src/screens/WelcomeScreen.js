import React from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { COLORS, SHARED_STYLES } from '../theme';

export default function WelcomeScreen({ navigate, platformOs }) {
  return (
    <ScrollView style={SHARED_STYLES.screen} contentContainerStyle={SHARED_STYLES.content}>
      <Text style={SHARED_STYLES.cardTitle}>Universal Health Data Bridge</Text>
      <Text style={SHARED_STYLES.title}>Connect Your Genuine Health Ecosystem</Text>
      <Text style={SHARED_STYLES.subtitle}>
        Luminix reads only the metrics you authorize from Apple HealthKit, Android Health Connect,
        and supported wearable accounts — never fabricating or guessing telemetry.
      </Text>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Platform Detected</Text>
        <Text style={SHARED_STYLES.valueText}>
          {platformOs === 'ios' ? 'Apple iOS / HealthKit' : 'Android / Health Connect'}
        </Text>
        <Text style={[SHARED_STYLES.metaText, { marginTop: 6 }]}>
          Sign in with your existing Luminix credentials to pair this device with your dashboard and Luna AI context.
        </Text>
      </View>

      <View style={SHARED_STYLES.card}>
        <Text style={SHARED_STYLES.cardTitle}>Informational Notice</Text>
        <Text style={SHARED_STYLES.metaText}>
          Luminix provides personal wellness analytics and coaching. It is not a medical device
          or emergency diagnostic service.
        </Text>
      </View>

      <TouchableOpacity style={SHARED_STYLES.btnPrimary} onPress={() => navigate('Login')}>
        <Text style={SHARED_STYLES.btnPrimaryText}>Sign In with Luminix Account</Text>
      </TouchableOpacity>
      <TouchableOpacity style={SHARED_STYLES.btnSecondary} onPress={() => navigate('HealthOverview')}>
        <Text style={SHARED_STYLES.btnSecondaryText}>Continue to Bridge Overview</Text>
      </TouchableOpacity>
    </ScrollView>
  );
}
