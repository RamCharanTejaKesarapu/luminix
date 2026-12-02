/**
 * Luminix Mobile Health Bridge — Unified Health Data Reader
 * Abstracted unified reader coordinating platform adapters (iOS / Android),
 * normalization, and validation.
 */

import { Platform } from 'react-native';
import HealthKitAdapter from '../HealthKitAdapter/HealthKitAdapter';
import HealthConnectAdapter from '../HealthConnectAdapter/HealthConnectAdapter';
import HealthDataNormalizer from '../HealthDataNormalizer/HealthDataNormalizer';
import HealthDataValidator from '../HealthDataValidator/HealthDataValidator';

class HealthDataReader {
  constructor() {
    this.platform = Platform.OS;
  }

  getAdapter() {
    if (this.platform === 'ios') return HealthKitAdapter;
    if (this.platform === 'android') return HealthConnectAdapter;
    return null;
  }

  /**
   * Reads incremental vitals, sleep, and HRV since last sync watermark.
   */
  async readAllCurrentVitals(userId = 'default', sinceTimestamp = null) {
    const records = [];
    const sinceDate = sinceTimestamp ? new Date(sinceTimestamp) : new Date(Date.now() - 15 * 60000);

    try {
      if (this.platform === 'ios') {
        // Read iOS HealthKit
        const hrSamples = await HealthKitAdapter.getHeartRateSamples(sinceDate, 20);
        if (hrSamples && hrSamples.length > 0) {
          const normHR = HealthDataNormalizer.normalizeHealthKitSample(hrSamples[0], 'heart_rate', userId);
          if (normHR) records.push(normHR);
        }

        const rhrSamples = await HealthKitAdapter.getRestingHeartRateSamples(sinceDate, 7);
        if (rhrSamples && rhrSamples.length > 0) {
          const normRHR = HealthDataNormalizer.normalizeHealthKitSample(rhrSamples[0], 'resting_heart_rate', userId);
          if (normRHR) records.push(normRHR);
        }

        const hrvSamples = await HealthKitAdapter.getHrvSamples(sinceDate, 10);
        if (hrvSamples && hrvSamples.length > 0) {
          const normHRV = HealthDataNormalizer.normalizeHealthKitSample(hrvSamples[0], 'hrv', userId);
          if (normHRV) records.push(normHRV);
        }

        const sleepSamples = await HealthKitAdapter.getSleepSamples(sinceDate, 10);
        for (const sl of sleepSamples || []) {
          const normSleep = HealthDataNormalizer.normalizeHealthKitSample(sl, 'sleep_duration', userId);
          if (normSleep) records.push(normSleep);
        }

        const steps = await HealthKitAdapter.getStepCount();
        const normSteps = HealthDataNormalizer.normalizeHealthKitSample({ value: steps }, 'steps', userId);
        if (normSteps) records.push(normSteps);

        const spo2Samples = await HealthKitAdapter.getOxygenSaturationSamples();
        if (spo2Samples && spo2Samples.length > 0) {
          const normSpo2 = HealthDataNormalizer.normalizeHealthKitSample(spo2Samples[0], 'spo2', userId);
          if (normSpo2) records.push(normSpo2);
        }

        const tempSamples = await HealthKitAdapter.getBodyTemperatureSamples();
        if (tempSamples && tempSamples.length > 0) {
          const normTemp = HealthDataNormalizer.normalizeHealthKitSample(tempSamples[0], 'body_temperature', userId);
          if (normTemp) records.push(normTemp);
        }

        const bpSample = await HealthKitAdapter.getLatestBloodPressure();
        if (bpSample) {
          const normBP = HealthDataNormalizer.normalizeHealthKitSample(bpSample, 'blood_pressure', userId);
          if (normBP) records.push(normBP);
        }
      } else if (this.platform === 'android') {
        // Read Android Health Connect
        const hrRecords = await HealthConnectAdapter.readHeartRate();
        if (hrRecords && hrRecords.length > 0) {
          const normHR = HealthDataNormalizer.normalizeHealthConnectRecord(hrRecords[hrRecords.length - 1], 'heart_rate', userId);
          if (normHR) records.push(normHR);
        }

        const hrvRecords = await HealthConnectAdapter.readHeartRateVariability(sinceDate.toISOString());
        if (hrvRecords && hrvRecords.length > 0) {
          const normHRV = HealthDataNormalizer.normalizeHealthConnectRecord(hrvRecords[hrvRecords.length - 1], 'hrv', userId);
          if (normHRV) records.push(normHRV);
        }

        const sleepRecords = await HealthConnectAdapter.readSleepSessions(sinceDate.toISOString());
        for (const sl of sleepRecords || []) {
          const normSleep = HealthDataNormalizer.normalizeHealthConnectRecord(sl, 'sleep_duration', userId);
          if (normSleep) records.push(normSleep);
        }

        const stepsRecords = await HealthConnectAdapter.readSteps();
        if (stepsRecords && stepsRecords.length > 0) {
          const totalSteps = stepsRecords.reduce((acc, curr) => acc + (curr.count || 0), 0);
          const normSteps = HealthDataNormalizer.normalizeHealthConnectRecord({ count: totalSteps }, 'steps', userId);
          if (normSteps) records.push(normSteps);
        }

        const bpRecords = await HealthConnectAdapter.readBloodPressure();
        if (bpRecords && bpRecords.length > 0) {
          const normBP = HealthDataNormalizer.normalizeHealthConnectRecord(bpRecords[bpRecords.length - 1], 'blood_pressure', userId);
          if (normBP) records.push(normBP);
        }
      }
    } catch (err) {
      console.warn('[HealthDataReader] readAllCurrentVitals error:', err);
    }

    return HealthDataValidator.filterValidRecords(records);
  }
}

export default new HealthDataReader();
