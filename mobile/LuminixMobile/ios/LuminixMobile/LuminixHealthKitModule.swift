import Foundation
import HealthKit
import React

/**
 * Native Apple HealthKit Swift Module for Luminix.
 * Supports read-only category authorization, historical sample queries,
 * sleep stage breakdown (inBed / awake / core / deep / REM), workouts,
 * and HKAnchoredObjectQuery delta synchronization with deletion tracking.
 */
@objc(LuminixHealthKitModule)
class LuminixHealthKitModule: NSObject {
  private let healthStore = HKHealthStore()
  private let isoFormatter: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
  }()

  @objc static func requiresMainQueueSetup() -> Bool {
    return false
  }

  private func quantityMapping(_ key: String) -> (HKQuantityTypeIdentifier, HKUnit, String, String)? {
    switch key {
    case "steps":
      return (.stepCount, HKUnit.count(), "steps", "count")
    case "distance":
      return (.distanceWalkingRunning, HKUnit.meter(), "distance", "m")
    case "active_calories":
      return (.activeEnergyBurned, HKUnit.kilocalorie(), "active_calories", "kcal")
    case "basal_metabolic_rate":
      return (.basalEnergyBurned, HKUnit.kilocalorie(), "basal_metabolic_rate", "kcal")
    case "floors_climbed":
      return (.flightsClimbed, HKUnit.count(), "floors_climbed", "count")
    case "heart_rate":
      return (.heartRate, HKUnit.count().unitDivided(by: HKUnit.minute()), "heart_rate", "bpm")
    case "resting_heart_rate":
      return (.restingHeartRate, HKUnit.count().unitDivided(by: HKUnit.minute()), "resting_heart_rate", "bpm")
    case "walking_heart_rate_avg":
      return (.walkingHeartRateAverage, HKUnit.count().unitDivided(by: HKUnit.minute()), "walking_heart_rate_avg", "bpm")
    case "hrv":
      return (.heartRateVariabilitySDNN, HKUnit.secondUnit(with: .milli), "hrv", "ms")
    case "spo2":
      return (.oxygenSaturation, HKUnit.percent(), "spo2", "%")
    case "respiratory_rate":
      return (.respiratoryRate, HKUnit.count().unitDivided(by: HKUnit.minute()), "respiratory_rate", "breaths/min")
    case "weight":
      return (.bodyMass, HKUnit.gramUnit(with: .kilo), "weight", "kg")
    case "height":
      return (.height, HKUnit.meterUnit(with: .centi), "height", "cm")
    case "body_fat":
      return (.bodyFatPercentage, HKUnit.percent(), "body_fat", "%")
    case "body_temperature":
      return (.bodyTemperature, HKUnit.degreeCelsius(), "body_temperature", "C")
    case "blood_glucose":
      let mgdl = HKUnit.gramUnit(with: .milli).unitDivided(by: HKUnit.literUnit(with: .deci))
      return (.bloodGlucose, mgdl, "blood_glucose", "mg/dL")
    case "hydration":
      return (.dietaryWater, HKUnit.literUnit(with: .milli), "hydration", "mL")
    case "nutrition_calories":
      return (.dietaryEnergyConsumed, HKUnit.kilocalorie(), "nutrition_calories", "kcal")
    case "blood_pressure_systolic":
      return (.bloodPressureSystolic, HKUnit.millimeterOfMercury(), "blood_pressure_systolic", "mmHg")
    case "blood_pressure_diastolic":
      return (.bloodPressureDiastolic, HKUnit.millimeterOfMercury(), "blood_pressure_diastolic", "mmHg")
    default:
      return nil
    }
  }

  private func parseDate(_ iso: String?, fallback: Date) -> Date {
    guard let s = iso else { return fallback }
    return isoFormatter.date(from: s) ?? ISO8601DateFormatter().date(from: s) ?? fallback
  }

  private func readTypesForCategories(_ categories: [String]) -> Set<HKObjectType> {
    var types = Set<HKObjectType>()
    let setCats = Set(categories.map { $0.lowercased() })
    let includeAll = setCats.isEmpty

    if includeAll || setCats.contains("activity") {
      [HKQuantityTypeIdentifier.stepCount, .distanceWalkingRunning, .activeEnergyBurned, .basalEnergyBurned, .appleExerciseTime, .flightsClimbed]
        .compactMap { HKObjectType.quantityType(forIdentifier: $0) }
        .forEach { types.insert($0) }
      types.insert(HKObjectType.workoutType())
    }
    if includeAll || setCats.contains("heart") {
      [HKQuantityTypeIdentifier.heartRate, .restingHeartRate, .walkingHeartRateAverage, .heartRateVariabilitySDNN, .oxygenSaturation, .bloodPressureSystolic, .bloodPressureDiastolic]
        .compactMap { HKObjectType.quantityType(forIdentifier: $0) }
        .forEach { types.insert($0) }
    }
    if includeAll || setCats.contains("sleep") {
      if let sleepType = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) {
        types.insert(sleepType)
      }
    }
    if includeAll || setCats.contains("body") {
      [HKQuantityTypeIdentifier.bodyMass, .bodyFatPercentage, .height, .bodyTemperature, .respiratoryRate]
        .compactMap { HKObjectType.quantityType(forIdentifier: $0) }
        .forEach { types.insert($0) }
    }
    if includeAll || setCats.contains("other") {
      [HKQuantityTypeIdentifier.bloodGlucose, .dietaryWater, .dietaryEnergyConsumed]
        .compactMap { HKObjectType.quantityType(forIdentifier: $0) }
        .forEach { types.insert($0) }
      if let menstrual = HKObjectType.categoryType(forIdentifier: .menstrualFlow) {
        types.insert(menstrual)
      }
    }
    return types
  }

  @objc(isHealthDataAvailable:rejecter:)
  func isHealthDataAvailable(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    resolve([
      "available": HKHealthStore.isHealthDataAvailable(),
      "platform": "ios",
      "readAuthorizationOpaque": true,
    ])
  }

  @objc(requestReadAuthorization:resolver:rejecter:)
  func requestReadAuthorization(
    _ categories: [String],
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard HKHealthStore.isHealthDataAvailable() else {
      resolve(["initialized": false, "readAuthorizationOpaque": true, "reason": "HealthKit unavailable on this device"])
      return
    }
    let readSet = readTypesForCategories(categories)
    // Read-only access: never request write/share permissions unless user explicitly saves workouts
    healthStore.requestAuthorization(toShare: nil, read: readSet) { success, error in
      if let err = error {
        reject("HK_AUTH_ERROR", err.localizedDescription, err)
        return
      }
      resolve([
        "initialized": success,
        "requestedCount": readSet.count,
        "readAuthorizationOpaque": true,
        "note": "Apple HealthKit does not disclose individual read permission denials to apps.",
      ])
    }
  }

  @objc(fetchQuantitySamples:startDateIso:endDateIso:limit:resolver:rejecter:)
  func fetchQuantitySamples(
    _ metricKey: String,
    startDateIso: String?,
    endDateIso: String?,
    limit: NSNumber,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let mapping = quantityMapping(metricKey),
          let qType = HKObjectType.quantityType(forIdentifier: mapping.0) else {
      reject("HK_UNSUPPORTED_METRIC", "Unsupported HealthKit metric: \(metricKey)", nil)
      return
    }
    let endDate = parseDate(endDateIso, fallback: Date())
    let startDate = parseDate(startDateIso, fallback: endDate.addingTimeInterval(-86400))
    let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: .strictStartDate)
    let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)

    let query = HKSampleQuery(sampleType: qType, predicate: predicate, limit: limit.intValue, sortDescriptors: [sort]) { [weak self] _, samples, error in
      guard let self = self else { return }
      if let err = error {
        reject("HK_QUERY_ERROR", err.localizedDescription, err)
        return
      }
      let out = (samples as? [HKQuantitySample] ?? []).map { s -> [String: Any] in
        var val = s.quantity.doubleValue(for: mapping.1)
        if mapping.2 == "spo2" || mapping.2 == "body_fat" {
          if val <= 1.0 { val *= 100.0 }
        }
        return [
          "metric_type": mapping.2,
          "value": val,
          "unit": mapping.3,
          "source": "healthkit",
          "source_app": s.sourceRevision.source.bundleIdentifier,
          "source_device": s.device?.model ?? s.sourceRevision.source.name,
          "source_record_id": s.uuid.uuidString,
          "start_time": self.isoFormatter.string(from: s.startDate),
          "end_time": self.isoFormatter.string(from: s.endDate),
          "timestamp": self.isoFormatter.string(from: s.startDate),
          "timezone_name": TimeZone.current.identifier,
          "metadata": [
            "source_name": s.sourceRevision.source.name,
            "product_type": s.sourceRevision.productType as Any,
            "is_watch_originated": self.isWatchSample(s),
          ],
        ]
      }
      resolve(out)
    }
    healthStore.execute(query)
  }

  @objc(fetchSleepSamples:endDateIso:limit:resolver:rejecter:)
  func fetchSleepSamples(
    _ startDateIso: String?,
    endDateIso: String?,
    limit: NSNumber,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard let sleepType = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) else {
      resolve([])
      return
    }
    let endDate = parseDate(endDateIso, fallback: Date())
    let startDate = parseDate(startDateIso, fallback: endDate.addingTimeInterval(-86400))
    let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: .strictStartDate)
    let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)

    let query = HKSampleQuery(sampleType: sleepType, predicate: predicate, limit: limit.intValue, sortDescriptors: [sort]) { [weak self] _, samples, error in
      guard let self = self else { return }
      if let err = error {
        reject("HK_SLEEP_ERROR", err.localizedDescription, err)
        return
      }
      let out = (samples as? [HKCategorySample] ?? []).map { s -> [String: Any] in
        let mins = max(0.0, s.endDate.timeIntervalSince(s.startDate) / 60.0)
        var stage = "asleep"
        if #available(iOS 16.0, *) {
          switch s.value {
          case HKCategoryValueSleepAnalysis.inBed.rawValue: stage = "in_bed"
          case HKCategoryValueSleepAnalysis.awake.rawValue: stage = "awake"
          case HKCategoryValueSleepAnalysis.asleepCore.rawValue: stage = "light"
          case HKCategoryValueSleepAnalysis.asleepDeep.rawValue: stage = "deep"
          case HKCategoryValueSleepAnalysis.asleepREM.rawValue: stage = "rem"
          default: stage = "asleep"
          }
        }
        return [
          "metric_type": "sleep_duration",
          "value": mins,
          "unit": "min",
          "source": "healthkit",
          "source_app": s.sourceRevision.source.bundleIdentifier,
          "source_device": s.device?.model ?? s.sourceRevision.source.name,
          "source_record_id": s.uuid.uuidString,
          "start_time": self.isoFormatter.string(from: s.startDate),
          "end_time": self.isoFormatter.string(from: s.endDate),
          "timestamp": self.isoFormatter.string(from: s.startDate),
          "timezone_name": TimeZone.current.identifier,
          "metadata": [
            "sleep_stage": stage,
            "source_name": s.sourceRevision.source.name,
            "product_type": s.sourceRevision.productType as Any,
            "is_watch_originated": self.isWatchSample(s),
          ],
        ]
      }
      resolve(out)
    }
    healthStore.execute(query)
  }

  private func isWatchSample(_ sample: HKSample) -> Bool {
    let model = sample.device?.model ?? ""
    let product = sample.sourceRevision.productType ?? ""
    let sourceName = sample.sourceRevision.source.name
    return model.localizedCaseInsensitiveContains("Watch")
      || product.hasPrefix("Watch")
      || sourceName.localizedCaseInsensitiveContains("Watch")
  }

  @objc(getAuthorizationRequestStatus:resolver:rejecter:)
  func getAuthorizationRequestStatus(
    _ categories: [String],
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard HKHealthStore.isHealthDataAvailable() else {
      resolve(["requestStatus": "unavailable", "readAuthorizationOpaque": true])
      return
    }
    let readSet = readTypesForCategories(categories)
    healthStore.getRequestStatusForAuthorization(toShare: nil, read: readSet) { status, error in
      if let err = error {
        reject("HK_REQ_STATUS_ERROR", err.localizedDescription, err)
        return
      }
      let label: String
      switch status {
      case .shouldRequest: label = "shouldRequest"
      case .unnecessary: label = "unnecessary"
      case .unknown: label = "unknown"
      @unknown default: label = "unknown"
      }
      resolve([
        "requestStatus": label,
        "readAuthorizationOpaque": true,
        "note": "unnecessary only means user previously saw the sheet; Apple obscures whether read access was denied.",
      ])
    }
  }

  @objc(fetchWorkouts:endDateIso:limit:resolver:rejecter:)
  func fetchWorkouts(
    _ startDateIso: String?,
    endDateIso: String?,
    limit: NSNumber,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let endDate = parseDate(endDateIso, fallback: Date())
    let startDate = parseDate(startDateIso, fallback: endDate.addingTimeInterval(-86400 * 7))
    let predicate = HKQuery.predicateForSamples(withStart: startDate, end: endDate, options: .strictStartDate)
    let sort = NSSortDescriptor(key: HKSampleSortIdentifierStartDate, ascending: false)

    let query = HKSampleQuery(sampleType: HKObjectType.workoutType(), predicate: predicate, limit: limit.intValue, sortDescriptors: [sort]) { [weak self] _, samples, error in
      guard let self = self else { return }
      if let err = error {
        reject("HK_WORKOUT_ERROR", err.localizedDescription, err)
        return
      }
      let out = (samples as? [HKWorkout] ?? []).map { w -> [String: Any] in
        let mins = max(1.0, w.duration / 60.0)
        let energyKcal = w.totalEnergyBurned?.doubleValue(for: .kilocalorie())
        let distM = w.totalDistance?.doubleValue(for: .meter())
        return [
          "metric_type": "workout_duration",
          "value": mins,
          "unit": "min",
          "source": "healthkit",
          "source_app": w.sourceRevision.source.bundleIdentifier,
          "source_device": w.device?.model ?? w.sourceRevision.source.name,
          "source_record_id": w.uuid.uuidString,
          "start_time": self.isoFormatter.string(from: w.startDate),
          "end_time": self.isoFormatter.string(from: w.endDate),
          "timestamp": self.isoFormatter.string(from: w.startDate),
          "timezone_name": TimeZone.current.identifier,
          "metadata": [
            "activity_type": String(w.workoutActivityType.rawValue),
            "calories_kcal": energyKcal as Any,
            "distance_m": distM as Any,
            "is_watch_originated": self.isWatchSample(w),
          ],
        ]
      }
      resolve(out)
    }
    healthStore.execute(query)
  }

  @objc(fetchAnchoredChanges:anchorBase64:limit:resolver:rejecter:)
  func fetchAnchoredChanges(
    _ metricKey: String,
    anchorBase64: String?,
    limit: NSNumber,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    var targetType: HKSampleType? = nil
    var qMapping: (HKQuantityTypeIdentifier, HKUnit, String, String)? = nil
    if metricKey == "sleep_duration" {
      targetType = HKObjectType.categoryType(forIdentifier: .sleepAnalysis)
    } else if let m = quantityMapping(metricKey) {
      qMapping = m
      targetType = HKObjectType.quantityType(forIdentifier: m.0)
    }
    guard let sampleType = targetType else {
      reject("HK_UNSUPPORTED_METRIC", "Unsupported HealthKit anchored metric: \(metricKey)", nil)
      return
    }

    var anchor: HKQueryAnchor? = nil
    if let b64 = anchorBase64, !b64.isEmpty, let data = Data(base64Encoded: b64) {
      anchor = try? NSKeyedUnarchiver.unarchivedObject(ofClass: HKQueryAnchor.self, from: data)
    }

    let query = HKAnchoredObjectQuery(
      type: sampleType,
      predicate: nil,
      anchor: anchor,
      limit: limit.intValue
    ) { [weak self] _, added, deleted, newAnchor, error in
      guard let self = self else { return }
      if let err = error {
        reject("HK_ANCHOR_ERROR", err.localizedDescription, err)
        return
      }
      var upserted: [[String: Any]] = []
      if let m = qMapping {
        upserted = (added as? [HKQuantitySample] ?? []).map { s -> [String: Any] in
          var val = s.quantity.doubleValue(for: m.1)
          if (m.2 == "spo2" || m.2 == "body_fat") && val <= 1.0 { val *= 100.0 }
          return [
            "metric_type": m.2,
            "value": val,
            "unit": m.3,
            "source": "healthkit",
            "source_app": s.sourceRevision.source.bundleIdentifier,
            "source_device": s.device?.model ?? s.sourceRevision.source.name,
            "source_record_id": s.uuid.uuidString,
            "start_time": self.isoFormatter.string(from: s.startDate),
            "end_time": self.isoFormatter.string(from: s.endDate),
            "timestamp": self.isoFormatter.string(from: s.startDate),
            "metadata": ["is_watch_originated": self.isWatchSample(s)],
          ]
        }
      } else {
        upserted = (added as? [HKCategorySample] ?? []).map { s -> [String: Any] in
          let mins = max(0.0, s.endDate.timeIntervalSince(s.startDate) / 60.0)
          return [
            "metric_type": "sleep_duration",
            "value": mins,
            "unit": "min",
            "source": "healthkit",
            "source_app": s.sourceRevision.source.bundleIdentifier,
            "source_device": s.device?.model ?? s.sourceRevision.source.name,
            "source_record_id": s.uuid.uuidString,
            "start_time": self.isoFormatter.string(from: s.startDate),
            "end_time": self.isoFormatter.string(from: s.endDate),
            "timestamp": self.isoFormatter.string(from: s.startDate),
            "metadata": ["is_watch_originated": self.isWatchSample(s)],
          ]
        }
      }
      let deletedIds = (deleted ?? []).map { $0.uuid.uuidString }
      var encodedAnchor: String? = nil
      if let na = newAnchor, let archived = try? NSKeyedArchiver.archivedData(withRootObject: na, requiringSecureCoding: true) {
        encodedAnchor = archived.base64EncodedString()
      }
      resolve([
        "upsertedRecords": upserted,
        "deletedRecordIds": deletedIds,
        "nextAnchorBase64": encodedAnchor as Any,
      ])
    }
    healthStore.execute(query)
  }
}
