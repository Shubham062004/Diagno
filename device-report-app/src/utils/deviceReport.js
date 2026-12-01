import { Dimensions, PixelRatio, Platform } from 'react-native';
import * as Application from 'expo-application';
import * as Battery from 'expo-battery';
import * as Brightness from 'expo-brightness';
import { Camera } from 'expo-camera';
import * as Cellular from 'expo-cellular';
import * as Device from 'expo-device';
import { Paths } from 'expo-file-system';
import * as Location from 'expo-location';
import * as MediaLibrary from 'expo-media-library';
import * as Network from 'expo-network';
import {
  NOT_AVAILABLE,
  displayValue,
  formatBatteryLevel,
  formatBrightness,
  formatDataSize,
  formatExactBytes,
  formatNetworkType,
  formatPermissionResponse,
  formatTimestamp,
  formatUtcOffset,
  getErrorMessage,
  notAvailable,
} from './formatters';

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

async function readSection(id, title, fields) {
  const values = await Promise.all(
    fields.map(([label, read, format, fallback]) => safeRead(label, read, format, fallback))
  );

  return {
    id,
    title,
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
    [types.PHONE]: 'Phone',
    [types.TABLET]: 'Tablet',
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

function formatCellularGeneration(value, permission) {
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

  if (permission && !permission.granted) {
    return notAvailable('Phone state permission required');
  }

  return notAvailable('No active cellular data or SIM');
}

function formatYearClass(year) {
  return typeof year === 'number' && Number.isFinite(year) && year > 0
    ? String(year)
    : notAvailable('Unknown device profile');
}

function formatIpAddress(ip) {
  if (typeof ip !== 'string' || ip.trim() === '' || ip === '0.0.0.0') {
    return notAvailable('No active IPv4 address');
  }
  return ip.trim();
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
 * Collects all device and system diagnostics independently with graceful fallbacks.
 * @returns {Promise<{ generatedAt: string, metrics: { batteryRatio: number | null, storageUsedRatio: number | null, networkType: string }, sections: Array<{ id: string, title: string, rows: Array<{ label: string, value: string }> }> }>}
 */
export async function createDeviceReport() {
  const now = new Date();
  const getNetworkState = cacheAsync(() => Network.getNetworkStateAsync());
  const getCellularPermission = cacheAsync(() => Cellular.getPermissionsAsync());
  const getBatteryAvailable = cacheAsync(() => Battery.isAvailableAsync());
  const getBatteryLevel = cacheAsync(async () => {
    const supported = await getBatteryAvailable();
    if (!supported) return null;
    return Battery.getBatteryLevelAsync();
  });
  const getFreeDiskSpace = cacheAsync(() => Paths.availableDiskSpace);
  const getTotalDiskCapacity = cacheAsync(() => Paths.totalDiskSpace);

  const screen = Dimensions.get('screen');
  const pixelRatio = PixelRatio.get();

  const [
    deviceSection,
    appSection,
    networkSection,
    cellularSection,
    batterySection,
    displaySection,
    storageSection,
    permissionsBaseSection,
    mediaPermissionRows,
    localeSection,
    rawBatteryLevel,
    rawFreeDisk,
    rawTotalDisk,
    rawNetworkState,
  ] = await Promise.all([
    readSection('device', 'Device Identity', [
      ['Brand', () => Device.brand],
      ['Manufacturer', () => Device.manufacturer],
      ['Model name', () => Device.modelName],
      ['Device name', () => Device.deviceName],
      ['Device type', () => Device.deviceType, formatDeviceType],
      ['OS name', () => Device.osName || Platform.OS],
      ['OS version', () => Device.osVersion],
      ['OS build ID', () => Device.osBuildId],
      [
        'Platform API level',
        () =>
          Platform.OS === 'android'
            ? Device.platformApiLevel
            : notAvailable('Android only'),
      ],
      ['Physical device', () => Device.isDevice],
      ['Total RAM', () => Device.totalMemory, formatDataSize],
      ['Total RAM (bytes)', () => Device.totalMemory, formatExactBytes],
      ['Device year class', () => Device.deviceYearClass, formatYearClass],
    ]),
    readSection('application', 'Application', [
      ['App name', () => Application.applicationName],
      ['App version', () => Application.nativeApplicationVersion],
      ['Build version', () => Application.nativeBuildVersion],
      [
        'Android ID',
        () =>
          Platform.OS === 'android'
            ? Application.getAndroidId()
            : notAvailable('Android only'),
      ],
      [
        'Installation time',
        () => Application.getInstallationTimeAsync(),
        formatTimestamp,
      ],
    ]),
    readSection('network', 'Network', [
      ['Connection type', async () => (await getNetworkState())?.type, formatNetworkType],
      ['Connected', async () => (await getNetworkState())?.isConnected],
      ['Internet reachable', async () => (await getNetworkState())?.isInternetReachable],
      ['IPv4 address', () => Network.getIpAddressAsync(), formatIpAddress],
      [
        'Airplane mode',
        () =>
          Platform.OS === 'android'
            ? Network.isAirplaneModeEnabledAsync()
            : notAvailable('Android only'),
      ],
    ]),
    (async () => {
      const cellularPerm = await safeRaw('Cellular permission', getCellularPermission);
      return readSection('cellular', 'Cellular', [
        [
          'Carrier name',
          () => Cellular.getCarrierNameAsync(),
          (val) => (val ? displayValue(val) : notAvailable('No ready SIM or carrier')),
        ],
        [
          'ISO country code',
          () => Cellular.getIsoCountryCodeAsync(),
          (val) => (val ? String(val).trim().toUpperCase() : notAvailable('SIM unavailable')),
        ],
        [
          'Mobile country code',
          () => Cellular.getMobileCountryCodeAsync(),
          (val) => (val ? displayValue(val) : notAvailable('SIM unavailable')),
        ],
        [
          'Mobile network code',
          () => Cellular.getMobileNetworkCodeAsync(),
          (val) => (val ? displayValue(val) : notAvailable('SIM unavailable')),
        ],
        [
          'Cellular generation',
          () => Cellular.getCellularGenerationAsync(),
          (val) => formatCellularGeneration(val, cellularPerm),
        ],
      ]);
    })(),
    readSection('battery', 'Battery', [
      ['Battery level', getBatteryLevel, formatBatteryLevel],
      [
        'Charging state',
        async () => ((await getBatteryAvailable()) ? Battery.getBatteryStateAsync() : null),
        formatBatteryState,
      ],
      [
        'Low power mode',
        async () => ((await getBatteryAvailable()) ? Battery.isLowPowerModeEnabledAsync() : null),
      ],
    ]),
    readSection('display', 'Display', [
      [
        'Screen width (pixels)',
        () =>
          Number.isFinite(screen.width) && Number.isFinite(pixelRatio)
            ? `${Math.round(screen.width * pixelRatio)} px`
            : NOT_AVAILABLE,
      ],
      [
        'Screen height (pixels)',
        () =>
          Number.isFinite(screen.height) && Number.isFinite(pixelRatio)
            ? `${Math.round(screen.height * pixelRatio)} px`
            : NOT_AVAILABLE,
      ],
      [
        'Logical resolution',
        () =>
          Number.isFinite(screen.width) && Number.isFinite(screen.height)
            ? `${Math.round(screen.width)} × ${Math.round(screen.height)} dp`
            : NOT_AVAILABLE,
      ],
      [
        'Pixel ratio',
        () => (Number.isFinite(pixelRatio) ? `${pixelRatio}x` : NOT_AVAILABLE),
      ],
      [
        'Brightness mode',
        () =>
          Platform.OS === 'android'
            ? Brightness.getSystemBrightnessModeAsync()
            : notAvailable('Android only'),
        (val) => (typeof val === 'string' ? val : formatBrightnessMode(val)),
      ],
      ['Current brightness', () => Brightness.getBrightnessAsync(), formatBrightness],
    ]),
    (async () => {
      const [freeBytes, totalBytes] = await Promise.all([
        safeRaw('Available storage', getFreeDiskSpace),
        safeRaw('Total storage', getTotalDiskCapacity),
      ]);

      const validTotal =
        typeof totalBytes === 'number' && Number.isFinite(totalBytes) && totalBytes > 0;
      const validFree =
        typeof freeBytes === 'number' && Number.isFinite(freeBytes) && freeBytes >= 0;
      const validPair = validTotal && validFree && freeBytes <= totalBytes;

      const usedBytes = validPair ? totalBytes - freeBytes : null;
      const usedPct = validPair ? Math.round((usedBytes / totalBytes) * 100) : null;
      const freePct = validPair ? Math.round((freeBytes / totalBytes) * 100) : null;

      return {
        id: 'storage',
        title: 'Storage',
        rows: [
          {
            label: 'Total capacity',
            value: formatDataSize(totalBytes),
          },
          {
            label: 'Available space',
            value:
              freePct !== null
                ? `${formatDataSize(freeBytes)} (${freePct}%)`
                : formatDataSize(freeBytes),
          },
          {
            label: 'Used space',
            value:
              usedPct !== null
                ? `${formatDataSize(usedBytes)} (${usedPct}%)`
                : NOT_AVAILABLE,
          },
          {
            label: 'Available space (bytes)',
            value: formatExactBytes(freeBytes),
          },
          {
            label: 'Total capacity (bytes)',
            value: formatExactBytes(totalBytes),
          },
        ],
      };
    })(),
    readSection('permissions', 'Permissions', [
      [
        'Camera',
        () => Camera.getCameraPermissionsAsync(),
        formatPermissionResponse,
        () => notAvailable('Permission check unavailable'),
      ],
      [
        'Location (Foreground)',
        () => Location.getForegroundPermissionsAsync(),
        formatPermissionResponse,
        () => notAvailable('Permission check unavailable'),
      ],
      [
        'Phone state (Cellular)',
        getCellularPermission,
        formatPermissionResponse,
        () => notAvailable('Permission check unavailable'),
      ],
    ]),
    readMediaLibraryRows(),
    readSection('locale', 'Locale & Timezone', [
      ['Device locale', () => Intl.DateTimeFormat().resolvedOptions().locale],
      ['Device timezone', () => Intl.DateTimeFormat().resolvedOptions().timeZone],
      ['UTC offset', () => formatUtcOffset(now)],
    ]),
    safeRaw('Battery level metric', getBatteryLevel),
    safeRaw('Free disk metric', getFreeDiskSpace),
    safeRaw('Total disk metric', getTotalDiskCapacity),
    safeRaw('Network metric', getNetworkState),
  ]);

  const permissionsSection = {
    ...permissionsBaseSection,
    rows: [...permissionsBaseSection.rows, ...mediaPermissionRows],
  };

  const batteryRatio =
    typeof rawBatteryLevel === 'number' &&
    Number.isFinite(rawBatteryLevel) &&
    rawBatteryLevel >= 0 &&
    rawBatteryLevel <= 1.05
      ? Math.min(1, Math.max(0, rawBatteryLevel))
      : null;

  const storageUsedRatio =
    typeof rawTotalDisk === 'number' &&
    Number.isFinite(rawTotalDisk) &&
    rawTotalDisk > 0 &&
    typeof rawFreeDisk === 'number' &&
    Number.isFinite(rawFreeDisk) &&
    rawFreeDisk >= 0 &&
    rawFreeDisk <= rawTotalDisk
      ? Math.min(1, Math.max(0, (rawTotalDisk - rawFreeDisk) / rawTotalDisk))
      : null;

  return {
    generatedAt: now.toISOString(),
    metrics: {
      batteryRatio,
      storageUsedRatio,
      networkType: formatNetworkType(rawNetworkState?.type),
    },
    sections: [
      deviceSection,
      appSection,
      networkSection,
      cellularSection,
      batterySection,
      displaySection,
      storageSection,
      permissionsSection,
      localeSection,
    ],
  };
}
