class HealthDataNormalizer {
  _timezone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch (_e) {
      return 'UTC';
    }
  }

  _iso(ts) {
    if (!ts) return new Date().toISOString();
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }

  _base(metricType, value, unit, source, timestamp, options = {}) {
    const iso = this._iso(timestamp);
    return {
      metric_type: metricType,
      value: Number(value),
      unit,
      source,
      source_app: options.sourceApp || null,
      device_id: options.deviceId || null,
      record_id: options.recordId || null,
      timestamp: iso,
      recorded_at: iso,
      start_time: options.startTime ? this._iso(options.startTime) : iso,
      end_time: options.endTime ? this._iso(options.endTime) : iso,
      timezone_name: this._timezone(),
      metadata: options.metadata || {},
    };
  }

  normalizeHealthKitSample(rawSample, metricType, _userId = 'default_user') {
    if (!rawSample) return null;
    if (rawSample.metric_type && rawSample.timestamp && rawSample.value !== undefined) {
      return rawSample;
    }
    const ts = rawSample.startDate || rawSample.endDate || rawSample.date;
    const sourceApp = rawSample.sourceName || rawSample.sourceId || 'apple_health';
    const recordId = rawSample.id || null;
    const opts = {
      sourceApp,
      deviceId: rawSample.device || 'apple_iphone_or_watch',
      recordId,
      startTime: rawSample.startDate || ts,
      endTime: rawSample.endDate || ts,
      metadata: {
        device: rawSample.device || null,
        healthkit_type: metricType,
      },
    };

    switch (metricType) {
      case 'steps':
        return this._base('steps', rawSample.value, 'count', 'healthkit', ts, opts);
      case 'distance':
        return this._base('distance', rawSample.value, 'm', 'healthkit', ts, opts);
      case 'active_calories':
      case 'basal_calories':
        return this._base(metricType, rawSample.value, 'kcal', 'healthkit', ts, opts);
      case 'heart_rate':
        return this._base('heart_rate', rawSample.value, 'bpm', 'healthkit', ts, opts);
      case 'resting_heart_rate':
        return this._base('resting_heart_rate', rawSample.value, 'bpm', 'healthkit', ts, opts);
      case 'hrv': {
        const raw = Number(rawSample.value);
        const ms = raw > 0 && raw < 5 ? raw * 1000 : raw;
        return this._base('hrv', Math.round(ms * 10) / 10, 'ms', 'healthkit', ts, opts);
      }
      case 'spo2': {
        const pct = Number(rawSample.value) <= 1 ? Number(rawSample.value) * 100 : Number(rawSample.value);
        return this._base('spo2', pct, '%', 'healthkit', ts, opts);
      }
      case 'blood_pressure_systolic':
        return this._base('blood_pressure_systolic', rawSample.bloodPressureSystolicValue ?? rawSample.value, 'mmHg', 'healthkit', ts, opts);
      case 'blood_pressure_diastolic':
        return this._base('blood_pressure_diastolic', rawSample.bloodPressureDiastolicValue ?? rawSample.value, 'mmHg', 'healthkit', ts, opts);
      case 'sleep_duration': {
        const st = new Date(rawSample.startDate || ts);
        const en = new Date(rawSample.endDate || ts);
        const mins = Math.max(0, Math.round((en.getTime() - st.getTime()) / 60000));
        return this._base('sleep_duration', mins, 'min', 'healthkit', ts, {
          ...opts,
          metadata: {
            ...opts.metadata,
            sleep_stage: rawSample.value || 'asleep',
          },
        });
      }
      case 'workout_duration': {
        const st = new Date(rawSample.startDate || ts);
        const en = new Date(rawSample.endDate || ts);
        const mins = rawSample.duration ? Math.round(rawSample.duration / 60) : Math.max(1, Math.round((en.getTime() - st.getTime()) / 60000));
        return this._base('workout_duration', mins, 'min', 'healthkit', ts, {
          ...opts,
          metadata: {
            ...opts.metadata,
            activity_type: rawSample.activityName || 'workout',
            calories_kcal: rawSample.calories || null,
            distance_m: rawSample.distance || null,
          },
        });
      }
      case 'weight':
        return this._base('weight', rawSample.value, 'kg', 'healthkit', ts, opts);
      case 'body_temperature':
        return this._base('body_temperature', rawSample.value, 'C', 'healthkit', ts, opts);
      case 'blood_glucose':
        return this._base('blood_glucose', rawSample.value, 'mg/dL', 'healthkit', ts, opts);
      case 'respiratory_rate':
        return this._base('respiratory_rate', rawSample.value, 'breaths/min', 'healthkit', ts, opts);
      default:
        return null;
    }
  }

  normalizeHealthConnectRecord(record, metricType, _userId = 'default_user') {
    if (!record) return null;
    if (record.metric_type && record.timestamp && record.value !== undefined) {
      return record;
    }
    const ts = record.time || record.startTime || record.endTime;
    const origin = record.metadata?.dataOrigin?.packageName || 'health_connect';
    const recordId = record.metadata?.id || null;
    const opts = {
      sourceApp: origin,
      deviceId: record.metadata?.device?.model || origin,
      recordId,
      startTime: record.startTime || ts,
      endTime: record.endTime || ts,
      metadata: {
        dataOrigin: origin,
        recordingMethod: record.metadata?.recordingMethod || null,
      },
    };

    switch (metricType) {
      case 'steps':
        return this._base('steps', record.count ?? 0, 'count', 'health_connect', ts, opts);
      case 'distance':
        return this._base('distance', record.distance?.inMeters ?? 0, 'm', 'health_connect', ts, opts);
      case 'active_calories':
      case 'total_calories':
        return this._base(metricType, record.energy?.inKilocalories ?? 0, 'kcal', 'health_connect', ts, opts);
      case 'heart_rate': {
        const samples = record.samples || [];
        if (!samples.length) return null;
        return samples.map((s) =>
          this._base('heart_rate', s.beatsPerMinute, 'bpm', 'health_connect', s.time || ts, opts)
        );
      }
      case 'resting_heart_rate':
        return this._base('resting_heart_rate', record.beatsPerMinute ?? 0, 'bpm', 'health_connect', ts, opts);
      case 'hrv':
        return this._base('hrv', record.heartRateVariabilityMillis ?? 0, 'ms', 'health_connect', ts, opts);
      case 'spo2':
        return this._base('spo2', record.percentage ?? 0, '%', 'health_connect', ts, opts);
      case 'blood_pressure': {
        const results = [];
        if (record.systolic?.inMillimetersOfMercury) {
          results.push(this._base('blood_pressure_systolic', record.systolic.inMillimetersOfMercury, 'mmHg', 'health_connect', ts, opts));
        }
        if (record.diastolic?.inMillimetersOfMercury) {
          results.push(this._base('blood_pressure_diastolic', record.diastolic.inMillimetersOfMercury, 'mmHg', 'health_connect', ts, opts));
        }
        return results;
      }
      case 'sleep_duration': {
        const st = new Date(record.startTime || ts);
        const en = new Date(record.endTime || ts);
        const mins = Math.max(0, Math.round((en.getTime() - st.getTime()) / 60000));
        return this._base('sleep_duration', mins, 'min', 'health_connect', ts, {
          ...opts,
          metadata: {
            ...opts.metadata,
            title: record.title || null,
            stages: Array.isArray(record.stages) ? record.stages : [],
          },
        });
      }
      case 'workout_duration': {
        const st = new Date(record.startTime || ts);
        const en = new Date(record.endTime || ts);
        const mins = Math.max(1, Math.round((en.getTime() - st.getTime()) / 60000));
        return this._base('workout_duration', mins, 'min', 'health_connect', ts, {
          ...opts,
          metadata: {
            ...opts.metadata,
            activity_type: String(record.exerciseType || 'workout'),
            title: record.title || null,
          },
        });
      }
      case 'weight':
        return this._base('weight', record.weight?.inKilograms ?? 0, 'kg', 'health_connect', ts, opts);
      case 'height':
        return this._base('height', (record.height?.inMeters ?? 0) * 100, 'cm', 'health_connect', ts, opts);
      case 'body_fat':
        return this._base('body_fat', record.percentage ?? 0, '%', 'health_connect', ts, opts);
      case 'body_temperature':
        return this._base('body_temperature', record.temperature?.inCelsius ?? 0, 'C', 'health_connect', ts, opts);
      case 'blood_glucose':
        return this._base('blood_glucose', record.level?.inMillimolesPerLiter ? record.level.inMillimolesPerLiter * 18.0182 : 0, 'mg/dL', 'health_connect', ts, opts);
      case 'hydration':
        return this._base('hydration', (record.volume?.inLiters ?? 0) * 1000, 'mL', 'health_connect', ts, opts);
      case 'respiratory_rate':
        return this._base('respiratory_rate', record.rate ?? 0, 'breaths/min', 'health_connect', ts, opts);
      default:
        return null;
    }
  }

  normalizeDirectBP(systolic, diastolic, deviceId = 'ble-cuff', _userId = 'default_user') {
    const ts = new Date().toISOString();
    return [
      this._base('blood_pressure_systolic', systolic, 'mmHg', 'ble_device', ts, { deviceId }),
      this._base('blood_pressure_diastolic', diastolic, 'mmHg', 'ble_device', ts, { deviceId }),
    ];
  }
}

export default new HealthDataNormalizer();
