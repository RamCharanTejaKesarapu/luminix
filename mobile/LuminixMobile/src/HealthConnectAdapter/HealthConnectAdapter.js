import { Linking, Platform } from 'react-native';

let HealthConnect = null;
if (Platform.OS === 'android') {
  try {
    HealthConnect = require('react-native-health-connect');
  } catch (_e) {
    HealthConnect = null;
  }
}

export const ALL_HEALTH_CONNECT_RECORD_TYPES = [
  'Steps',
  'Distance',
  'ActiveCaloriesBurned',
  'TotalCaloriesBurned',
  'BasalMetabolicRate',
  'HeartRate',
  'RestingHeartRate',
  'HeartRateVariabilityRmssd',
  'SleepSession',
  'ExerciseSession',
  'OxygenSaturation',
  'BloodPressure',
  'Weight',
  'Height',
  'BodyFat',
  'BodyTemperature',
  'BloodGlucose',
  'Hydration',
  'RespiratoryRate',
];

class HealthConnectAdapter {
  constructor() {
    this.isInitialized = false;
    this.isAuthorized = false;
    this.sdkStatus = null;
  }

  async checkSdkAvailability() {
    if (Platform.OS !== 'android') {
      return { available: false, status: 'NON_ANDROID', actionRequired: null };
    }
    if (!HealthConnect) {
      return {
        available: false,
        status: 'MODULE_NOT_LINKED',
        actionRequired: 'Install react-native-health-connect native module in Android build.',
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
    const uri = 'market://details?id=com.google.android.apps.healthdata';
    try {
      await Linking.openURL(uri);
      return true;
    } catch (_e) {
      return false;
    }
  }

  async openHealthConnectSettings() {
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
    if (Platform.OS !== 'android' || !HealthConnect) return false;
    try {
      const ok = await HealthConnect.initialize();
      this.isInitialized = Boolean(ok);
      return this.isInitialized;
    } catch (e) {
      console.error('HealthConnect init failed:', e);
      return false;
    }
  }

  async requestPermissions(recordTypes = ALL_HEALTH_CONNECT_RECORD_TYPES) {
    if (Platform.OS !== 'android' || !HealthConnect) return false;
    try {
      if (!this.isInitialized) await this.initialize();
      const permissions = recordTypes.map((recordType) => ({
        accessType: 'read',
        recordType,
      }));
      const granted = await HealthConnect.requestPermission(permissions);
      this.isAuthorized = Array.isArray(granted) && granted.length > 0;
      return {
        granted: this.isAuthorized,
        grantedRecords: Array.isArray(granted) ? granted : [],
      };
    } catch (e) {
      console.error('HealthConnect permissions error:', e);
      return { granted: false, grantedRecords: [], error: e.message };
    }
  }

  async getGrantedPermissions() {
    if (Platform.OS !== 'android' || !HealthConnect || !HealthConnect.getGrantedPermissions) {
      return [];
    }
    try {
      const granted = await HealthConnect.getGrantedPermissions();
      return Array.isArray(granted) ? granted : [];
    } catch (_e) {
      return [];
    }
  }

  async hasPermissions() {
    if (Platform.OS !== 'android' || !HealthConnect) return false;
    try {
      const granted = await this.getGrantedPermissions();
      this.isAuthorized = granted.length > 0;
      return this.isAuthorized;
    } catch (_e) {
      return false;
    }
  }

  async readRecordsPaged(recordType, timeRangeFilter, maxPages = 10) {
    if (!this.isInitialized || !HealthConnect) return [];
    const results = [];
    let pageToken = undefined;
    let page = 0;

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
    if (!this.isInitialized || !HealthConnect) {
      return { changes: [], nextChangesToken: null, changesTokenExpired: false };
    }
    try {
      let token = changesToken;
      if (!token && typeof HealthConnect.getChangesToken === 'function') {
        token = await HealthConnect.getChangesToken({
          recordTypes: ['Steps', 'HeartRate', 'BloodPressure', 'SleepSession', 'ExerciseSession', 'Weight'],
        });
        return { changes: [], nextChangesToken: token, changesTokenExpired: false };
      }
      if (!token || typeof HealthConnect.getChanges !== 'function') {
        return { changes: [], nextChangesToken: null, changesTokenExpired: false };
      }
      const res = await HealthConnect.getChanges(token);
      return {
        changes: res?.changes || [],
        nextChangesToken: res?.nextChangesToken || null,
        changesTokenExpired: Boolean(res?.changesTokenExpired),
      };
    } catch (e) {
      console.warn('HealthConnect readChanges error:', e.message);
      return { changes: [], nextChangesToken: null, changesTokenExpired: true };
    }
  }
}

export default new HealthConnectAdapter();
