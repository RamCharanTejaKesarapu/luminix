import { Platform } from 'react-native';
import HealthConnectAdapter from '../HealthConnectAdapter/HealthConnectAdapter';
import HealthDataNormalizer from '../HealthDataNormalizer/HealthDataNormalizer';
import HealthKitAdapter from '../HealthKitAdapter/HealthKitAdapter';
import PermissionManager from '../HealthPermissions/PermissionManager';

class HealthDataReader {
  constructor() {
    this.platform = Platform.OS;
  }

  getAdapter() {
    if (this.platform === 'ios') return HealthKitAdapter;
    if (this.platform === 'android') return HealthConnectAdapter;
    return null;
  }

  async readAllCurrentVitals(userId = 'default_user', sinceTimestamp = null) {
    const adapter = this.getAdapter();
    if (!adapter) return [];

    const startTime = sinceTimestamp || new Date(Date.now() - 86400000).toISOString();
    const endTime = new Date().toISOString();
    const categories = PermissionManager.categoryState || {};
    const normalized = [];

    const pushNormalized = (item) => {
      if (!item) return;
      if (Array.isArray(item)) {
        item.forEach((sub) => {
          if (sub) normalized.push(sub);
        });
      } else {
        normalized.push(item);
      }
    };

    try {
      if (this.platform === 'ios') {
        if (!adapter.isInitialized) return [];
        const queries = [];
        if (categories.activity !== false) {
          queries.push(
            adapter.getStepCount(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'steps', userId)))
            ),
            adapter.getDistanceSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'distance', userId)))
            ),
            adapter.getActiveCaloriesSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'active_calories', userId)))
            ),
            adapter.getWorkouts(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'workout_duration', userId)))
            )
          );
        }
        if (categories.heart !== false) {
          queries.push(
            adapter.getHeartRateSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'heart_rate', userId)))
            ),
            adapter.getRestingHeartRateSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'resting_heart_rate', userId)))
            ),
            adapter.getHrvSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'hrv', userId)))
            ),
            adapter.getOxygenSaturationSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'spo2', userId)))
            ),
            adapter.getLatestBloodPressure(startTime).then((rows) =>
              rows.forEach((r) => {
                pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'blood_pressure_systolic', userId));
                pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'blood_pressure_diastolic', userId));
              })
            )
          );
        }
        if (categories.sleep !== false) {
          queries.push(
            adapter.getSleepSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'sleep_duration', userId)))
            )
          );
        }
        if (categories.body !== false) {
          queries.push(
            adapter.getWeightSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'weight', userId)))
            ),
            adapter.getBodyTemperatureSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'body_temperature', userId)))
            ),
            adapter.getRespiratoryRateSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'respiratory_rate', userId)))
            )
          );
        }
        if (categories.other) {
          queries.push(
            adapter.getBloodGlucoseSamples(startTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthKitSample(r, 'blood_glucose', userId)))
            )
          );
        }
        await Promise.all(queries);
      } else if (this.platform === 'android') {
        if (!adapter.isInitialized) return [];
        const timeRange = { operator: 'between', startTime, endTime };
        const queries = [];
        if (categories.activity !== false) {
          queries.push(
            adapter.readSteps(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'steps', userId)))
            ),
            adapter.readDistance(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'distance', userId)))
            ),
            adapter.readActiveCalories(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'active_calories', userId)))
            ),
            adapter.readExerciseSessions(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'workout_duration', userId)))
            )
          );
        }
        if (categories.heart !== false) {
          queries.push(
            adapter.readHeartRate(timeRange).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'heart_rate', userId)))
            ),
            adapter.readRestingHeartRate(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'resting_heart_rate', userId)))
            ),
            adapter.readHeartRateVariability(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'hrv', userId)))
            ),
            adapter.readOxygenSaturation(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'spo2', userId)))
            ),
            adapter.readBloodPressure(timeRange).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'blood_pressure', userId)))
            )
          );
        }
        if (categories.sleep !== false) {
          queries.push(
            adapter.readSleepSessions(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'sleep_duration', userId)))
            )
          );
        }
        if (categories.body !== false) {
          queries.push(
            adapter.readWeight(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'weight', userId)))
            ),
            adapter.readBodyFat(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'body_fat', userId)))
            ),
            adapter.readBodyTemperature(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'body_temperature', userId)))
            ),
            adapter.readRespiratoryRate(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'respiratory_rate', userId)))
            )
          );
        }
        if (categories.other) {
          queries.push(
            adapter.readBloodGlucose(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'blood_glucose', userId)))
            ),
            adapter.readHydration(startTime, endTime).then((rows) =>
              rows.forEach((r) => pushNormalized(HealthDataNormalizer.normalizeHealthConnectRecord(r, 'hydration', userId)))
            )
          );
        }
        await Promise.all(queries);
      }
    } catch (e) {
      console.error('HealthDataReader error:', e);
    }

    return normalized;
  }
}

export default new HealthDataReader();
