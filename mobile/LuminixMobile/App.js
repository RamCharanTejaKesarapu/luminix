import React, { useEffect, useState } from 'react';
import { SafeAreaView, StatusBar } from 'react-native';
import AuthManager from './src/Authentication/AuthManager';
import UniversalHealthBridge from './src/bridge/UniversalHealthBridge';
import SyncManager from './src/SyncManager/SyncManager';
import WebSocketManager from './src/WebSocketManager/WebSocketManager';
import AppNavigator from './src/navigation/AppNavigator';
import { COLORS } from './src/theme';

export default function App() {
  const [currentRoute, setCurrentRoute] = useState('Welcome');
  const [sessionStatus, setSessionStatus] = useState(AuthManager.getSessionStatus());
  const [syncProgress, setSyncProgress] = useState(null);
  const [wsEvents, setWsEvents] = useState([]);

  useEffect(() => {
    let mounted = true;
    (async () => {
      const status = await AuthManager.initialize();
      if (!mounted) return;
      setSessionStatus(status);
      if (status.authenticated) {
        setCurrentRoute('HealthOverview');
        WebSocketManager.connect();
        SyncManager.initializeAutoSync(15);
      }
    })();

    const unsubSync = UniversalHealthBridge.subscribeSyncEvents((progress) => {
      if (mounted) setSyncProgress(progress);
    });

    const unsubNative = UniversalHealthBridge.subscribeNativeHealthUpdates(() => {
      UniversalHealthBridge.startSynchronization('background').catch(() => null);
    });

    const unsubWs = WebSocketManager.addListener((event) => {
      if (!mounted) return;
      setWsEvents((prev) => [event, ...prev].slice(0, 20));
    });

    return () => {
      mounted = false;
      unsubSync();
      unsubNative();
      unsubWs();
      SyncManager.teardownAutoSync();
      WebSocketManager.disconnect();
    };
  }, []);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: COLORS.bg }}>
      <StatusBar barStyle="light-content" backgroundColor={COLORS.bg} />
      <AppNavigator
        currentRoute={currentRoute}
        navigate={setCurrentRoute}
        sessionStatus={sessionStatus}
        onSessionUpdated={setSessionStatus}
        syncProgress={syncProgress}
        wsEvents={wsEvents}
      />
    </SafeAreaView>
  );
}
