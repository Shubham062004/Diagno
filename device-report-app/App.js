import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  PixelRatio,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Application from 'expo-application';
import * as Battery from 'expo-battery';
import * as Brightness from 'expo-brightness';
import { Camera } from 'expo-camera';
import * as Cellular from 'expo-cellular';
import * as Device from 'expo-device';
import * as FileSystem from 'expo-file-system/legacy';
import * as Location from 'expo-location';
import * as MediaLibrary from 'expo-media-library';
import * as Network from 'expo-network';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';

const NOT_AVAILABLE = 'N/A';

function displayValue(value) {
  if (value === null || value === undefined || value === '') {
    return NOT_AVAILABLE;
  }

  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }

  return String(value);
}

async function safeRead(label, read, format = displayValue) {
  try {
    return format(await read());
  } catch (error) {
    console.warn(`Unable to read ${label} for the device report.`, error);
    return NOT_AVAILABLE;
  }
}

async function readSection(title, fields) {
  const values = await Promise.all(
    fields.map(([label, read, format]) => safeRead(label, read, format))
  );

  return {
    title,
    rows: fields.map(([label], index) => ({ label, value: values[index] })),
  };
}

function cacheAsync(read) {
  let promise;
  return () => {
    if (!promise) {
      promise = read();
    }
    return promise;
  };
}

function formatBytes(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value).toLocaleString()
    : NOT_AVAILABLE;
}

function formatGigabytes(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? `${(value / 1_000_000_000).toFixed(2)} GB`
    : NOT_AVAILABLE;
}

function permissionStatus(permission) {
  return permission && permission.granted ? 'Granted' : 'Denied';
}

function formatBatteryLevel(level) {
  return typeof level === 'number' && level >= 0
    ? `${Math.round(level * 100)}%`
    : NOT_AVAILABLE;
}

function formatBrightness(level) {
  return typeof level === 'number' && Number.isFinite(level)
    ? `${Math.round(level * 100)}%`
    : NOT_AVAILABLE;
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
  return typeNames[value] || NOT_AVAILABLE;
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
  return stateNames[value] || NOT_AVAILABLE;
}

function formatCellularGeneration(value) {
  const generations = Cellular.CellularGeneration;
  const generationNames = {
    [generations.CELLULAR_2G]: '2G',
    [generations.CELLULAR_3G]: '3G',
    [generations.CELLULAR_4G]: '4G',
    [generations.CELLULAR_5G]: '5G',
  };
  return generationNames[value] || NOT_AVAILABLE;
}

async function createDeviceReport() {
  const getNetworkState = cacheAsync(() => Network.getNetworkStateAsync());
  const getFreeDiskSpace = cacheAsync(() => FileSystem.getFreeDiskStorageAsync());
  const getTotalDiskCapacity = cacheAsync(() => FileSystem.getTotalDiskCapacityAsync());

  const sections = await Promise.all([
    readSection('Device', [
      ['Brand', () => Device.brand],
      ['Manufacturer', () => Device.manufacturer],
      ['Model name', () => Device.modelName],
      ['Device name', () => Device.deviceName],
      ['Device type', () => Device.deviceType, formatDeviceType],
      ['OS name', () => Device.osName],
      ['OS version', () => Device.osVersion],
      ['OS build ID', () => Device.osBuildId],
      ['Platform API level', () => Device.platformApiLevel],
      ['Physical device', () => Device.isDevice],
      ['Total memory (bytes)', () => Device.totalMemory, formatBytes],
      ['Total memory (GB)', () => Device.totalMemory, formatGigabytes],
      ['Device year class', () => Device.deviceYearClass],
    ]),
    readSection('Application', [
      ['App name', () => Application.applicationName],
      ['App version', () => Application.nativeApplicationVersion],
      ['Build version', () => Application.nativeBuildVersion],
      ['Android ID', () => Application.getAndroidId()],
      [
        'Installation time',
        async () => (await Application.getInstallationTimeAsync()).toLocaleString(),
      ],
    ]),
    readSection('Network', [
      ['Connection type', async () => (await getNetworkState()).type],
      ['Connected', async () => (await getNetworkState()).isConnected],
      [
        'Internet reachable',
        async () => (await getNetworkState()).isInternetReachable,
      ],
      [
        'IP address',
        () => Network.getIpAddressAsync(),
        (value) => (value === '0.0.0.0' ? NOT_AVAILABLE : displayValue(value)),
      ],
    ]),
    readSection('Cellular', [
      ['Carrier name', () => Cellular.getCarrierNameAsync()],
      ['ISO country code', () => Cellular.getIsoCountryCodeAsync()],
      ['Mobile country code', () => Cellular.getMobileCountryCodeAsync()],
      ['Mobile network code', () => Cellular.getMobileNetworkCodeAsync()],
      [
        'Cellular generation',
        () => Cellular.getCellularGenerationAsync(),
        formatCellularGeneration,
      ],
    ]),
    readSection('Battery', [
      ['Level', () => Battery.getBatteryLevelAsync(), formatBatteryLevel],
      ['Charging state', () => Battery.getBatteryStateAsync(), formatBatteryState],
      ['Low power mode', () => Battery.isLowPowerModeEnabledAsync()],
    ]),
    readSection('Display', [
      [
        'Screen width (pixels)',
        () => Math.round(Dimensions.get('screen').width * PixelRatio.get()),
      ],
      [
        'Screen height (pixels)',
        () => Math.round(Dimensions.get('screen').height * PixelRatio.get()),
      ],
      ['Pixel ratio', () => PixelRatio.get()],
      ['Current brightness', () => Brightness.getBrightnessAsync(), formatBrightness],
    ]),
    readSection('Storage', [
      ['Free disk space (bytes)', getFreeDiskSpace, formatBytes],
      ['Free disk space (GB)', getFreeDiskSpace, formatGigabytes],
      ['Total disk capacity (bytes)', getTotalDiskCapacity, formatBytes],
      ['Total disk capacity (GB)', getTotalDiskCapacity, formatGigabytes],
    ]),
    readSection('Permissions', [
      ['Camera', () => Camera.getCameraPermissionsAsync(), permissionStatus],
      ['Location', () => Location.getForegroundPermissionsAsync(), permissionStatus],
      [
        'Media library',
        () => MediaLibrary.getPermissionsAsync(false, ['photo', 'video']),
        permissionStatus,
      ],
    ]),
    readSection('Locale', [
      ['Device timezone', () => Intl.DateTimeFormat().resolvedOptions().timeZone],
    ]),
  ]);

  return {
    generatedAt: new Date().toISOString(),
    sections,
  };
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createReportHtml(report) {
  const tables = report.sections
    .map(
      (section) => `
        <h2>${escapeHtml(section.title)}</h2>
        <table>
          <tbody>
            ${section.rows
              .map(
                (row) => `
                  <tr>
                    <th>${escapeHtml(row.label)}</th>
                    <td>${escapeHtml(row.value)}</td>
                  </tr>`
              )
              .join('')}
          </tbody>
        </table>`
    )
    .join('');

  return `
    <!DOCTYPE html>
    <html>
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <style>
          body { color: #0f172a; font-family: Arial, sans-serif; margin: 28px; }
          h1 { color: #1d4ed8; margin-bottom: 4px; }
          .generated { color: #64748b; font-size: 12px; margin-bottom: 24px; }
          h2 { background: #e2e8f0; border-radius: 6px; font-size: 16px; padding: 8px 10px; }
          table { border-collapse: collapse; margin-bottom: 20px; width: 100%; }
          th, td { border-bottom: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; vertical-align: top; }
          th { color: #334155; font-weight: 600; width: 42%; }
          td { color: #0f172a; overflow-wrap: anywhere; }
        </style>
      </head>
      <body>
        <h1>Device Report</h1>
        <div class="generated">Generated ${escapeHtml(report.generatedAt)}</div>
        ${tables}
      </body>
    </html>`;
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function ExportButtons({ disabled, exporting, onDownloadJson, onDownloadPdf }) {
  return (
    <View style={styles.exportRow}>
      <TouchableOpacity
        accessibilityRole="button"
        disabled={disabled}
        onPress={onDownloadJson}
        style={[styles.exportButton, disabled && styles.buttonDisabled]}
      >
        <Text style={styles.exportButtonText}>
          {exporting === 'json' ? 'Sharing JSON...' : 'Download JSON'}
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        accessibilityRole="button"
        disabled={disabled}
        onPress={onDownloadPdf}
        style={[styles.exportButton, disabled && styles.buttonDisabled]}
      >
        <Text style={styles.exportButtonText}>
          {exporting === 'pdf' ? 'Sharing PDF...' : 'Download PDF'}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

export default function App() {
  const [report, setReport] = useState(
    /** @type {Awaited<ReturnType<typeof createDeviceReport>> | null} */ (null)
  );
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(/** @type {'json' | 'pdf' | null} */ (null));

  const checkDevice = async () => {
    setLoading(true);
    try {
      setReport(await createDeviceReport());
    } catch (error) {
      console.error('Unable to generate the device report.', error);
      Alert.alert('Report unavailable', errorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  const shareFile = async (uri, mimeType, dialogTitle) => {
    if (!(await Sharing.isAvailableAsync())) {
      throw new Error('The native share sheet is unavailable on this device.');
    }

    await Sharing.shareAsync(uri, { mimeType, dialogTitle });
  };

  const downloadJson = async () => {
    if (!report) return;

    setExporting('json');
    try {
      if (!FileSystem.documentDirectory) {
        throw new Error('The app document directory is unavailable.');
      }

      const fileUri = `${FileSystem.documentDirectory}device-report.json`;
      await FileSystem.writeAsStringAsync(fileUri, JSON.stringify(report, null, 2));
      await shareFile(fileUri, 'application/json', 'Share Device Report JSON');
    } catch (error) {
      console.error('Unable to export the JSON report.', error);
      Alert.alert('JSON export failed', errorMessage(error));
    } finally {
      setExporting(null);
    }
  };

  const downloadPdf = async () => {
    if (!report) return;

    setExporting('pdf');
    try {
      const { uri } = await Print.printToFileAsync({ html: createReportHtml(report) });
      await shareFile(uri, 'application/pdf', 'Share Device Report PDF');
    } catch (error) {
      console.error('Unable to export the PDF report.', error);
      Alert.alert('PDF export failed', errorMessage(error));
    } finally {
      setExporting(null);
    }
  };

  const exportsDisabled = !report || exporting !== null;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.title}>Device Report</Text>

        <ExportButtons
          disabled={exportsDisabled}
          exporting={exporting}
          onDownloadJson={downloadJson}
          onDownloadPdf={downloadPdf}
        />

        <TouchableOpacity
          accessibilityRole="button"
          disabled={loading}
          onPress={checkDevice}
          style={[styles.checkButton, loading && styles.buttonDisabled]}
        >
          {loading ? (
            <ActivityIndicator color="#ffffff" />
          ) : (
            <Text style={styles.checkButtonText}>Check Device</Text>
          )}
        </TouchableOpacity>

        {report ? (
          <View style={styles.report}>
            {report.sections.map((section) => (
              <View key={section.title} style={styles.card}>
                <Text style={styles.sectionTitle}>{section.title}</Text>
                {section.rows.map((row) => (
                  <View key={row.label} style={styles.dataRow}>
                    <Text style={styles.label}>{row.label}</Text>
                    <Text selectable style={styles.value}>
                      {row.value}
                    </Text>
                  </View>
                ))}
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.hint}>Tap Check Device to generate your report.</Text>
        )}

        <ExportButtons
          disabled={exportsDisabled}
          exporting={exporting}
          onDownloadJson={downloadJson}
          onDownloadPdf={downloadPdf}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0f172a',
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 28,
  },
  title: {
    color: '#ffffff',
    fontSize: 28,
    fontWeight: '700',
    marginBottom: 18,
    textAlign: 'center',
  },
  exportRow: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  exportButton: {
    alignItems: 'center',
    backgroundColor: '#3b82f6',
    borderRadius: 10,
    flex: 1,
    justifyContent: 'center',
    minHeight: 46,
    paddingHorizontal: 8,
    paddingVertical: 10,
  },
  exportButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  buttonDisabled: {
    opacity: 0.45,
  },
  checkButton: {
    alignItems: 'center',
    backgroundColor: '#3b82f6',
    borderRadius: 14,
    justifyContent: 'center',
    minHeight: 62,
    marginBottom: 20,
  },
  checkButtonText: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: '700',
  },
  report: {
    gap: 14,
  },
  card: {
    backgroundColor: '#1e293b',
    borderRadius: 14,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  sectionTitle: {
    color: '#ffffff',
    fontSize: 17,
    fontWeight: '700',
    marginBottom: 8,
  },
  dataRow: {
    borderTopColor: '#334155',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    paddingVertical: 9,
  },
  label: {
    color: '#cbd5e1',
    flex: 1,
    fontSize: 13,
  },
  value: {
    color: '#ffffff',
    flex: 1,
    fontSize: 13,
    textAlign: 'right',
  },
  hint: {
    color: '#94a3b8',
    fontSize: 14,
    marginBottom: 20,
    textAlign: 'center',
  },
});
