import React from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { COLORS } from '../theme';
import AndroidHealthConnectScreen from '../screens/AndroidHealthConnectScreen';
import AppleHealthScreen from '../screens/AppleHealthScreen';
import ConnectionStatusScreen from '../screens/ConnectionStatusScreen';
import DataSyncScreen from '../screens/DataSyncScreen';
import DeviceConnectionsScreen from '../screens/DeviceConnectionsScreen';
import HealthDataPreviewScreen from '../screens/HealthDataPreviewScreen';
import HealthOverviewScreen from '../screens/HealthOverviewScreen';
import LoginScreen from '../screens/LoginScreen';
import PermissionManagementScreen from '../screens/PermissionManagementScreen';
import PrivacySettingsScreen from '../screens/PrivacySettingsScreen';
import TroubleshootingScreen from '../screens/TroubleshootingScreen';
import WelcomeScreen from '../screens/WelcomeScreen';

const TABS = [
  { key: 'HealthOverview', label: 'Overview' },
  { key: 'DeviceConnections', label: 'Devices' },
  { key: 'DataSync', label: 'Sync' },
  { key: 'HealthDataPreview', label: 'Metrics' },
  { key: 'PrivacySettings', label: 'Privacy' },
];

export default function AppNavigator({ currentRoute, navigate, sessionStatus, onSessionUpdated, syncProgress, wsEvents }) {
  const navProps = {
    navigate,
    sessionStatus,
    onSessionUpdated,
    syncProgress,
    wsEvents,
    platformOs: Platform.OS,
  };

  const renderScreen = () => {
    switch (currentRoute) {
      case 'Welcome':
        return <WelcomeScreen {...navProps} />;
      case 'Login':
        return <LoginScreen {...navProps} />;
      case 'AndroidHealthConnect':
        return <AndroidHealthConnectScreen {...navProps} />;
      case 'AppleHealth':
        return <AppleHealthScreen {...navProps} />;
      case 'DeviceConnections':
        return <DeviceConnectionsScreen {...navProps} />;
      case 'PermissionManagement':
        return <PermissionManagementScreen {...navProps} />;
      case 'DataSync':
        return <DataSyncScreen {...navProps} />;
      case 'HealthDataPreview':
        return <HealthDataPreviewScreen {...navProps} />;
      case 'ConnectionStatus':
        return <ConnectionStatusScreen {...navProps} />;
      case 'Troubleshooting':
        return <TroubleshootingScreen {...navProps} />;
      case 'PrivacySettings':
        return <PrivacySettingsScreen {...navProps} />;
      case 'HealthOverview':
      default:
        return <HealthOverviewScreen {...navProps} />;
    }
  };

  const hideTabs = currentRoute === 'Welcome' || currentRoute === 'Login';

  return (
    <View style={styles.container}>
      <View style={styles.topBar}>
        <Text style={styles.brand}>LUMINIX BRIDGE</Text>
        <TouchableOpacity onPress={() => navigate('Troubleshooting')}>
          <Text style={styles.diagLink}>Diagnostics</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.screenHost}>{renderScreen()}</View>

      {!hideTabs && (
        <View style={styles.tabBar}>
          {TABS.map((tab) => {
            const active = currentRoute === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                style={[styles.tabBtn, active && styles.tabBtnActive]}
                onPress={() => navigate(tab.key)}
              >
                <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{tab.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.bg },
  topBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: '#0B1120',
  },
  brand: { color: COLORS.gold, fontWeight: '900', fontSize: 13, letterSpacing: 2 },
  diagLink: { color: COLORS.cyan, fontSize: 12, fontWeight: '700' },
  screenHost: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: '#0B1120',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  tabBtn: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: 8 },
  tabBtnActive: { backgroundColor: COLORS.goldSoft },
  tabLabel: { color: COLORS.muted, fontSize: 11, fontWeight: '600' },
  tabLabelActive: { color: COLORS.gold, fontWeight: '800' },
});
