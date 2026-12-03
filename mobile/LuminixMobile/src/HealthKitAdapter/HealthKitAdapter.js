import { Linking, NativeEventEmitter, NativeModules, Platform } from 'react-native';

let AppleHealthKit = null;
if (Platform.OS === 'ios') {
  try {
    AppleHealthKit = require('react-native-health').default || require('react-native-health');
  } catch (_e) {
    AppleHealthKit = null;
  }
}

const NativeObserver = Platform.OS === 'ios' ? NativeModules.LuminixHealthKitObserver : null;

class HealthKitAdapter {
  constructor() {
    this.isInitialized = false;
    this.isAuthorized = false;
    // Apple HealthKit deliberately hides read permission denial from apps to protect user privacy.
    this.readAuthorizationOpaque = true;
    this.observerSubscription = null;
  }

  getPermissions() {
    if (!AppleHealthKit || !AppleHealthKit.Constants) return {};
    const P = AppleHealthKit.Constants.Permissions;
    const read = [
      P.StepCount,
      P.DistanceWalkingRunning,
      P.ActiveEnergyBurned,
      P.BasalEnergyBurned,
      P.HeartRate,
      P.RestingHeartRate,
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
    return {
      permissions: {
        read,
        write: [],
      },
    };
  }

  isAvailable() {
    return Platform.OS === 'ios' && Boolean(AppleHealthKit);
  }

  openAppleHealthApp() {
    if (Platform.OS !== 'ios') return Promise.resolve(false);
    return Linking.openURL('x-apple-health://').catch(() => false);
  }

  async requestPermissions() {
    if (Platform.OS !== 'ios' || !AppleHealthKit) {
      return { initialized: false, readAuthorizationOpaque: true };
    }
    return new Promise((resolve) => {
      AppleHealthKit.initHealthKit(this.getPermissions(), async (err) => {
        if (err) {
          console.error('Apple HealthKit init error:', err);
          resolve({ initialized: false, readAuthorizationOpaque: true, error: String(err) });
          return;
        }
        this.isInitialized = true;
        // Authorization prompt succeeded; note that individual read toggles cannot be inspected on iOS.
        this.isAuthorized = true;
        await this.registerBackgroundObservers().catch(() => null);
        resolve({ initialized: true, readAuthorizationOpaque: true });
      });
    });
  }

  async registerBackgroundObservers(onSampleUpdated = null) {
    if (Platform.OS !== 'ios' || !NativeObserver || !NativeObserver.registerBackgroundObservers) {
      return { supported: false };
    }
    if (onSampleUpdated) {
      const emitter = new NativeEventEmitter(NativeObserver);
      if (this.observerSubscription) this.observerSubscription.remove();
      this.observerSubscription = emitter.addListener('LuminixHealthKitSampleUpdated', onSampleUpdated);
    }
    return NativeObserver.registerBackgroundObservers();
  }

  async hasPermissions() {
    if (Platform.OS !== 'ios' || !AppleHealthKit) return false;
    return this.isAuthorized;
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
    return this._promisifyQuery('getDailyStepCountSamples', this._defaultOptions(startDate, 90));
  }

  async getDistanceSamples(startDate, limit = 90) {
    return this._promisifyQuery('getDailyDistanceWalkingRunningSamples', this._defaultOptions(startDate, limit));
  }

  async getActiveCaloriesSamples(startDate, limit = 90) {
    return this._promisifyQuery('getActiveEnergyBurned', this._defaultOptions(startDate, limit));
  }

  async getHeartRateSamples(startDate, limit = 100) {
    return this._promisifyQuery('getHeartRateSamples', this._defaultOptions(startDate, limit));
  }

  async getRestingHeartRateSamples(startDate, limit = 30) {
    return this._promisifyQuery('getRestingHeartRateSamples', this._defaultOptions(startDate, limit));
  }

  async getHrvSamples(startDate, limit = 60) {
    return this._promisifyQuery('getHeartRateVariabilitySamples', this._defaultOptions(startDate, limit));
  }

  async getLatestBloodPressure(startDate, limit = 30) {
    return this._promisifyQuery('getBloodPressureSamples', this._defaultOptions(startDate, limit));
  }

  async getOxygenSaturationSamples(startDate, limit = 50) {
    return this._promisifyQuery('getOxygenSaturationSamples', this._defaultOptions(startDate, limit));
  }

  async getSleepSamples(startDate, limit = 60) {
    return this._promisifyQuery('getSleepSamples', this._defaultOptions(startDate, limit));
  }

  async getWorkouts(startDate, limit = 30) {
    return this._promisifyQuery('getSamples', {
      ...this._defaultOptions(startDate, limit),
      type: 'Workout',
    });
  }

  async getWeightSamples(startDate, limit = 30) {
    return this._promisifyQuery('getWeightSamples', this._defaultOptions(startDate, limit));
  }

  async getBodyTemperatureSamples(startDate, limit = 30) {
    return this._promisifyQuery('getBodyTemperatureSamples', this._defaultOptions(startDate, limit));
  }

  async getBloodGlucoseSamples(startDate, limit = 50) {
    return this._promisifyQuery('getBloodGlucoseSamples', this._defaultOptions(startDate, limit));
  }

  async getRespiratoryRateSamples(startDate, limit = 30) {
    return this._promisifyQuery('getRespiratoryRateSamples', this._defaultOptions(startDate, limit));
  }
}

export default new HealthKitAdapter();
