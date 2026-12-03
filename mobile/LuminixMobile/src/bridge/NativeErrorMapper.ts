import type { BridgeNativeErrorCode, HealthPlatformOS, NormalizedBridgeError } from '../types/healthBridge';

export function normalizeNativeError(err: unknown, platform: HealthPlatformOS): NormalizedBridgeError {
  const obj = (typeof err === 'object' && err !== null ? err : {}) as { code?: string; message?: string };
  const nativeCode = obj.code ? String(obj.code) : undefined;
  const rawMessage = err instanceof Error ? err.message : obj.message ? String(obj.message) : String(err || 'Unknown health bridge error');

  let code: BridgeNativeErrorCode = 'UNKNOWN';
  let recoverable = true;
  let actionRequired: string | null = null;

  if (nativeCode === 'HC_UNAVAILABLE' || rawMessage.includes('SDK_UNAVAILABLE')) {
    code = 'PROVIDER_UNAVAILABLE';
    recoverable = false;
    actionRequired = 'check_os_support_or_device';
  } else if (rawMessage.includes('PROVIDER_UPDATE_REQUIRED')) {
    code = 'PROVIDER_UPDATE_REQUIRED';
    actionRequired = 'install_or_update_health_connect_play_store';
  } else if (nativeCode === 'HC_NO_ACTIVITY') {
    code = 'ACTIVITY_REQUIRED';
    actionRequired = 'open_app_in_foreground';
  } else if (nativeCode === 'HC_NOT_INITIALIZED' || nativeCode === 'HC_NOT_READY') {
    code = 'NOT_INITIALIZED';
  } else if (nativeCode === 'HC_UNSUPPORTED_METRIC' || nativeCode === 'HK_UNSUPPORTED_METRIC') {
    code = 'UNSUPPORTED_METRIC';
    recoverable = false;
  } else if (nativeCode === 'HK_AUTH_ERROR' || nativeCode === 'HC_PERM_CHECK_ERROR' || rawMessage.includes('denied')) {
    code = 'PERMISSION_DENIED';
    actionRequired = 'review_system_health_permissions';
  } else if (
    nativeCode === 'HC_TOKEN_ERROR' ||
    nativeCode === 'HC_CHANGES_ERROR' ||
    rawMessage.includes('401') ||
    rawMessage.includes('403')
  ) {
    code = 'TOKEN_EXPIRED';
    actionRequired = 'reauthenticate_luminix_account';
  } else if (nativeCode === 'HK_QUERY_ERROR' || nativeCode === 'HK_SLEEP_ERROR' || nativeCode === 'HK_WORKOUT_ERROR' || nativeCode === 'HC_READ_ERROR') {
    code = 'QUERY_FAILED';
  } else if (rawMessage.toLowerCase().includes('abort') || rawMessage.toLowerCase().includes('cancel')) {
    code = 'CANCELLED';
  } else if (rawMessage.toLowerCase().includes('network') || rawMessage.toLowerCase().includes('fetch')) {
    code = 'NETWORK_ERROR';
  }

  return {
    code,
    nativeCode,
    platform,
    message: rawMessage,
    recoverable,
    actionRequired,
  };
}
