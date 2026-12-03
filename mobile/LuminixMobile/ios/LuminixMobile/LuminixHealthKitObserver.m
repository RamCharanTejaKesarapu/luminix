#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(LuminixHealthKitObserver, RCTEventEmitter)

RCT_EXTERN_METHOD(
  registerBackgroundObservers:(RCTPromiseResolveBlock)resolve
  rejecter:(RCTPromiseRejectBlock)reject
)

@end
