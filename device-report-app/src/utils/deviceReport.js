import {
  AccessibilityInfo,
  Appearance,
  Dimensions,
  I18nManager,
  PermissionsAndroid,
  PixelRatio,
  Platform,
} from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { isRunningInExpoGo } from 'expo';
import * as Application from 'expo-application';
import { getRecordingPermissionsAsync } from 'expo-audio';
import * as Battery from 'expo-battery';
import * as Brightness from 'expo-brightness';
import { Camera, CameraView } from 'expo-camera';
import * as Cellular from 'expo-cellular';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Paths } from 'expo-file-system';
import * as Hinge from 'expo-hinge';
import * as LocalAuthentication from 'expo-local-authentication';
import * as Localization from 'expo-localization';
import * as Location from 'expo-location';
import * as MediaLibrary from 'expo-media-library';
import * as Network from 'expo-network';
import * as ScreenOrientation from 'expo-screen-orientation';
import {
  Accelerometer,
  Barometer,
  DeviceMotion,
  Gyroscope,
  LightSensor,
  Magnetometer,
  Pedometer,
} from 'expo-sensors';
import {
  NOT_AVAILABLE,
  REPORT_STATUSES,
  countReportStatuses,
  createReportRow,
  displayValue,
  formatBrightness,
  formatDataSize,
  formatDbm,
  formatDurationMs,
  formatExactBytes,
  formatFrequencyMhz,
  formatNetworkType,
  formatPermissionResponse,
  formatTimestamp,
  formatUtcOffset,
  getErrorMessage,
  normalizeReportStatus,
  toStatusCode,
} from './formatters';
import { inspectGpuInfo } from './gpuInspector';
import {
  ANDROID_BUILD_SOURCE,
  HARDWARE_IDENTIFIER_SPECS,
  collectHardwareIdentifiers,
  collectNativeDiagnostics,
} from './nativeInspector';

try {
  NetInfo.configure({ shouldFetchWiFiSSID: true });
} catch {
  // Ignore if called in a non-native test harness without full NetInfo runtime.
}

function cacheAsync(read) {
  let promise;
  return () => {
    if (!promise) {
      promise = Promise.resolve().then(read);
    }
    return promise;
  };
}

async function safeProbe(label, read) {
  try {
    const value = await read();
    return { ok: true, value };
  } catch (error) {
    console.warn(`Unable to read ${label} for the device report.`, error);
    return { ok: false, error: getErrorMessage(error), value: null };
  }
}

function safeSync(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function rowAvailable(label, text, metadata = null) {
  return createReportRow(label, REPORT_STATUSES.AVAILABLE, text, metadata);
}

function rowFromProbe(
  label,
  probe,
  formatter = displayValue,
  unavailableStatus = REPORT_STATUSES.OEM_RESTRICTED,
  unavailableDetail = 'Value not reported by platform',
  metadata = null
) {
  if (!probe?.ok) {
    return createReportRow(
      label,
      REPORT_STATUSES.COLLECTION_FAILED,
      probe?.error || 'Collection error',
      { ...(metadata || {}), errorDetails: probe?.error || 'Collection error' }
    );
  }
  return rowFromValue(label, probe.value, formatter, unavailableStatus, unavailableDetail, metadata);
}

function rowFromValue(
  label,
  raw,
  formatter = displayValue,
  unavailableStatus = REPORT_STATUSES.OEM_RESTRICTED,
  unavailableDetail = 'Value not reported by platform',
  metadata = null
) {
  const formatted = formatter(raw);
  if (
    formatted === null ||
    formatted === undefined ||
    formatted === '' ||
    formatted === NOT_AVAILABLE ||
    String(formatted).startsWith(`${NOT_AVAILABLE} (`)
  ) {
    return createReportRow(label, unavailableStatus, unavailableDetail, metadata);
  }
  return createReportRow(label, REPORT_STATUSES.AVAILABLE, formatted, metadata);
}

function pickFieldMeta(field, extraMeta = null) {
  const meta = { ...(extraMeta || {}) };
  if (field && typeof field === 'object' && !Array.isArray(field)) {
    if (typeof field.statusCode === 'string') meta.statusCode = field.statusCode;
    if (typeof field.source === 'string') meta.source = field.source;
    if (typeof field.timestamp === 'number' || typeof field.timestamp === 'string') {
      meta.timestamp = field.timestamp;
    }
    if (typeof field.permissionRequirement === 'string') {
      meta.permissionRequirement = field.permissionRequirement;
    }
    if (typeof field.errorDetails === 'string') meta.errorDetails = field.errorDetails;
    if (typeof field.isLive === 'boolean') meta.isLive = field.isLive;
    if (typeof field.apiLevel === 'number') meta.apiLevel = field.apiLevel;
    if (typeof field.minApiLevel === 'number') meta.minApiLevel = field.minApiLevel;
    if (typeof field.androidProperty === 'string') meta.androidProperty = field.androidProperty;
  }
  return Object.keys(meta).length > 0 ? meta : null;
}

function resolveNativeField(
  label,
  nativeRes,
  sectionObj,
  fieldKey,
  formatter = displayValue,
  options = {}
) {
  const { devBuildDetail, expoGoResolve, emptyStatus, emptyDetail, meta } = options;

  if (!nativeRes.available) {
    if (typeof expoGoResolve === 'function') {
      const fallbackRow = expoGoResolve();
      if (fallbackRow) {
        return fallbackRow;
      }
    }
    return createReportRow(
      label,
      REPORT_STATUSES.REQUIRES_DEV_BUILD,
      devBuildDetail || 'Expo Go does not bundle this native Android API',
      meta || null
    );
  }

  if (nativeRes.error) {
    return createReportRow(label, REPORT_STATUSES.COLLECTION_FAILED, nativeRes.error, {
      ...(meta || {}),
      errorDetails: nativeRes.error,
    });
  }

  if (sectionObj && typeof sectionObj._sectionError === 'string') {
    return createReportRow(label, REPORT_STATUSES.COLLECTION_FAILED, sectionObj._sectionError, {
      ...(meta || {}),
      errorDetails: sectionObj._sectionError,
    });
  }

  const field = sectionObj?.[fieldKey];
  if (field === undefined || field === null) {
    return createReportRow(
      label,
      REPORT_STATUSES.COLLECTION_FAILED,
      'Native inspector omitted field',
      { ...(meta || {}), errorDetails: `Native inspector omitted ${fieldKey}` }
    );
  }

  const resolvedMeta = pickFieldMeta(field, meta);

  if (typeof field === 'object' && !Array.isArray(field) && typeof field.status === 'string') {
    const status = normalizeReportStatus(field.status);
    if (status !== REPORT_STATUSES.AVAILABLE) {
      return createReportRow(label, status, field.detail || null, resolvedMeta);
    }

    const formatted = formatter(field.value);
    if (
      formatted === null ||
      formatted === undefined ||
      formatted === '' ||
      formatted === NOT_AVAILABLE ||
      String(formatted).startsWith(`${NOT_AVAILABLE} (`)
    ) {
      return createReportRow(
        label,
        emptyStatus || REPORT_STATUSES.OEM_RESTRICTED,
        emptyDetail || 'Platform API returned empty data',
        resolvedMeta
      );
    }
    return createReportRow(label, REPORT_STATUSES.AVAILABLE, formatted, resolvedMeta);
  }

  // Fallback for unwrapped native primitives
  const formatted = formatter(field);
  if (
    !formatted ||
    formatted === NOT_AVAILABLE ||
    String(formatted).startsWith(`${NOT_AVAILABLE} (`)
  ) {
    return createReportRow(
      label,
      emptyStatus || REPORT_STATUSES.COLLECTION_FAILED,
      emptyDetail || 'Native field unavailable',
      resolvedMeta
    );
  }
  return createReportRow(label, REPORT_STATUSES.AVAILABLE, formatted, resolvedMeta);
}

function getAvailableFieldValue(sectionObj, fieldKey) {
  const field = sectionObj?.[fieldKey];
  if (field && typeof field === 'object' && !Array.isArray(field) && 'status' in field) {
    return field.status === REPORT_STATUSES.AVAILABLE ? field.value : null;
  }
  return field ?? null;
}

/**
 * Validates and formats one of the 5 Android Build hardware identifier rows
 * with explicit status codes, collection source, and API level metadata.
 */
function resolveHardwareIdentifierRow({
  spec,
  hwIdRes,
  nativeRes,
  nativeIdentity,
  deviceApiLevel,
}) {
  const effectiveApiLevel =
    typeof hwIdRes?.apiLevel === 'number' && Number.isFinite(hwIdRes.apiLevel)
      ? hwIdRes.apiLevel
      : deviceApiLevel;

  const buildMeta = (statusCode, fieldObj = null) => ({
    statusCode,
    source:
      fieldObj && typeof fieldObj === 'object' && typeof fieldObj.source === 'string'
        ? fieldObj.source
        : hwIdRes?.source || ANDROID_BUILD_SOURCE,
    apiLevel:
      fieldObj && typeof fieldObj === 'object' && typeof fieldObj.apiLevel === 'number'
        ? fieldObj.apiLevel
        : effectiveApiLevel,
    minApiLevel: spec.minApiLevel,
    androidProperty:
      fieldObj && typeof fieldObj === 'object' && typeof fieldObj.property === 'string'
        ? fieldObj.property
        : spec.property,
  });

  if (Platform.OS !== 'android') {
    return createReportRow(
      spec.label,
      REPORT_STATUSES.UNSUPPORTED_API,
      `${spec.property} is Android-only`,
      buildMeta('unsupported_api')
    );
  }

  let field = null;
  if (hwIdRes?.available) {
    if (hwIdRes.error) {
      return createReportRow(
        spec.label,
        REPORT_STATUSES.COLLECTION_FAILED,
        hwIdRes.error,
        buildMeta('collection_failed')
      );
    }
    field = hwIdRes.data?.[spec.key] ?? null;
  } else if (nativeRes?.available) {
    if (nativeRes.error) {
      return createReportRow(
        spec.label,
        REPORT_STATUSES.COLLECTION_FAILED,
        nativeRes.error,
        buildMeta('collection_failed')
      );
    }
    field = nativeIdentity?.[spec.key] ?? null;
  } else {
    const fallbackField = hwIdRes?.data?.[spec.key] ?? null;
    return createReportRow(
      spec.label,
      REPORT_STATUSES.REQUIRES_DEV_BUILD,
      fallbackField?.detail || 'Expo Go does not bundle DiagnoInspector native Android Build API',
      buildMeta('requires_development_build', fallbackField)
    );
  }

  if (field === undefined || field === null) {
    return createReportRow(
      spec.label,
      REPORT_STATUSES.COLLECTION_FAILED,
      `${spec.property} field omitted by native module`,
      buildMeta('collection_failed')
    );
  }

  const isFieldObj = typeof field === 'object' && !Array.isArray(field);
  const fieldApiLevel =
    isFieldObj && typeof field.apiLevel === 'number' && Number.isFinite(field.apiLevel)
      ? field.apiLevel
      : effectiveApiLevel;
  const rawStatusCode = isFieldObj && typeof field.statusCode === 'string' ? field.statusCode : null;
  const rawStatus =
    isFieldObj && typeof field.status === 'string' ? normalizeReportStatus(field.status) : null;
  const rawDetail =
    isFieldObj && typeof field.detail === 'string' && field.detail.trim() !== ''
      ? field.detail.trim()
      : null;
  const rawValue = isFieldObj ? ('value' in field ? field.value : null) : field;

  if (
    rawStatusCode === 'unsupported_api' ||
    rawStatus === REPORT_STATUSES.UNSUPPORTED_API ||
    (typeof fieldApiLevel === 'number' && fieldApiLevel < spec.minApiLevel)
  ) {
    return createReportRow(
      spec.label,
      REPORT_STATUSES.UNSUPPORTED_API,
      rawDetail || `${spec.property} requires Android API ${spec.minApiLevel}+`,
      buildMeta('unsupported_api', field)
    );
  }

  if (rawStatusCode === 'collection_failed' || rawStatus === REPORT_STATUSES.COLLECTION_FAILED) {
    return createReportRow(
      spec.label,
      REPORT_STATUSES.COLLECTION_FAILED,
      rawDetail || `Unexpected exception reading ${spec.property}`,
      buildMeta('collection_failed', field)
    );
  }

  const trimmedVal =
    rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();

  if (rawStatusCode === 'unknown_value' || trimmedVal.toLowerCase() === 'unknown') {
    return createReportRow(
      spec.label,
      REPORT_STATUSES.OEM_RESTRICTED,
      rawDetail || `${spec.property} returned Android Build.UNKNOWN ('unknown')`,
      buildMeta('unknown_value', field)
    );
  }

  if (
    rawStatusCode === 'unavailable' ||
    (rawStatus !== null && rawStatus !== REPORT_STATUSES.AVAILABLE) ||
    trimmedVal === ''
  ) {
    const resolvedStatus =
      rawStatus && rawStatus !== REPORT_STATUSES.AVAILABLE
        ? rawStatus
        : REPORT_STATUSES.OEM_RESTRICTED;
    return createReportRow(
      spec.label,
      resolvedStatus,
      rawDetail || `${spec.property} returned null or empty by firmware`,
      buildMeta(rawStatusCode || 'unavailable', field)
    );
  }

  return createReportRow(
    spec.label,
    REPORT_STATUSES.AVAILABLE,
    trimmedVal,
    buildMeta('available', field)
  );
}

function formatDeviceType(value) {
  const types = Device.DeviceType;
  const typeNames = {
    [types.UNKNOWN]: 'Unknown',
    [types.PHONE]: 'Phone (Heuristic)',
    [types.TABLET]: 'Tablet (Heuristic)',
    [types.DESKTOP]: 'Desktop',
    [types.TV]: 'TV',
  };
  return typeNames[value] ?? NOT_AVAILABLE;
}

function formatBatteryState(value) {
  const states = Battery.BatteryState;
  const stateNames = {
    [states.UNKNOWN]: 'Unknown',
    [states.UNPLUGGED]: 'Not charging',
    [states.CHARGING]: 'Charging',
    [states.FULL]: 'Full',
    [states.NOT_CHARGING]: 'Connected, not charging',
  };
  return stateNames[value] ?? NOT_AVAILABLE;
}

function formatBrightnessMode(value) {
  const modes = Brightness.BrightnessMode;
  const modeNames = {
    [modes.UNKNOWN]: 'Unknown',
    [modes.AUTOMATIC]: 'Automatic',
    [modes.MANUAL]: 'Manual',
  };
  return modeNames[value] ?? NOT_AVAILABLE;
}

function formatOrientation(value) {
  const map = {
    [ScreenOrientation.Orientation.UNKNOWN]: 'Unknown',
    [ScreenOrientation.Orientation.PORTRAIT_UP]: 'Portrait Up',
    [ScreenOrientation.Orientation.PORTRAIT_DOWN]: 'Portrait Down',
    [ScreenOrientation.Orientation.LANDSCAPE_LEFT]: 'Landscape Left',
    [ScreenOrientation.Orientation.LANDSCAPE_RIGHT]: 'Landscape Right',
  };
  return map[value] ?? NOT_AVAILABLE;
}

function formatOrientationLock(value) {
  const map = {
    [ScreenOrientation.OrientationLock.DEFAULT]: 'Default',
    [ScreenOrientation.OrientationLock.ALL]: 'All',
    [ScreenOrientation.OrientationLock.PORTRAIT]: 'Portrait',
    [ScreenOrientation.OrientationLock.PORTRAIT_UP]: 'Portrait Up',
    [ScreenOrientation.OrientationLock.PORTRAIT_DOWN]: 'Portrait Down',
    [ScreenOrientation.OrientationLock.LANDSCAPE]: 'Landscape',
    [ScreenOrientation.OrientationLock.LANDSCAPE_LEFT]: 'Landscape Left',
    [ScreenOrientation.OrientationLock.LANDSCAPE_RIGHT]: 'Landscape Right',
    [ScreenOrientation.OrientationLock.OTHER]: 'Other',
    [ScreenOrientation.OrientationLock.UNKNOWN]: 'Unknown',
  };
  return map[value] ?? NOT_AVAILABLE;
}

function formatAuthTypes(types) {
  if (!Array.isArray(types) || types.length === 0) {
    return null;
  }
  const labels = {
    [LocalAuthentication.AuthenticationType.FINGERPRINT]: 'Fingerprint',
    [LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION]: 'Facial Recognition',
    [LocalAuthentication.AuthenticationType.IRIS]: 'Iris',
  };
  return types.map((t) => labels[t] || `Type ${t}`).join(', ');
}

function formatSecurityLevel(level) {
  const map = {
    [LocalAuthentication.SecurityLevel.NONE]: 'None',
    [LocalAuthentication.SecurityLevel.SECRET]: 'PIN / Pattern / Password',
    [LocalAuthentication.SecurityLevel.BIOMETRIC_WEAK]: 'Biometric (Weak / Class 2)',
    [LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG]: 'Biometric (Strong / Class 3)',
  };
  return map[level] ?? NOT_AVAILABLE;
}

function formatWeekday(weekday) {
  const names = {
    1: 'Sunday',
    2: 'Monday',
    3: 'Tuesday',
    4: 'Wednesday',
    5: 'Thursday',
    6: 'Friday',
    7: 'Saturday',
  };
  return names[weekday] ?? NOT_AVAILABLE;
}

function formatExecutionEnvironment(env, expoGo) {
  const suffix = expoGo ? ' (Expo Go)' : '';
  const labels = {
    storeClient: `Store / Client${suffix}`,
    standalone: 'Standalone Build',
    bare: 'Bare / Development Build',
  };
  return labels[env] || displayValue(env);
}

const ABI_64_BITS = new Set(['arm64-v8a', 'x86_64', 'riscv64', 'mips64']);
const ABI_32_BITS = new Set(['armeabi-v7a', 'armeabi', 'x86', 'mips']);

async function readMediaLibraryRows(inExpoGo) {
  const result = await safeProbe('Media library (Photos & Videos)', () =>
    MediaLibrary.getPermissionsAsync(false, ['photo', 'video'])
  );

  if (result.ok) {
    return [rowFromValue('Media library', result.value, formatPermissionResponse)];
  }

  const msg = String(result.error || '').toLowerCase();
  if (inExpoGo || msg.includes('expo go')) {
    const audioPerm = await safeProbe('Media library (Audio)', () =>
      MediaLibrary.getPermissionsAsync(false, ['audio'])
    );

    let audioRow;
    if (audioPerm.ok) {
      audioRow = rowFromProbe('Media library (Audio)', audioPerm, formatPermissionResponse);
    } else {
      const audioMsg = String(audioPerm.error || '').toLowerCase();
      if (
        inExpoGo &&
        (audioMsg.includes('not declared in androidmanifest') ||
          audioMsg.includes('expo go') ||
          audioMsg.includes('permission'))
      ) {
        audioRow = createReportRow(
          'Media library (Audio)',
          REPORT_STATUSES.REQUIRES_DEV_BUILD,
          'Expo Go host manifest omits READ_MEDIA_AUDIO permission',
          { errorDetails: audioPerm.error }
        );
      } else {
        audioRow = rowFromProbe('Media library (Audio)', audioPerm, formatPermissionResponse);
      }
    }

    return [
      createReportRow(
        'Media library (Photos & Videos)',
        REPORT_STATUSES.REQUIRES_DEV_BUILD,
        'Expo Go on Android restricts photo/video permission inspection',
        { errorDetails: result.error }
      ),
      audioRow,
    ];
  }

  return [
    createReportRow(
      'Media library',
      REPORT_STATUSES.COLLECTION_FAILED,
      result.error || 'Permission check failed',
      { errorDetails: result.error || 'Permission check failed' }
    ),
  ];
}

function buildBrightnessRow(label, probe, options = {}) {
  const { usingSystemBrightness = null, resolvedSystemText = null, isAdaptiveMode = false } = options;

  if (!probe.ok) {
    const msg = String(probe.error || '').toLowerCase();
    if (
      isAdaptiveMode &&
      (msg.includes('screen_auto_brightness_adj') || msg.includes('settingnotfound'))
    ) {
      return createReportRow(
        label,
        REPORT_STATUSES.OEM_RESTRICTED,
        'Adaptive Brightness omits screen_auto_brightness_adj in Expo Go',
        { errorDetails: probe.error }
      );
    }
    return createReportRow(label, REPORT_STATUSES.COLLECTION_FAILED, probe.error, {
      errorDetails: probe.error,
    });
  }
  const level = probe.value;
  if (typeof level !== 'number' || !Number.isFinite(level)) {
    return createReportRow(label, REPORT_STATUSES.OEM_RESTRICTED, 'Brightness value unavailable');
  }
  if (level <= -0.02) {
    if (label === 'Current brightness' && usingSystemBrightness === true) {
      return rowAvailable(
        label,
        resolvedSystemText
          ? `Following system (${resolvedSystemText})`
          : 'Following system (No per-app window override)'
      );
    }
    return createReportRow(
      label,
      REPORT_STATUSES.OEM_RESTRICTED,
      'System returned override unavailable (-1 / Auto)'
    );
  }
  if (level > 1.5) {
    return createReportRow(
      label,
      REPORT_STATUSES.OEM_RESTRICTED,
      `Unsupported OEM brightness scale (raw ${Math.round(level * 100)}%)`
    );
  }
  return rowAvailable(label, formatBrightness(level));
}

function buildBatteryLevelRow(availProbe, levelProbe) {
  if (!availProbe.ok) {
    return createReportRow('Battery level', REPORT_STATUSES.COLLECTION_FAILED, availProbe.error);
  }
  if (availProbe.value === false) {
    return createReportRow(
      'Battery level',
      REPORT_STATUSES.UNSUPPORTED_HARDWARE,
      'Battery API unsupported on this hardware'
    );
  }
  if (!levelProbe.ok) {
    return createReportRow('Battery level', REPORT_STATUSES.COLLECTION_FAILED, levelProbe.error);
  }
  const level = levelProbe.value;
  if (typeof level !== 'number' || !Number.isFinite(level) || level < 0) {
    return createReportRow(
      'Battery level',
      REPORT_STATUSES.UNSUPPORTED_HARDWARE,
      'Battery level unsupported by device HAL'
    );
  }
  if (level > 1.05) {
    return createReportRow(
      'Battery level',
      REPORT_STATUSES.OEM_RESTRICTED,
      `Out-of-range battery reading (${level})`
    );
  }
  return rowAvailable('Battery level', `${Math.min(100, Math.max(0, Math.round(level * 100)))}%`);
}

function buildBatteryDependentRow(label, availProbe, propProbe, formatter) {
  if (!availProbe.ok) {
    return createReportRow(label, REPORT_STATUSES.COLLECTION_FAILED, availProbe.error);
  }
  if (availProbe.value === false) {
    return createReportRow(
      label,
      REPORT_STATUSES.UNSUPPORTED_HARDWARE,
      'Battery API unsupported on this hardware'
    );
  }
  return rowFromProbe(label, propProbe, formatter);
}

/**
 * Collects device diagnostics across 18 categories using supported Expo & native Android APIs
 * with explicit 9-state status classification (Available, Requires Development Build, Permission Required,
 * Restricted by Android, Unsupported Hardware, Unsupported API, OEM Restricted, Collection Failed, Not Tested).
 */
export async function createDeviceReport() {
  const now = new Date();
  const inExpoGo = isRunningInExpoGo();
  const deviceApiLevel =
    Platform.OS === 'android'
      ? typeof Device.platformApiLevel === 'number' && Number.isFinite(Device.platformApiLevel)
        ? Device.platformApiLevel
        : typeof Platform.Version === 'number' && Number.isFinite(Platform.Version)
          ? Platform.Version
          : null
      : null;

  const getNetworkState = cacheAsync(() => Network.getNetworkStateAsync());
  const getNetInfoState = cacheAsync(() => NetInfo.fetch());
  const getCellularPermission = cacheAsync(() => Cellular.getPermissionsAsync());
  const getLocationPermission = cacheAsync(() => Location.getForegroundPermissionsAsync());
  const getBatteryAvailable = cacheAsync(() => Battery.isAvailableAsync());
  const getBatteryLevel = cacheAsync(async () => {
    const supported = await getBatteryAvailable();
    if (!supported) return null;
    return Battery.getBatteryLevelAsync();
  });

  const screen = Dimensions.get('screen');
  const win = Dimensions.get('window');
  const pixelRatio = PixelRatio.get();
  const fontScale = PixelRatio.getFontScale();

  const [
    nativeRes,
    hwIdRes,
    gpuInfo,
    featuresProbe,
    netInfoProbe,
    networkProbe,
    ipProbe,
    airplaneProbe,
    cellularPermProbe,
    locationPermProbe,
    batteryAvailProbe,
    batteryLevelProbe,
    batteryStateProbe,
    lowPowerProbe,
    batteryOptProbe,
    freeDiskProbe,
    totalDiskProbe,
    locationProvidersProbe,
    sensorProbes,
    accessibilityProbes,
    biometricProbes,
    displayProbes,
    brightnessProbes,
    appProbes,
    permissionProbes,
    btPermProbe,
    hingeProbe,
    mediaPermissionRows,
    uptimeProbe,
    maxHeapProbe,
    rootedProbe,
    cameraPermProbe,
    androidIdProbe,
    installTimeProbe,
  ] = await Promise.all([
    collectNativeDiagnostics(),
    collectHardwareIdentifiers(deviceApiLevel),
    inspectGpuInfo(),
    safeProbe('Platform features', async () => {
      if (Platform.OS !== 'android') return [];
      const list = await Device.getPlatformFeaturesAsync();
      return (Array.isArray(list) ? list : []).filter((f) => typeof f === 'string' && f.length > 0);
    }),
    safeProbe('NetInfo state', getNetInfoState),
    safeProbe('Network state', getNetworkState),
    safeProbe('IPv4 address', () => Network.getIpAddressAsync()),
    safeProbe('Airplane mode', () =>
      Platform.OS === 'android' ? Network.isAirplaneModeEnabledAsync() : null
    ),
    safeProbe('Cellular permission', getCellularPermission),
    safeProbe('Location foreground permission', getLocationPermission),
    safeProbe('Battery availability', getBatteryAvailable),
    safeProbe('Battery level', getBatteryLevel),
    safeProbe('Battery state', async () => ((await getBatteryAvailable()) ? Battery.getBatteryStateAsync() : null)),
    safeProbe('Low power mode', async () => ((await getBatteryAvailable()) ? Battery.isLowPowerModeEnabledAsync() : null)),
    safeProbe('Battery optimization', () =>
      Platform.OS === 'android' ? Battery.isBatteryOptimizationEnabledAsync() : null
    ),
    safeProbe('Free disk space', async () => Paths.availableDiskSpace),
    safeProbe('Total disk capacity', async () => Paths.totalDiskSpace),
    safeProbe('Location providers', () => Location.getProviderStatusAsync()),
    Promise.all([
      safeProbe('Accelerometer', () => Accelerometer.isAvailableAsync()),
      safeProbe('Gyroscope', () => Gyroscope.isAvailableAsync()),
      safeProbe('Magnetometer', () => Magnetometer.isAvailableAsync()),
      safeProbe('Barometer', () => Barometer.isAvailableAsync()),
      safeProbe('Light sensor', () => LightSensor.isAvailableAsync()),
      safeProbe('Pedometer', () => Pedometer.isAvailableAsync()),
      safeProbe('Device motion', () => DeviceMotion.isAvailableAsync()),
    ]),
    Promise.all([
      safeProbe('Screen reader', () => AccessibilityInfo.isScreenReaderEnabled()),
      safeProbe('Accessibility service', () =>
        Platform.OS === 'android' ? AccessibilityInfo.isAccessibilityServiceEnabled() : null
      ),
      safeProbe('Reduce motion', () => AccessibilityInfo.isReduceMotionEnabled()),
      safeProbe('High text contrast', () =>
        Platform.OS === 'android' ? AccessibilityInfo.isHighTextContrastEnabled() : null
      ),
      safeProbe('Invert colors', () => AccessibilityInfo.isInvertColorsEnabled()),
      safeProbe('Grayscale', () => AccessibilityInfo.isGrayscaleEnabled()),
      safeProbe('Recommended timeout', () =>
        Platform.OS === 'android' ? AccessibilityInfo.getRecommendedTimeoutMillis(3000) : null
      ),
    ]),
    Promise.all([
      safeProbe('Biometric hardware', () => LocalAuthentication.hasHardwareAsync()),
      safeProbe('Biometric types', () => LocalAuthentication.supportedAuthenticationTypesAsync()),
      safeProbe('Biometrics enrolled', () => LocalAuthentication.isEnrolledAsync()),
      safeProbe('Enrolled security level', () => LocalAuthentication.getEnrolledLevelAsync()),
    ]),
    Promise.all([
      safeProbe('Screen orientation', () => ScreenOrientation.getOrientationAsync()),
      safeProbe('Orientation lock', () => ScreenOrientation.getOrientationLockAsync()),
    ]),
    Promise.all([
      safeProbe('Brightness mode', () =>
        Platform.OS === 'android' ? Brightness.getSystemBrightnessModeAsync() : null
      ),
      safeProbe('Current brightness', () => Brightness.getBrightnessAsync()),
      safeProbe('System brightness', () =>
        Platform.OS === 'android' ? Brightness.getSystemBrightnessAsync() : null
      ),
      safeProbe('Using system brightness', () =>
        Platform.OS === 'android' ? Brightness.isUsingSystemBrightnessAsync() : null
      ),
    ]),
    Promise.all([
      safeProbe('Last update time', () => Application.getLastUpdateTimeAsync()),
      safeProbe('Install referrer', () =>
        Platform.OS === 'android' ? Application.getInstallReferrerAsync() : null
      ),
      safeProbe('WebView user agent', () => Constants.getWebViewUserAgentAsync()),
    ]),
    Promise.all([
      safeProbe('Location background perm', () => Location.getBackgroundPermissionsAsync()),
      safeProbe('Motion activity perm', () => Location.getMotionActivityPermissionsAsync()),
      safeProbe('Audio recording perm', () => getRecordingPermissionsAsync()),
      safeProbe('Brightness write perm', () => Brightness.getPermissionsAsync()),
    ]),
    safeProbe('Bluetooth Connect perm', async () => {
      if (Platform.OS !== 'android' || Platform.Version < 31 || inExpoGo) {
        return null;
      }
      return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
    }),
    safeProbe('Hinge state', async () => ({
      available: Boolean(Hinge.isAvailable()),
      state: Hinge.isAvailable() ? Hinge.getHinge() : null,
    })),
    readMediaLibraryRows(inExpoGo),
    safeProbe('Uptime', () => Device.getUptimeAsync()),
    safeProbe('Max JVM memory', () => Device.getMaxMemoryAsync()),
    safeProbe('Rooted heuristic', () => Device.isRootedExperimentalAsync()),
    safeProbe('Camera perm', () => Camera.getCameraPermissionsAsync()),
    safeProbe('Android ID', async () =>
      Platform.OS === 'android' ? Application.getAndroidId() : null
    ),
    safeProbe('Installation time', () => Application.getInstallationTimeAsync()),
  ]);

  const nativeAvailable = nativeRes.available && nativeRes.data !== null;
  const nativeData = nativeRes.data || {};

  const featuresSet = new Set(featuresProbe.ok && Array.isArray(featuresProbe.value) ? featuresProbe.value : []);
  const featureCatalogReady = Platform.OS === 'android' && featuresProbe.ok && featuresSet.size > 0;
  const hasFeature = (flag) => featuresSet.has(flag);
  const missingFeature = (flag) => featureCatalogReady && !featuresSet.has(flag);

  // 1. Device Identity
  const nativeIdentity = nativeData.identityAndOs || {};
  const deviceSection = {
    id: 'device',
    title: 'Device Identity',
    group: 'core',
    rows: [
      rowFromValue('Brand', Device.brand),
      rowFromValue('Manufacturer', Device.manufacturer),
      rowFromValue('Model name', Device.modelName),
      rowFromValue('Device name', Device.deviceName),
      rowFromValue('Design name (codename)', Device.designName),
      rowFromValue('Product name', Device.productName),
      rowFromValue('Device type', Device.deviceType, formatDeviceType),
      rowFromValue('Physical device', Device.isDevice),
      typeof Device.deviceYearClass === 'number' &&
      Number.isFinite(Device.deviceYearClass) &&
      Device.deviceYearClass > 0
        ? rowAvailable('Device year class', `${Device.deviceYearClass} (Estimated)`)
        : createReportRow(
            'Device year class',
            REPORT_STATUSES.OEM_RESTRICTED,
            'Unknown device profile in Year Class table'
          ),
      ...HARDWARE_IDENTIFIER_SPECS.map((spec) =>
        resolveHardwareIdentifierRow({
          spec,
          hwIdRes,
          nativeRes,
          nativeIdentity,
          deviceApiLevel,
        })
      ),
      resolveNativeField('Baseband / radio version', nativeRes, nativeIdentity, 'radioVersion', displayValue, {
        expoGoResolve: () =>
          missingFeature('android.hardware.telephony')
            ? createReportRow(
                'Baseband / radio version',
                REPORT_STATUSES.UNSUPPORTED_HARDWARE,
                'Device has no cellular baseband radio'
              )
            : null,
      }),
      createReportRow(
        'Hardware serial',
        REPORT_STATUSES.RESTRICTED_BY_ANDROID,
        'Build.getSerial() requires READ_PRIVILEGED_PHONE_STATE on Android 10+'
      ),
    ],
  };

  // 2. Hardware Capabilities & Peripherals
  const nativeHw = nativeData.hardware || {};
  const hingeAvailable = hingeProbe.ok ? hingeProbe.value?.available : false;
  const hingeState = hingeProbe.ok ? hingeProbe.value?.state : null;

  const hardwareSection = {
    id: 'hardware',
    title: 'Hardware Capabilities',
    group: 'hardware',
    rows: [
      nativeAvailable
        ? resolveNativeField('NFC hardware', nativeRes, nativeHw, 'nfcPresent')
        : rowFromValue('NFC hardware', hasFeature('android.hardware.nfc')),
      resolveNativeField('NFC enabled', nativeRes, nativeHw, 'nfcEnabled', displayValue, {
        expoGoResolve: () =>
          missingFeature('android.hardware.nfc')
            ? createReportRow(
                'NFC enabled',
                REPORT_STATUSES.UNSUPPORTED_HARDWARE,
                'Device has no NFC adapter'
              )
            : null,
      }),
      rowFromValue('NFC HCE', hasFeature('android.hardware.nfc.hce')),
      nativeAvailable
        ? resolveNativeField('Bluetooth', nativeRes, nativeHw, 'bluetoothPresent')
        : rowFromValue('Bluetooth', hasFeature('android.hardware.bluetooth')),
      rowFromValue('Bluetooth LE', hasFeature('android.hardware.bluetooth_le')),
      resolveNativeField('Bluetooth enabled', nativeRes, nativeHw, 'bluetoothEnabled', displayValue, {
        expoGoResolve: () =>
          missingFeature('android.hardware.bluetooth')
            ? createReportRow(
                'Bluetooth enabled',
                REPORT_STATUSES.UNSUPPORTED_HARDWARE,
                'Device has no Bluetooth adapter'
              )
            : null,
      }),
      rowFromValue('USB Host (OTG)', hasFeature('android.hardware.usb.host')),
      rowFromValue('USB Accessory', hasFeature('android.hardware.usb.accessory')),
      resolveNativeField(
        'Connected USB devices',
        nativeRes,
        nativeHw,
        'usbDevices',
        (list) => (Array.isArray(list) ? (list.length > 0 ? list.join(', ') : 'None connected') : NOT_AVAILABLE),
        {
          expoGoResolve: () =>
            missingFeature('android.hardware.usb.host')
              ? createReportRow(
                  'Connected USB devices',
                  REPORT_STATUSES.UNSUPPORTED_HARDWARE,
                  'Device does not support USB Host (OTG)'
                )
              : null,
        }
      ),
      rowFromValue('Wi-Fi Direct', hasFeature('android.hardware.wifi.direct')),
      rowFromValue('Wi-Fi Aware', hasFeature('android.hardware.wifi.aware')),
      rowFromValue('eSIM (eUICC)', hasFeature('android.hardware.telephony.euicc')),
      rowFromValue('IR blaster', hasFeature('android.hardware.consumerir')),
      rowFromValue('Ultra-Wideband (UWB)', hasFeature('android.hardware.uwb')),
      rowFromValue('Vulkan hardware', hasFeature('android.hardware.vulkan.level')),
      hingeProbe.ok
        ? rowFromValue('Foldable hinge API', hingeAvailable)
        : createReportRow('Foldable hinge API', REPORT_STATUSES.COLLECTION_FAILED, hingeProbe.error),
      !hingeProbe.ok
        ? createReportRow('Foldable hinge state', REPORT_STATUSES.COLLECTION_FAILED, hingeProbe.error)
        : hingeState
          ? rowAvailable('Foldable hinge state', `${hingeState.status} (${Math.round(hingeState.angle)}°)`)
          : hingeAvailable
            ? rowAvailable('Foldable hinge state', 'Unspanned / angle unavailable')
            : createReportRow(
                'Foldable hinge state',
                REPORT_STATUSES.UNSUPPORTED_HARDWARE,
                'Not a foldable device with hinge sensor'
              ),
      featuresProbe.ok
        ? featuresSet.size > 0
          ? rowAvailable('Declared OS feature flags', String(featuresSet.size))
          : createReportRow(
              'Declared OS feature flags',
              REPORT_STATUSES.UNSUPPORTED_API,
              'Platform feature list unavailable'
            )
        : createReportRow(
            'Declared OS feature flags',
            REPORT_STATUSES.COLLECTION_FAILED,
            featuresProbe.error
          ),
    ],
  };

  // 3. CPU & Processor
  const nativeCpuMem = nativeData.cpuAndMemory || {};
  const deviceAbis = Array.isArray(Device.supportedCpuArchitectures)
    ? Device.supportedCpuArchitectures.filter((a) => typeof a === 'string' && a.trim() !== '')
    : null;
  const resolveAbiFallback = (label, bitSet, emptyLabel) => () => {
    if (!deviceAbis || deviceAbis.length === 0) return null;
    const filtered = deviceAbis.filter((abi) => bitSet.has(abi));
    return rowAvailable(label, filtered.length > 0 ? filtered.join(', ') : emptyLabel, {
      source: 'expo-device (Build.SUPPORTED_ABIS)',
      isLive: false,
    });
  };

  const cpuSection = {
    id: 'cpu',
    title: 'CPU & Processor',
    group: 'hardware',
    rows: [
      rowFromValue('Supported CPU ABIs', Device.supportedCpuArchitectures),
      resolveNativeField(
        '64-bit ABIs',
        nativeRes,
        nativeIdentity,
        'supported64BitAbis',
        (arr) => (Array.isArray(arr) ? (arr.length > 0 ? arr.join(', ') : 'None (32-bit only)') : NOT_AVAILABLE),
        { expoGoResolve: resolveAbiFallback('64-bit ABIs', ABI_64_BITS, 'None (32-bit only)') }
      ),
      resolveNativeField(
        '32-bit ABIs',
        nativeRes,
        nativeIdentity,
        'supported32BitAbis',
        (arr) => (Array.isArray(arr) ? (arr.length > 0 ? arr.join(', ') : 'None (64-bit only)') : NOT_AVAILABLE),
        { expoGoResolve: resolveAbiFallback('32-bit ABIs', ABI_32_BITS, 'None (64-bit only)') }
      ),
      resolveNativeField('SoC manufacturer', nativeRes, nativeIdentity, 'socManufacturer'),
      resolveNativeField('SoC model', nativeRes, nativeIdentity, 'socModel'),
      resolveNativeField('Logical CPU cores', nativeRes, nativeCpuMem, 'cpuCoreCount'),
      resolveNativeField('Thermal status', nativeRes, nativeCpuMem, 'thermalStatus'),
      resolveNativeField('Thermal headroom', nativeRes, nativeCpuMem, 'thermalHeadroom', (v) =>
        typeof v === 'number' && Number.isFinite(v)
          ? v === 0
            ? '0% of threshold (At thermal limit)'
            : `${Math.round(v * 100)}% of threshold`
          : NOT_AVAILABLE
      ),
      resolveNativeField('Sustained performance mode', nativeRes, nativeCpuMem, 'sustainedPerformanceSupported'),
      resolveNativeField('Doze / device idle mode', nativeRes, nativeCpuMem, 'deviceIdleMode'),
      createReportRow(
        'Per-core CPU clocks & /proc/cpuinfo',
        REPORT_STATUSES.RESTRICTED_BY_ANDROID,
        'SELinux blocks /sys cpufreq sysfs reads; Android offers no public CPU MHz SDK API'
      ),
    ],
  };

  // 4. RAM & Memory
  const memorySection = {
    id: 'memory',
    title: 'RAM & Memory',
    group: 'hardware',
    rows: [
      rowFromValue('Total RAM', Device.totalMemory, formatDataSize),
      rowFromValue('Total RAM (bytes)', Device.totalMemory, formatExactBytes),
      rowFromProbe('App JVM max heap', maxHeapProbe, formatDataSize),
      resolveNativeField('Live available RAM', nativeRes, nativeCpuMem, 'availMemBytes', formatDataSize),
      resolveNativeField('Live used RAM (derived)', nativeRes, nativeCpuMem, 'usedMemBytes', formatDataSize),
      resolveNativeField('Low-memory warning state', nativeRes, nativeCpuMem, 'lowMemory'),
      resolveNativeField('Low-memory threshold', nativeRes, nativeCpuMem, 'lowMemThresholdBytes', formatDataSize),
      nativeAvailable
        ? resolveNativeField('Low-RAM device class', nativeRes, nativeCpuMem, 'isLowRamDevice')
        : rowFromValue('Low-RAM device class', hasFeature('android.hardware.ram.low')),
      resolveNativeField('App process PSS memory', nativeRes, nativeCpuMem, 'processPssKb', (kb) =>
        typeof kb === 'number' && Number.isFinite(kb) && kb > 0 ? formatDataSize(kb * 1024) : NOT_AVAILABLE
      ),
      resolveNativeField('App memory breakdown', nativeRes, nativeCpuMem, 'processMemoryBreakdown', (b) => {
        if (!b || typeof b !== 'object') return NOT_AVAILABLE;
        const parts = [];
        if (typeof b.javaHeapKb === 'number') parts.push(`Java ${formatDataSize(b.javaHeapKb * 1024)}`);
        if (typeof b.nativeHeapKb === 'number') parts.push(`Native ${formatDataSize(b.nativeHeapKb * 1024)}`);
        if (typeof b.graphicsKb === 'number') parts.push(`Graphics ${formatDataSize(b.graphicsKb * 1024)}`);
        if (typeof b.codeKb === 'number') parts.push(`Code ${formatDataSize(b.codeKb * 1024)}`);
        if (typeof b.stackKb === 'number') parts.push(`Stack ${formatDataSize(b.stackKb * 1024)}`);
        return parts.length > 0 ? parts.join(' · ') : NOT_AVAILABLE;
      }),
      createReportRow(
        'Hardware RAM type / kernel /proc/meminfo',
        REPORT_STATUSES.RESTRICTED_BY_ANDROID,
        'SELinux restricts raw /proc/meminfo; Android has no public API for LPDDR speed/type'
      ),
    ],
  };

  // 5. Internal & External Storage
  const rawTotalDisk = totalDiskProbe.ok ? totalDiskProbe.value : null;
  const rawFreeDisk = freeDiskProbe.ok ? freeDiskProbe.value : null;
  const validTotalDisk =
    typeof rawTotalDisk === 'number' && Number.isFinite(rawTotalDisk) && rawTotalDisk > 0;
  const validFreeDisk =
    typeof rawFreeDisk === 'number' && Number.isFinite(rawFreeDisk) && rawFreeDisk >= 0;
  const validDiskPair = validTotalDisk && validFreeDisk && rawFreeDisk <= rawTotalDisk;
  const usedDiskBytes = validDiskPair ? rawTotalDisk - rawFreeDisk : null;
  const usedDiskPct = validDiskPair ? Math.round((usedDiskBytes / rawTotalDisk) * 100) : null;
  const freeDiskPct = validDiskPair ? Math.round((rawFreeDisk / rawTotalDisk) * 100) : null;
  const nativeStorage = nativeData.storage || {};

  const storageSection = {
    id: 'storage',
    title: 'Storage',
    group: 'hardware',
    rows: [
      totalDiskProbe.ok
        ? rowFromValue('Total capacity', rawTotalDisk, formatDataSize, REPORT_STATUSES.COLLECTION_FAILED, 'Disk capacity invalid')
        : createReportRow('Total capacity', REPORT_STATUSES.COLLECTION_FAILED, totalDiskProbe.error),
      freeDiskProbe.ok
        ? validFreeDisk
          ? rowAvailable(
              'Available space',
              freeDiskPct !== null ? `${formatDataSize(rawFreeDisk)} (${freeDiskPct}%)` : formatDataSize(rawFreeDisk)
            )
          : createReportRow('Available space', REPORT_STATUSES.COLLECTION_FAILED, 'Free space reading invalid')
        : createReportRow('Available space', REPORT_STATUSES.COLLECTION_FAILED, freeDiskProbe.error),
      !totalDiskProbe.ok || !freeDiskProbe.ok
        ? createReportRow('Used space', REPORT_STATUSES.COLLECTION_FAILED, totalDiskProbe.error || freeDiskProbe.error)
        : usedDiskPct !== null
          ? rowAvailable('Used space', `${formatDataSize(usedDiskBytes)} (${usedDiskPct}%)`)
          : createReportRow('Used space', REPORT_STATUSES.COLLECTION_FAILED, 'Unable to compute used disk space'),
      rowFromProbe('Available space (bytes)', freeDiskProbe, formatExactBytes, REPORT_STATUSES.COLLECTION_FAILED),
      rowFromProbe('Total capacity (bytes)', totalDiskProbe, formatExactBytes, REPORT_STATUSES.COLLECTION_FAILED),
      resolveNativeField('System partition total', nativeRes, nativeStorage, 'systemTotalBytes', formatDataSize),
      resolveNativeField('System partition free', nativeRes, nativeStorage, 'systemFreeBytes', formatDataSize),
      resolveNativeField('Storage volumes (SD / USB)', nativeRes, nativeStorage, 'volumes', (list) => {
        if (!Array.isArray(list)) return NOT_AVAILABLE;
        if (list.length === 0) return 'No mounted volumes reported';
        return list
          .map((v) => {
            const kind = v.isRemovable ? 'Removable' : v.isPrimary ? 'Primary' : 'Secondary';
            const sizePart =
              typeof v.totalBytes === 'number'
                ? ` — ${formatDataSize(v.freeBytes)} free / ${formatDataSize(v.totalBytes)}`
                : v.sizeNote
                  ? ` — ${v.sizeNote}`
                  : '';
            return `${v.description || kind} (${kind}, ${v.state}${sizePart})`;
          })
          .join('; ');
      }),
      resolveNativeField('Own app code size', nativeRes, nativeStorage, 'appBytes', formatDataSize),
      resolveNativeField('Own app data size', nativeRes, nativeStorage, 'dataBytes', formatDataSize),
      resolveNativeField('Own app cache size', nativeRes, nativeStorage, 'cacheBytes', formatDataSize),
    ],
  };

  // 6. Battery Diagnostics
  const nativeBattery = nativeData.battery || {};
  const rawBatteryLevel = batteryAvailProbe.ok && batteryAvailProbe.value ? batteryLevelProbe.value : null;

  const batterySection = {
    id: 'battery',
    title: 'Battery Diagnostics',
    group: 'hardware',
    rows: [
      buildBatteryLevelRow(batteryAvailProbe, batteryLevelProbe),
      buildBatteryDependentRow('Charging state', batteryAvailProbe, batteryStateProbe, formatBatteryState),
      buildBatteryDependentRow('Low power mode', batteryAvailProbe, lowPowerProbe, displayValue),
      Platform.OS === 'android'
        ? rowFromProbe('Battery optimization active', batteryOptProbe)
        : createReportRow('Battery optimization active', REPORT_STATUSES.UNSUPPORTED_API, 'Android only'),
      resolveNativeField('Battery present', nativeRes, nativeBattery, 'present'),
      resolveNativeField('Power source', nativeRes, nativeBattery, 'powerSource'),
      resolveNativeField('Charging HAL active', nativeRes, nativeBattery, 'isCharging', displayValue, {
        expoGoResolve: () => {
          if (!batteryAvailProbe.ok) {
            return createReportRow(
              'Charging HAL active',
              REPORT_STATUSES.COLLECTION_FAILED,
              batteryAvailProbe.error,
              { errorDetails: batteryAvailProbe.error }
            );
          }
          if (batteryAvailProbe.value === false) {
            return createReportRow(
              'Charging HAL active',
              REPORT_STATUSES.UNSUPPORTED_HARDWARE,
              'Battery API unsupported on this hardware'
            );
          }
          if (!batteryStateProbe.ok) {
            return null;
          }
          const st = batteryStateProbe.value;
          if (st === Battery.BatteryState.CHARGING || st === Battery.BatteryState.FULL) {
            return rowAvailable('Charging HAL active', 'Yes', {
              source: 'expo-battery (BatteryState)',
              isLive: true,
            });
          }
          if (st === Battery.BatteryState.UNPLUGGED || st === Battery.BatteryState.NOT_CHARGING) {
            return rowAvailable('Charging HAL active', 'No', {
              source: 'expo-battery (BatteryState)',
              isLive: true,
            });
          }
          return null;
        },
      }),
      resolveNativeField('Estimated time to full', nativeRes, nativeBattery, 'chargeTimeRemainingMs', (v) =>
        typeof v === 'string' ? v : formatDurationMs(v)
      ),
      resolveNativeField('Battery health', nativeRes, nativeBattery, 'health'),
      resolveNativeField('Temperature', nativeRes, nativeBattery, 'temperatureC', (t) =>
        typeof t === 'number' && Number.isFinite(t) ? `${t.toFixed(1)} °C` : NOT_AVAILABLE
      ),
      resolveNativeField('Voltage', nativeRes, nativeBattery, 'voltageMv', (v) =>
        typeof v === 'number' && Number.isFinite(v) ? `${v} mV` : NOT_AVAILABLE
      ),
      resolveNativeField('Battery chemistry', nativeRes, nativeBattery, 'technology'),
      resolveNativeField('Remaining charge counter', nativeRes, nativeBattery, 'chargeCounterMicroAh', (u) =>
        typeof u === 'number' && Number.isFinite(u) ? `${Math.round(u / 1000)} mAh` : NOT_AVAILABLE
      ),
      resolveNativeField('Instantaneous current', nativeRes, nativeBattery, 'currentNowMicroA', (u) =>
        typeof u === 'number' && Number.isFinite(u) ? `${Math.round(u / 1000)} mA` : NOT_AVAILABLE
      ),
      resolveNativeField('Average current', nativeRes, nativeBattery, 'currentAverageMicroA', (u) =>
        typeof u === 'number' && Number.isFinite(u) ? `${Math.round(u / 1000)} mA` : NOT_AVAILABLE
      ),
      resolveNativeField('Energy counter', nativeRes, nativeBattery, 'energyCounterNwh', (nwh) =>
        typeof nwh === 'number' && Number.isFinite(nwh) ? `${(nwh / 1_000_000).toFixed(2)} mWh` : NOT_AVAILABLE
      ),
      resolveNativeField('Charge cycle count (API 34+)', nativeRes, nativeBattery, 'cycleCount'),
    ],
  };

  // 7. Display & Graphics
  const nativeDisplay = nativeData.display || {};
  const [orientationProbe, orientationLockProbe] = displayProbes;
  const [brightModeProbe, currBrightProbe, sysBrightProbe, usingSysBrightProbe] = brightnessProbes;
  const isAdaptiveBrightMode =
    brightModeProbe.ok && brightModeProbe.value === Brightness.BrightnessMode.AUTOMATIC;
  const usingSysBrightFlag = usingSysBrightProbe.ok ? usingSysBrightProbe.value : null;
  const systemBrightnessRow =
    Platform.OS !== 'android'
      ? createReportRow('System brightness', REPORT_STATUSES.UNSUPPORTED_API, 'Android only')
      : nativeRes.available && nativeDisplay?.systemBrightness !== undefined
        ? resolveNativeField('System brightness', nativeRes, nativeDisplay, 'systemBrightness')
        : buildBrightnessRow('System brightness', sysBrightProbe, {
            isAdaptiveMode: isAdaptiveBrightMode,
          });
  const currentBrightnessRow = buildBrightnessRow('Current brightness', currBrightProbe, {
    usingSystemBrightness: usingSysBrightFlag,
    resolvedSystemText:
      systemBrightnessRow.status === REPORT_STATUSES.AVAILABLE ? systemBrightnessRow.value : null,
    isAdaptiveMode: isAdaptiveBrightMode,
  });
  const gpuError = gpuInfo?.error || null;
  const buildGpuRow = (label, val, format = displayValue) =>
    gpuError
      ? createReportRow(label, REPORT_STATUSES.COLLECTION_FAILED, gpuError)
      : rowFromValue(label, val, format, REPORT_STATUSES.OEM_RESTRICTED, 'GL parameter omitted by GPU driver');

  const displaySection = {
    id: 'display',
    title: 'Display & Graphics',
    group: 'hardware',
    rows: [
      rowAvailable(
        'Screen width (pixels)',
        Number.isFinite(screen.width) && Number.isFinite(pixelRatio)
          ? `${Math.round(screen.width * pixelRatio)} px`
          : NOT_AVAILABLE
      ),
      rowAvailable(
        'Screen height (pixels)',
        Number.isFinite(screen.height) && Number.isFinite(pixelRatio)
          ? `${Math.round(screen.height * pixelRatio)} px`
          : NOT_AVAILABLE
      ),
      rowAvailable(
        'Logical screen size',
        Number.isFinite(screen.width) && Number.isFinite(screen.height)
          ? `${Math.round(screen.width)} × ${Math.round(screen.height)} dp`
          : NOT_AVAILABLE
      ),
      rowAvailable(
        'App window size',
        Number.isFinite(win.width) && Number.isFinite(win.height)
          ? `${Math.round(win.width)} × ${Math.round(win.height)} dp`
          : NOT_AVAILABLE
      ),
      rowAvailable('Pixel ratio', Number.isFinite(pixelRatio) ? `${pixelRatio}x` : NOT_AVAILABLE),
      rowAvailable('Font scale', Number.isFinite(fontScale) ? `${fontScale.toFixed(2)}x` : NOT_AVAILABLE),
      rowFromProbe('Orientation', orientationProbe, formatOrientation),
      rowFromProbe('Orientation lock', orientationLockProbe, formatOrientationLock),
      rowFromValue('System color scheme', Appearance.getColorScheme()),
      rowFromValue('RTL layout active', I18nManager.isRTL),
      Platform.OS === 'android'
        ? rowFromProbe('Brightness mode', brightModeProbe, formatBrightnessMode)
        : createReportRow('Brightness mode', REPORT_STATUSES.UNSUPPORTED_API, 'Android only'),
      currentBrightnessRow,
      systemBrightnessRow,
      Platform.OS === 'android'
        ? rowFromProbe('Using system brightness', usingSysBrightProbe)
        : createReportRow('Using system brightness', REPORT_STATUSES.UNSUPPORTED_API, 'Android only'),
      buildGpuRow('GPU vendor (OpenGL ES)', gpuInfo?.vendor),
      buildGpuRow('GPU renderer', gpuInfo?.renderer),
      buildGpuRow('OpenGL ES / WebGL version', gpuInfo?.version),
      buildGpuRow('GLSL version', gpuInfo?.shadingLanguageVersion),
      buildGpuRow('Max GL texture size', gpuInfo?.maxTextureSize, (s) =>
        typeof s === 'number' && Number.isFinite(s) && s > 0 ? `${s} px` : NOT_AVAILABLE
      ),
      resolveNativeField('Refresh rate', nativeRes, nativeDisplay, 'refreshRateHz', (hz) =>
        typeof hz === 'number' && Number.isFinite(hz) ? `${hz.toFixed(1)} Hz` : NOT_AVAILABLE
      ),
      resolveNativeField('Supported display modes', nativeRes, nativeDisplay, 'supportedModes'),
      resolveNativeField('HDR display', nativeRes, nativeDisplay, 'isHdr'),
      resolveNativeField('Supported HDR formats', nativeRes, nativeDisplay, 'hdrTypes'),
      resolveNativeField('Wide color gamut', nativeRes, nativeDisplay, 'isWideColorGamut'),
      resolveNativeField('Physical DPI', nativeRes, nativeDisplay, 'densityDpi', (dpi) => {
        if (typeof dpi !== 'number') return NOT_AVAILABLE;
        const x = getAvailableFieldValue(nativeDisplay, 'xdpi');
        const y = getAvailableFieldValue(nativeDisplay, 'ydpi');
        if (typeof x === 'number' && typeof y === 'number') {
          return `${dpi} dpi (X ${Math.round(x)} / Y ${Math.round(y)} ppi)`;
        }
        return `${dpi} dpi`;
      }),
      resolveNativeField('Estimated diagonal size', nativeRes, nativeDisplay, 'estimatedDiagonalInches', (inch) =>
        typeof inch === 'number' && Number.isFinite(inch) ? `${inch.toFixed(2)} in (Estimated)` : NOT_AVAILABLE
      ),
    ],
  };

  // 8. Network & Wi-Fi
  const netInfoState = netInfoProbe.ok ? netInfoProbe.value : null;
  const networkState = networkProbe.ok ? networkProbe.value : null;
  const netDetails = netInfoState?.details || {};
  const nativeNet = nativeData.network || {};
  const cleanBssid =
    typeof netDetails.bssid === 'string' &&
    netDetails.bssid !== '02:00:00:00:00:00' &&
    netDetails.bssid.trim() !== ''
      ? netDetails.bssid
      : null;
  const locationPerm = locationPermProbe.ok ? locationPermProbe.value : null;
  const isConnected = networkState?.isConnected ?? netInfoState?.isConnected;
  const effectiveType = networkState?.type ?? netInfoState?.type;
  const onWifi = netInfoState?.type === 'wifi' || effectiveType === 'WIFI';
  const wifiMissingHw = missingFeature('android.hardware.wifi');

  const buildWifiIdentityRow = (label, resolvedVal) => {
    if (wifiMissingHw) {
      return createReportRow(label, REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'Device has no Wi-Fi hardware');
    }
    if (!onWifi) {
      return rowAvailable(label, 'Inactive (Not connected to Wi-Fi)');
    }
    if (resolvedVal) {
      return rowAvailable(label, resolvedVal);
    }
    if (!locationPerm?.granted) {
      return createReportRow(
        label,
        REPORT_STATUSES.PERMISSION_REQUIRED,
        'Requires Fine Location permission & device Location ON'
      );
    }
    if (inExpoGo) {
      return createReportRow(
        label,
        REPORT_STATUSES.REQUIRES_DEV_BUILD,
        'Ensure Location toggle is ON; Expo Go restricts Wi-Fi SSID/BSSID access'
      );
    }
    return createReportRow(
      label,
      REPORT_STATUSES.RESTRICTED_BY_ANDROID,
      'Masked (Ensure Location/GPS toggle is ON)'
    );
  };

  const buildIpRow = () => {
    if (!ipProbe.ok) {
      return createReportRow('IPv4 address', REPORT_STATUSES.COLLECTION_FAILED, ipProbe.error);
    }
    const ip = typeof ipProbe.value === 'string' ? ipProbe.value.trim() : '';
    if (!ip || ip === '0.0.0.0') {
      return isConnected === false
        ? rowAvailable('IPv4 address', 'None (Offline)')
        : rowAvailable('IPv4 address', 'None assigned (IPv6-only or offline)');
    }
    return rowAvailable('IPv4 address', ip);
  };

  const networkSection = {
    id: 'network',
    title: 'Network & Wi-Fi',
    group: 'connectivity',
    rows: [
      !networkProbe.ok && !netInfoProbe.ok
        ? createReportRow('Connection type', REPORT_STATUSES.COLLECTION_FAILED, networkProbe.error || netInfoProbe.error)
        : rowFromValue('Connection type', effectiveType, formatNetworkType),
      rowFromValue('Connected', isConnected),
      rowFromValue('Internet reachable', networkState?.isInternetReachable ?? netInfoState?.isInternetReachable),
      buildIpRow(),
      onWifi
        ? rowFromValue('Subnet mask', netDetails.subnet, displayValue, REPORT_STATUSES.OEM_RESTRICTED, 'Subnet mask unavailable')
        : rowAvailable('Subnet mask', 'Inactive (Not connected to Wi-Fi)'),
      isConnected
        ? rowFromValue('Metered / expensive network', netDetails.isConnectionExpensive)
        : rowAvailable('Metered / expensive network', 'Not applicable (Offline)'),
      wifiMissingHw
        ? createReportRow('Wi-Fi adapter enabled', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'Device has no Wi-Fi hardware')
        : rowFromValue('Wi-Fi adapter enabled', netInfoState?.isWifiEnabled),
      Platform.OS === 'android'
        ? rowFromProbe('Airplane mode', airplaneProbe)
        : createReportRow('Airplane mode', REPORT_STATUSES.UNSUPPORTED_API, 'Android only'),
      buildWifiIdentityRow('Wi-Fi SSID', netDetails.ssid),
      buildWifiIdentityRow('Wi-Fi BSSID', cleanBssid),
      wifiMissingHw
        ? createReportRow('Wi-Fi signal strength (%)', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No Wi-Fi hardware')
        : onWifi
          ? typeof netDetails.strength === 'number'
            ? rowAvailable('Wi-Fi signal strength (%)', `${netDetails.strength}%`)
            : createReportRow('Wi-Fi signal strength (%)', REPORT_STATUSES.OEM_RESTRICTED, 'Strength unavailable')
          : rowAvailable('Wi-Fi signal strength (%)', 'Inactive (Not connected to Wi-Fi)'),
      wifiMissingHw
        ? createReportRow('Wi-Fi frequency', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No Wi-Fi hardware')
        : onWifi
          ? rowFromValue('Wi-Fi frequency', netDetails.frequency, formatFrequencyMhz, REPORT_STATUSES.OEM_RESTRICTED, 'Frequency unavailable')
          : rowAvailable('Wi-Fi frequency', 'Inactive (Not connected to Wi-Fi)'),
      wifiMissingHw
        ? createReportRow('Wi-Fi link speed (Tx / Rx)', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No Wi-Fi hardware')
        : onWifi
          ? typeof netDetails.linkSpeed === 'number'
            ? rowAvailable(
                'Wi-Fi link speed (Tx / Rx)',
                `${netDetails.linkSpeed} Mbps` +
                  (typeof netDetails.txLinkSpeed === 'number' && typeof netDetails.rxLinkSpeed === 'number'
                    ? ` (Tx ${netDetails.txLinkSpeed} / Rx ${netDetails.rxLinkSpeed} Mbps)`
                    : '')
              )
            : createReportRow('Wi-Fi link speed (Tx / Rx)', REPORT_STATUSES.OEM_RESTRICTED, 'Link speed unavailable')
          : rowAvailable('Wi-Fi link speed (Tx / Rx)', 'Inactive (Not connected to Wi-Fi)'),
      resolveNativeField('Supported Wi-Fi bands & standards', nativeRes, nativeNet, 'wifiCapabilities', displayValue, {
        expoGoResolve: () =>
          wifiMissingHw
            ? createReportRow('Supported Wi-Fi bands & standards', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No Wi-Fi hardware')
            : null,
      }),
      resolveNativeField('Wi-Fi standard', nativeRes, nativeNet, 'wifiStandard', displayValue, {
        expoGoResolve: () =>
          wifiMissingHw
            ? createReportRow('Wi-Fi standard', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No Wi-Fi hardware')
            : !onWifi
              ? rowAvailable('Wi-Fi standard', 'Inactive (Not connected to Wi-Fi)')
              : null,
      }),
      resolveNativeField(
        'Wi-Fi RSSI',
        nativeRes,
        nativeNet,
        'wifiRssiDbm',
        (v) => (typeof v === 'string' ? v : formatDbm(v)),
        {
          expoGoResolve: () =>
            wifiMissingHw
              ? createReportRow('Wi-Fi RSSI', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No Wi-Fi hardware')
              : !onWifi
                ? rowAvailable('Wi-Fi RSSI', 'Inactive (Not connected to Wi-Fi)')
                : null,
        }
      ),
      resolveNativeField('Network interface', nativeRes, nativeNet, 'interfaceName'),
      resolveNativeField('DNS servers', nativeRes, nativeNet, 'dnsServers'),
      resolveNativeField('IPv6 addresses', nativeRes, nativeNet, 'ipv6Addresses'),
      resolveNativeField('Interface MTU', nativeRes, nativeNet, 'mtu', (m) =>
        typeof m === 'string' ? m : m ? `${m} bytes` : NOT_AVAILABLE
      ),
      resolveNativeField('Estimated link speed (Down / Up)', nativeRes, nativeNet, 'downstreamKbps', (down) => {
        if (typeof down === 'string') return down;
        if (typeof down !== 'number') return NOT_AVAILABLE;
        const up = getAvailableFieldValue(nativeNet, 'upstreamKbps');
        return typeof up === 'number'
          ? `${(down / 1000).toFixed(1)} / ${(up / 1000).toFixed(1)} Mbps`
          : `${(down / 1000).toFixed(1)} Mbps down`;
      }),
      resolveNativeField('Data Saver state', nativeRes, nativeNet, 'restrictBackgroundStatus'),
      resolveNativeField('VPN active', nativeRes, nativeNet, 'isVpn'),
      createReportRow(
        'Hardware Wi-Fi MAC',
        REPORT_STATUSES.RESTRICTED_BY_ANDROID,
        'Masked to 02:00:00:00:00:00 for ordinary apps on Android 6–15'
      ),
    ],
  };

  // 9. SIM & Cellular
  const nativeCell = nativeData.cellular || {};
  const cellularPerm = cellularPermProbe.ok ? cellularPermProbe.value : null;
  const noTelephonyHw = missingFeature('android.hardware.telephony');

  const [carrierProbe, isoProbe, mccProbe, mncProbe, cellGenProbe] = await Promise.all([
    safeProbe('Carrier name', () => Cellular.getCarrierNameAsync()),
    safeProbe('ISO country code', () => Cellular.getIsoCountryCodeAsync()),
    safeProbe('MCC', () => Cellular.getMobileCountryCodeAsync()),
    safeProbe('MNC', () => Cellular.getMobileNetworkCodeAsync()),
    safeProbe('Cellular generation', () => Cellular.getCellularGenerationAsync()),
  ]);

  const rawCarrier = carrierProbe.ok ? carrierProbe.value : null;
  const nativeOperator = getAvailableFieldValue(nativeCell, 'networkOperatorName');
  const carrierFinal =
    rawCarrier ||
    netDetails.carrier ||
    (nativeOperator && nativeOperator !== 'No registered carrier' ? nativeOperator : null);

  const buildCellularGenRow = () => {
    if (noTelephonyHw) {
      return createReportRow(
        'Cellular generation',
        REPORT_STATUSES.UNSUPPORTED_HARDWARE,
        'Device has no cellular telephony hardware'
      );
    }
    if (!cellGenProbe.ok) {
      return createReportRow('Cellular generation', REPORT_STATUSES.COLLECTION_FAILED, cellGenProbe.error);
    }
    const genMap = {
      [Cellular.CellularGeneration.CELLULAR_2G]: '2G',
      [Cellular.CellularGeneration.CELLULAR_3G]: '3G',
      [Cellular.CellularGeneration.CELLULAR_4G]: '4G',
      [Cellular.CellularGeneration.CELLULAR_5G]: '5G',
    };
    if (genMap[cellGenProbe.value]) {
      return rowAvailable('Cellular generation', genMap[cellGenProbe.value]);
    }
    if (typeof netDetails.cellularGeneration === 'string' && netDetails.cellularGeneration.trim() !== '') {
      return rowAvailable('Cellular generation', netDetails.cellularGeneration.toUpperCase());
    }
    if (cellularPerm && !cellularPerm.granted) {
      return createReportRow(
        'Cellular generation',
        REPORT_STATUSES.PERMISSION_REQUIRED,
        'Requires READ_PHONE_STATE permission'
      );
    }
    return rowAvailable('Cellular generation', 'No active cellular data or SIM');
  };

  const buildSimTextRow = (label, probe, transform = displayValue, missingText = 'No ready SIM') => {
    if (noTelephonyHw) {
      return createReportRow(label, REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'Device has no cellular hardware');
    }
    if (!probe.ok) {
      return createReportRow(label, REPORT_STATUSES.COLLECTION_FAILED, probe.error);
    }
    const val = probe.value ? transform(probe.value) : null;
    if (!val || val === NOT_AVAILABLE) {
      return rowAvailable(label, missingText);
    }
    return rowAvailable(label, val);
  };

  const noTelephonyExpoFallback = (label) => () =>
    noTelephonyHw
      ? createReportRow(label, REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'Device has no cellular hardware')
      : null;

  const cellularSection = {
    id: 'cellular',
    title: 'SIM & Cellular',
    group: 'connectivity',
    rows: [
      noTelephonyHw
        ? createReportRow('Carrier name', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'Device has no cellular hardware')
        : !carrierProbe.ok && !carrierFinal
          ? createReportRow('Carrier name', REPORT_STATUSES.COLLECTION_FAILED, carrierProbe.error)
          : rowAvailable('Carrier name', carrierFinal || 'No ready SIM or carrier'),
      buildSimTextRow('ISO country code', isoProbe, (s) => String(s).trim().toUpperCase()),
      buildSimTextRow('Mobile country code (MCC)', mccProbe),
      buildSimTextRow('Mobile network code (MNC)', mncProbe),
      buildCellularGenRow(),
      resolveNativeField('Active modem slots', nativeRes, nativeCell, 'activeModemCount', displayValue, {
        expoGoResolve: noTelephonyExpoFallback('Active modem slots'),
      }),
      resolveNativeField('Voice / SMS capable', nativeRes, nativeCell, 'voiceCapable', (voice) => {
        if (typeof voice !== 'boolean') return NOT_AVAILABLE;
        const sms = getAvailableFieldValue(nativeCell, 'smsCapable');
        return `Voice: ${voice ? 'Yes' : 'No'}${typeof sms === 'boolean' ? ` · SMS: ${sms ? 'Yes' : 'No'}` : ''}`;
      }, {
        expoGoResolve: noTelephonyExpoFallback('Voice / SMS capable'),
      }),
      resolveNativeField('Cellular data state', nativeRes, nativeCell, 'dataState', displayValue, {
        expoGoResolve: noTelephonyExpoFallback('Cellular data state'),
      }),
      resolveNativeField('Roaming', nativeRes, nativeCell, 'isNetworkRoaming', displayValue, {
        expoGoResolve: noTelephonyExpoFallback('Roaming'),
      }),
      resolveNativeField('Active SIM / eSIM profiles', nativeRes, nativeCell, 'subscriptions', (list) => {
        if (!Array.isArray(list)) return NOT_AVAILABLE;
        if (list.length === 0) return 'No active SIM inserted';
        return list
          .map(
            (s) =>
              `SIM ${Number(s.slotIndex) + 1}: ${s.carrierName || s.displayName || 'Unknown'}${
                s.isEmbedded ? ' (eSIM)' : ''
              }`
          )
          .join('; ');
      }, {
        expoGoResolve: noTelephonyExpoFallback('Active SIM / eSIM profiles'),
      }),
      resolveNativeField('Serving cell type', nativeRes, nativeCell, 'servingCellType', displayValue, {
        expoGoResolve: noTelephonyExpoFallback('Serving cell type'),
      }),
      resolveNativeField('Signal quality level (0–4)', nativeRes, nativeCell, 'signalLevel', (v) =>
        typeof v === 'number' ? `${v} / 4` : typeof v === 'string' ? v : NOT_AVAILABLE, {
          expoGoResolve: noTelephonyExpoFallback('Signal quality level (0–4)'),
        }
      ),
      resolveNativeField('Signal strength (dBm)', nativeRes, nativeCell, 'signalDbm', formatDbm, {
        expoGoResolve: noTelephonyExpoFallback('Signal strength (dBm)'),
      }),
      createReportRow(
        'IMEI / IMSI / ICCID',
        REPORT_STATUSES.RESTRICTED_BY_ANDROID,
        'Requires READ_PRIVILEGED_PHONE_STATE on Android 10+'
      ),
    ],
  };

  // 10. Sensors Inventory
  const [accelProbe, gyroProbe, magProbe, baroProbe, lightProbe, pedoProbe, motionProbe] = sensorProbes;
  const nativeSensors = nativeData.sensors || {};
  const formatSensorRow = (label, probe) =>
    probe.ok
      ? rowFromValue(label, Boolean(probe.value))
      : createReportRow(label, REPORT_STATUSES.COLLECTION_FAILED, probe.error);

  const sensorsSection = {
    id: 'sensors',
    title: 'Sensors Inventory',
    group: 'sensors_media',
    rows: [
      formatSensorRow('Accelerometer', accelProbe),
      formatSensorRow('Gyroscope', gyroProbe),
      formatSensorRow('Magnetometer (Compass)', magProbe),
      formatSensorRow('Barometer (Pressure)', baroProbe),
      formatSensorRow('Ambient Light Sensor', lightProbe),
      formatSensorRow('Pedometer (Step Counter)', pedoProbe),
      formatSensorRow('Device Motion (Fusion)', motionProbe),
      rowFromValue('Hinge Angle Sensor', Boolean(hingeAvailable)),
      resolveNativeField('Total hardware sensors', nativeRes, nativeSensors, 'totalCount'),
      resolveNativeField('Wake-up sensors', nativeRes, nativeSensors, 'wakeUpCount'),
      resolveNativeField('Full native sensor list', nativeRes, nativeSensors, 'sensors', (list) => {
        if (!Array.isArray(list)) return NOT_AVAILABLE;
        if (list.length === 0) return 'No hardware sensors reported';
        return list.map((s) => `${s.name} (${s.vendor})`).join(', ');
      }),
    ],
  };

  // 11. Camera Hardware
  const nativeCameras = nativeData.cameras || {};
  const cameraMissingHw = missingFeature('android.hardware.camera.any');
  const lensesFieldValue = getAvailableFieldValue(nativeCameras, 'lenses');
  const cameraSummaryRows = Array.isArray(lensesFieldValue)
    ? lensesFieldValue.map((cam) => {
        const mp = typeof cam.megapixels === 'number' ? `${cam.megapixels.toFixed(1)} MP` : 'Unknown MP';
        const focal = Array.isArray(cam.focalLengthsMm) && cam.focalLengthsMm.length > 0 ? `${cam.focalLengthsMm[0]}mm` : '';
        const aperture = Array.isArray(cam.apertures) && cam.apertures.length > 0 ? `f/${cam.apertures[0]}` : '';
        const physCount = typeof cam.physicalCameraCount === 'number' && cam.physicalCameraCount > 0
          ? `${cam.physicalCameraCount} physical`
          : null;
        const extras = [
          mp,
          cam.pixelArray,
          cam.sensorSizeMm,
          aperture,
          focal,
          cam.hardwareLevel,
          cam.supportsOis ? 'OIS' : null,
          cam.supportsRaw ? 'RAW' : null,
          cam.hasFlash ? 'Flash' : null,
          physCount,
        ]
          .filter(Boolean)
          .join(' · ');
        return rowAvailable(`Camera ${cam.id} (${cam.facing})`, extras);
      })
    : [
        resolveNativeField('Per-lens Camera2 specs', nativeRes, nativeCameras, 'lenses', displayValue, {
          expoGoResolve: () =>
            cameraMissingHw
              ? createReportRow(
                  'Per-lens Camera2 specs',
                  REPORT_STATUSES.UNSUPPORTED_HARDWARE,
                  'Device reports no camera hardware'
                )
              : null,
        }),
      ];

  const cameraSection = {
    id: 'camera',
    title: 'Camera Hardware',
    group: 'sensors_media',
    rows: [
      rowFromValue('Camera hardware present', hasFeature('android.hardware.camera.any')),
      rowFromValue('Front camera present', hasFeature('android.hardware.camera.front')),
      rowFromValue('Flash supported', hasFeature('android.hardware.camera.flash')),
      rowFromValue('Autofocus supported', hasFeature('android.hardware.camera.autofocus')),
      rowFromValue('RAW capture capability', hasFeature('android.hardware.camera.capability.raw')),
      rowFromValue('Concurrent multi-camera', hasFeature('android.hardware.camera.concurrent')),
      rowFromValue('ML Kit barcode scanner', CameraView.isModernBarcodeScannerAvailable),
      rowFromValue('ML Kit document scanner', CameraView.isDocumentScannerAvailable),
      ...cameraSummaryRows,
    ],
  };

  // 12. Android OS & Accessibility
  const [a11yReader, a11yService, a11yMotion, a11yContrast, a11yInvert, a11yGray, a11yTimeout] = accessibilityProbes;
  const [, , webViewUaProbe] = appProbes;

  const osSection = {
    id: 'os',
    title: 'Android OS & Accessibility',
    group: 'system_security',
    rows: [
      rowFromValue('OS name', Device.osName || Platform.OS),
      rowFromValue('OS version', Device.osVersion),
      Platform.OS === 'android'
        ? rowFromValue('Platform API level', Device.platformApiLevel)
        : createReportRow('Platform API level', REPORT_STATUSES.UNSUPPORTED_API, 'Android only'),
      rowFromValue('OS build ID (Display)', Device.osBuildId),
      rowFromValue('Internal build ID', Device.osInternalBuildId),
      rowFromValue('Build fingerprint', Device.osBuildFingerprint),
      rowFromProbe('System uptime', uptimeProbe, formatDurationMs),
      resolveNativeField('Security patch level', nativeRes, nativeIdentity, 'securityPatch'),
      resolveNativeField('Build type & tags', nativeRes, nativeIdentity, 'buildTypeAndTags'),
      resolveNativeField('Build codename & incremental', nativeRes, nativeIdentity, 'codename', (c) => {
        const inc = getAvailableFieldValue(nativeIdentity, 'incremental');
        return inc ? `${c} (${inc})` : c;
      }),
      resolveNativeField('Kernel release', nativeRes, nativeIdentity, 'kernelRelease'),
      resolveNativeField('Kernel architecture', nativeRes, nativeIdentity, 'kernelMachine'),
      resolveNativeField('Kernel build string', nativeRes, nativeIdentity, 'kernelVersion'),
      resolveNativeField('Java / ART VM version', nativeRes, nativeIdentity, 'javaVmVersion'),
      rowFromProbe('Screen reader (TalkBack)', a11yReader),
      Platform.OS === 'android'
        ? rowFromProbe('Accessibility service active', a11yService)
        : createReportRow('Accessibility service active', REPORT_STATUSES.UNSUPPORTED_API, 'Android only'),
      rowFromProbe('Reduce motion', a11yMotion),
      Platform.OS === 'android'
        ? rowFromProbe('High text contrast', a11yContrast)
        : createReportRow('High text contrast', REPORT_STATUSES.UNSUPPORTED_API, 'Android only'),
      rowFromProbe('Invert colors', a11yInvert),
      rowFromProbe('Grayscale display', a11yGray),
      Platform.OS === 'android'
        ? rowFromProbe('Accessibility timeout', a11yTimeout, (ms) =>
            typeof ms === 'number' && Number.isFinite(ms) ? `${ms} ms` : NOT_AVAILABLE
          )
        : createReportRow('Accessibility timeout', REPORT_STATUSES.UNSUPPORTED_API, 'Android only'),
      rowFromProbe('WebView user agent', webViewUaProbe),
    ],
  };

  // 13. Application Information
  const [lastUpdateProbe, installReferrerProbe] = appProbes;
  const nativeApp = nativeData.application || {};
  const nativeInstallerPackage = getAvailableFieldValue(nativeApp, 'installerPackage');

  const buildInstallReferrerRow = () => {
    if (Platform.OS !== 'android') {
      return createReportRow('Play install referrer', REPORT_STATUSES.UNSUPPORTED_API, 'Android only');
    }
    if (installReferrerProbe.ok) {
      return installReferrerProbe.value
        ? rowAvailable('Play install referrer', String(installReferrerProbe.value))
        : rowAvailable('Play install referrer', 'None (Direct / non-Play install)');
    }
    if (
      typeof nativeInstallerPackage === 'string' &&
      !nativeInstallerPackage.includes('com.android.vending')
    ) {
      return rowAvailable('Play install referrer', 'Not applicable (Direct / non-Play install)', {
        source: 'PackageManager / expo-application',
      });
    }
    if (inExpoGo) {
      return createReportRow(
        'Play install referrer',
        REPORT_STATUSES.REQUIRES_DEV_BUILD,
        'Expo Go host limits app-specific Play Install Referrer queries',
        { errorDetails: installReferrerProbe.error }
      );
    }
    const errText = String(installReferrerProbe.error || '');
    const errLower = errText.toLowerCase();
    if (
      errLower.includes('unavailable') ||
      errLower.includes('not supported') ||
      errLower.includes('feature_not_supported')
    ) {
      return createReportRow(
        'Play install referrer',
        REPORT_STATUSES.UNSUPPORTED_API,
        'Play Store Install Referrer unavailable for this build',
        { errorDetails: errText }
      );
    }
    return createReportRow(
      'Play install referrer',
      REPORT_STATUSES.COLLECTION_FAILED,
      errText || 'Play Store Install Referrer query failed',
      { errorDetails: errText || 'Play Store Install Referrer query failed' }
    );
  };

  const appSection = {
    id: 'application',
    title: 'Application',
    group: 'system_security',
    rows: [
      rowAvailable('Execution environment', formatExecutionEnvironment(Constants.executionEnvironment, inExpoGo)),
      Constants.expoVersion
        ? rowAvailable('Expo Go version', String(Constants.expoVersion))
        : rowAvailable('Expo Go version', 'Not applicable (Standalone / Dev Build)'),
      rowFromValue('Debug mode (__DEV__)', Constants.debugMode),
      rowFromValue('App name', Application.applicationName),
      rowFromValue(
        'Application ID (Package)',
        inExpoGo && Application.applicationId
          ? `${Application.applicationId} (Expo Go host)`
          : Application.applicationId
      ),
      rowFromValue('App version', Application.nativeApplicationVersion),
      rowFromValue('Build version', Application.nativeBuildVersion),
      Platform.OS === 'android'
        ? rowFromProbe('Android ID (SSAID)', androidIdProbe)
        : createReportRow('Android ID (SSAID)', REPORT_STATUSES.UNSUPPORTED_API, 'Android only'),
      rowFromProbe('Installation time', installTimeProbe, formatTimestamp),
      rowFromProbe('Last update time', lastUpdateProbe, formatTimestamp),
      buildInstallReferrerRow(),
      resolveNativeField('Target SDK version', nativeRes, nativeApp, 'targetSdkVersion'),
      resolveNativeField('Min SDK version', nativeRes, nativeApp, 'minSdkVersion'),
      resolveNativeField('Installer package', nativeRes, nativeApp, 'installerPackage'),
      resolveNativeField('Signing cert SHA-256', nativeRes, nativeApp, 'signingCertSha256'),
      resolveNativeField('Safe mode boot', nativeRes, nativeApp, 'isSafeModeBoot'),
    ],
  };

  // 14. Location & Environment
  const locProviders = locationProvidersProbe.ok ? locationProvidersProbe.value : null;
  const locationSection = {
    id: 'location',
    title: 'Location & Environment',
    group: 'connectivity',
    rows: [
      locationProvidersProbe.ok
        ? rowFromValue('Location services enabled', locProviders?.locationServicesEnabled)
        : createReportRow('Location services enabled', REPORT_STATUSES.COLLECTION_FAILED, locationProvidersProbe.error),
      locationProvidersProbe.ok
        ? rowFromValue('GPS provider available', locProviders?.gpsAvailable)
        : createReportRow('GPS provider available', REPORT_STATUSES.COLLECTION_FAILED, locationProvidersProbe.error),
      locationProvidersProbe.ok
        ? rowFromValue('Network location provider', locProviders?.networkAvailable)
        : createReportRow('Network location provider', REPORT_STATUSES.COLLECTION_FAILED, locationProvidersProbe.error),
      locationProvidersProbe.ok
        ? rowFromValue('Passive location provider', locProviders?.passiveAvailable)
        : createReportRow('Passive location provider', REPORT_STATUSES.COLLECTION_FAILED, locationProvidersProbe.error),
      locationProvidersProbe.ok
        ? rowFromValue('Background location mode', locProviders?.backgroundModeEnabled)
        : createReportRow('Background location mode', REPORT_STATUSES.COLLECTION_FAILED, locationProvidersProbe.error),
      createReportRow(
        'Live GPS & compass fix',
        REPORT_STATUSES.NOT_TESTED,
        'Tap Check GPS & Heading below to run an active fix'
      ),
      lightProbe.ok && lightProbe.value === false
        ? createReportRow('Ambient light (live)', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No ambient light sensor')
        : createReportRow(
            'Ambient light (live)',
            REPORT_STATUSES.NOT_TESTED,
            'Use Live Sensor Stream panel to sample in lux'
          ),
      baroProbe.ok && baroProbe.value === false
        ? createReportRow('Barometric pressure (live)', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No barometer sensor')
        : createReportRow(
            'Barometric pressure (live)',
            REPORT_STATUSES.NOT_TESTED,
            'Use Live Sensor Stream panel to sample in hPa'
          ),
    ],
  };

  // 15. Audio & Multimedia
  const nativeMedia = nativeData.multimedia || {};
  const audioMissingOut = missingFeature('android.hardware.audio.output');
  const audioMissingMic = missingFeature('android.hardware.microphone');

  const audioSection = {
    id: 'audio',
    title: 'Audio & Multimedia',
    group: 'sensors_media',
    rows: [
      rowFromValue('Audio output hardware', hasFeature('android.hardware.audio.output')),
      rowFromValue('Low-latency audio', hasFeature('android.hardware.audio.low_latency')),
      rowFromValue('Pro audio feature', hasFeature('android.hardware.audio.pro')),
      rowFromValue('Microphone hardware', hasFeature('android.hardware.microphone')),
      resolveNativeField(
        'Audio output devices',
        nativeRes,
        nativeMedia,
        'audioOutputs',
        (list) => (Array.isArray(list) ? (list.length > 0 ? list.join(', ') : 'None detected') : NOT_AVAILABLE),
        {
          expoGoResolve: () =>
            audioMissingOut
              ? createReportRow(
                  'Audio output devices',
                  REPORT_STATUSES.UNSUPPORTED_HARDWARE,
                  'No audio output hardware declared'
                )
              : null,
        }
      ),
      resolveNativeField(
        'Audio input devices',
        nativeRes,
        nativeMedia,
        'audioInputs',
        (list) => (Array.isArray(list) ? (list.length > 0 ? list.join(', ') : 'None detected') : NOT_AVAILABLE),
        {
          expoGoResolve: () =>
            audioMissingMic
              ? createReportRow(
                  'Audio input devices',
                  REPORT_STATUSES.UNSUPPORTED_HARDWARE,
                  'No microphone hardware declared'
                )
              : null,
        }
      ),
      resolveNativeField('Ringer mode', nativeRes, nativeMedia, 'ringerMode'),
      resolveNativeField('Media stream volume', nativeRes, nativeMedia, 'mediaVolumePercent', (v) =>
        typeof v === 'number' && Number.isFinite(v) ? `${v}%` : NOT_AVAILABLE
      ),
      resolveNativeField('Audio HAL output timing', nativeRes, nativeMedia, 'audioOutputTiming'),
      resolveNativeField('Hardware media codecs', nativeRes, nativeMedia, 'codecs', (c) => {
        if (!c || typeof c !== 'object') return NOT_AVAILABLE;
        return `${c.hardwareDecoderCount} decoders / ${c.hardwareEncoderCount} encoders (${(
          c.hardwareVideoCodecs || []
        ).join(', ')})`;
      }),
      resolveNativeField('Widevine DRM security level', nativeRes, nativeMedia, 'widevineSecurityLevel'),
      resolveNativeField('Widevine DRM vendor', nativeRes, nativeMedia, 'widevineVendor'),
      resolveNativeField('Widevine DRM version', nativeRes, nativeMedia, 'widevineVersion'),
    ],
  };

  // 16. Security & Device Integrity
  const [bioHasHwProbe, bioTypesProbe, bioEnrolledProbe, bioSecLevelProbe] = biometricProbes;
  const nativeSec = nativeData.security || {};
  const bioTypes = bioTypesProbe.ok ? bioTypesProbe.value : [];
  const bioSecLevel = bioSecLevelProbe.ok ? bioSecLevelProbe.value : null;

  const securitySection = {
    id: 'security',
    title: 'Security & Integrity',
    group: 'system_security',
    rows: [
      rowFromProbe('Biometric hardware present', bioHasHwProbe),
      !bioTypesProbe.ok
        ? createReportRow('Supported biometric types', REPORT_STATUSES.COLLECTION_FAILED, bioTypesProbe.error)
        : bioHasHwProbe.ok && bioHasHwProbe.value === false
          ? createReportRow('Supported biometric types', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No biometric sensors')
          : Array.isArray(bioTypes) && bioTypes.length > 0
            ? rowAvailable('Supported biometric types', formatAuthTypes(bioTypes))
            : createReportRow('Supported biometric types', REPORT_STATUSES.UNSUPPORTED_HARDWARE, 'No biometric sensors detected'),
      rowFromProbe('Biometrics enrolled', bioEnrolledProbe),
      rowFromProbe('Enrolled security level', bioSecLevelProbe, formatSecurityLevel),
      nativeAvailable
        ? resolveNativeField('StrongBox HSM keystore', nativeRes, nativeSec, 'hasStrongBoxKeystore')
        : rowFromValue('StrongBox HSM keystore', hasFeature('android.hardware.strongbox_keystore')),
      rowFromValue('Verified boot feature', hasFeature('android.software.verified_boot')),
      rowFromValue('File-based encryption flag', hasFeature('android.software.file_based_encryption')),
      resolveNativeField('Secure lock screen (Keyguard)', nativeRes, nativeSec, 'isDeviceSecure', displayValue, {
        expoGoResolve: () => {
          if (!bioSecLevelProbe.ok) {
            return createReportRow('Secure lock screen (Keyguard)', REPORT_STATUSES.COLLECTION_FAILED, bioSecLevelProbe.error);
          }
          if (typeof bioSecLevel === 'number') {
            const secured = bioSecLevel >= LocalAuthentication.SecurityLevel.SECRET;
            return rowAvailable('Secure lock screen (Keyguard)', secured ? 'Yes' : 'No');
          }
          return null;
        },
      }),
      resolveNativeField('Lock screen currently locked', nativeRes, nativeSec, 'isKeyguardLocked'),
      resolveNativeField('Storage encryption status', nativeRes, nativeSec, 'storageEncryptionStatus'),
      !rootedProbe.ok
        ? createReportRow('Root check (Experimental heuristic)', REPORT_STATUSES.COLLECTION_FAILED, rootedProbe.error)
        : rowAvailable(
            'Root check (Experimental heuristic)',
            `${rootedProbe.value ? 'Yes' : 'No'} (Heuristic)`
          ),
    ],
  };

  // 17. Permissions
  const [bgLocProbe, motionPermProbe, micProbe, writeSettingsProbe] = permissionProbes;
  const buildBtPermissionRow = () => {
    if (Platform.OS !== 'android') {
      return createReportRow('Bluetooth (Nearby Devices)', REPORT_STATUSES.UNSUPPORTED_API, 'Android only');
    }
    if (Platform.Version < 31) {
      return createReportRow(
        'Bluetooth (Nearby Devices)',
        REPORT_STATUSES.UNSUPPORTED_API,
        'BLUETOOTH_CONNECT added in Android 12 (API 31)'
      );
    }
    if (inExpoGo) {
      return createReportRow(
        'Bluetooth (Nearby Devices)',
        REPORT_STATUSES.REQUIRES_DEV_BUILD,
        'Expo Go does not declare BLUETOOTH_CONNECT'
      );
    }
    if (!btPermProbe.ok) {
      return createReportRow('Bluetooth (Nearby Devices)', REPORT_STATUSES.COLLECTION_FAILED, btPermProbe.error);
    }
    return rowAvailable('Bluetooth (Nearby Devices)', btPermProbe.value ? 'Granted' : 'Not Requested / Denied');
  };

  const permissionsSection = {
    id: 'permissions',
    title: 'Permissions',
    group: 'system_security',
    rows: [
      rowFromProbe('Camera', cameraPermProbe, formatPermissionResponse),
      rowFromProbe('Location (Foreground)', locationPermProbe, formatPermissionResponse),
      rowFromProbe('Location (Background)', bgLocProbe, formatPermissionResponse),
      rowFromProbe('Phone state (Cellular)', cellularPermProbe, formatPermissionResponse),
      rowFromProbe('Microphone (Audio)', micProbe, formatPermissionResponse),
      rowFromProbe('Motion activity', motionPermProbe, formatPermissionResponse),
      rowFromProbe('Modify system brightness', writeSettingsProbe, formatPermissionResponse),
      buildBtPermissionRow(),
      ...mediaPermissionRows,
    ],
  };

  // 18. Locale & Timezone
  const locales = safeSync(() => Localization.getLocales(), []);
  const calendars = safeSync(() => Localization.getCalendars(), []);
  const primaryLocale = locales[0] || {};
  const primaryCalendar = calendars[0] || {};
  const localeSection = {
    id: 'locale',
    title: 'Locale & Timezone',
    group: 'core',
    rows: [
      rowFromValue('Device locale', primaryLocale.languageTag || Intl.DateTimeFormat().resolvedOptions().locale),
      rowFromValue('Region code', primaryLocale.regionCode),
      rowFromValue('Language script', primaryLocale.languageScriptCode),
      primaryLocale.currencyCode
        ? rowAvailable(
            'Currency',
            `${primaryLocale.currencyCode}${primaryLocale.currencySymbol ? ` (${primaryLocale.currencySymbol})` : ''}`
          )
        : createReportRow('Currency', REPORT_STATUSES.OEM_RESTRICTED, 'Currency not specified by locale'),
      rowFromValue('Measurement system', primaryLocale.measurementSystem),
      rowFromValue('Temperature unit', primaryLocale.temperatureUnit),
      rowFromValue('Text direction', primaryLocale.textDirection?.toUpperCase()),
      rowFromValue('Calendar system', primaryCalendar.calendar || Intl.DateTimeFormat().resolvedOptions().calendar),
      rowFromValue('24-hour clock', primaryCalendar.uses24hourClock),
      rowFromValue('First day of week', primaryCalendar.firstWeekday, formatWeekday),
      rowFromValue('Device timezone', primaryCalendar.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone),
      rowAvailable('UTC offset', formatUtcOffset(now)),
    ],
  };

  const rawSections = [
    deviceSection,
    hardwareSection,
    cpuSection,
    memorySection,
    storageSection,
    batterySection,
    displaySection,
    networkSection,
    cellularSection,
    sensorsSection,
    cameraSection,
    osSection,
    appSection,
    locationSection,
    audioSection,
    securitySection,
    permissionsSection,
    localeSection,
  ];

  const reportTimestampMs = now.getTime();
  const sections = finalizeReportSections(rawSections, reportTimestampMs);

  const micVal = micProbe.ok ? micProbe.value : null;
  const camVal = cameraPermProbe.ok ? cameraPermProbe.value : null;
  const permissionStates = {
    cellular: cellularPerm
      ? {
          granted: Boolean(cellularPerm.granted),
          status: cellularPerm.status,
          canAskAgain: cellularPerm.canAskAgain !== false,
        }
      : null,
    location: locationPerm
      ? {
          granted: Boolean(locationPerm.granted),
          status: locationPerm.status,
          canAskAgain: locationPerm.canAskAgain !== false,
        }
      : null,
    camera: camVal
      ? {
          granted: Boolean(camVal.granted),
          status: camVal.status,
          canAskAgain: camVal.canAskAgain !== false,
        }
      : null,
    microphone: micVal
      ? {
          granted: Boolean(micVal.granted),
          status: micVal.status,
          canAskAgain: micVal.canAskAgain !== false,
        }
      : null,
    bluetooth:
      btPermProbe.ok && typeof btPermProbe.value === 'boolean'
        ? {
            granted: btPermProbe.value,
            status: btPermProbe.value ? 'granted' : 'denied',
            canAskAgain: true,
          }
        : null,
  };

  const batteryRatio =
    typeof rawBatteryLevel === 'number' &&
    Number.isFinite(rawBatteryLevel) &&
    rawBatteryLevel >= 0 &&
    rawBatteryLevel <= 1.05
      ? Math.min(1, Math.max(0, rawBatteryLevel))
      : null;

  const storageUsedRatio = validDiskPair
    ? Math.min(1, Math.max(0, usedDiskBytes / rawTotalDisk))
    : null;

  const nativeSensorTotal = getAvailableFieldValue(nativeSensors, 'totalCount');
  const sensorCountMetric = nativeAvailable
    ? typeof nativeSensorTotal === 'number'
      ? nativeSensorTotal
      : null
    : sensorProbes.filter((p) => p.ok && p.value === true).length;

  return {
    generatedAt: now.toISOString(),
    runtimeMode: nativeAvailable || hwIdRes.available ? 'native' : inExpoGo ? 'expo-go' : 'standalone',
    statusCounts: countReportStatuses(sections),
    permissionStates,
    metrics: {
      batteryRatio,
      storageUsedRatio,
      networkType: formatNetworkType(effectiveType),
      gpuRenderer: gpuInfo?.renderer || null,
      sensorCount: sensorCountMetric,
      biometricsSummary: formatAuthTypes(bioTypes) || 'None',
    },
    sections,
  };
}

const SECTION_DEFAULT_SOURCE = Object.freeze({
  device: 'expo-device / Android Build API',
  hardware: 'PackageManager / DiagnoInspector',
  cpu: 'expo-device / DiagnoInspector',
  memory: 'expo-device / ActivityManager & Debug.MemoryInfo',
  storage: 'expo-file-system / StorageStatsManager',
  battery: 'expo-battery / BatteryManager',
  display: 'Dimensions / expo-brightness / DisplayManager',
  network: 'NetInfo / expo-network / ConnectivityManager',
  cellular: 'expo-cellular / TelephonyManager',
  sensors: 'expo-sensors / SensorManager',
  camera: 'PackageManager / expo-camera / CameraManager',
  os: 'expo-device / AccessibilityInfo / Android Build',
  application: 'expo-application / PackageManager',
  location: 'expo-location / expo-sensors',
  audio: 'PackageManager / AudioManager / MediaDrm',
  security: 'expo-local-authentication / KeyguardManager',
  permissions: 'Expo Permissions / PermissionsAndroid',
  locale: 'expo-localization',
});

const LIVE_ROW_LABELS = new Set([
  'Bluetooth enabled',
  'Connected USB devices',
  'NFC enabled',
  'Foldable hinge state',
  'Thermal status',
  'Thermal headroom',
  'Doze / device idle mode',
  'Live available RAM',
  'Live used RAM (derived)',
  'Low-memory warning state',
  'App process PSS memory',
  'App memory breakdown',
  'Available space',
  'Used space',
  'Available space (bytes)',
  'Battery level',
  'Charging state',
  'Low power mode',
  'Battery present',
  'Power source',
  'Charging HAL active',
  'Estimated time to full',
  'Battery health',
  'Temperature',
  'Voltage',
  'Remaining charge counter',
  'Instantaneous current',
  'Average current',
  'Energy counter',
  'Orientation',
  'Brightness mode',
  'Current brightness',
  'System brightness',
  'Using system brightness',
  'Connected',
  'Internet reachable',
  'IPv4 address',
  'Subnet mask',
  'Metered / expensive network',
  'Wi-Fi adapter enabled',
  'Airplane mode',
  'Wi-Fi SSID',
  'Wi-Fi BSSID',
  'Wi-Fi signal strength (%)',
  'Wi-Fi frequency',
  'Wi-Fi link speed (Tx / Rx)',
  'Wi-Fi standard',
  'Wi-Fi RSSI',
  'Network interface',
  'DNS servers',
  'IPv6 addresses',
  'Interface MTU',
  'Estimated link speed (Down / Up)',
  'Data Saver state',
  'VPN active',
  'Cellular data state',
  'Roaming',
  'Serving cell type',
  'Signal quality level (0–4)',
  'Signal strength (dBm)',
  'System uptime',
  'Ringer mode',
  'Media stream volume',
  'Lock screen currently locked',
  'Location services enabled',
  'Live GPS & compass fix',
  'Ambient light (live)',
  'Barometric pressure (live)',
]);

const ROW_SOURCE_MAP = Object.freeze({
  'Baseband / radio version': 'Android Build.getRadioVersion()',
  'Hardware serial': 'Android Build.getSerial() (Privileged)',
  'GPU vendor (OpenGL ES)': 'expo-gl (OpenGL ES)',
  'GPU renderer': 'expo-gl (OpenGL ES)',
  'OpenGL ES / WebGL version': 'expo-gl (OpenGL ES)',
  'GLSL version': 'expo-gl (OpenGL ES)',
  'Max GL texture size': 'expo-gl (OpenGL ES)',
  'Total hardware sensors': 'DiagnoInspector (SensorManager)',
  'Wake-up sensors': 'DiagnoInspector (SensorManager)',
  'Full native sensor list': 'DiagnoInspector (SensorManager)',
  'Per-lens Camera2 specs': 'DiagnoInspector (CameraManager)',
  'Hardware Wi-Fi MAC': 'WifiInfo / NetworkInterface (Restricted)',
  'IMEI / IMSI / ICCID': 'TelephonyManager (Privileged)',
  'Per-core CPU clocks & /proc/cpuinfo': 'SELinux /proc & cpufreq sysfs (Restricted)',
  'Hardware RAM type / kernel /proc/meminfo': 'SELinux /proc/meminfo (Restricted)',
  'Play install referrer': 'expo-application / Play InstallReferrerClient',
  'Live GPS & compass fix': 'expo-location (On-demand GPS & Compass)',
  'Ambient light (live)': 'expo-sensors (LightSensor)',
  'Barometric pressure (live)': 'expo-sensors (Barometer)',
});

const ROW_PERMISSION_MAP = Object.freeze({
  'Hardware serial': 'READ_PRIVILEGED_PHONE_STATE (System only)',
  'Bluetooth enabled': 'BLUETOOTH_CONNECT (Android 12+)',
  'Wi-Fi SSID': 'ACCESS_FINE_LOCATION + Location toggle ON',
  'Wi-Fi BSSID': 'ACCESS_FINE_LOCATION + Location toggle ON',
  'Supported Wi-Fi bands & standards': 'ACCESS_WIFI_STATE',
  'Wi-Fi standard': 'ACCESS_WIFI_STATE',
  'Wi-Fi RSSI': 'ACCESS_WIFI_STATE',
  'Network interface': 'ACCESS_NETWORK_STATE',
  'DNS servers': 'ACCESS_NETWORK_STATE',
  'IPv6 addresses': 'ACCESS_NETWORK_STATE',
  'Interface MTU': 'ACCESS_NETWORK_STATE',
  'Estimated link speed (Down / Up)': 'ACCESS_NETWORK_STATE',
  'Data Saver state': 'ACCESS_NETWORK_STATE',
  'VPN active': 'ACCESS_NETWORK_STATE',
  'Active SIM / eSIM profiles': 'READ_PHONE_STATE',
  'Serving cell type': 'ACCESS_FINE_LOCATION or READ_PHONE_STATE',
  'Signal strength (dBm)': 'ACCESS_FINE_LOCATION + Location toggle ON',
  'IMEI / IMSI / ICCID': 'READ_PRIVILEGED_PHONE_STATE (System only)',
  'Live GPS & compass fix': 'ACCESS_FINE_LOCATION (User action)',
  'Camera': 'CAMERA',
  'Location (Foreground)': 'ACCESS_FINE_LOCATION',
  'Location (Background)': 'ACCESS_BACKGROUND_LOCATION',
  'Phone state (Cellular)': 'READ_PHONE_STATE',
  'Microphone (Audio)': 'RECORD_AUDIO',
  'Motion activity': 'ACTIVITY_RECOGNITION',
  'Modify system brightness': 'WRITE_SETTINGS',
  'Bluetooth (Nearby Devices)': 'BLUETOOTH_CONNECT',
  'Media library (Photos & Videos)': 'READ_MEDIA_IMAGES, READ_MEDIA_VIDEO',
  'Media library (Audio)': 'READ_MEDIA_AUDIO',
  'Media library': 'READ_MEDIA_IMAGES, READ_MEDIA_VIDEO, READ_MEDIA_AUDIO',
});

function finalizeReportSections(sections, reportTimestampMs) {
  return sections.map((section) => {
    const defaultSource = SECTION_DEFAULT_SOURCE[section.id] || 'Diagno';
    return {
      ...section,
      rows: section.rows.map((row) => {
        const safeStatus = normalizeReportStatus(row.status || REPORT_STATUSES.AVAILABLE);
        return {
          ...row,
          status: safeStatus,
          statusCode: row.statusCode || toStatusCode(safeStatus),
          timestamp: row.timestamp ?? reportTimestampMs,
          source: row.source || ROW_SOURCE_MAP[row.label] || defaultSource,
          permissionRequirement:
            row.permissionRequirement || ROW_PERMISSION_MAP[row.label] || 'None',
          isLive: typeof row.isLive === 'boolean' ? row.isLive : LIVE_ROW_LABELS.has(row.label),
          ...(safeStatus === REPORT_STATUSES.COLLECTION_FAILED && !row.errorDetails && row.detail
            ? { errorDetails: row.detail }
            : {}),
        };
      }),
    };
  });
}
