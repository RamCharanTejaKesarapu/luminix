import { Linking, NativeModules, Platform } from 'react-native';

let HealthConnect = null;
if (Platform.OS === 'android') {
  try {
    HealthConnect = require('react-native-health-connect');
  } catch (_e) {
    HealthConnect = null;
  }
}

const NativeKotlinHealthConnect =
  Platform.OS === 'android' ? NativeModules.LuminixHealthConnect : null;

export const ALL_HEALTH_CONNECT_RECORD_TYPES = [
  'Steps',
  'Distance',
  'ActiveCaloriesBurned',
  'TotalCaloriesBurned',
  'BasalMetabolicRate',
  'FloorsClimbed',
  'ExerciseSession',
  'HeartRate',
  'RestingHeartRate',
  'HeartRateVariabilityRmssd',
  'OxygenSaturation',
  'BloodPressure',
  'SleepSession',
  'Weight',
  'Height',
  'BodyFat',
  'BodyTemperature',
  'BloodGlucose',
  'Hydration',
  'Nutrition',
  'RespiratoryRate',
  'MenstruationPeriod',
];

class HealthConnectAdapter {
  constructor() {
    this.isInitialized = false;
    this.isAuthorized = false;
    this.sdkStatus = null;
    this.lastGrantedTypes = [];
  }

  async checkSdkAvailability() {
    if (Platform.OS !== 'android') {
      return { available: false, status: 'NON_ANDROID', actionRequired: null };
    }
    if (NativeKotlinHealthConnect && typeof NativeKotlinHealthConnect.getSdkStatus === 'function') {
      try {
        const res = await NativeKotlinHealthConnect.getSdkStatus();
        this.sdkStatus = res.status;
        return res;
      } catch (e) {
        return { available: false, status: 'CHECK_FAILED', error: e.message };
      }
    }
    if (!HealthConnect) {
      return {
        available: false,
        status: 'MODULE_NOT_LINKED',
        actionRequired: 'Install react-native-health-connect or build native LuminixHealthConnect module.',
      };
    }
    try {
      if (typeof HealthConnect.getSdkStatus === 'function') {
        const status = await HealthConnect.getSdkStatus();
        this.sdkStatus = status;
        const Constants = HealthConnect.SdkAvailabilityStatus || {};
        if (status === Constants.SDK_UNAVAILABLE) {
          return { available: false, status: 'SDK_UNAVAILABLE', actionRequired: 'unsupported_android_version' };
        }
        if (status === Constants.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) {
          return {
            available: false,
            status: 'PROVIDER_UPDATE_REQUIRED',
            actionRequired: 'install_or_update_health_connect_play_store',
          };
        }
      }
      return { available: true, status: 'SDK_AVAILABLE', actionRequired: null };
    } catch (e) {
      return { available: false, status: 'CHECK_FAILED', error: e.message };
    }
  }

  async openPlayStoreHealthConnect() {
    if (NativeKotlinHealthConnect && typeof NativeKotlinHealthConnect.openPlayStoreInstall === 'function') {
      return NativeKotlinHealthConnect.openPlayStoreInstall();
    }
    try {
      await Linking.openURL('market://details?id=com.google.android.apps.healthdata');
      return true;
    } catch (_e) {
      return false;
    }
  }

  async openHealthConnectSettings() {
    if (NativeKotlinHealthConnect && typeof NativeKotlinHealthConnect.openHealthConnectSettings === 'function') {
      return NativeKotlinHealthConnect.openHealthConnectSettings();
    }
    if (HealthConnect && typeof HealthConnect.openHealthConnectSettings === 'function') {
      try {
        await HealthConnect.openHealthConnectSettings();
        return true;
      } catch (_e) {
        return false;
      }
    }
    return false;
  }

  async initialize() {
    if (Platform.OS !== 'android') return false;
    try {
      if (NativeKotlinHealthConnect && typeof NativeKotlinHealthConnect.initializeClient === 'function') {
        const res = await NativeKotlinHealthConnect.initializeClient();
        this.isInitialized = Boolean(res?.initialized);
        return this.isInitialized;
      }
      if (!HealthConnect) return false;
      const ok = await HealthConnect.initialize();
      this.isInitialized = Boolean(ok);
      return this.isInitialized;
    } catch (e) {
      console.error('HealthConnect init failed:', e);
      return false;
    }
  }

  async requestPermissions(recordTypes = ALL_HEALTH_CONNECT_RECORD_TYPES) {
    if (Platform.OS !== 'android') {
      return { granted: false, grantedRecords: [] };
    }
    try {
      if (!this.isInitialized) await this.initialize();
      if (NativeKotlinHealthConnect && typeof NativeKotlinHealthConnect.requestPermissions === 'function') {
        const res = await NativeKotlinHealthConnect.requestPermissions(recordTypes);
        this.isAuthorized = Boolean(res?.granted);
        this.lastGrantedTypes = res?.grantedPermissions || [];
        return {
          granted: this.isAuthorized,
          grantedRecords: this.lastGrantedTypes,
          deniedPermissions: res?.deniedPermissions || [],
        };
      }
      if (!HealthConnect) return { granted: false, grantedRecords: [] };
      const permissions = recordTypes.map((recordType) => ({
        accessType: 'read',
        recordType,
      }));
      const granted = await HealthConnect.requestPermission(permissions);
      this.isAuthorized = Array.isArray(granted) && granted.length > 0;
      this.lastGrantedTypes = Array.isArray(granted) ? granted : [];
      return {
        granted: this.isAuthorized,
        grantedRecords: this.lastGrantedTypes,
      };
    } catch (e) {
      console.error('HealthConnect permissions error:', e);
      return { granted: false, grantedRecords: [], error: e.message };
    }
  }

  async getGrantedPermissions() {
    if (Platform.OS !== 'android') return [];
    try {
      if (NativeKotlinHealthConnect && typeof NativeKotlinHealthConnect.getGrantedPermissions === 'function') {
        const list = await NativeKotlinHealthConnect.getGrantedPermissions();
        return Array.isArray(list) ? list : [];
      }
      if (!HealthConnect || !HealthConnect.getGrantedPermissions) return [];
      const granted = await HealthConnect.getGrantedPermissions();
      return Array.isArray(granted) ? granted : [];
    } catch (_e) {
      return [];
    }
  }

  async detectRevokedPermissions(expectedTypes = ['Steps', 'HeartRate', 'SleepSession']) {
    if (Platform.OS !== 'android') return { granted: [], revoked: [], hasRevocations: false };
    if (NativeKotlinHealthConnect && typeof NativeKotlinHealthConnect.detectRevokedPermissions === 'function') {
      return NativeKotlinHealthConnect.detectRevokedPermissions(expectedTypes);
    }
    const granted = await this.getGrantedPermissions();
    const grantedStr = granted.map((g) => (typeof g === 'string' ? g : g.recordType || '')).join(',');
    const revoked = expectedTypes.filter((t) => !grantedStr.toLowerCase().includes(t.toLowerCase()));
    return { granted: expectedTypes.filter((t) => !revoked.includes(t)), revoked, hasRevocations: revoked.length > 0 };
  }

  async hasPermissions() {
    if (Platform.OS !== 'android') return false;
    try {
      const granted = await this.getGrantedPermissions();
      this.isAuthorized = granted.length > 0;
      return this.isAuthorized;
    } catch (_e) {
      return false;
    }
  }

  async readRecordsPaged(recordType, timeRangeFilter, maxPages = 10) {
    if (!this.isInitialized) return [];
    const results = [];
    let pageToken = undefined;
    let page = 0;

    if (NativeKotlinHealthConnect && typeof NativeKotlinHealthConnect.readRecordsPaged === 'function') {
      try {
        do {
          const res = await NativeKotlinHealthConnect.readRecordsPaged(
            recordType,
            timeRangeFilter.startTime,
            timeRangeFilter.endTime,
            250,
            pageToken || null
          );
          if (res?.permissionDenied) break;
          results.push(...(res?.records || []));
          pageToken = res?.nextPageToken || null;
          page += 1;
        } while (pageToken && page < maxPages);
        return results;
      } catch (e) {
        console.warn(`Native Kotlin read ${recordType} error:`, e.message);
        return [];
      }
    }

    if (!HealthConnect) return [];
    try {
      do {
        const res = await HealthConnect.readRecords(recordType, {
          timeRangeFilter,
          ...(pageToken ? { pageToken } : {}),
        });
        const rows = res?.records || (Array.isArray(res) ? res : []);
        results.push(...rows);
        pageToken = res?.pageToken || null;
        page += 1;
      } while (pageToken && page < maxPages);
    } catch (e) {
      console.warn(`HealthConnect read ${recordType} error:`, e.message);
    }
    return results;
  }

  _range(startTime, endTime) {
    return {
      operator: 'between',
      startTime: startTime || new Date(Date.now() - 86400000).toISOString(),
      endTime: endTime || new Date().toISOString(),
    };
  }

  async readHeartRate(timeRangeFilter) {
    return this.readRecordsPaged('HeartRate', timeRangeFilter || this._range());
  }

  async readRestingHeartRate(startTime, endTime) {
    return this.readRecordsPaged('RestingHeartRate', this._range(startTime, endTime));
  }

  async readHeartRateVariability(startTime, endTime) {
    return this.readRecordsPaged('HeartRateVariabilityRmssd', this._range(startTime, endTime));
  }

  async readBloodPressure(timeRangeFilter) {
    return this.readRecordsPaged('BloodPressure', timeRangeFilter || this._range());
  }

  async readSteps(startTime, endTime) {
    return this.readRecordsPaged('Steps', this._range(startTime, endTime));
  }

  async readDistance(startTime, endTime) {
    return this.readRecordsPaged('Distance', this._range(startTime, endTime));
  }

  async readActiveCalories(startTime, endTime) {
    return this.readRecordsPaged('ActiveCaloriesBurned', this._range(startTime, endTime));
  }

  async readTotalCalories(startTime, endTime) {
    return this.readRecordsPaged('TotalCaloriesBurned', this._range(startTime, endTime));
  }

  async readSleepSessions(startTime, endTime) {
    return this.readRecordsPaged('SleepSession', this._range(startTime, endTime));
  }

  async readExerciseSessions(startTime, endTime) {
    return this.readRecordsPaged('ExerciseSession', this._range(startTime, endTime));
  }

  async readOxygenSaturation(startTime, endTime) {
    return this.readRecordsPaged('OxygenSaturation', this._range(startTime, endTime));
  }

  async readWeight(startTime, endTime) {
    return this.readRecordsPaged('Weight', this._range(startTime, endTime));
  }

  async readHeight(startTime, endTime) {
    return this.readRecordsPaged('Height', this._range(startTime, endTime));
  }

  async readBodyFat(startTime, endTime) {
    return this.readRecordsPaged('BodyFat', this._range(startTime, endTime));
  }

  async readBodyTemperature(startTime, endTime) {
    return this.readRecordsPaged('BodyTemperature', this._range(startTime, endTime));
  }

  async readBloodGlucose(startTime, endTime) {
    return this.readRecordsPaged('BloodGlucose', this._range(startTime, endTime));
  }

  async readHydration(startTime, endTime) {
    return this.readRecordsPaged('Hydration', this._range(startTime, endTime));
  }

  async readRespiratoryRate(startTime, endTime) {
    return this.readRecordsPaged('RespiratoryRate', this._range(startTime, endTime));
  }

  async readChanges(changesToken) {
    if (!this.isInitialized) {
      return { changes: [], deletedRecordIds: [], nextChangesToken: null, changesTokenExpired: false };
    }
    try {
      if (NativeKotlinHealthConnect && typeof NativeKotlinHealthConnect.readChangesPaged === 'function') {
        let token = changesToken;
        if (!token) {
          token = await NativeKotlinHealthConnect.getChangesToken(null);
          return { changes: [], deletedRecordIds: [], nextChangesToken: token, changesTokenExpired: false };
        }
        const delta = await NativeKotlinHealthConnect.readChangesPaged(token);
        if (delta.changesTokenExpired) {
          const freshToken = await NativeKotlinHealthConnect.getChangesToken(null);
          return {
            changes: [],
            deletedRecordIds: [],
            nextChangesToken: freshToken,
            changesTokenExpired: true,
          };
        }
        return {
          changes: delta.upsertedRecords || [],
          deletedRecordIds: delta.deletedRecordIds || [],
          nextChangesToken: delta.nextChangesToken || null,
          changesTokenExpired: false,
        };
      }

      if (!HealthConnect) {
        return { changes: [], deletedRecordIds: [], nextChangesToken: null, changesTokenExpired: false };
      }
      let token = changesToken;
      if (!token && typeof HealthConnect.getChangesToken === 'function') {
        token = await HealthConnect.getChangesToken({
          recordTypes: ['Steps', 'HeartRate', 'BloodPressure', 'SleepSession', 'ExerciseSession', 'Weight'],
        });
        return { changes: [], deletedRecordIds: [], nextChangesToken: token, changesTokenExpired: false };
      }
      if (!token || typeof HealthConnect.getChanges !== 'function') {
        return { changes: [], deletedRecordIds: [], nextChangesToken: null, changesTokenExpired: false };
      }
      const res = await HealthConnect.getChanges(token);
      return {
        changes: res?.changes || [],
        deletedRecordIds: (res?.changes || [])
          .filter((c) => c.type === 'Deletion' || c.recordId)
          .map((c) => c.recordId)
          .filter(Boolean),
        nextChangesToken: res?.nextChangesToken || null,
        changesTokenExpired: Boolean(res?.changesTokenExpired),
      };
    } catch (e) {
      console.warn('HealthConnect readChanges error:', e.message);
      return { changes: [], deletedRecordIds: [], nextChangesToken: null, changesTokenExpired: true };
    }
  }
}

export default new HealthConnectAdapter();
