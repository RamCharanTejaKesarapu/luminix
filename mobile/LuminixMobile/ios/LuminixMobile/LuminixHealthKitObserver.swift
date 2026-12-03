import Foundation
import HealthKit
import React

/**
 * Registers HKObserverQuery + enableBackgroundDelivery so LuminixMobile receives
 * wake notifications whenever Apple Health records new steps, heart rate, HRV, or sleep.
 */
@objc(LuminixHealthKitObserver)
class LuminixHealthKitObserver: RCTEventEmitter {
  private let healthStore = HKHealthStore()
  private var hasListeners = false

  override static func requiresMainQueueSetup() -> Bool {
    return false
  }

  override func supportedEvents() -> [String]! {
    return ["LuminixHealthKitSampleUpdated"]
  }

  override func startObserving() {
    hasListeners = true
  }

  override func stopObserving() {
    hasListeners = false
  }

  @objc(registerBackgroundObservers:rejecter:)
  func registerBackgroundObservers(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard HKHealthStore.isHealthDataAvailable() else {
      resolve(["supported": false, "reason": "HealthKit unavailable on this device"])
      return
    }

    var sampleTypes: [HKSampleType] = [
      .stepCount,
      .distanceWalkingRunning,
      .activeEnergyBurned,
      .heartRate,
      .restingHeartRate,
      .heartRateVariabilitySDNN,
      .oxygenSaturation,
      .respiratoryRate,
      .bloodPressureSystolic,
      .bodyMass,
    ].compactMap { HKObjectType.quantityType(forIdentifier: $0) }

    if let sleepType = HKObjectType.categoryType(forIdentifier: .sleepAnalysis) {
      sampleTypes.append(sleepType)
    }
    sampleTypes.append(HKObjectType.workoutType())

    for sampleType in sampleTypes {
      let typeId = sampleType.identifier
      let query = HKObserverQuery(sampleType: sampleType, predicate: nil) { [weak self] _, completionHandler, error in
        if error == nil, let self = self, self.hasListeners {
          self.sendEvent(
            withName: "LuminixHealthKitSampleUpdated",
            body: ["identifier": typeId, "timestamp": ISO8601DateFormatter().string(from: Date())]
          )
        }
        completionHandler()
      }
      healthStore.execute(query)
      healthStore.enableBackgroundDelivery(for: sampleType, frequency: .hourly) { _, _ in }
    }

    resolve(["supported": true, "registered_types": sampleTypes.count])
  }
}
