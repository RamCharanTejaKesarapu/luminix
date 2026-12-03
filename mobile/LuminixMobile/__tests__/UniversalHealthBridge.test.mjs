import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Shared mutable mock state controlled inside tests to simulate Android Kotlin & iOS Swift native bridges
const mockState = {
  platformOS: 'android',
  storage: new Map(),
  emittedListeners: new Map(),
  calls: [],
  fetchLog: [],
  androidSdkStatus: { available: true, status: 'SDK_AVAILABLE' },
  androidRevoked: ['SleepSession'],
  iosAvailable: true,
  iosRequestStatus: 'unnecessary',
};

globalThis.__LUMINIX_MOCK_STATE__ = mockState;

// Mock global fetch for batch ingestion, confirmation, checkpoint, and disconnect calls
globalThis.fetch = async (url, options = {}) => {
  const target = String(url);
  mockState.fetchLog.push({
    url: target,
    method: options.method || 'GET',
    headers: options.headers || {},
    body: options.body || null,
  });

  if (target.includes('/api/health/sync/batches') && (options.method || 'GET') === 'POST') {
    const parsed = JSON.parse(options.body || '{}');
    return new Response(
      JSON.stringify({
        batch_id: parsed.batch_id,
        provider: parsed.provider,
        record_count: parsed.record_count,
        inserted: parsed.record_count,
        updated: 0,
        deduplicated: 0,
        rejected: 0,
        status: 'persisted',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (target.includes('/api/health/oauth/fitbit/authorize')) {
    return new Response(JSON.stringify({ configured: false, authorize_url: null }), { status: 200 });
  }
  if (target.includes('/api/health/oauth/garmin/status')) {
    return new Response(JSON.stringify({ configured: false, status: 'external_approval_required' }), { status: 200 });
  }
  if (target.includes('/api/health/sync/confirm')) {
    return new Response(JSON.stringify({ status: 'confirmed' }), { status: 200 });
  }
  if (target.includes('/api/health/sync/checkpoint')) {
    return new Response(JSON.stringify({ latest: null }), { status: 200 });
  }
  if (target.includes('/api/health/connections')) {
    return new Response(JSON.stringify({ status: 'ok', connections: [{ connection_id: 'conn_1', provider: 'health_connect' }] }), { status: 200 });
  }
  return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      [
        'react-native',
        '@react-native-async-storage/async-storage',
        '@react-native-community/netinfo',
        'react-native-keychain',
        'react-native-health',
        'react-native-health-connect',
        'react-native-ble-plx',
      ].includes(specifier)
    ) {
      return { url: `luminix-mock://${specifier}`, shortCircuit: true };
    }

    if (specifier.startsWith('.')) {
      const parentDir = context.parentURL
        ? path.dirname(fileURLToPath(context.parentURL))
        : ROOT;
      const base = path.resolve(parentDir, specifier);
      for (const ext of ['', '.ts', '.js', '.mjs']) {
        if (fs.existsSync(base + ext) && fs.statSync(base + ext).isFile()) {
          return { url: pathToFileURL(base + ext).href, shortCircuit: true };
        }
      }
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'luminix-mock://react-native') {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          const st = globalThis.__LUMINIX_MOCK_STATE__;
          export const Platform = {
            get OS() { return st.platformOS; },
          };
          export const Linking = { openURL: async () => true };
          export const AppState = { addEventListener: () => ({ remove: () => {} }) };
          export const NativeModules = {
            LuminixHealthConnect: {
              getSdkStatus: async () => { st.calls.push('hc:getSdkStatus'); return st.androidSdkStatus; },
              initializeClient: async () => { st.calls.push('hc:initializeClient'); return { initialized: true, supportedMetricTypes: 22 }; },
              requestPermissions: async (types) => { st.calls.push('hc:requestPermissions'); return { granted: true, grantedPermissions: types || ['Steps'], deniedPermissions: [] }; },
              getGrantedPermissions: async () => ['android.permission.health.READ_STEPS'],
              detectRevokedPermissions: async (expected) => ({ granted: ['Steps', 'HeartRate'], revoked: st.androidRevoked, hasRevocations: st.androidRevoked.length > 0 }),
              readRecordsPaged: async (recordType, startIso, endIso) => {
                st.calls.push('hc:readRecordsPaged:' + recordType);
                if (recordType !== 'Steps') return { recordType, permissionDenied: false, records: [], nextPageToken: null };
                return {
                  recordType,
                  permissionDenied: false,
                  records: [{
                    metric_type: 'steps',
                    value: 6420,
                    unit: 'count',
                    source: 'health_connect',
                    source_app: 'com.google.android.apps.fitness',
                    source_device: 'Pixel Watch 2',
                    source_record_id: 'hc-steps-001',
                    start_time: startIso,
                    end_time: endIso,
                    timestamp: startIso,
                    timezone_name: 'UTC',
                  }],
                  nextPageToken: null,
                };
              },
              getChangesToken: async () => 'hc_tok_init',
              readChangesPaged: async (tok) => {
                st.calls.push('hc:readChangesPaged:' + tok);
                return { upsertedRecords: [], deletedRecordIds: [], nextChangesToken: 'hc_tok_next', changesTokenExpired: false };
              },
            },
            LuminixHealthKitModule: {
              isHealthDataAvailable: async () => { st.calls.push('hk:isHealthDataAvailable'); return { available: st.iosAvailable, platform: 'ios', readAuthorizationOpaque: true }; },
              getAuthorizationRequestStatus: async () => ({ requestStatus: st.iosRequestStatus, readAuthorizationOpaque: true }),
              requestReadAuthorization: async () => { st.calls.push('hk:requestReadAuthorization'); return { initialized: true, readAuthorizationOpaque: true }; },
              fetchQuantitySamples: async (metricKey, startIso, endIso) => {
                st.calls.push('hk:fetchQuantitySamples:' + metricKey);
                if (metricKey !== 'hrv') return [];
                return [{
                  metric_type: 'hrv',
                  value: 71.2,
                  unit: 'ms',
                  source: 'healthkit',
                  source_app: 'com.apple.health',
                  source_device: 'Watch7,5',
                  source_record_id: 'hk-watch-hrv-001',
                  start_time: startIso,
                  end_time: endIso,
                  timestamp: startIso,
                  timezone_name: 'UTC',
                  metadata: { is_watch_originated: true },
                }];
              },
              fetchSleepSamples: async () => [],
              fetchWorkouts: async () => [],
              fetchAnchoredChanges: async (metricKey) => ({
                upsertedRecords: [],
                deletedRecordIds: [],
                nextAnchorBase64: metricKey === 'hrv' ? 'b64_hrv_anchor' : null,
              }),
            },
            LuminixHealthKitObserver: {
              registerBackgroundObservers: async () => { st.calls.push('hk:registerBackgroundObservers'); return { supported: true, registered_types: 12 }; },
            },
          };
          export class NativeEventEmitter {
            addListener(eventName, cb) {
              st.emittedListeners.set(eventName, cb);
              return { remove: () => st.emittedListeners.delete(eventName) };
            }
          }
          export default { Platform, Linking, AppState, NativeModules, NativeEventEmitter };
        `,
      };
    }
    if (url === 'luminix-mock://@react-native-async-storage/async-storage') {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          const st = globalThis.__LUMINIX_MOCK_STATE__;
          export default {
            getItem: async (k) => (st.storage.has(k) ? st.storage.get(k) : null),
            setItem: async (k, v) => { st.storage.set(k, String(v)); },
            removeItem: async (k) => { st.storage.delete(k); },
            multiRemove: async (keys) => { keys.forEach((k) => st.storage.delete(k)); },
          };
        `,
      };
    }
    if (
      url === 'luminix-mock://@react-native-community/netinfo' ||
      url === 'luminix-mock://react-native-keychain' ||
      url === 'luminix-mock://react-native-health' ||
      url === 'luminix-mock://react-native-health-connect' ||
      url === 'luminix-mock://react-native-ble-plx'
    ) {
      return { format: 'module', shortCircuit: true, source: `export default {};` };
    }
    return nextLoad(url, context);
  },
});

const { default: UniversalHealthBridge } = await import('../src/bridge/UniversalHealthBridge.ts');
const { normalizeNativeError } = await import('../src/bridge/NativeErrorMapper.ts');
const { default: AuthManager } = await import('../src/Authentication/AuthManager.js');

test('Android Kotlin adapter <-> UniversalHealthBridge end-to-end communication', async () => {
  mockState.platformOS = 'android';
  mockState.calls.length = 0;
  mockState.fetchLog.length = 0;
  mockState.storage.clear();
  await AuthManager.setSession('jwt_android_test', 'user_1');

  assert.equal(UniversalHealthBridge.getPlatform(), 'android');
  assert.equal(UniversalHealthBridge.getProviderAdapter()?.providerId, 'health_connect');

  const avail = await UniversalHealthBridge.checkAvailability();
  assert.equal(avail.available, true);
  assert.equal(avail.provider, 'health_connect');

  assert.equal(await UniversalHealthBridge.initializeProvider(), true);
  const permStatus = await UniversalHealthBridge.getPermissionStatus();
  assert.deepEqual(permStatus.revoked, ['SleepSession']);

  const events = [];
  const unsub = UniversalHealthBridge.subscribeSyncEvents((e) => events.push(e));
  const syncRes = await UniversalHealthBridge.startSynchronization('manual');
  unsub();

  assert.equal(syncRes.status, 'completed');
  assert.equal(syncRes.provider, 'health_connect');
  assert.equal(syncRes.inserted, 1);
  assert.ok(mockState.calls.includes('hc:readRecordsPaged:Steps'));
  assert.ok(mockState.fetchLog.some((f) => f.url.includes('/api/health/sync/batches')));
  assert.ok(mockState.fetchLog.some((f) => f.url.includes('/api/health/sync/confirm')));
  assert.ok(events.some((e) => e.stage === 'complete'));
});

test('iOS Swift HealthKit adapter <-> UniversalHealthBridge anchored & observer communication', async () => {
  mockState.platformOS = 'ios';
  mockState.calls.length = 0;
  mockState.fetchLog.length = 0;
  mockState.storage.clear();
  await AuthManager.setSession('jwt_ios_test', 'user_2');

  assert.equal(UniversalHealthBridge.getPlatform(), 'ios');
  assert.equal(UniversalHealthBridge.getProviderAdapter()?.providerId, 'healthkit');

  const avail = await UniversalHealthBridge.checkAvailability();
  assert.equal(avail.available, true);
  assert.equal(avail.readAuthorizationOpaque, true);

  const authRes = await UniversalHealthBridge.requestPermissions(['heart', 'activity']);
  assert.equal(authRes.granted, true);
  assert.equal(authRes.readAuthorizationOpaque, true);
  assert.ok(mockState.calls.includes('hk:registerBackgroundObservers'));

  // Verify NativeEventEmitter listener dedup & wakeup callback
  let wakeCount = 0;
  const unsubNative = UniversalHealthBridge.subscribeNativeHealthUpdates(() => { wakeCount += 1; });
  mockState.emittedListeners.get('LuminixHealthKitSampleUpdated')?.({ identifier: 'HKQuantityTypeIdentifierHeartRateVariabilitySDNN' });
  assert.equal(wakeCount, 1);
  unsubNative();

  const syncRes = await UniversalHealthBridge.startSynchronization('manual');
  assert.equal(syncRes.status, 'completed');
  assert.equal(syncRes.provider, 'healthkit');
  assert.equal(syncRes.inserted, 1);
  assert.ok(mockState.calls.includes('hk:fetchQuantitySamples:hrv'));
  const batchPost = mockState.fetchLog.find((f) => f.url.includes('/api/health/sync/batches'));
  assert.ok(batchPost);
  assert.ok(JSON.parse(batchPost.body).anchor.includes('b64_hrv_anchor'));
});

test('NativeErrorMapper normalizes Kotlin & Swift errors cleanly + connection disconnect', async () => {
  const e1 = normalizeNativeError({ code: 'HC_NO_ACTIVITY', message: 'MainActivity required' }, 'android');
  assert.equal(e1.code, 'ACTIVITY_REQUIRED');
  assert.equal(e1.actionRequired, 'open_app_in_foreground');

  const e2 = normalizeNativeError({ code: 'HK_AUTH_ERROR', message: 'Authorization failed' }, 'ios');
  assert.equal(e2.code, 'PERMISSION_DENIED');

  const sources = await UniversalHealthBridge.getConnectedSources();
  assert.equal(sources.length, 1);
  assert.equal(await UniversalHealthBridge.disconnectProvider('conn_1'), true);
});

test('AuthManager enforces HTTPS, rejects expired JWT, and recovers interrupted offline batches', async () => {
  await assert.rejects(() => AuthManager.setApiBaseUrl('http://api.public-luminix.example.com'), /Insecure remote HTTP/);
  await AuthManager.setApiBaseUrl('https://api.luminix.example.com');

  const headerB64 = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const expPastB64 = Buffer.from(JSON.stringify({ sub: '1', exp: Math.floor(Date.now() / 1000) - 60 })).toString('base64url');
  await AuthManager.setSession(`${headerB64}.${expPastB64}.sig`, '1');
  assert.equal(AuthManager.isTokenExpired(0), true);
  await assert.rejects(() => AuthManager.ensureValidSession(), /expired/i);

  const expFutureB64 = Buffer.from(JSON.stringify({ sub: '1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url');
  await AuthManager.setSession(`${headerB64}.${expFutureB64}.sig`, '1');

  const { default: LocalHealthDB } = await import('../src/LocalHealthDatabase/LocalHealthDB.js');
  const { default: SecureTransferManager } = await import('../src/bridge/SecureTransferManager.ts');
  await LocalHealthDB.clearLocalCache();
  await LocalHealthDB.savePendingBatch('batch_interrupted_1', {
    provider: 'health_connect',
    schema_version: '1.0',
    batch_id: 'batch_interrupted_1',
    idempotency_key: 'health_connect:batch_interrupted_1',
    record_count: 1,
    records: [{ metric_type: 'steps', value: 500, unit: 'count', source: 'health_connect', start_time: '2026-12-03T10:00:00Z', timestamp: '2026-12-03T10:00:00Z', timezone_name: 'UTC' }],
    deleted_ids: [],
    sync_mode: 'incremental',
  });
  const recovered = await SecureTransferManager.recoverInterruptedBatches();
  assert.equal(recovered, 1);
  assert.equal((await LocalHealthDB.getPendingBatches()).length, 0);
});

test('FitbitAdapter and GarminAdapter resolve through UniversalHealthBridge with honest unconfigured handling', async () => {
  const fitbit = UniversalHealthBridge.getProviderAdapter('fitbit');
  const garmin = UniversalHealthBridge.getProviderAdapter('garmin');
  assert.equal(fitbit?.providerId, 'fitbit');
  assert.equal(garmin?.providerId, 'garmin');
  assert.ok(fitbit?.getSupportedMetrics().includes('steps'));
  assert.ok(garmin?.getSupportedMetrics().includes('respiratory_rate'));

  const fbAvail = await fitbit.checkAvailability();
  assert.equal(fbAvail.available, false);
  assert.equal(fbAvail.status, 'FITBIT_CREDENTIALS_MISSING');

  const gmAvail = await garmin.checkAvailability();
  assert.equal(gmAvail.available, false);
  assert.equal(gmAvail.status, 'GARMIN_PARTNER_APPROVAL_REQUIRED');

  const gmPerm = await garmin.requestPermissions();
  assert.equal(gmPerm.granted, false);
});
