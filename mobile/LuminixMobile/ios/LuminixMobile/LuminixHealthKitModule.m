#import <React/RCTBridgeModule.h>

@interface RCT_EXTERN_MODULE(LuminixHealthKitModule, NSObject)

RCT_EXTERN_METHOD(
  isHealthDataAvailable:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  requestReadAuthorization:(NSArray<NSString *> *)categories
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  getAuthorizationRequestStatus:(NSArray<NSString *> *)categories
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  fetchQuantitySamples:(NSString *)metricKey
  startDateIso:(NSString *)startDateIso
  endDateIso:(NSString *)endDateIso
  limit:(nonnull NSNumber *)limit
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  fetchSleepSamples:(NSString *)startDateIso
  endDateIso:(NSString *)endDateIso
  limit:(nonnull NSNumber *)limit
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  fetchWorkouts:(NSString *)startDateIso
  endDateIso:(NSString *)endDateIso
  limit:(nonnull NSNumber *)limit
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

RCT_EXTERN_METHOD(
  fetchAnchoredChanges:(NSString *)metricKey
  anchorBase64:(NSString *)anchorBase64
  limit:(nonnull NSNumber *)limit
  resolver:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

@end
