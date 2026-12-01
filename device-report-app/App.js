import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import * as Cellular from 'expo-cellular';
import * as Location from 'expo-location';
import { Camera } from 'expo-camera';
import { requestRecordingPermissionsAsync } from 'expo-audio';
import {
  Accelerometer,
  Barometer,
  Gyroscope,
  LightSensor,
  Magnetometer,
} from 'expo-sensors';
import * as Hinge from 'expo-hinge';
import { createDeviceReport } from './src/utils/deviceReport';
import { exportReportAsJson, exportReportAsPdf } from './src/utils/reportExport';
import {
  NOT_AVAILABLE,
  formatDataSize,
  formatTimestamp,
  getErrorMessage,
} from './src/utils/formatters';

const THEME = {
  bg: '#0f172a',
  surface: '#1e293b',
  surfaceAlt: '#162033',
  border: '#334155',
  borderSubtle: '#263349',
  primary: '#2563eb',
  primaryLight: '#60a5fa',
  secondaryBtn: '#1e3a5f',
  text: '#f8fafc',
  textSecondary: '#cbd5e1',
  textMuted: '#94a3b8',
  successBg: 'rgba(16, 185, 129, 0.14)',
  successBorder: 'rgba(16, 185, 129, 0.45)',
  successText: '#6ee7b7',
  warningBg: 'rgba(245, 158, 11, 0.14)',
  warningBorder: 'rgba(245, 158, 11, 0.4)',
  warningText: '#fbbf24',
  errorBg: 'rgba(239, 68, 68, 0.14)',
  errorBorder: 'rgba(239, 68, 68, 0.45)',
  errorText: '#fca5a5',
  infoBg: 'rgba(59, 130, 246, 0.14)',
  infoBorder: 'rgba(59, 130, 246, 0.4)',
  infoText: '#bfdbfe',
};

const DIAGNOSTIC_CATEGORIES = [
  'Device Identity',
  'Hardware & SoC',
  'CPU & Memory',
  'Storage',
  'Battery',
  'Display & GPU',
  'Network & Wi-Fi',
  'SIM & Cellular',
  'Sensors',
  'Camera',
  'Android OS',
  'Application',
  'Location',
  'Audio & DRM',
  'Security',
  'Permissions',
  'Locale & Timezone',
];

const CATEGORY_GROUPS = [
  { id: 'all', label: 'All' },
  { id: 'core', label: 'Core' },
  { id: 'hardware', label: 'Hardware' },
  { id: 'connectivity', label: 'Connectivity' },
  { id: 'sensors_media', label: 'Sensors & Media' },
  { id: 'system_security', label: 'System & Security' },
];

const PERMISSION_ACTIONS = [
  {
    id: 'cellular',
    label: 'Phone State',
    request: () => Cellular.requestPermissionsAsync(),
  },
  {
    id: 'location',
    label: 'Location',
    request: () => Location.requestForegroundPermissionsAsync(),
  },
  {
    id: 'camera',
    label: 'Camera',
    request: () => Camera.requestCameraPermissionsAsync(),
  },
  {
    id: 'microphone',
    label: 'Microphone',
    request: () => requestRecordingPermissionsAsync(),
  },
];

const SENSOR_POLL_INTERVAL_MS = 250;

function formatRuntimeModeLabel(runtimeMode) {
  if (runtimeMode === 'native') {
    return { label: 'Dev Build (Native)', variant: 'ready' };
  }
  if (runtimeMode === 'expo-go') {
    return { label: 'Expo Go', variant: 'info' };
  }
  if (runtimeMode === 'standalone') {
    return { label: 'Standalone', variant: 'info' };
  }
  return null;
}

function getValueToneStyle(value) {
  if (typeof value !== 'string') {
    return null;
  }

  if (value === 'Granted' || value === 'Yes' || value === 'Full') {
    return styles.valuePositive;
  }

  if (value.startsWith('Denied') || value.startsWith('Overheat')) {
    return styles.valueWarning;
  }

  if (value.startsWith(NOT_AVAILABLE) || value === 'Not Requested') {
    return styles.valueMuted;
  }

  return null;
}

function formatAxisReading(data, unit) {
  if (!data || typeof data.x !== 'number' || typeof data.y !== 'number' || typeof data.z !== 'number') {
    return 'Waiting...';
  }
  return `X ${data.x.toFixed(2)}, Y ${data.y.toFixed(2)}, Z ${data.z.toFixed(2)} ${unit}`;
}

function formatGpsSnapshotRows(snapshot) {
  if (!snapshot) {
    return [];
  }

  if (snapshot.error) {
    return [{ label: 'GPS status', value: snapshot.error }];
  }

  const rows = [];
  const coords = snapshot.location?.coords;
  if (coords) {
    rows.push({
      label: 'Coordinates (lat, lon)',
      value: `${coords.latitude.toFixed(6)}, ${coords.longitude.toFixed(6)}`,
    });
    rows.push({
      label: 'Horizontal accuracy',
      value: typeof coords.accuracy === 'number' ? `±${coords.accuracy.toFixed(1)} m` : NOT_AVAILABLE,
    });
    rows.push({
      label: 'Altitude (WGS 84)',
      value: typeof coords.altitude === 'number' ? `${coords.altitude.toFixed(1)} m` : NOT_AVAILABLE,
    });
    rows.push({
      label: 'Speed',
      value:
        typeof coords.speed === 'number' && coords.speed >= 0
          ? `${coords.speed.toFixed(2)} m/s`
          : NOT_AVAILABLE,
    });
    rows.push({
      label: 'Mocked provider',
      value:
        typeof snapshot.location?.mocked === 'boolean'
          ? snapshot.location.mocked
            ? 'Yes'
            : 'No'
          : NOT_AVAILABLE,
    });
  }

  if (snapshot.heading) {
    const mag = snapshot.heading.magHeading;
    const trueH = snapshot.heading.trueHeading;
    rows.push({
      label: 'Compass heading',
      value:
        typeof trueH === 'number' && trueH >= 0
          ? `${Math.round(trueH)}° True / ${Math.round(mag)}° Mag`
          : typeof mag === 'number' && mag >= 0
            ? `${Math.round(mag)}° Magnetic`
            : NOT_AVAILABLE,
    });
  }

  if (snapshot.capturedAt) {
    rows.push({
      label: 'Snapshot time',
      value: formatTimestamp(snapshot.capturedAt),
    });
  }

  return rows;
}

function ProgressBar({ ratio, color }) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) {
    return null;
  }

  const clampedPct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  return (
    <View
      style={styles.progressTrack}
      accessibilityRole="progressbar"
      accessibilityValue={{ now: clampedPct, min: 0, max: 100 }}
    >
      <View style={[styles.progressFill, { width: `${clampedPct}%`, backgroundColor: color }]} />
    </View>
  );
}

function Header({ statusLabel, statusVariant, runtimeBadge }) {
  const pillStyle =
    statusVariant === 'error'
      ? styles.pillError
      : statusVariant === 'ready'
        ? styles.pillReady
        : statusVariant === 'busy'
          ? styles.pillBusy
          : styles.pillIdle;

  return (
    <View style={styles.header}>
      <View style={styles.headerTextGroup}>
        <View style={styles.brandRow}>
          <View style={styles.brandDot} />
          <Text style={styles.title}>Diagno</Text>
        </View>
        <Text style={styles.subtitle}>Device Information & Diagnostics</Text>
      </View>
      <View style={styles.headerPills}>
        {runtimeBadge ? (
          <View
            style={[
              styles.statusPill,
              runtimeBadge.variant === 'ready' ? styles.pillReady : styles.pillBusy,
            ]}
          >
            <Text style={styles.statusPillText}>{runtimeBadge.label}</Text>
          </View>
        ) : null}
        <View style={[styles.statusPill, pillStyle]}>
          <Text style={styles.statusPillText}>{statusLabel}</Text>
        </View>
      </View>
    </View>
  );
}

function ExportActions({ disabled, exporting, isStacked, onExportJson, onExportPdf }) {
  return (
    <View style={styles.exportSection}>
      <Text style={styles.exportHeading}>EXPORT REPORT</Text>
      <View style={[styles.exportRow, isStacked && styles.exportRowStacked]}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Export device report as JSON"
          accessibilityState={{ disabled, busy: exporting === 'json' }}
          activeOpacity={0.8}
          disabled={disabled}
          onPress={onExportJson}
          style={[styles.exportButton, disabled && styles.buttonDisabled]}
        >
          {exporting === 'json' ? (
            <View style={styles.buttonInlineContent}>
              <ActivityIndicator color="#ffffff" size="small" />
              <Text style={styles.exportButtonText}>Exporting JSON...</Text>
            </View>
          ) : (
            <Text style={styles.exportButtonText}>Export JSON</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Export device report as PDF"
          accessibilityState={{ disabled, busy: exporting === 'pdf' }}
          activeOpacity={0.8}
          disabled={disabled}
          onPress={onExportPdf}
          style={[styles.exportButton, disabled && styles.buttonDisabled]}
        >
          {exporting === 'pdf' ? (
            <View style={styles.buttonInlineContent}>
              <ActivityIndicator color="#ffffff" size="small" />
              <Text style={styles.exportButtonText}>Exporting PDF...</Text>
            </View>
          ) : (
            <Text style={styles.exportButtonText}>Export PDF</Text>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

function FeedbackBanner({ feedback, onDismiss }) {
  if (!feedback) {
    return null;
  }

  const bannerStyle =
    feedback.type === 'error'
      ? styles.bannerError
      : feedback.type === 'success'
        ? styles.bannerSuccess
        : styles.bannerInfo;

  const textStyle =
    feedback.type === 'error'
      ? styles.bannerTextError
      : feedback.type === 'success'
        ? styles.bannerTextSuccess
        : styles.bannerTextInfo;

  return (
    <View style={[styles.banner, bannerStyle]} accessibilityLiveRegion="polite">
      <Text style={[styles.bannerMessage, textStyle]}>{feedback.message}</Text>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="Dismiss status message"
        hitSlop={8}
        onPress={onDismiss}
      >
        <Text style={[styles.bannerDismiss, textStyle]}>Dismiss</Text>
      </TouchableOpacity>
    </View>
  );
}

function RuntimeModeNotice({ runtimeMode }) {
  if (runtimeMode !== 'expo-go') {
    return null;
  }

  return (
    <View style={styles.runtimeNotice}>
      <Text style={styles.runtimeNoticeTitle}>Expo Go Mode Active</Text>
      <Text style={styles.runtimeNoticeText}>
        Deep Android APIs (SoC, live RAM/thermal, battery temperature/current, Camera2 lenses, Widevine DRM, full sensor list, Wi-Fi DNS/RSSI) unlock automatically when built with a Development Build.
      </Text>
    </View>
  );
}

function SummaryStrip({ report, isNarrowScreen }) {
  if (!report) {
    return null;
  }

  const batteryPct =
    typeof report.metrics?.batteryRatio === 'number'
      ? `${Math.round(report.metrics.batteryRatio * 100)}%`
      : 'N/A';
  const storagePct =
    typeof report.metrics?.storageUsedRatio === 'number'
      ? `${Math.round(report.metrics.storageUsedRatio * 100)}% used`
      : 'N/A';
  const networkLabel = report.metrics?.networkType || 'N/A';
  const gpuLabel = report.metrics?.gpuRenderer || 'N/A';
  const sensorsLabel =
    typeof report.metrics?.sensorCount === 'number'
      ? String(report.metrics.sensorCount)
      : 'N/A';
  const bioLabel = report.metrics?.biometricsSummary || 'N/A';

  const items = [
    { label: 'Battery', value: batteryPct },
    { label: 'Storage', value: storagePct },
    { label: 'Network', value: networkLabel },
    { label: 'GPU', value: gpuLabel },
    { label: 'Sensors', value: sensorsLabel },
    { label: 'Biometrics', value: bioLabel },
  ];

  return (
    <View style={styles.summaryStrip}>
      {items.map((item) => (
        <View
          key={item.label}
          style={[
            styles.summaryChip,
            isNarrowScreen ? styles.summaryChipNarrow : styles.summaryChipRegular,
          ]}
        >
          <Text style={styles.summaryChipLabel}>{item.label}</Text>
          <Text style={styles.summaryChipValue} numberOfLines={2}>
            {item.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

function CategoryFilterBar({
  sections,
  activeGroup,
  onSelectGroup,
  visibleCount,
  allCollapsed,
  onToggleCollapseAll,
}) {
  const groupCounts = useMemo(() => {
    const counts = { all: sections.length };
    for (const section of sections) {
      const groupId = section.group || 'core';
      counts[groupId] = (counts[groupId] || 0) + 1;
    }
    return counts;
  }, [sections]);

  return (
    <View style={styles.filterContainer}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterScrollContent}
      >
        {CATEGORY_GROUPS.map((group) => {
          const isSelected = activeGroup === group.id;
          const count = groupCounts[group.id] || 0;
          return (
            <TouchableOpacity
              key={group.id}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              activeOpacity={0.8}
              onPress={() => onSelectGroup(group.id)}
              style={[styles.filterChip, isSelected && styles.filterChipActive]}
            >
              <Text style={[styles.filterChipText, isSelected && styles.filterChipTextActive]}>
                {group.label} ({count})
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      <View style={styles.filterMetaRow}>
        <Text style={styles.filterMetaText}>
          Showing {visibleCount} of {sections.length} categories
        </Text>
        <TouchableOpacity
          accessibilityRole="button"
          activeOpacity={0.75}
          onPress={onToggleCollapseAll}
          style={styles.collapseAllButton}
        >
          <Text style={styles.collapseAllText}>
            {allCollapsed ? 'Expand All' : 'Collapse All'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function LiveSensorsCard({ isStreaming, readings, availability, onToggleStream }) {
  const sensorRows = [
    {
      label: 'Accelerometer',
      value: availability.accel === false ? NOT_AVAILABLE : formatAxisReading(readings.accel, 'g'),
    },
    {
      label: 'Gyroscope',
      value: availability.gyro === false ? NOT_AVAILABLE : formatAxisReading(readings.gyro, 'rad/s'),
    },
    {
      label: 'Magnetometer',
      value: availability.mag === false ? NOT_AVAILABLE : formatAxisReading(readings.mag, 'µT'),
    },
    {
      label: 'Barometer',
      value:
        availability.baro === false
          ? NOT_AVAILABLE
          : typeof readings.baro?.pressure === 'number'
            ? `${readings.baro.pressure.toFixed(1)} hPa`
            : 'Waiting...',
    },
    {
      label: 'Ambient Light',
      value:
        availability.light === false
          ? NOT_AVAILABLE
          : typeof readings.light?.illuminance === 'number'
            ? `${readings.light.illuminance.toFixed(1)} lx`
            : 'Waiting...',
    },
    {
      label: 'Foldable Hinge',
      value:
        availability.hinge === false
          ? NOT_AVAILABLE
          : readings.hinge
            ? `${readings.hinge.status} (${Math.round(readings.hinge.angle)}°)`
            : 'Waiting...',
    },
  ];

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <View style={styles.liveTitleGroup}>
          <Text style={styles.sectionTitle}>Live Sensor Stream</Text>
          <Text style={styles.liveSubCaption}>
            {isStreaming ? 'Sampling at 4 Hz (250 ms)' : 'Opt-in real-time hardware telemetry'}
          </Text>
        </View>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ selected: isStreaming }}
          activeOpacity={0.8}
          onPress={onToggleStream}
          style={[styles.inlineActionBtn, isStreaming && styles.inlineActionBtnDanger]}
        >
          <Text style={styles.inlineActionBtnText}>
            {isStreaming ? 'Stop Stream' : 'Start Live'}
          </Text>
        </TouchableOpacity>
      </View>

      {isStreaming ? (
        <View style={styles.rowsContainer}>
          {sensorRows.map((row, index) => (
            <View
              key={row.label}
              style={[styles.dataRow, index === 0 && styles.dataRowFirst]}
            >
              <Text style={styles.label}>{row.label}</Text>
              <Text selectable style={[styles.value, getValueToneStyle(row.value)]}>
                {row.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function LocationLiveFooter({ gpsSnapshot, gpsLoading, disabled, onRunGpsSnapshot }) {
  const gpsRows = formatGpsSnapshotRows(gpsSnapshot);

  return (
    <View style={styles.cardFooter}>
      <View style={styles.footerActionHeader}>
        <Text style={styles.footerLabel}>ON-DEMAND GPS &amp; COMPASS</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ disabled, busy: gpsLoading }}
          activeOpacity={0.8}
          disabled={disabled}
          onPress={onRunGpsSnapshot}
          style={[styles.inlineActionBtn, disabled && styles.buttonDisabled]}
        >
          {gpsLoading ? (
            <ActivityIndicator color="#ffffff" size="small" />
          ) : (
            <Text style={styles.inlineActionBtnText}>
              {gpsSnapshot ? 'Refresh GPS Fix' : 'Check GPS & Heading'}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {gpsRows.length > 0 ? (
        <View style={styles.footerResultBox}>
          {gpsRows.map((row, index) => (
            <View
              key={row.label}
              style={[styles.dataRow, index === 0 && styles.dataRowFirst]}
            >
              <Text style={styles.label}>{row.label}</Text>
              <Text selectable style={[styles.value, getValueToneStyle(row.value)]}>
                {row.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function PermissionsActionFooter({ busyPermissionId, isBusy, onRequestPermission }) {
  return (
    <View style={styles.cardFooter}>
      <Text style={styles.footerLabel}>REQUEST OPTIONAL PERMISSIONS</Text>
      <Text style={styles.footerHint}>
        Granting permissions unlocks carrier generation, Wi-Fi SSID/BSSID, and sensor access on rescan.
      </Text>
      <View style={styles.permissionChipRow}>
        {PERMISSION_ACTIONS.map((item) => {
          const isLoading = busyPermissionId === item.id;
          return (
            <TouchableOpacity
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ disabled: isBusy, busy: isLoading }}
              activeOpacity={0.8}
              disabled={isBusy}
              onPress={() => onRequestPermission(item)}
              style={[styles.permActionChip, isBusy && styles.buttonDisabled]}
            >
              {isLoading ? (
                <ActivityIndicator color={THEME.text} size="small" />
              ) : (
                <Text style={styles.permActionChipText}>{item.label}</Text>
              )}
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

function ReportSectionCard({
  section,
  metrics,
  isNarrowScreen,
  collapsed,
  onToggleCollapse,
  extraFooter,
}) {
  const showBatteryBar = section.id === 'battery' && typeof metrics?.batteryRatio === 'number';
  const showStorageBar = section.id === 'storage' && typeof metrics?.storageUsedRatio === 'number';
  const storageBarColor =
    metrics?.storageUsedRatio >= 0.85 ? '#ef4444' : metrics?.storageUsedRatio >= 0.7 ? '#f59e0b' : '#3b82f6';
  const batteryBarColor =
    metrics?.batteryRatio <= 0.2 ? '#ef4444' : metrics?.batteryRatio <= 0.4 ? '#f59e0b' : '#10b981';

  return (
    <View style={styles.card}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityState={{ expanded: !collapsed }}
        activeOpacity={0.75}
        onPress={onToggleCollapse}
        style={[styles.cardHeader, !collapsed && styles.cardHeaderExpanded]}
      >
        <Text style={styles.sectionTitle}>{section.title}</Text>
        <View style={styles.cardHeaderRight}>
          <View style={styles.countBadge}>
            <Text style={styles.countBadgeText}>{section.rows.length}</Text>
          </View>
          <Text style={styles.collapseChevron}>{collapsed ? 'Show' : 'Hide'}</Text>
        </View>
      </TouchableOpacity>

      {!collapsed ? (
        <>
          {showBatteryBar ? <ProgressBar ratio={metrics.batteryRatio} color={batteryBarColor} /> : null}
          {showStorageBar ? <ProgressBar ratio={metrics.storageUsedRatio} color={storageBarColor} /> : null}

          <View style={styles.rowsContainer}>
            {section.rows.map((row, index) => {
              const stackRow =
                isNarrowScreen || row.value.length > 30 || row.label.length > 26;

              return (
                <View
                  key={`${section.id}-${index}-${row.label}`}
                  style={[
                    styles.dataRow,
                    index === 0 && styles.dataRowFirst,
                    stackRow && styles.dataRowStacked,
                  ]}
                >
                  <Text style={[styles.label, stackRow && styles.labelStacked]}>
                    {row.label}
                  </Text>
                  <Text
                    selectable
                    style={[
                      styles.value,
                      stackRow && styles.valueStacked,
                      getValueToneStyle(row.value),
                    ]}
                  >
                    {row.value}
                  </Text>
                </View>
              );
            })}
          </View>

          {extraFooter || null}
        </>
      ) : null}
    </View>
  );
}

function EmptyStateCard() {
  return (
    <View style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>Ready to Inspect Your Device</Text>
      <Text style={styles.emptyDescription}>
        Tap Check Device above to inspect hardware specs, CPU/RAM, storage, battery, GPU, network, sensors, camera capabilities, security, and permissions.
      </Text>
      <View style={styles.categoryTagList}>
        {DIAGNOSTIC_CATEGORIES.map((category) => (
          <View key={category} style={styles.categoryTag}>
            <Text style={styles.categoryTagText}>{category}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function DiagnoScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [scanError, setScanError] = useState(null);
  const [exporting, setExporting] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const [activeGroup, setActiveGroup] = useState('all');
  const [collapsedIds, setCollapsedIds] = useState({});

  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsSnapshot, setGpsSnapshot] = useState(null);
  const [busyPermissionId, setBusyPermissionId] = useState(null);

  const [sensorsStreaming, setSensorsStreaming] = useState(false);
  const [sensorReadings, setSensorReadings] = useState({});
  const [sensorAvailability, setSensorAvailability] = useState({});

  const isMountedRef = useRef(true);
  const operationLockRef = useRef(false);
  const sensorSubsRef = useRef([]);
  const sensorSessionIdRef = useRef(0);

  const stopSensorStream = useCallback(() => {
    sensorSessionIdRef.current += 1;
    for (const sub of sensorSubsRef.current) {
      try {
        sub?.remove?.();
      } catch {
        // Ignore listener removal errors during cleanup.
      }
    }
    sensorSubsRef.current = [];
    if (isMountedRef.current) {
      setSensorsStreaming(false);
    }
  }, []);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(THEME.bg).catch(() => {});
    return () => {
      isMountedRef.current = false;
      stopSensorStream();
    };
  }, [stopSensorStream]);

  const isNarrowScreen = width < 360;
  const isVeryNarrowScreen = width < 320;
  const horizontalPadding = width >= 600 ? 28 : 16;

  const handleToggleSensorStream = async () => {
    if (sensorsStreaming) {
      stopSensorStream();
      return;
    }

    const sessionId = ++sensorSessionIdRef.current;
    setSensorsStreaming(true);
    setSensorReadings({});

    const checkAvail = async (fn) => {
      try {
        return Boolean(await fn());
      } catch {
        return false;
      }
    };

    const [accel, gyro, mag, baro, light] = await Promise.all([
      checkAvail(() => Accelerometer.isAvailableAsync()),
      checkAvail(() => Gyroscope.isAvailableAsync()),
      checkAvail(() => Magnetometer.isAvailableAsync()),
      checkAvail(() => Barometer.isAvailableAsync()),
      checkAvail(() => LightSensor.isAvailableAsync()),
    ]);
    let hinge = false;
    try {
      hinge = Boolean(Hinge.isAvailable());
    } catch {
      hinge = false;
    }

    if (!isMountedRef.current || sensorSessionIdRef.current !== sessionId) {
      return;
    }

    setSensorAvailability({ accel, gyro, mag, baro, light, hinge });

    const subscribeSensor = (sensorModule, key, available) => {
      if (!available) return;
      try {
        sensorModule.setUpdateInterval(SENSOR_POLL_INTERVAL_MS);
        const sub = sensorModule.addListener((reading) => {
          if (!isMountedRef.current || sensorSessionIdRef.current !== sessionId) {
            return;
          }
          setSensorReadings((prev) => ({ ...prev, [key]: reading }));
        });
        sensorSubsRef.current.push(sub);
      } catch {
        // Ignore unavailable native sensor listeners.
      }
    };

    subscribeSensor(Accelerometer, 'accel', accel);
    subscribeSensor(Gyroscope, 'gyro', gyro);
    subscribeSensor(Magnetometer, 'mag', mag);
    subscribeSensor(Barometer, 'baro', baro);
    subscribeSensor(LightSensor, 'light', light);

    if (hinge) {
      try {
        setSensorReadings((prev) => ({ ...prev, hinge: Hinge.getHinge() }));
        const sub = Hinge.addHingeListener((reading) => {
          if (!isMountedRef.current || sensorSessionIdRef.current !== sessionId) {
            return;
          }
          setSensorReadings((prev) => ({ ...prev, hinge: reading }));
        });
        sensorSubsRef.current.push(sub);
      } catch {
        // Ignore unavailable hinge listener.
      }
    }
  };

  const handleCheckDevice = async () => {
    if (operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    setLoading(true);
    setScanError(null);
    setFeedback(null);

    try {
      const nextReport = await createDeviceReport();
      if (!isMountedRef.current) {
        return;
      }
      setReport(nextReport);
    } catch (error) {
      console.error('Unable to generate the device report.', error);
      if (!isMountedRef.current) {
        return;
      }
      const message = getErrorMessage(error);
      setScanError(message);
      Alert.alert('Device Scan Failed', message);
    } finally {
      operationLockRef.current = false;
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const handleExport = async (format) => {
    if (!report || operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    setExporting(format);
    setFeedback(null);

    try {
      const result =
        format === 'json'
          ? await exportReportAsJson(report)
          : await exportReportAsPdf(report);

      if (!isMountedRef.current) {
        return;
      }

      const formatLabel = format.toUpperCase();
      if (result.status === 'cancelled') {
        setFeedback({
          type: 'info',
          message: `${formatLabel} sharing was cancelled.`,
        });
      } else {
        setFeedback({
          type: 'success',
          message: `${formatLabel} ready (${formatDataSize(result.sizeBytes)}) — share sheet opened.`,
        });
      }
    } catch (error) {
      console.error(`Unable to export ${format.toUpperCase()} report.`, error);
      if (!isMountedRef.current) {
        return;
      }
      const message = getErrorMessage(error);
      setFeedback({
        type: 'error',
        message: `${format.toUpperCase()} export failed: ${message}`,
      });
      Alert.alert(`${format.toUpperCase()} Export Failed`, message);
    } finally {
      operationLockRef.current = false;
      if (isMountedRef.current) {
        setExporting(null);
      }
    }
  };

  const handleRunGpsSnapshot = async () => {
    if (operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    setGpsLoading(true);
    setFeedback(null);

    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!isMountedRef.current) return;

      if (!perm?.granted) {
        setGpsSnapshot({
          error: 'Location permission denied — allow location in Settings to read GPS coordinates.',
        });
        return;
      }

      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!isMountedRef.current) return;

      if (!servicesEnabled) {
        setGpsSnapshot({
          error: 'Device Location / GPS services are turned OFF.',
        });
        return;
      }

      const [posResult, headingResult] = await Promise.allSettled([
        Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
        Location.getHeadingAsync(),
      ]);

      if (!isMountedRef.current) return;

      if (posResult.status !== 'fulfilled' && headingResult.status !== 'fulfilled') {
        setGpsSnapshot({
          error: 'Unable to acquire a GPS fix or compass heading indoors/without signal.',
        });
        return;
      }

      setGpsSnapshot({
        location: posResult.status === 'fulfilled' ? posResult.value : null,
        heading: headingResult.status === 'fulfilled' ? headingResult.value : null,
        capturedAt: new Date().toISOString(),
      });

      const refreshed = await createDeviceReport();
      if (isMountedRef.current) {
        setReport(refreshed);
      }
    } catch (error) {
      if (isMountedRef.current) {
        setGpsSnapshot({ error: getErrorMessage(error) });
      }
    } finally {
      operationLockRef.current = false;
      if (isMountedRef.current) {
        setGpsLoading(false);
      }
    }
  };

  const handleRequestPermission = async (item) => {
    if (operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    setBusyPermissionId(item.id);

    try {
      const response = await item.request();
      if (!isMountedRef.current) return;

      const updatedReport = await createDeviceReport();
      if (!isMountedRef.current) return;

      setReport(updatedReport);
      setFeedback({
        type: response?.granted ? 'success' : 'info',
        message: response?.granted
          ? `${item.label} permission granted — report refreshed.`
          : `${item.label} permission status: ${response?.status || 'denied'}.`,
      });
    } catch (error) {
      if (isMountedRef.current) {
        setFeedback({
          type: 'error',
          message: `Unable to request ${item.label} permission: ${getErrorMessage(error)}`,
        });
      }
    } finally {
      operationLockRef.current = false;
      if (isMountedRef.current) {
        setBusyPermissionId(null);
      }
    }
  };

  const filteredSections = useMemo(() => {
    if (!report?.sections) {
      return [];
    }
    if (activeGroup === 'all') {
      return report.sections;
    }
    return report.sections.filter((section) => section.group === activeGroup);
  }, [report, activeGroup]);

  const allCollapsed = useMemo(() => {
    if (filteredSections.length === 0) {
      return false;
    }
    return filteredSections.every((section) => Boolean(collapsedIds[section.id]));
  }, [filteredSections, collapsedIds]);

  const handleToggleCollapseSection = (sectionId) => {
    setCollapsedIds((prev) => ({
      ...prev,
      [sectionId]: !prev[sectionId],
    }));
  };

  const handleToggleCollapseAll = () => {
    const nextValue = !allCollapsed;
    setCollapsedIds((prev) => {
      const next = { ...prev };
      for (const section of filteredSections) {
        next[section.id] = nextValue;
      }
      return next;
    });
  };

  const isBusy = loading || exporting !== null || gpsLoading || busyPermissionId !== null;
  const exportsDisabled = !report || isBusy;

  const headerStatus = loading
    ? { label: 'Scanning', variant: 'busy' }
    : exporting
      ? { label: `Exporting ${exporting.toUpperCase()}`, variant: 'busy' }
      : scanError
        ? { label: 'Error', variant: 'error' }
        : report
          ? { label: 'Report Ready', variant: 'ready' }
          : { label: 'Idle', variant: 'idle' };

  const runtimeBadge = report ? formatRuntimeModeLabel(report.runtimeMode) : null;
  const showLiveSensorsCard = Boolean(report) && (activeGroup === 'all' || activeGroup === 'sensors_media');

  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: Math.max(insets.top, 12) + 10,
            paddingBottom: Math.max(insets.bottom, 16) + 20,
            paddingLeft: Math.max(insets.left, horizontalPadding),
            paddingRight: Math.max(insets.right, horizontalPadding),
          },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.innerColumn}>
          <Header
            statusLabel={headerStatus.label}
            statusVariant={headerStatus.variant}
            runtimeBadge={runtimeBadge}
          />

          <View style={styles.controlCard}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={report ? 'Re-scan device information' : 'Check device information'}
              accessibilityState={{ disabled: isBusy, busy: loading }}
              activeOpacity={0.85}
              disabled={isBusy}
              onPress={handleCheckDevice}
              style={[styles.checkButton, isBusy && styles.buttonDisabled]}
            >
              {loading ? (
                <View style={styles.buttonInlineContent}>
                  <ActivityIndicator color="#ffffff" size="small" />
                  <Text style={styles.checkButtonText}>Scanning Device...</Text>
                </View>
              ) : (
                <Text style={styles.checkButtonText}>
                  {report ? 'Refresh Device Report' : 'Check Device'}
                </Text>
              )}
            </TouchableOpacity>

            <View style={styles.timestampRow}>
              <Text style={styles.timestampLabel}>Last scan</Text>
              <Text style={styles.timestampValue}>
                {report ? formatTimestamp(report.generatedAt) : 'Not run yet'}
              </Text>
            </View>

            <View style={styles.controlDivider} />

            <ExportActions
              disabled={exportsDisabled}
              exporting={exporting}
              isStacked={isVeryNarrowScreen}
              onExportJson={() => handleExport('json')}
              onExportPdf={() => handleExport('pdf')}
            />
          </View>

          <FeedbackBanner
            feedback={feedback}
            onDismiss={() => setFeedback(null)}
          />

          {scanError ? (
            <View style={styles.errorCard}>
              <Text style={styles.errorCardTitle}>Unable to Collect Diagnostics</Text>
              <Text style={styles.errorCardMessage}>{scanError}</Text>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={isBusy}
                onPress={handleCheckDevice}
                style={[styles.retryButton, isBusy && styles.buttonDisabled]}
              >
                <Text style={styles.retryButtonText}>Try Again</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {loading && !report ? (
            <View style={styles.loadingCard}>
              <ActivityIndicator color={THEME.primaryLight} size="large" />
              <Text style={styles.loadingTitle}>Collecting Device Diagnostics...</Text>
              <Text style={styles.loadingSubtitle}>
                Reading hardware specs, SoC/GPU, network, cellular, battery, storage, sensors, and security.
              </Text>
            </View>
          ) : null}

          {loading && report ? (
            <View style={[styles.banner, styles.bannerInfo]}>
              <ActivityIndicator color={THEME.primaryLight} size="small" />
              <Text style={[styles.bannerMessage, styles.bannerTextInfo]}>
                Refreshing diagnostics...
              </Text>
            </View>
          ) : null}

          {report ? (
            <View style={styles.reportContainer}>
              <RuntimeModeNotice runtimeMode={report.runtimeMode} />
              <SummaryStrip report={report} isNarrowScreen={isNarrowScreen} />

              <CategoryFilterBar
                sections={report.sections}
                activeGroup={activeGroup}
                onSelectGroup={setActiveGroup}
                visibleCount={filteredSections.length}
                allCollapsed={allCollapsed}
                onToggleCollapseAll={handleToggleCollapseAll}
              />

              {showLiveSensorsCard ? (
                <LiveSensorsCard
                  isStreaming={sensorsStreaming}
                  readings={sensorReadings}
                  availability={sensorAvailability}
                  onToggleStream={handleToggleSensorStream}
                />
              ) : null}

              {filteredSections.map((section) => {
                let extraFooter = null;
                if (section.id === 'location') {
                  extraFooter = (
                    <LocationLiveFooter
                      gpsSnapshot={gpsSnapshot}
                      gpsLoading={gpsLoading}
                      disabled={isBusy}
                      onRunGpsSnapshot={handleRunGpsSnapshot}
                    />
                  );
                } else if (section.id === 'permissions') {
                  extraFooter = (
                    <PermissionsActionFooter
                      busyPermissionId={busyPermissionId}
                      isBusy={isBusy}
                      onRequestPermission={handleRequestPermission}
                    />
                  );
                }

                return (
                  <ReportSectionCard
                    key={section.id}
                    section={section}
                    metrics={report.metrics}
                    isNarrowScreen={isNarrowScreen}
                    collapsed={Boolean(collapsedIds[section.id])}
                    onToggleCollapse={() => handleToggleCollapseSection(section.id)}
                    extraFooter={extraFooter}
                  />
                );
              })}
            </View>
          ) : !loading && !scanError ? (
            <EmptyStateCard />
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <DiagnoScreen />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: THEME.bg,
  },
  scrollContent: {
    flexGrow: 1,
  },
  innerColumn: {
    alignSelf: 'center',
    maxWidth: 720,
    width: '100%',
    gap: 14,
  },
  header: {
    alignItems: 'flex-start',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  headerTextGroup: {
    flexShrink: 1,
    minWidth: 180,
  },
  headerPills: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  brandRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  brandDot: {
    backgroundColor: THEME.primaryLight,
    borderRadius: 6,
    height: 12,
    width: 12,
  },
  title: {
    color: THEME.text,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  subtitle: {
    color: THEME.textMuted,
    fontSize: 14,
    marginTop: 4,
  },
  statusPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 5,
    marginTop: 4,
  },
  pillIdle: {
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    borderColor: 'rgba(148, 163, 184, 0.3)',
  },
  pillBusy: {
    backgroundColor: THEME.infoBg,
    borderColor: THEME.infoBorder,
  },
  pillReady: {
    backgroundColor: THEME.successBg,
    borderColor: THEME.successBorder,
  },
  pillError: {
    backgroundColor: THEME.errorBg,
    borderColor: THEME.errorBorder,
  },
  statusPillText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  controlCard: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 16,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  checkButton: {
    alignItems: 'center',
    backgroundColor: THEME.primary,
    borderRadius: 12,
    justifyContent: 'center',
    minHeight: 54,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  checkButtonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.2,
  },
  buttonInlineContent: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'center',
  },
  timestampRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
  timestampLabel: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  timestampValue: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  controlDivider: {
    backgroundColor: THEME.borderSubtle,
    height: 1,
  },
  exportSection: {
    gap: 8,
  },
  exportHeading: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  exportRow: {
    flexDirection: 'row',
    gap: 10,
  },
  exportRowStacked: {
    flexDirection: 'column',
  },
  exportButton: {
    alignItems: 'center',
    backgroundColor: THEME.secondaryBtn,
    borderColor: '#3b82f6',
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 46,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  exportButtonText: {
    color: THEME.text,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  buttonDisabled: {
    opacity: 0.42,
  },
  banner: {
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  bannerSuccess: {
    backgroundColor: THEME.successBg,
    borderColor: THEME.successBorder,
  },
  bannerError: {
    backgroundColor: THEME.errorBg,
    borderColor: THEME.errorBorder,
  },
  bannerInfo: {
    backgroundColor: THEME.infoBg,
    borderColor: THEME.infoBorder,
  },
  bannerMessage: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  bannerDismiss: {
    fontSize: 12,
    fontWeight: '700',
  },
  bannerTextSuccess: {
    color: THEME.successText,
  },
  bannerTextError: {
    color: THEME.errorText,
  },
  bannerTextInfo: {
    color: THEME.infoText,
  },
  runtimeNotice: {
    backgroundColor: THEME.infoBg,
    borderColor: THEME.infoBorder,
    borderRadius: 12,
    borderWidth: 1,
    gap: 4,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  runtimeNoticeTitle: {
    color: THEME.infoText,
    fontSize: 13,
    fontWeight: '700',
  },
  runtimeNoticeText: {
    color: THEME.textSecondary,
    fontSize: 12,
    lineHeight: 18,
  },
  errorCard: {
    backgroundColor: THEME.errorBg,
    borderColor: THEME.errorBorder,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
    padding: 16,
  },
  errorCardTitle: {
    color: THEME.errorText,
    fontSize: 15,
    fontWeight: '700',
  },
  errorCardMessage: {
    color: '#fecaca',
    fontSize: 13,
    lineHeight: 19,
  },
  retryButton: {
    alignSelf: 'flex-start',
    backgroundColor: '#dc2626',
    borderRadius: 8,
    marginTop: 4,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  retryButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  loadingCard: {
    alignItems: 'center',
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 32,
  },
  loadingTitle: {
    color: THEME.text,
    fontSize: 16,
    fontWeight: '700',
    marginTop: 4,
  },
  loadingSubtitle: {
    color: THEME.textMuted,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  emptyCard: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
    padding: 20,
  },
  emptyTitle: {
    color: THEME.text,
    fontSize: 17,
    fontWeight: '700',
  },
  emptyDescription: {
    color: THEME.textSecondary,
    fontSize: 13,
    lineHeight: 20,
  },
  categoryTagList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  categoryTag: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.border,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  categoryTagText: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '500',
  },
  reportContainer: {
    gap: 14,
  },
  summaryStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  summaryChip: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 12,
    borderWidth: 1,
    flexGrow: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  summaryChipRegular: {
    minWidth: 104,
  },
  summaryChipNarrow: {
    minWidth: '45%',
  },
  summaryChipLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  summaryChipValue: {
    color: THEME.text,
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginTop: 3,
  },
  filterContainer: {
    gap: 8,
  },
  filterScrollContent: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  filterChip: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  filterChipActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.primaryLight,
  },
  filterChipText: {
    color: THEME.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: '#ffffff',
  },
  filterMetaRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  filterMetaText: {
    color: THEME.textMuted,
    fontSize: 12,
  },
  collapseAllButton: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  collapseAllText: {
    color: THEME.primaryLight,
    fontSize: 12,
    fontWeight: '600',
  },
  card: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  cardHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'space-between',
  },
  cardHeaderExpanded: {
    marginBottom: 10,
  },
  cardHeaderRight: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
  },
  sectionTitle: {
    color: THEME.text,
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
  collapseChevron: {
    color: THEME.primaryLight,
    fontSize: 12,
    fontWeight: '600',
  },
  countBadge: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.border,
    borderRadius: 999,
    borderWidth: 1,
    minWidth: 26,
    paddingHorizontal: 8,
    paddingVertical: 2,
    alignItems: 'center',
  },
  countBadgeText: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  liveTitleGroup: {
    flexShrink: 1,
  },
  liveSubCaption: {
    color: THEME.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  inlineActionBtn: {
    alignItems: 'center',
    backgroundColor: THEME.secondaryBtn,
    borderColor: THEME.primaryLight,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  inlineActionBtnDanger: {
    backgroundColor: THEME.errorBg,
    borderColor: THEME.errorBorder,
  },
  inlineActionBtnText: {
    color: THEME.text,
    fontSize: 12,
    fontWeight: '600',
  },
  cardFooter: {
    borderTopColor: THEME.borderSubtle,
    borderTopWidth: 1,
    gap: 8,
    marginTop: 10,
    paddingTop: 12,
  },
  footerActionHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
  footerLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.8,
  },
  footerHint: {
    color: THEME.textMuted,
    fontSize: 12,
    lineHeight: 17,
  },
  footerResultBox: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    borderWidth: 1,
    marginTop: 4,
    paddingHorizontal: 12,
    paddingVertical: 4,
  },
  permissionChipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  permActionChip: {
    alignItems: 'center',
    backgroundColor: THEME.secondaryBtn,
    borderColor: THEME.border,
    borderRadius: 8,
    borderWidth: 1,
    justifyContent: 'center',
    minHeight: 34,
    minWidth: 84,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  permActionChipText: {
    color: THEME.text,
    fontSize: 12,
    fontWeight: '600',
  },
  progressTrack: {
    backgroundColor: THEME.surfaceAlt,
    borderRadius: 999,
    height: 6,
    marginBottom: 10,
    overflow: 'hidden',
    width: '100%',
  },
  progressFill: {
    borderRadius: 999,
    height: '100%',
  },
  rowsContainer: {
    gap: 0,
  },
  dataRow: {
    alignItems: 'flex-start',
    borderTopColor: THEME.borderSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 12,
    justifyContent: 'space-between',
    paddingVertical: 10,
  },
  dataRowFirst: {
    borderTopWidth: 0,
  },
  dataRowStacked: {
    flexDirection: 'column',
    gap: 4,
  },
  label: {
    color: THEME.textMuted,
    flex: 0.9,
    fontSize: 13,
    lineHeight: 18,
  },
  labelStacked: {
    flex: 0,
  },
  value: {
    color: THEME.text,
    flex: 1.1,
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    lineHeight: 18,
    textAlign: 'right',
  },
  valueStacked: {
    flex: 0,
    textAlign: 'left',
  },
  valuePositive: {
    color: THEME.successText,
  },
  valueWarning: {
    color: THEME.warningText,
  },
  valueMuted: {
    color: THEME.textMuted,
    fontWeight: '400',
  },
});
