import { Linking, NativeEventEmitter, NativeModules, Platform } from 'react-native';

let AppleHealthKit = null;
try {
  AppleHealthKit = require('react-native-health').default || require('react-native-health');
} catch (_e) {
  AppleHealthKit = null;
}

export const ANCHORED_IOS_METRICS = [
  'steps',
  'distance',
  'active_calories',
  'basal_metabolic_rate',
  'floors_climbed',
  'heart_rate',
  'resting_heart_rate',
  'walking_heart_rate_avg',
  'hrv',
  'spo2',
  'respiratory_rate',
  'sleep_duration',
  'weight',
  'body_temperature',
  'blood_glucose',
];

class HealthKitAdapter {
  constructor() {
    this.isInitialized = false;
    this.isAuthorized = false;
    // Apple HealthKit deliberately conceals whether read permission was denied to protect privacy.
    this.readAuthorizationOpaque = true;
    this.observerSubscription = null;
  }

  _native() {
    return Platform.OS === 'ios' ? NativeModules.LuminixHealthKitModule : null;
  }

  _observer() {
    return Platform.OS === 'ios' ? NativeModules.LuminixHealthKitObserver : null;
  }

  getPermissions() {
    if (!AppleHealthKit || !AppleHealthKit.Constants) return {};
    const P = AppleHealthKit.Constants.Permissions;
    const read = [
      P.StepCount,
      P.DistanceWalkingRunning,
      P.ActiveEnergyBurned,
      P.BasalEnergyBurned,
      P.FlightsClimbed,
      P.HeartRate,
      P.RestingHeartRate,
      P.WalkingHeartRateAverage,
      P.HeartRateVariability,
      P.OxygenSaturation,
      P.BloodPressureSystolic,
      P.BloodPressureDiastolic,
      P.SleepAnalysis,
      P.Workout,
      P.Weight,
      P.Height,
      P.BodyFatPercentage,
      P.BodyTemperature,
      P.BloodGlucose,
      P.Water,
      P.RespiratoryRate,
    ].filter(Boolean);
    return { permissions: { read, write: [] } };
  }

  async checkNativeAvailability() {
    if (Platform.OS !== 'ios') {
      return { available: false, platform: Platform.OS, readAuthorizationOpaque: true };
    }
    const native = this._native();
    if (native && typeof native.isHealthDataAvailable === 'function') {
      try {
        return await native.isHealthDataAvailable();
      } catch (_e) {
        return { available: false, platform: 'ios', readAuthorizationOpaque: true };
      }
    }
    return {
      available: Boolean(AppleHealthKit),
      platform: 'ios',
      readAuthorizationOpaque: true,
    };
  }

  isAvailable() {
    return Platform.OS === 'ios' && Boolean(this._native() || AppleHealthKit);
  }

  openAppleHealthApp() {
    if (Platform.OS !== 'ios') return Promise.resolve(false);
    return Linking.openURL('x-apple-health://').catch(() => false);
  }

  async getAuthorizationRequestStatus(categories = ['activity', 'heart', 'sleep', 'body', 'other']) {
    if (Platform.OS !== 'ios') return { requestStatus: 'unavailable', readAuthorizationOpaque: true };
    const native = this._native();
    if (native && typeof native.getAuthorizationRequestStatus === 'function') {
      return native.getAuthorizationRequestStatus(categories);
    }
    return {
      requestStatus: this.isAuthorized ? 'unnecessary' : 'shouldRequest',
      readAuthorizationOpaque: true,
    };
  }

  async requestPermissions(categories = ['activity', 'heart', 'sleep', 'body', 'other']) {
    if (Platform.OS !== 'ios') {
      return { initialized: false, readAuthorizationOpaque: true };
    }
    const native = this._native();
    if (native && typeof native.requestReadAuthorization === 'function') {
      try {
        const res = await native.requestReadAuthorization(categories);
        this.isInitialized = Boolean(res?.initialized);
        this.isAuthorized = this.isInitialized;
        if (this.isInitialized) {
          await this.registerBackgroundObservers().catch(() => null);
        }
        return res;
      } catch (err) {
        return { initialized: false, readAuthorizationOpaque: true, error: err.message };
      }
    }
    if (!AppleHealthKit) {
      return { initialized: false, readAuthorizationOpaque: true };
    }
    return new Promise((resolve) => {
      AppleHealthKit.initHealthKit(this.getPermissions(), async (err) => {
        if (err) {
          resolve({ initialized: false, readAuthorizationOpaque: true, error: String(err) });
          return;
        }
        this.isInitialized = true;
        this.isAuthorized = true;
        await this.registerBackgroundObservers().catch(() => null);
        resolve({ initialized: true, readAuthorizationOpaque: true });
      });
    });
  }

  async registerBackgroundObservers(onSampleUpdated = null) {
    const observer = this._observer();
    if (Platform.OS !== 'ios' || !observer || !observer.registerBackgroundObservers) {
      return { supported: false };
    }
    if (onSampleUpdated) {
      const emitter = new NativeEventEmitter(observer);
      if (this.observerSubscription) this.observerSubscription.remove();
      this.observerSubscription = emitter.addListener('LuminixHealthKitSampleUpdated', onSampleUpdated);
    }
    return observer.registerBackgroundObservers();
  }

  async hasPermissions() {
    if (Platform.OS !== 'ios') return false;
    return this.isAuthorized;
  }

  async fetchAnchoredDeltaAll(previousAnchors = {}, limitPerMetric = 200) {
    const native = this._native();
    if (Platform.OS !== 'ios' || !native || typeof native.fetchAnchoredChanges !== 'function') {
      return { upsertedRecords: [], deletedRecordIds: [], nextAnchors: previousAnchors };
    }
    const nextAnchors = { ...previousAnchors };
    const upsertedRecords = [];
    const deletedRecordIds = [];

    for (const metric of ANCHORED_IOS_METRICS) {
      try {
        const res = await native.fetchAnchoredChanges(
          metric,
          previousAnchors[metric] || null,
          limitPerMetric
        );
        if (Array.isArray(res?.upsertedRecords)) upsertedRecords.push(...res.upsertedRecords);
        if (Array.isArray(res?.deletedRecordIds)) deletedRecordIds.push(...res.deletedRecordIds);
        if (res?.nextAnchorBase64) nextAnchors[metric] = res.nextAnchorBase64;
      } catch (_e) {
        // Unsupported metric or individual read type; continue safely
      }
    }
    return { upsertedRecords, deletedRecordIds, nextAnchors };
  }

  async _nativeOrJsQuantity(metricKey, jsFnName, startDate, limit = 100) {
    const native = this._native();
    if (native && typeof native.fetchQuantitySamples === 'function') {
      try {
        return await native.fetchQuantitySamples(
          metricKey,
          startDate || new Date(Date.now() - 86400000).toISOString(),
          new Date().toISOString(),
          limit
        );
      } catch (_e) {
        return [];
      }
    }
    return this._promisifyQuery(jsFnName, this._defaultOptions(startDate, limit));
  }

  _promisifyQuery(fnName, options) {
    if (!this.isInitialized || !AppleHealthKit || typeof AppleHealthKit[fnName] !== 'function') {
      return Promise.resolve([]);
    }
    return new Promise((resolve) => {
      AppleHealthKit[fnName](options, (err, results) => {
        if (err) {
          resolve([]);
          return;
        }
        resolve(Array.isArray(results) ? results : results ? [results] : []);
      });
    });
  }

  _defaultOptions(startDate, limit = 100) {
    return {
      startDate: startDate || new Date(Date.now() - 86400000).toISOString(),
      endDate: new Date().toISOString(),
      limit,
      ascending: false,
    };
  }

  async getStepCount(startDate) {
    return this._nativeOrJsQuantity('steps', 'getDailyStepCountSamples', startDate, 90);
  }

  async getDistanceSamples(startDate, limit = 90) {
    return this._nativeOrJsQuantity('distance', 'getDailyDistanceWalkingRunningSamples', startDate, limit);
  }

  async getActiveCaloriesSamples(startDate, limit = 90) {
    return this._nativeOrJsQuantity('active_calories', 'getActiveEnergyBurned', startDate, limit);
  }

  async getHeartRateSamples(startDate, limit = 100) {
    return this._nativeOrJsQuantity('heart_rate', 'getHeartRateSamples', startDate, limit);
  }

  async getRestingHeartRateSamples(startDate, limit = 30) {
    return this._nativeOrJsQuantity('resting_heart_rate', 'getRestingHeartRateSamples', startDate, limit);
  }

  async getHrvSamples(startDate, limit = 60) {
    return this._nativeOrJsQuantity('hrv', 'getHeartRateVariabilitySamples', startDate, limit);
  }

  async getLatestBloodPressure(startDate, limit = 30) {
    return this._promisifyQuery('getBloodPressureSamples', this._defaultOptions(startDate, limit));
  }

  async getOxygenSaturationSamples(startDate, limit = 50) {
    return this._nativeOrJsQuantity('spo2', 'getOxygenSaturationSamples', startDate, limit);
  }

  async getSleepSamples(startDate, limit = 60) {
    const native = this._native();
    if (native && typeof native.fetchSleepSamples === 'function') {
      return native.fetchSleepSamples(
        startDate || new Date(Date.now() - 86400000 * 7).toISOString(),
        new Date().toISOString(),
        limit
      ).catch(() => []);
    }
    return this._promisifyQuery('getSleepSamples', this._defaultOptions(startDate, limit));
  }

  async getWorkouts(startDate, limit = 30) {
    const native = this._native();
    if (native && typeof native.fetchWorkouts === 'function') {
      return native.fetchWorkouts(
        startDate || new Date(Date.now() - 86400000 * 30).toISOString(),
        new Date().toISOString(),
        limit
      ).catch(() => []);
    }
    return this._promisifyQuery('getSamples', {
      ...this._defaultOptions(startDate, limit),
      type: 'Workout',
    });
  }

  async getWeightSamples(startDate, limit = 30) {
    return this._nativeOrJsQuantity('weight', 'getWeightSamples', startDate, limit);
  }

  async getBodyTemperatureSamples(startDate, limit = 30) {
    return this._nativeOrJsQuantity('body_temperature', 'getBodyTemperatureSamples', startDate, limit);
  }

  async getBloodGlucoseSamples(startDate, limit = 50) {
    return this._nativeOrJsQuantity('blood_glucose', 'getBloodGlucoseSamples', startDate, limit);
  }

  async getRespiratoryRateSamples(startDate, limit = 30) {
    return this._nativeOrJsQuantity('respiratory_rate', 'getRespiratoryRateSamples', startDate, limit);
  }
}

export default new HealthKitAdapter();
