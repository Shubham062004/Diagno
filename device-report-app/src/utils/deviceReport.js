import {
  AccessibilityInfo,
  Appearance,
  Dimensions,
  I18nManager,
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
  displayValue,
  formatBatteryLevel,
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
  notAvailable,
} from './formatters';
import { inspectGpuInfo } from './gpuInspector';
import { collectNativeDiagnostics } from './nativeInspector';

const DEV_BUILD_REQUIRED = 'Requires Development Build';
const ANDROID_RESTRICTED_10 = 'Restricted on Android 10+';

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

async function safeRead(label, read, format = displayValue, fallback = NOT_AVAILABLE) {
  try {
    const rawValue = await read();
    return format(rawValue);
  } catch (error) {
    console.warn(`Unable to read ${label} for the device report.`, error);
    return typeof fallback === 'function' ? fallback(error) : fallback;
  }
}

async function safeRaw(label, read, fallback = null) {
  try {
    return await read();
  } catch (error) {
    console.warn(`Unable to read ${label} for the device report.`, error);
    return fallback;
  }
}

function makeRow(label, value) {
  return { label, value };
}

function devBuildOrValue(nativeAvailable, value, formatter = displayValue, unavailableReason = DEV_BUILD_REQUIRED) {
  if (!nativeAvailable) {
    return notAvailable(unavailableReason);
  }
  return formatter(value);
}

async function readSection(id, title, group, fields) {
  const values = await Promise.all(
    fields.map(([label, read, format, fallback]) => safeRead(label, read, format, fallback))
  );

  return {
    id,
    title,
    group,
    rows: fields.map(([label], index) => ({
      label,
      value: values[index],
    })),
  };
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

function formatCellularGeneration(value, permission, netInfoGen) {
  const generations = Cellular.CellularGeneration;
  const generationNames = {
    [generations.CELLULAR_2G]: '2G',
    [generations.CELLULAR_3G]: '3G',
    [generations.CELLULAR_4G]: '4G',
    [generations.CELLULAR_5G]: '5G',
  };

  if (generationNames[value]) {
    return generationNames[value];
  }

  if (typeof netInfoGen === 'string' && netInfoGen.trim() !== '') {
    return netInfoGen.toUpperCase();
  }

  if (permission && !permission.granted) {
    return notAvailable('Phone state permission required');
  }

  return notAvailable('No active cellular data or SIM');
}

function formatYearClass(year) {
  return typeof year === 'number' && Number.isFinite(year) && year > 0
    ? `${year} (Estimated)`
    : notAvailable('Unknown device profile');
}

function formatIpAddress(ip) {
  if (typeof ip !== 'string' || ip.trim() === '' || ip === '0.0.0.0') {
    return notAvailable('No active IPv4 address');
  }
  return ip.trim();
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
    return notAvailable('No biometric sensors');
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

async function readMediaLibraryRows() {
  try {
    const permission = await MediaLibrary.getPermissionsAsync(false, ['photo', 'video']);
    return [
      {
        label: 'Media library',
        value: formatPermissionResponse(permission),
      },
    ];
  } catch (error) {
    const message = getErrorMessage(error);
    if (message.toLowerCase().includes('expo go')) {
      const audioPermission = await safeRaw('Media library (audio)', () =>
        MediaLibrary.getPermissionsAsync(false, ['audio'])
      );
      return [
        {
          label: 'Media library (Photos & Videos)',
          value: notAvailable('Restricted in Expo Go on Android'),
        },
        {
          label: 'Media library (Audio)',
          value: audioPermission
            ? formatPermissionResponse(audioPermission)
            : notAvailable('Permission check unavailable'),
        },
      ];
    }

    console.warn('Unable to read Media library permission for the device report.', error);
    return [
      {
        label: 'Media library',
        value: notAvailable('Permission check unavailable'),
      },
    ];
  }
}

/**
 * Collects maximum legally accessible Android device diagnostics across 16+ categories.
 * Runs cleanly in Expo Go while automatically unlocking native Android APIs in Development Builds.
 */
export async function createDeviceReport() {
  const now = new Date();
  const inExpoGo = isRunningInExpoGo();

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
  const getFreeDiskSpace = cacheAsync(() => Paths.availableDiskSpace);
  const getTotalDiskCapacity = cacheAsync(() => Paths.totalDiskSpace);
  const getPlatformFeaturesSet = cacheAsync(async () => {
    if (Platform.OS !== 'android') return new Set();
    const list = await Device.getPlatformFeaturesAsync();
    return new Set((Array.isArray(list) ? list : []).filter((f) => typeof f === 'string' && f.length > 0));
  });

  const screen = Dimensions.get('screen');
  const win = Dimensions.get('window');
  const pixelRatio = PixelRatio.get();
  const fontScale = PixelRatio.getFontScale();

  const [
    nativeRes,
    gpuInfo,
    featuresSet,
    netInfoState,
    networkState,
    cellularPerm,
    locationPerm,
    rawBatteryLevel,
    rawFreeDisk,
    rawTotalDisk,
    locationProviders,
    sensorAvailability,
    accessibilityInfo,
    biometricsInfo,
    displayExtras,
    appExtras,
    permissionsExtra,
    hingeState,
    mediaPermissionRows,
    uptimeMs,
    maxHeapBytes,
    isRootedHeuristic,
    batteryOptEnabled,
    brightnessExtras,
  ] = await Promise.all([
    collectNativeDiagnostics(),
    inspectGpuInfo(),
    safeRaw('Platform features', getPlatformFeaturesSet, new Set()),
    safeRaw('NetInfo state', getNetInfoState, null),
    safeRaw('Network state', getNetworkState, null),
    safeRaw('Cellular permission', getCellularPermission, null),
    safeRaw('Location foreground permission', getLocationPermission, null),
    safeRaw('Battery level', getBatteryLevel, null),
    safeRaw('Free disk space', getFreeDiskSpace, null),
    safeRaw('Total disk capacity', getTotalDiskCapacity, null),
    safeRaw('Location providers', () => Location.getProviderStatusAsync(), null),
    Promise.all([
      safeRaw('Accelerometer', () => Accelerometer.isAvailableAsync(), false),
      safeRaw('Gyroscope', () => Gyroscope.isAvailableAsync(), false),
      safeRaw('Magnetometer', () => Magnetometer.isAvailableAsync(), false),
      safeRaw('Barometer', () => Barometer.isAvailableAsync(), false),
      safeRaw('Light sensor', () => LightSensor.isAvailableAsync(), false),
      safeRaw('Pedometer', () => Pedometer.isAvailableAsync(), false),
      safeRaw('Device motion', () => DeviceMotion.isAvailableAsync(), false),
    ]),
    Promise.all([
      safeRaw('Screen reader', () => AccessibilityInfo.isScreenReaderEnabled(), null),
      safeRaw('Accessibility service', () =>
        Platform.OS === 'android' ? AccessibilityInfo.isAccessibilityServiceEnabled() : null
      , null),
      safeRaw('Reduce motion', () => AccessibilityInfo.isReduceMotionEnabled(), null),
      safeRaw('High text contrast', () =>
        Platform.OS === 'android' ? AccessibilityInfo.isHighTextContrastEnabled() : null
      , null),
      safeRaw('Invert colors', () => AccessibilityInfo.isInvertColorsEnabled(), null),
      safeRaw('Grayscale', () => AccessibilityInfo.isGrayscaleEnabled(), null),
      safeRaw('Recommended timeout', () =>
        Platform.OS === 'android' ? AccessibilityInfo.getRecommendedTimeoutMillis(3000) : null
      , null),
    ]),
    Promise.all([
      safeRaw('Biometric hardware', () => LocalAuthentication.hasHardwareAsync(), null),
      safeRaw('Biometric types', () => LocalAuthentication.supportedAuthenticationTypesAsync(), []),
      safeRaw('Biometrics enrolled', () => LocalAuthentication.isEnrolledAsync(), null),
      safeRaw('Enrolled security level', () => LocalAuthentication.getEnrolledLevelAsync(), null),
    ]),
    Promise.all([
      safeRaw('Screen orientation', () => ScreenOrientation.getOrientationAsync(), null),
      safeRaw('Orientation lock', () => ScreenOrientation.getOrientationLockAsync(), null),
    ]),
    Promise.all([
      safeRaw('Last update time', () => Application.getLastUpdateTimeAsync(), null),
      safeRaw('Install referrer', () =>
        Platform.OS === 'android' ? Application.getInstallReferrerAsync() : null
      , null),
      safeRaw('WebView user agent', () => Constants.getWebViewUserAgentAsync(), null),
    ]),
    Promise.all([
      safeRaw('Location background perm', () => Location.getBackgroundPermissionsAsync(), null),
      safeRaw('Motion activity perm', () => Location.getMotionActivityPermissionsAsync(), null),
      safeRaw('Audio recording perm', () => getRecordingPermissionsAsync(), null),
      safeRaw('Brightness write perm', () => Brightness.getPermissionsAsync(), null),
    ]),
    safeRaw('Hinge state', () => (Hinge.isAvailable() ? Hinge.getHinge() : null), null),
    readMediaLibraryRows(),
    safeRaw('Uptime', () => Device.getUptimeAsync(), null),
    safeRaw('Max JVM memory', () => Device.getMaxMemoryAsync(), null),
    safeRaw('Rooted heuristic', () => Device.isRootedExperimentalAsync(), null),
    safeRaw('Battery optimization', () =>
      Platform.OS === 'android' ? Battery.isBatteryOptimizationEnabledAsync() : null
    , null),
    Promise.all([
      safeRaw('System brightness', () =>
        Platform.OS === 'android' ? Brightness.getSystemBrightnessAsync() : null
      , null),
      safeRaw('Using system brightness', () =>
        Platform.OS === 'android' ? Brightness.isUsingSystemBrightnessAsync() : null
      , null),
    ]),
  ]);

  const nativeAvailable = nativeRes.available && nativeRes.data !== null;
  const nativeData = nativeRes.data || {};
  const hasFeature = (flag) => featuresSet.has(flag);

  // 1. Device Identity
  const nativeIdentity = nativeData.identityAndOs || {};
  const deviceSection = {
    id: 'device',
    title: 'Device Identity',
    group: 'core',
    rows: [
      makeRow('Brand', displayValue(Device.brand)),
      makeRow('Manufacturer', displayValue(Device.manufacturer)),
      makeRow('Model name', displayValue(Device.modelName)),
      makeRow('Device name', displayValue(Device.deviceName)),
      makeRow('Design name (codename)', displayValue(Device.designName)),
      makeRow('Product name', displayValue(Device.productName)),
      makeRow('Device type', formatDeviceType(Device.deviceType)),
      makeRow('Physical device', displayValue(Device.isDevice)),
      makeRow('Device year class', formatYearClass(Device.deviceYearClass)),
      makeRow('Board', devBuildOrValue(nativeAvailable, nativeIdentity.board)),
      makeRow('Hardware platform', devBuildOrValue(nativeAvailable, nativeIdentity.hardware)),
      makeRow('Device SKU', devBuildOrValue(nativeAvailable, nativeIdentity.sku)),
      makeRow('Bootloader version', devBuildOrValue(nativeAvailable, nativeIdentity.bootloader)),
      makeRow('Baseband / radio version', devBuildOrValue(nativeAvailable, nativeIdentity.radioVersion)),
      makeRow('Hardware serial', notAvailable(ANDROID_RESTRICTED_10)),
    ],
  };

  // 2. Hardware Capabilities & Peripherals
  const nativeHw = nativeData.hardware || {};
  const hardwareSection = {
    id: 'hardware',
    title: 'Hardware Capabilities',
    group: 'hardware',
    rows: [
      makeRow(
        'NFC hardware',
        nativeAvailable
          ? displayValue(nativeHw.nfcPresent)
          : displayValue(hasFeature('android.hardware.nfc'))
      ),
      makeRow('NFC enabled', devBuildOrValue(nativeAvailable, nativeHw.nfcEnabled)),
      makeRow('NFC HCE', displayValue(hasFeature('android.hardware.nfc.hce'))),
      makeRow('Bluetooth', displayValue(hasFeature('android.hardware.bluetooth'))),
      makeRow('Bluetooth LE', displayValue(hasFeature('android.hardware.bluetooth_le'))),
      makeRow('Bluetooth enabled', devBuildOrValue(nativeAvailable, nativeHw.bluetoothEnabled)),
      makeRow('USB Host (OTG)', displayValue(hasFeature('android.hardware.usb.host'))),
      makeRow('USB Accessory', displayValue(hasFeature('android.hardware.usb.accessory'))),
      makeRow(
        'Connected USB devices',
        devBuildOrValue(
          nativeAvailable,
          Array.isArray(nativeHw.usbDevices) && nativeHw.usbDevices.length > 0
            ? nativeHw.usbDevices.join(', ')
            : nativeAvailable
              ? 'None connected'
              : null
        )
      ),
      makeRow('Wi-Fi Direct', displayValue(hasFeature('android.hardware.wifi.direct'))),
      makeRow('Wi-Fi Aware', displayValue(hasFeature('android.hardware.wifi.aware'))),
      makeRow('eSIM (eUICC)', displayValue(hasFeature('android.hardware.telephony.euicc'))),
      makeRow('IR blaster', displayValue(hasFeature('android.hardware.consumerir'))),
      makeRow('Ultra-Wideband (UWB)', displayValue(hasFeature('android.hardware.uwb'))),
      makeRow('Vulkan hardware', displayValue(hasFeature('android.hardware.vulkan.level'))),
      makeRow('Foldable hinge API', displayValue(Hinge.isAvailable())),
      makeRow(
        'Foldable hinge state',
        hingeState ? `${hingeState.status} (${Math.round(hingeState.angle)}°)` : notAvailable('Not a foldable or unspanned')
      ),
      makeRow('Declared OS feature flags', featuresSet.size > 0 ? String(featuresSet.size) : NOT_AVAILABLE),
    ],
  };

  // 3. CPU & Processor
  const nativeCpuMem = nativeData.cpuAndMemory || {};
  const cpuSection = {
    id: 'cpu',
    title: 'CPU & Processor',
    group: 'hardware',
    rows: [
      makeRow('Supported CPU ABIs', displayValue(Device.supportedCpuArchitectures)),
      makeRow('SoC manufacturer', devBuildOrValue(nativeAvailable, nativeIdentity.socManufacturer)),
      makeRow('SoC model', devBuildOrValue(nativeAvailable, nativeIdentity.socModel)),
      makeRow('Logical CPU cores', devBuildOrValue(nativeAvailable, nativeCpuMem.cpuCoreCount)),
      makeRow('Thermal status', devBuildOrValue(nativeAvailable, nativeCpuMem.thermalStatus)),
      makeRow(
        'Thermal headroom',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeCpuMem.thermalHeadroom === 'number'
            ? `${(nativeCpuMem.thermalHeadroom * 100).toFixed(0)}% of threshold`
            : null
        )
      ),
      makeRow('Raw /proc/cpuinfo & cpufreq', notAvailable('Restricted by Android SELinux')),
    ],
  };

  // 4. RAM & Memory
  const memorySection = {
    id: 'memory',
    title: 'RAM & Memory',
    group: 'hardware',
    rows: [
      makeRow('Total RAM', formatDataSize(Device.totalMemory)),
      makeRow('Total RAM (bytes)', formatExactBytes(Device.totalMemory)),
      makeRow('App JVM max heap', formatDataSize(maxHeapBytes)),
      makeRow('Live available RAM', devBuildOrValue(nativeAvailable, nativeCpuMem.availMemBytes, formatDataSize)),
      makeRow('Live used RAM (derived)', devBuildOrValue(nativeAvailable, nativeCpuMem.usedMemBytes, formatDataSize)),
      makeRow('Low-memory warning state', devBuildOrValue(nativeAvailable, nativeCpuMem.lowMemory)),
      makeRow('Low-memory threshold', devBuildOrValue(nativeAvailable, nativeCpuMem.lowMemThresholdBytes, formatDataSize)),
      makeRow(
        'Low-RAM device class',
        nativeAvailable ? displayValue(nativeCpuMem.isLowRamDevice) : displayValue(hasFeature('android.hardware.ram.low'))
      ),
      makeRow(
        'App process PSS memory',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeCpuMem.processPssKb === 'number' ? nativeCpuMem.processPssKb * 1024 : null,
          formatDataSize
        )
      ),
      makeRow('Raw /proc/meminfo', notAvailable('Restricted by Android SELinux')),
    ],
  };

  // 5. Internal & External Storage
  const validTotalDisk =
    typeof rawTotalDisk === 'number' && Number.isFinite(rawTotalDisk) && rawTotalDisk > 0;
  const validFreeDisk =
    typeof rawFreeDisk === 'number' && Number.isFinite(rawFreeDisk) && rawFreeDisk >= 0;
  const validDiskPair = validTotalDisk && validFreeDisk && rawFreeDisk <= rawTotalDisk;
  const usedDiskBytes = validDiskPair ? rawTotalDisk - rawFreeDisk : null;
  const usedDiskPct = validDiskPair ? Math.round((usedDiskBytes / rawTotalDisk) * 100) : null;
  const freeDiskPct = validDiskPair ? Math.round((rawFreeDisk / rawTotalDisk) * 100) : null;
  const nativeStorage = nativeData.storage || {};
  const volumesSummary = Array.isArray(nativeStorage.volumes)
    ? nativeStorage.volumes
        .map((v) => {
          const kind = v.isRemovable ? 'Removable' : v.isPrimary ? 'Primary' : 'Secondary';
          const sizePart = typeof v.totalBytes === 'number' ? ` — ${formatDataSize(v.freeBytes)} free / ${formatDataSize(v.totalBytes)}` : '';
          return `${v.description || kind} (${kind}, ${v.state}${sizePart})`;
        })
        .join('; ')
    : null;

  const storageSection = {
    id: 'storage',
    title: 'Storage',
    group: 'hardware',
    rows: [
      makeRow('Total capacity', formatDataSize(rawTotalDisk)),
      makeRow(
        'Available space',
        freeDiskPct !== null ? `${formatDataSize(rawFreeDisk)} (${freeDiskPct}%)` : formatDataSize(rawFreeDisk)
      ),
      makeRow(
        'Used space',
        usedDiskPct !== null ? `${formatDataSize(usedDiskBytes)} (${usedDiskPct}%)` : NOT_AVAILABLE
      ),
      makeRow('Available space (bytes)', formatExactBytes(rawFreeDisk)),
      makeRow('Total capacity (bytes)', formatExactBytes(rawTotalDisk)),
      makeRow('System partition total', devBuildOrValue(nativeAvailable, nativeStorage.systemTotalBytes, formatDataSize)),
      makeRow('System partition free', devBuildOrValue(nativeAvailable, nativeStorage.systemFreeBytes, formatDataSize)),
      makeRow('Storage volumes (SD / USB)', devBuildOrValue(nativeAvailable, volumesSummary)),
      makeRow('Own app code size', devBuildOrValue(nativeAvailable, nativeStorage.appBytes, formatDataSize)),
      makeRow('Own app data size', devBuildOrValue(nativeAvailable, nativeStorage.dataBytes, formatDataSize)),
      makeRow('Own app cache size', devBuildOrValue(nativeAvailable, nativeStorage.cacheBytes, formatDataSize)),
    ],
  };

  // 6. Battery Diagnostics
  const nativeBattery = nativeData.battery || {};
  const [rawBatteryState, rawLowPower] = await Promise.all([
    safeRaw('Battery state', async () => ((await getBatteryAvailable()) ? Battery.getBatteryStateAsync() : null), null),
    safeRaw('Low power mode', async () => ((await getBatteryAvailable()) ? Battery.isLowPowerModeEnabledAsync() : null), null),
  ]);
  const batterySection = {
    id: 'battery',
    title: 'Battery Diagnostics',
    group: 'hardware',
    rows: [
      makeRow('Battery level', formatBatteryLevel(rawBatteryLevel)),
      makeRow('Charging state', formatBatteryState(rawBatteryState)),
      makeRow('Low power mode', displayValue(rawLowPower)),
      makeRow('Battery optimization active', displayValue(batteryOptEnabled)),
      makeRow('Power source', devBuildOrValue(nativeAvailable, nativeBattery.powerSource)),
      makeRow('Battery health', devBuildOrValue(nativeAvailable, nativeBattery.health)),
      makeRow(
        'Temperature',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeBattery.temperatureC === 'number' ? `${nativeBattery.temperatureC.toFixed(1)} °C` : null
        )
      ),
      makeRow(
        'Voltage',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeBattery.voltageMv === 'number' ? `${nativeBattery.voltageMv} mV` : null
        )
      ),
      makeRow('Battery chemistry', devBuildOrValue(nativeAvailable, nativeBattery.technology)),
      makeRow(
        'Remaining charge counter',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeBattery.chargeCounterMicroAh === 'number'
            ? `${Math.round(nativeBattery.chargeCounterMicroAh / 1000)} mAh`
            : null
        )
      ),
      makeRow(
        'Instantaneous current',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeBattery.currentNowMicroA === 'number'
            ? `${Math.round(nativeBattery.currentNowMicroA / 1000)} mA`
            : null
        )
      ),
      makeRow(
        'Charge cycle count (API 34+)',
        devBuildOrValue(nativeAvailable, nativeBattery.cycleCount, (v) =>
          typeof v === 'number' ? String(v) : notAvailable('Unsupported by OEM HAL or Android < 14')
        )
      ),
    ],
  };

  // 7. Display & Graphics
  const nativeDisplay = nativeData.display || {};
  const [orientationVal, orientationLockVal] = displayExtras;
  const [sysBrightnessVal, usingSysBrightnessVal] = brightnessExtras;
  const displaySection = {
    id: 'display',
    title: 'Display & Graphics',
    group: 'hardware',
    rows: [
      makeRow(
        'Screen width (pixels)',
        Number.isFinite(screen.width) && Number.isFinite(pixelRatio)
          ? `${Math.round(screen.width * pixelRatio)} px`
          : NOT_AVAILABLE
      ),
      makeRow(
        'Screen height (pixels)',
        Number.isFinite(screen.height) && Number.isFinite(pixelRatio)
          ? `${Math.round(screen.height * pixelRatio)} px`
          : NOT_AVAILABLE
      ),
      makeRow(
        'Logical screen size',
        Number.isFinite(screen.width) && Number.isFinite(screen.height)
          ? `${Math.round(screen.width)} × ${Math.round(screen.height)} dp`
          : NOT_AVAILABLE
      ),
      makeRow(
        'App window size',
        Number.isFinite(win.width) && Number.isFinite(win.height)
          ? `${Math.round(win.width)} × ${Math.round(win.height)} dp`
          : NOT_AVAILABLE
      ),
      makeRow('Pixel ratio', Number.isFinite(pixelRatio) ? `${pixelRatio}x` : NOT_AVAILABLE),
      makeRow('Font scale', Number.isFinite(fontScale) ? `${fontScale.toFixed(2)}x` : NOT_AVAILABLE),
      makeRow('Orientation', formatOrientation(orientationVal)),
      makeRow('Orientation lock', formatOrientationLock(orientationLockVal)),
      makeRow('System color scheme', displayValue(Appearance.getColorScheme())),
      makeRow('RTL layout active', displayValue(I18nManager.isRTL)),
      makeRow('Brightness mode', Platform.OS === 'android' ? await safeRead('Brightness mode', () => Brightness.getSystemBrightnessModeAsync(), formatBrightnessMode) : notAvailable('Android only')),
      makeRow('Current brightness', await safeRead('Current brightness', () => Brightness.getBrightnessAsync(), formatBrightness)),
      makeRow('System brightness', Platform.OS === 'android' ? formatBrightness(sysBrightnessVal) : notAvailable('Android only')),
      makeRow('Using system brightness', displayValue(usingSysBrightnessVal)),
      makeRow('GPU vendor (OpenGL ES)', gpuInfo?.vendor ? displayValue(gpuInfo.vendor) : notAvailable('GL probe unavailable')),
      makeRow('GPU renderer', gpuInfo?.renderer ? displayValue(gpuInfo.renderer) : notAvailable('GL probe unavailable')),
      makeRow('OpenGL ES / WebGL version', gpuInfo?.version ? displayValue(gpuInfo.version) : notAvailable('GL probe unavailable')),
      makeRow('GLSL version', gpuInfo?.shadingLanguageVersion ? displayValue(gpuInfo.shadingLanguageVersion) : notAvailable('GL probe unavailable')),
      makeRow('Max GL texture size', gpuInfo?.maxTextureSize ? `${gpuInfo.maxTextureSize} px` : notAvailable('GL probe unavailable')),
      makeRow(
        'Refresh rate',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeDisplay.refreshRateHz === 'number' ? `${nativeDisplay.refreshRateHz.toFixed(1)} Hz` : null
        )
      ),
      makeRow(
        'Supported display modes',
        devBuildOrValue(
          nativeAvailable,
          Array.isArray(nativeDisplay.supportedModes) && nativeDisplay.supportedModes.length > 0
            ? nativeDisplay.supportedModes.join(', ')
            : null
        )
      ),
      makeRow('HDR display', devBuildOrValue(nativeAvailable, nativeDisplay.isHdr)),
      makeRow('Wide color gamut', devBuildOrValue(nativeAvailable, nativeDisplay.isWideColorGamut)),
      makeRow(
        'Estimated diagonal size',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeDisplay.estimatedDiagonalInches === 'number'
            ? `${nativeDisplay.estimatedDiagonalInches.toFixed(2)} in (Estimated)`
            : null
        )
      ),
    ],
  };

  // 8. Network & Wi-Fi
  const netDetails = netInfoState?.details || {};
  const nativeNet = nativeData.network || {};
  const cleanBssid =
    typeof netDetails.bssid === 'string' &&
    netDetails.bssid !== '02:00:00:00:00:00' &&
    netDetails.bssid.trim() !== ''
      ? netDetails.bssid
      : null;
  const wifiLocationHint = locationPerm?.granted
    ? 'Unavailable (Ensure Location/GPS toggle is ON)'
    : 'Requires Fine Location permission & GPS ON';

  const networkSection = {
    id: 'network',
    title: 'Network & Wi-Fi',
    group: 'connectivity',
    rows: [
      makeRow('Connection type', formatNetworkType(networkState?.type ?? netInfoState?.type)),
      makeRow('Connected', displayValue(networkState?.isConnected ?? netInfoState?.isConnected)),
      makeRow('Internet reachable', displayValue(networkState?.isInternetReachable ?? netInfoState?.isInternetReachable)),
      makeRow('IPv4 address', await safeRead('IPv4 address', () => Network.getIpAddressAsync(), formatIpAddress)),
      makeRow('Subnet mask', displayValue(netDetails.subnet)),
      makeRow('Metered / expensive network', displayValue(netDetails.isConnectionExpensive)),
      makeRow('Wi-Fi adapter enabled', displayValue(netInfoState?.isWifiEnabled)),
      makeRow('Airplane mode', Platform.OS === 'android' ? await safeRead('Airplane mode', () => Network.isAirplaneModeEnabledAsync()) : notAvailable('Android only')),
      makeRow(
        'Wi-Fi SSID',
        netInfoState?.type === 'wifi'
          ? netDetails.ssid
            ? displayValue(netDetails.ssid)
            : notAvailable(inExpoGo ? `${wifiLocationHint} / Expo Go restricted` : wifiLocationHint)
          : notAvailable('Not connected to Wi-Fi')
      ),
      makeRow(
        'Wi-Fi BSSID',
        netInfoState?.type === 'wifi'
          ? cleanBssid
            ? displayValue(cleanBssid)
            : notAvailable(inExpoGo ? `${wifiLocationHint} / Expo Go restricted` : wifiLocationHint)
          : notAvailable('Not connected to Wi-Fi')
      ),
      makeRow(
        'Wi-Fi signal strength',
        typeof netDetails.strength === 'number'
          ? `${netDetails.strength}%`
          : notAvailable('Not on Wi-Fi or unavailable')
      ),
      makeRow('Wi-Fi frequency', formatFrequencyMhz(netDetails.frequency)),
      makeRow(
        'Wi-Fi link speed (Tx / Rx)',
        typeof netDetails.linkSpeed === 'number'
          ? `${netDetails.linkSpeed} Mbps` +
              (typeof netDetails.txLinkSpeed === 'number' && typeof netDetails.rxLinkSpeed === 'number'
                ? ` (Tx ${netDetails.txLinkSpeed} / Rx ${netDetails.rxLinkSpeed} Mbps)`
                : '')
          : NOT_AVAILABLE
      ),
      makeRow('Wi-Fi standard', devBuildOrValue(nativeAvailable, nativeNet.wifiStandard)),
      makeRow('Wi-Fi RSSI', devBuildOrValue(nativeAvailable, nativeNet.wifiRssiDbm, formatDbm)),
      makeRow('Network interface', devBuildOrValue(nativeAvailable, nativeNet.interfaceName)),
      makeRow('DNS servers', devBuildOrValue(nativeAvailable, nativeNet.dnsServers)),
      makeRow('IPv6 addresses', devBuildOrValue(nativeAvailable, nativeNet.ipv6Addresses)),
      makeRow('Interface MTU', devBuildOrValue(nativeAvailable, nativeNet.mtu, (m) => (m ? `${m} bytes` : NOT_AVAILABLE))),
      makeRow('VPN active', devBuildOrValue(nativeAvailable, nativeNet.isVpn)),
      makeRow('Hardware Wi-Fi MAC', notAvailable('Masked by Android 6–15 privacy policy')),
    ],
  };

  // 9. SIM & Cellular
  const nativeCell = nativeData.cellular || {};
  const [rawCarrier, rawIsoCountry, rawMcc, rawMnc, rawGen] = await Promise.all([
    safeRaw('Carrier name', () => Cellular.getCarrierNameAsync(), null),
    safeRaw('ISO country code', () => Cellular.getIsoCountryCodeAsync(), null),
    safeRaw('MCC', () => Cellular.getMobileCountryCodeAsync(), null),
    safeRaw('MNC', () => Cellular.getMobileNetworkCodeAsync(), null),
    safeRaw('Cellular generation', () => Cellular.getCellularGenerationAsync(), null),
  ]);
  const carrierFinal = rawCarrier || netDetails.carrier || nativeCell.networkOperatorName || null;
  const subsText = Array.isArray(nativeCell.subscriptions) && nativeCell.subscriptions.length > 0
    ? nativeCell.subscriptions
        .map((s) => `SIM ${Number(s.slotIndex) + 1}: ${s.carrierName || s.displayName || 'Unknown'}${s.isEmbedded ? ' (eSIM)' : ''}`)
        .join('; ')
    : null;

  const cellularSection = {
    id: 'cellular',
    title: 'SIM & Cellular',
    group: 'connectivity',
    rows: [
      makeRow('Carrier name', carrierFinal ? displayValue(carrierFinal) : notAvailable('No ready SIM or carrier')),
      makeRow('ISO country code', rawIsoCountry ? String(rawIsoCountry).trim().toUpperCase() : notAvailable('SIM unavailable')),
      makeRow('Mobile country code (MCC)', rawMcc ? displayValue(rawMcc) : notAvailable('SIM unavailable')),
      makeRow('Mobile network code (MNC)', rawMnc ? displayValue(rawMnc) : notAvailable('SIM unavailable')),
      makeRow('Cellular generation', formatCellularGeneration(rawGen, cellularPerm, netDetails.cellularGeneration)),
      makeRow('Active modem slots', devBuildOrValue(nativeAvailable, nativeCell.activeModemCount)),
      makeRow('Cellular data state', devBuildOrValue(nativeAvailable, nativeCell.dataState)),
      makeRow('Roaming', devBuildOrValue(nativeAvailable, nativeCell.isNetworkRoaming)),
      makeRow(
        'Active SIM / eSIM profiles',
        devBuildOrValue(
          nativeAvailable,
          subsText || (nativeCell.hasPhoneStatePermission === false ? notAvailable('READ_PHONE_STATE required') : null)
        )
      ),
      makeRow('Serving cell type', devBuildOrValue(nativeAvailable, nativeCell.servingCellType)),
      makeRow('Signal strength (dBm)', devBuildOrValue(nativeAvailable, nativeCell.signalDbm, formatDbm)),
      makeRow('IMEI / IMSI / ICCID', notAvailable(ANDROID_RESTRICTED_10)),
    ],
  };

  // 10. Sensors Inventory
  const [accelAvail, gyroAvail, magAvail, baroAvail, lightAvail, pedoAvail, motionAvail] = sensorAvailability;
  const nativeSensors = nativeData.sensors || {};
  const sensorsListPreview = Array.isArray(nativeSensors.sensors) && nativeSensors.sensors.length > 0
    ? nativeSensors.sensors.map((s) => `${s.name} (${s.vendor})`).join(', ')
    : null;
  const sensorsSection = {
    id: 'sensors',
    title: 'Sensors Inventory',
    group: 'sensors_media',
    rows: [
      makeRow('Accelerometer', displayValue(accelAvail)),
      makeRow('Gyroscope', displayValue(gyroAvail)),
      makeRow('Magnetometer (Compass)', displayValue(magAvail)),
      makeRow('Barometer (Pressure)', displayValue(baroAvail)),
      makeRow('Ambient Light Sensor', displayValue(lightAvail)),
      makeRow('Pedometer (Step Counter)', displayValue(pedoAvail)),
      makeRow('Device Motion (Fusion)', displayValue(motionAvail)),
      makeRow('Hinge Angle Sensor', displayValue(Boolean(hingeState))),
      makeRow('Total hardware sensors', devBuildOrValue(nativeAvailable, nativeSensors.totalCount)),
      makeRow('Full native sensor list', devBuildOrValue(nativeAvailable, sensorsListPreview)),
    ],
  };

  // 11. Camera Hardware
  const nativeCameras = Array.isArray(nativeData.cameras) ? nativeData.cameras : [];
  const cameraSummaryRows = nativeCameras.map((cam) => {
    const mp = typeof cam.megapixels === 'number' ? `${cam.megapixels.toFixed(1)} MP` : 'Unknown MP';
    const focal = Array.isArray(cam.focalLengthsMm) && cam.focalLengthsMm.length > 0 ? `${cam.focalLengthsMm[0]}mm` : '';
    const aperture = Array.isArray(cam.apertures) && cam.apertures.length > 0 ? `f/${cam.apertures[0]}` : '';
    const extras = [mp, cam.pixelArray, aperture, focal, cam.hardwareLevel, cam.supportsOis ? 'OIS' : null, cam.supportsRaw ? 'RAW' : null]
      .filter(Boolean)
      .join(' · ');
    return makeRow(`Camera ${cam.id} (${cam.facing})`, extras);
  });

  const cameraSection = {
    id: 'camera',
    title: 'Camera Hardware',
    group: 'sensors_media',
    rows: [
      makeRow('Camera hardware present', displayValue(hasFeature('android.hardware.camera.any'))),
      makeRow('Front camera present', displayValue(hasFeature('android.hardware.camera.front'))),
      makeRow('Flash supported', displayValue(hasFeature('android.hardware.camera.flash'))),
      makeRow('Autofocus supported', displayValue(hasFeature('android.hardware.camera.autofocus'))),
      makeRow('RAW capture capability', displayValue(hasFeature('android.hardware.camera.capability.raw'))),
      makeRow('Concurrent multi-camera', displayValue(hasFeature('android.hardware.camera.concurrent'))),
      makeRow('ML Kit barcode scanner', displayValue(CameraView.isModernBarcodeScannerAvailable)),
      makeRow('ML Kit document scanner', displayValue(CameraView.isDocumentScannerAvailable)),
      ...(nativeAvailable
        ? cameraSummaryRows.length > 0
          ? cameraSummaryRows
          : [makeRow('Camera2 lenses', NOT_AVAILABLE)]
        : [makeRow('Per-lens Camera2 specs (MP, f/, OIS)', notAvailable(DEV_BUILD_REQUIRED))]),
    ],
  };

  // 12. Android OS & Accessibility
  const [a11yReader, a11yService, a11yMotion, a11yContrast, a11yInvert, a11yGray, a11yTimeout] = accessibilityInfo;
  const [, , webViewUa] = appExtras;
  const osSection = {
    id: 'os',
    title: 'Android OS & Accessibility',
    group: 'system_security',
    rows: [
      makeRow('OS name', displayValue(Device.osName || Platform.OS)),
      makeRow('OS version', displayValue(Device.osVersion)),
      makeRow('Platform API level', Platform.OS === 'android' ? displayValue(Device.platformApiLevel) : notAvailable('Android only')),
      makeRow('OS build ID (Display)', displayValue(Device.osBuildId)),
      makeRow('Internal build ID', displayValue(Device.osInternalBuildId)),
      makeRow('Build fingerprint', displayValue(Device.osBuildFingerprint)),
      makeRow('System uptime', formatDurationMs(uptimeMs)),
      makeRow('Security patch level', devBuildOrValue(nativeAvailable, nativeIdentity.securityPatch)),
      makeRow('Build type & tags', devBuildOrValue(nativeAvailable, nativeIdentity.buildType && nativeIdentity.buildTags ? `${nativeIdentity.buildType} / ${nativeIdentity.buildTags}` : null)),
      makeRow('Kernel release', devBuildOrValue(nativeAvailable, nativeIdentity.kernelRelease)),
      makeRow('Kernel architecture', devBuildOrValue(nativeAvailable, nativeIdentity.kernelMachine)),
      makeRow('Java / ART VM version', devBuildOrValue(nativeAvailable, nativeIdentity.javaVmVersion)),
      makeRow('Screen reader (TalkBack)', displayValue(a11yReader)),
      makeRow('Accessibility service active', displayValue(a11yService)),
      makeRow('Reduce motion', displayValue(a11yMotion)),
      makeRow('High text contrast', displayValue(a11yContrast)),
      makeRow('Invert colors', displayValue(a11yInvert)),
      makeRow('Grayscale display', displayValue(a11yGray)),
      makeRow('Accessibility timeout', typeof a11yTimeout === 'number' ? `${a11yTimeout} ms` : NOT_AVAILABLE),
      makeRow('WebView user agent', displayValue(webViewUa)),
    ],
  };

  // 13. Application Information
  const [lastUpdateDate, installReferrer] = appExtras;
  const nativeApp = nativeData.application || {};
  const appSection = {
    id: 'application',
    title: 'Application',
    group: 'system_security',
    rows: [
      makeRow('Execution environment', formatExecutionEnvironment(Constants.executionEnvironment, inExpoGo)),
      makeRow('Expo Go version', Constants.expoVersion ? displayValue(Constants.expoVersion) : notAvailable('Not running in Expo Go')),
      makeRow('Debug mode (__DEV__)', displayValue(Constants.debugMode)),
      makeRow('App name', displayValue(Application.applicationName)),
      makeRow('Application ID (Package)', inExpoGo && Application.applicationId ? `${Application.applicationId} (Expo Go host)` : displayValue(Application.applicationId)),
      makeRow('App version', displayValue(Application.nativeApplicationVersion)),
      makeRow('Build version', displayValue(Application.nativeBuildVersion)),
      makeRow('Android ID (SSAID)', Platform.OS === 'android' ? await safeRead('Android ID', () => Application.getAndroidId()) : notAvailable('Android only')),
      makeRow('Installation time', await safeRead('Installation time', () => Application.getInstallationTimeAsync(), formatTimestamp)),
      makeRow('Last update time', formatTimestamp(lastUpdateDate)),
      makeRow('Play install referrer', installReferrer ? displayValue(installReferrer) : notAvailable('Play Store unavailable')),
      makeRow('Target SDK version', devBuildOrValue(nativeAvailable, nativeApp.targetSdkVersion)),
      makeRow('Min SDK version', devBuildOrValue(nativeAvailable, nativeApp.minSdkVersion)),
      makeRow('Installer package', devBuildOrValue(nativeAvailable, nativeApp.installerPackage)),
      makeRow('Signing cert SHA-256', devBuildOrValue(nativeAvailable, nativeApp.signingCertSha256)),
    ],
  };

  // 14. Location & Environment
  const locationSection = {
    id: 'location',
    title: 'Location & Environment',
    group: 'connectivity',
    rows: [
      makeRow('Location services enabled', displayValue(locationProviders?.locationServicesEnabled)),
      makeRow('GPS provider available', displayValue(locationProviders?.gpsAvailable)),
      makeRow('Network location provider', displayValue(locationProviders?.networkAvailable)),
      makeRow('Passive location provider', displayValue(locationProviders?.passiveAvailable)),
      makeRow('Background location mode', displayValue(locationProviders?.backgroundModeEnabled)),
      makeRow('Ambient light (live)', 'Use Live Sensors panel below'),
      makeRow('Barometric pressure (live)', 'Use Live Sensors panel below'),
    ],
  };

  // 15. Audio & Multimedia
  const nativeMedia = nativeData.multimedia || {};
  const audioSection = {
    id: 'audio',
    title: 'Audio & Multimedia',
    group: 'sensors_media',
    rows: [
      makeRow('Audio output hardware', displayValue(hasFeature('android.hardware.audio.output'))),
      makeRow('Low-latency audio', displayValue(hasFeature('android.hardware.audio.low_latency'))),
      makeRow('Pro audio feature', displayValue(hasFeature('android.hardware.audio.pro'))),
      makeRow('Microphone hardware', displayValue(hasFeature('android.hardware.microphone'))),
      makeRow('Audio output devices', devBuildOrValue(nativeAvailable, nativeMedia.audioOutputs)),
      makeRow('Audio input devices', devBuildOrValue(nativeAvailable, nativeMedia.audioInputs)),
      makeRow('Ringer mode', devBuildOrValue(nativeAvailable, nativeMedia.ringerMode)),
      makeRow(
        'Media stream volume',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeMedia.mediaVolumePercent === 'number' ? `${nativeMedia.mediaVolumePercent}%` : null
        )
      ),
      makeRow(
        'Hardware media codecs',
        devBuildOrValue(
          nativeAvailable,
          typeof nativeMedia.hardwareDecoderCount === 'number'
            ? `${nativeMedia.hardwareDecoderCount} decoders / ${nativeMedia.hardwareEncoderCount} encoders (${(nativeMedia.hardwareVideoCodecs || []).join(', ')})`
            : null
        )
      ),
      makeRow('Widevine DRM security level', devBuildOrValue(nativeAvailable, nativeMedia.widevineSecurityLevel)),
      makeRow('Widevine DRM version', devBuildOrValue(nativeAvailable, nativeMedia.widevineVersion)),
    ],
  };

  // 16. Security & Device Integrity
  const [bioHasHw, bioTypes, bioEnrolled, bioSecLevel] = biometricsInfo;
  const nativeSec = nativeData.security || {};
  const securitySection = {
    id: 'security',
    title: 'Security & Integrity',
    group: 'system_security',
    rows: [
      makeRow('Biometric hardware present', displayValue(bioHasHw)),
      makeRow('Supported biometric types', formatAuthTypes(bioTypes)),
      makeRow('Biometrics enrolled', displayValue(bioEnrolled)),
      makeRow('Enrolled security level', formatSecurityLevel(bioSecLevel)),
      makeRow('StrongBox HSM keystore', nativeAvailable ? displayValue(nativeSec.hasStrongBoxKeystore) : displayValue(hasFeature('android.hardware.strongbox_keystore'))),
      makeRow('Verified boot feature', displayValue(hasFeature('android.software.verified_boot'))),
      makeRow('File-based encryption flag', displayValue(hasFeature('android.software.file_based_encryption'))),
      makeRow('Secure lock screen (Keyguard)', devBuildOrValue(nativeAvailable, nativeSec.isDeviceSecure)),
      makeRow('Storage encryption status', devBuildOrValue(nativeAvailable, nativeSec.storageEncryptionStatus)),
      makeRow(
        'Root check (Experimental heuristic)',
        isRootedHeuristic === null ? NOT_AVAILABLE : `${isRootedHeuristic ? 'Yes' : 'No'} (Heuristic)`
      ),
    ],
  };

  // 17. Permissions
  const [bgLocPerm, motionPerm, micPerm, writeSettingsPerm] = permissionsExtra;
  const permissionsSection = {
    id: 'permissions',
    title: 'Permissions',
    group: 'system_security',
    rows: [
      makeRow('Camera', await safeRead('Camera perm', () => Camera.getCameraPermissionsAsync(), formatPermissionResponse)),
      makeRow('Location (Foreground)', formatPermissionResponse(locationPerm)),
      makeRow('Location (Background)', formatPermissionResponse(bgLocPerm)),
      makeRow('Phone state (Cellular)', formatPermissionResponse(cellularPerm)),
      makeRow('Microphone (Audio)', formatPermissionResponse(micPerm)),
      makeRow('Motion activity', formatPermissionResponse(motionPerm)),
      makeRow('Modify system brightness', formatPermissionResponse(writeSettingsPerm)),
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
      makeRow('Device locale', displayValue(primaryLocale.languageTag || Intl.DateTimeFormat().resolvedOptions().locale)),
      makeRow('Region code', displayValue(primaryLocale.regionCode)),
      makeRow('Language script', displayValue(primaryLocale.languageScriptCode)),
      makeRow(
        'Currency',
        primaryLocale.currencyCode
          ? `${primaryLocale.currencyCode}${primaryLocale.currencySymbol ? ` (${primaryLocale.currencySymbol})` : ''}`
          : NOT_AVAILABLE
      ),
      makeRow('Measurement system', displayValue(primaryLocale.measurementSystem)),
      makeRow('Temperature unit', displayValue(primaryLocale.temperatureUnit)),
      makeRow('Text direction', displayValue(primaryLocale.textDirection?.toUpperCase())),
      makeRow('Calendar system', displayValue(primaryCalendar.calendar || Intl.DateTimeFormat().resolvedOptions().calendar)),
      makeRow('24-hour clock', displayValue(primaryCalendar.uses24hourClock)),
      makeRow('First day of week', formatWeekday(primaryCalendar.firstWeekday)),
      makeRow('Device timezone', displayValue(primaryCalendar.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone)),
      makeRow('UTC offset', formatUtcOffset(now)),
    ],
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

  return {
    generatedAt: now.toISOString(),
    runtimeMode: nativeAvailable ? 'native' : inExpoGo ? 'expo-go' : 'standalone',
    metrics: {
      batteryRatio,
      storageUsedRatio,
      networkType: formatNetworkType(networkState?.type ?? netInfoState?.type),
      gpuRenderer: gpuInfo?.renderer || null,
      sensorCount: nativeAvailable
        ? nativeSensors.totalCount ?? null
        : sensorAvailability.filter(Boolean).length,
      biometricsSummary: formatAuthTypes(bioTypes),
    },
    sections: [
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
    ],
  };
}

function safeSync(fn, fallback) {
  try {
    return fn();
  } catch {
    return fallback;
  }
}
