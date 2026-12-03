const BOUNDS = {
  steps: { min: 0, max: 200000 },
  distance: { min: 0, max: 300000 },
  active_calories: { min: 0, max: 15000 },
  total_calories: { min: 0, max: 20000 },
  basal_calories: { min: 300, max: 6000 },
  heart_rate: { min: 25, max: 245 },
  resting_heart_rate: { min: 25, max: 160 },
  hrv: { min: 1, max: 350 },
  spo2: { min: 50, max: 100 },
  blood_pressure_systolic: { min: 50, max: 260 },
  blood_pressure_diastolic: { min: 30, max: 180 },
  sleep_duration: { min: 1, max: 1440 },
  workout_duration: { min: 1, max: 1440 },
  weight: { min: 20, max: 400 },
  height: { min: 60, max: 260 },
  body_fat: { min: 2, max: 70 },
  body_temperature: { min: 30, max: 44 },
  blood_glucose: { min: 20, max: 700 },
  hydration: { min: 1, max: 20000 },
  respiratory_rate: { min: 4, max: 70 },
};

class HealthDataValidator {
  validateRecord(record) {
    if (!record || typeof record !== 'object') {
      return { valid: false, reason: 'Invalid record shape' };
    }
    const metric = record.metric_type;
    const val = Number(record.value);
    if (!metric || Number.isNaN(val) || !Number.isFinite(val)) {
      return { valid: false, reason: `Non-numeric value for ${metric}` };
    }

    const range = BOUNDS[metric];
    if (!range) {
      return { valid: false, reason: `Unsupported metric: ${metric}` };
    }
    if (val < range.min || val > range.max) {
      return { valid: false, reason: `${metric} value ${val} out of bounds [${range.min}, ${range.max}]` };
    }

    const ts = record.timestamp || record.recorded_at;
    if (!ts || Number.isNaN(Date.parse(ts))) {
      return { valid: false, reason: 'Invalid timestamp' };
    }
    if (record.start_time && record.end_time) {
      if (Date.parse(record.end_time) < Date.parse(record.start_time)) {
        return { valid: false, reason: 'end_time precedes start_time' };
      }
    }
    return { valid: true };
  }

  filterValidRecords(records) {
    const valid = [];
    const rejected = [];
    for (const r of records || []) {
      const check = this.validateRecord(r);
      if (check.valid) {
        valid.push(r);
      } else {
        rejected.push({ record: r, reason: check.reason });
      }
    }
    return { valid, rejected };
  }
}

export default new HealthDataValidator();
