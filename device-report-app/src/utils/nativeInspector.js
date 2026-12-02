import { Platform } from 'react-native';
import DiagnoInspector from '../../modules/diagno-inspector';
import { REPORT_STATUSES, getErrorMessage } from './formatters';

export const ANDROID_BUILD_SOURCE = 'Android Build API';

export const HARDWARE_IDENTIFIER_SPECS = Object.freeze([
  { key: 'board', label: 'Board', property: 'Build.BOARD', minApiLevel: 1 },
  { key: 'hardware', label: 'Hardware platform', property: 'Build.HARDWARE', minApiLevel: 8 },
  { key: 'sku', label: 'Device SKU', property: 'Build.SKU', minApiLevel: 31 },
  { key: 'odmSku', label: 'ODM SKU', property: 'Build.ODM_SKU', minApiLevel: 31 },
  { key: 'bootloader', label: 'Bootloader version', property: 'Build.BOOTLOADER', minApiLevel: 8 },
]);

function resolveAndroidApiLevel(explicitApiLevel) {
  if (typeof explicitApiLevel === 'number' && Number.isFinite(explicitApiLevel)) {
    return explicitApiLevel;
  }
  if (Platform.OS === 'android' && typeof Platform.Version === 'number' && Number.isFinite(Platform.Version)) {
    return Platform.Version;
  }
  return null;
}

/**
 * Indicates whether the optional local DiagnoInspector Kotlin module is linked in this binary.
 * Returns false in Expo Go and true in custom development/production builds.
 */
export function hasNativeInspector() {
  return (
    Platform.OS === 'android' &&
    DiagnoInspector !== null &&
    (typeof DiagnoInspector?.collectAllDiagnosticsAsync === 'function' ||
      typeof DiagnoInspector?.getHardwareIdentifiers === 'function')
  );
}

/**
 * Indicates whether DiagnoInspector.getHardwareIdentifiers() is available on Android.
 */
export function hasHardwareIdentifiersMethod() {
  return (
    Platform.OS === 'android' &&
    DiagnoInspector !== null &&
    typeof DiagnoInspector?.getHardwareIdentifiers === 'function'
  );
}

function buildMissingModuleIdentifiers(apiLevel) {
  const isAndroid = Platform.OS === 'android';
  const statusCode = isAndroid ? 'requires_development_build' : 'unsupported_api';
  const status = isAndroid ? REPORT_STATUSES.REQUIRES_DEV_BUILD : REPORT_STATUSES.UNSUPPORTED_API;
  const detail = isAndroid
    ? 'Expo Go does not bundle DiagnoInspector native Android Build API'
    : 'Android Build API is only available on Android devices';

  return Object.fromEntries(
    HARDWARE_IDENTIFIER_SPECS.map((spec) => [
      spec.key,
      {
        status,
        statusCode,
        value: null,
        detail,
        source: ANDROID_BUILD_SOURCE,
        apiLevel,
        minApiLevel: spec.minApiLevel,
        property: spec.property,
      },
    ])
  );
}

/**
 * Retrieves validated Android Build hardware identifiers via DiagnoInspector.getHardwareIdentifiers().
 * Preserves Expo Go fallback cleanly when the local Kotlin module is absent.
 * @param {number | null} [explicitApiLevel]
 */
export async function collectHardwareIdentifiers(explicitApiLevel = null) {
  const apiLevel = resolveAndroidApiLevel(explicitApiLevel);
  if (!hasHardwareIdentifiersMethod()) {
    return {
      available: false,
      source: ANDROID_BUILD_SOURCE,
      apiLevel,
      statusCode: Platform.OS === 'android' ? 'requires_development_build' : 'unsupported_api',
      data: buildMissingModuleIdentifiers(apiLevel),
      error: null,
    };
  }

  try {
    const data = await Promise.resolve(DiagnoInspector.getHardwareIdentifiers());
    if (!data || typeof data !== 'object') {
      return {
        available: true,
        source: ANDROID_BUILD_SOURCE,
        apiLevel,
        statusCode: 'collection_failed',
        data: null,
        error: 'Native hardware identifier inspector returned an empty response',
      };
    }
    return {
      available: true,
      source: ANDROID_BUILD_SOURCE,
      apiLevel: resolveAndroidApiLevel(data.apiLevel ?? apiLevel),
      statusCode: 'available',
      data,
      error: null,
    };
  } catch (error) {
    const errorMessage = getErrorMessage(error);
    console.warn('DiagnoInspector hardware identifiers collection failed.', error);
    return {
      available: true,
      source: ANDROID_BUILD_SOURCE,
      apiLevel,
      statusCode: 'collection_failed',
      data: null,
      error: errorMessage,
    };
  }
}

/**
 * Generic safe caller for optional DiagnoInspector Kotlin methods.
 */
async function callDiagnoNativeMethod(methodName, ...args) {
  if (
    Platform.OS !== 'android' ||
    DiagnoInspector === null ||
    typeof DiagnoInspector?.[methodName] !== 'function'
  ) {
    return { available: false, data: null, error: null };
  }

  try {
    const data = await Promise.resolve(DiagnoInspector[methodName](...args));
    if (data === undefined || data === null) {
      return {
        available: true,
        data: null,
        error: `Native method ${methodName} returned an empty response`,
      };
    }
    return {
      available: true,
      data,
      error: null,
    };
  } catch (error) {
    const errorMessage = getErrorMessage(error);
    console.warn(`DiagnoInspector.${methodName} failed.`, error);
    return { available: true, data: null, error: errorMessage };
  }
}

/**
 * Collects native Android hardware/OS telemetry when running in a Development Build.
 * Preserves top-level error messages so collection failures are never masked silently.
 * Safely returns { available: false, data: null, error: null } in Expo Go.
 */
export async function collectNativeDiagnostics() {
  return callDiagnoNativeMethod('collectAllDiagnosticsAsync');
}

export function collectNativeAppInventory(includeIcons = true) {
  return callDiagnoNativeMethod('getAppInventoryAsync', Boolean(includeIcons));
}

export function getNativeUsageAccessStatus() {
  return callDiagnoNativeMethod('getUsageAccessStatusAsync');
}

export function openNativeUsageAccessSettings() {
  return callDiagnoNativeMethod('openUsageAccessSettingsAsync');
}

export function collectNativeScreenTimeReport(beginTimeMs, endTimeMs) {
  return callDiagnoNativeMethod('getScreenTimeReportAsync', beginTimeMs, endTimeMs);
}

export function collectNativeBatteryAnalytics() {
  return callDiagnoNativeMethod('getBatteryAnalyticsSnapshotAsync');
}
