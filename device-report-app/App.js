import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  AppState,
  Image,
  ImageBackground,
  Linking,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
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
import { AppManagerSection } from './src/components/AppManagerSection';
import { BatteryAnalyticsSection } from './src/components/BatteryAnalyticsSection';
import { ScreenTimeSection } from './src/components/ScreenTimeSection';
import { THEME } from './src/theme/theme';
import { collectAppInventory } from './src/utils/appInventory';
import {
  buildContextualUsageComparison,
  clearBatteryHistory,
  collectBatteryAnalyticsReport,
} from './src/utils/batteryAnalytics';
import { createDeviceReport } from './src/utils/deviceReport';
import { exportReportAsJson, exportReportAsPdf } from './src/utils/reportExport';
import {
  collectScreenTimeReport,
  openUsageAccessSettings,
} from './src/utils/screenTime';
import {
  NOT_AVAILABLE,
  REPORT_STATUSES,
  countReportStatuses,
  createReportRow,
  formatDataSize,
  formatTimestamp,
  getErrorMessage,
} from './src/utils/formatters';

SplashScreen.preventAutoHideAsync().catch(() => {});

const DIAGNO_LOGO = require('./assets/logo.png');
const DIAGNO_WALLPAPER = require('./assets/wallpaper.png');

const MODULE_TABS = [
  { id: 'diagnostics', label: 'Diagnostics' },
  { id: 'apps', label: 'App Manager' },
  { id: 'screen_time', label: 'Screen Time' },
  { id: 'battery', label: 'Battery' },
];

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

const BASE_PERMISSION_ACTIONS = [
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

const BLUETOOTH_PERMISSION_ACTION = {
  id: 'bluetooth',
  label: 'Bluetooth',
  request: async () => {
    const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT);
    return {
      granted: status === PermissionsAndroid.RESULTS.GRANTED,
      status,
      canAskAgain: status !== PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN,
    };
  },
};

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

  if (value === 'Granted' || value === 'Yes' || value === 'Full' || value === 'Good' || value === 'L1') {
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

function getStatusPillTheme(status) {
  switch (status) {
    case REPORT_STATUSES.AVAILABLE:
      return { bg: THEME.successBg, border: THEME.successBorder, text: THEME.successText };
    case REPORT_STATUSES.REQUIRES_DEV_BUILD:
      return { bg: THEME.infoBg, border: THEME.infoBorder, text: THEME.infoText };
    case REPORT_STATUSES.PERMISSION_REQUIRED:
      return { bg: THEME.warningBg, border: THEME.warningBorder, text: THEME.warningText };
    case REPORT_STATUSES.RESTRICTED_BY_ANDROID:
    case REPORT_STATUSES.COLLECTION_FAILED:
      return { bg: THEME.errorBg, border: THEME.errorBorder, text: THEME.errorText };
    case REPORT_STATUSES.NOT_TESTED:
      return { bg: THEME.cyanBg, border: THEME.cyanBorder, text: THEME.cyanText };
    default:
      return { bg: THEME.mutedBg, border: THEME.mutedBorder, text: THEME.textMuted };
  }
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

function applyLiveSamplesToReport(report, gpsSnapshot, liveEnvSamples) {
  if (!report) {
    return null;
  }

  const hasLiveGps = Boolean(gpsSnapshot);
  const hasLightSample = typeof liveEnvSamples?.illuminance === 'number';
  const hasBaroSample = typeof liveEnvSamples?.pressure === 'number';

  if (!hasLiveGps && !hasLightSample && !hasBaroSample) {
    return report;
  }

  const nextSections = report.sections.map((section) => {
    if (section.id !== 'location') {
      return section;
    }

    const nextRows = section.rows.map((row) => {
      if (row.label === 'Live GPS & compass fix' && gpsSnapshot) {
        if (gpsSnapshot.error) {
          return createReportRow(
            row.label,
            gpsSnapshot.status || REPORT_STATUSES.COLLECTION_FAILED,
            gpsSnapshot.error,
            {
              source: 'expo-location (On-demand GPS & Compass)',
              permissionRequirement: 'ACCESS_FINE_LOCATION (User action)',
              isLive: true,
              timestamp: Date.now(),
              errorDetails: gpsSnapshot.error,
            }
          );
        }
        const coords = gpsSnapshot.location?.coords;
        const heading = gpsSnapshot.heading;
        const parts = [];
        if (coords) {
          parts.push(`${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`);
          if (typeof coords.accuracy === 'number') {
            parts.push(`±${coords.accuracy.toFixed(0)}m`);
          }
        }
        if (heading) {
          const deg =
            typeof heading.trueHeading === 'number' && heading.trueHeading >= 0
              ? `${Math.round(heading.trueHeading)}°T`
              : typeof heading.magHeading === 'number' && heading.magHeading >= 0
                ? `${Math.round(heading.magHeading)}°M`
                : null;
          if (deg) parts.push(deg);
        }
        const gpsTs = gpsSnapshot.capturedAt ? Date.parse(gpsSnapshot.capturedAt) : Date.now();
        return parts.length > 0
          ? createReportRow(row.label, REPORT_STATUSES.AVAILABLE, parts.join(' · '), {
              source: 'expo-location (On-demand GPS & Compass)',
              permissionRequirement: 'ACCESS_FINE_LOCATION (User action)',
              isLive: true,
              timestamp: Number.isFinite(gpsTs) ? gpsTs : Date.now(),
            })
          : createReportRow(row.label, REPORT_STATUSES.COLLECTION_FAILED, 'No coordinates returned', {
              source: 'expo-location (On-demand GPS & Compass)',
              permissionRequirement: 'ACCESS_FINE_LOCATION (User action)',
              isLive: true,
              timestamp: Date.now(),
            });
      }

      if (row.label === 'Ambient light (live)' && hasLightSample) {
        return createReportRow(
          row.label,
          REPORT_STATUSES.AVAILABLE,
          `${liveEnvSamples.illuminance.toFixed(1)} lx`,
          {
            source: 'expo-sensors (LightSensor)',
            permissionRequirement: 'None',
            isLive: true,
            timestamp: liveEnvSamples.illuminanceAt || Date.now(),
          }
        );
      }

      if (row.label === 'Barometric pressure (live)' && hasBaroSample) {
        return createReportRow(
          row.label,
          REPORT_STATUSES.AVAILABLE,
          `${liveEnvSamples.pressure.toFixed(1)} hPa`,
          {
            source: 'expo-sensors (Barometer)',
            permissionRequirement: 'None',
            isLive: true,
            timestamp: liveEnvSamples.pressureAt || Date.now(),
          }
        );
      }

      return row;
    });

    return { ...section, rows: nextRows };
  });

  return {
    ...report,
    statusCounts: countReportStatuses(nextSections),
    sections: nextSections,
  };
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

function BrandLogoBadge({ size = 44, glow = false }) {
  const borderRadius = Math.max(8, Math.round(size * 0.26));
  const innerSize = Math.round(size * 0.86);
  return (
    <View
      style={[
        styles.logoBadge,
        glow && styles.logoBadgeGlow,
        { width: size, height: size, borderRadius },
      ]}
    >
      <Image
        source={DIAGNO_LOGO}
        accessibilityLabel="Diagno application logo"
        resizeMode="contain"
        style={{ width: innerSize, height: innerSize }}
      />
    </View>
  );
}

function LaunchSplashOverlay({ opacity, onSkip }) {
  return (
    <Animated.View style={[styles.launchOverlay, { opacity }]}>
      <ImageBackground
        source={DIAGNO_WALLPAPER}
        resizeMode="cover"
        style={styles.launchWallpaper}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Skip splash screen"
          onPress={onSkip}
          style={styles.launchContent}
        >
          <View style={styles.launchNameRow}>
            <View style={styles.launchAccentDot} />
            <Text style={styles.launchTitle}>Diagno</Text>
          </View>
          <View style={styles.launchLogoRing}>
            <BrandLogoBadge size={122} glow />
          </View>
          <Text style={styles.launchSubtitle}>Device Information &amp; Diagnostics</Text>
          <View style={styles.launchStatusChip}>
            <Text style={styles.launchStatusText}>Tap anywhere to continue</Text>
          </View>
        </Pressable>
      </ImageBackground>
    </Animated.View>
  );
}

// function Header({ statusLabel, statusVariant, runtimeBadge }) {
//   const pillStyle =
//     statusVariant === 'error'
//       ? styles.pillError
//       : statusVariant === 'ready'
//         ? styles.pillReady
//         : statusVariant === 'busy'
//           ? styles.pillBusy
//           : styles.pillIdle;

//   return (
//     <View style={styles.heroHeaderCard}>
//       <View style={styles.headerTopRow}>
//         {runtimeBadge ? (
//           <View
//             style={[
//               styles.statusPill,
//               runtimeBadge.variant === 'ready' ? styles.pillReady : styles.pillBusy,
//             ]}
//           >
//             <Text style={styles.statusPillText}>{runtimeBadge.label}</Text>
//           </View>
//         ) : (
//           <View style={styles.headerBrandChip}>
//             <View style={styles.launchAccentDot} />
//             <Text style={styles.headerBrandChipText}>System Telemetry</Text>
//           </View>
//         )}
//         <View style={[styles.statusPill, pillStyle]}>
//           <Text style={styles.statusPillText}>{statusLabel}</Text>
//         </View>
//       </View>

//       <View style={styles.headerHeroCenter}>
//         <Text style={styles.title}>Diagno</Text>
//         <View style={styles.headerHeroLogoWrap}>
//           <BrandLogoBadge size={76} glow />
//         </View>
//         <Text style={styles.subtitle}>Device Information &amp; Diagnostics</Text>
//       </View>
//     </View>
//   );
// }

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
        Deep Android APIs (SoC, live RAM/thermal, battery temp/current, Camera2 lenses, Widevine DRM, full sensor list, Wi-Fi DNS/RSSI) unlock in a Development Build. SELinux-restricted kernel files stay restricted for all regular apps.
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

function StatusSummaryStrip({ statusCounts, activeStatus, onSelectStatus }) {
  if (!statusCounts) {
    return null;
  }

  const entries = Object.values(REPORT_STATUSES)
    .map((status) => ({ status, count: statusCounts[status] || 0 }))
    .filter((item) => item.count > 0);

  if (entries.length === 0) {
    return null;
  }

  return (
    <View style={styles.statusStripContainer}>
      <Text style={styles.exportHeading}>STATUS BREAKDOWN (TAP TO FILTER)</Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.filterScrollContent}
      >
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{ selected: activeStatus === 'all' }}
          activeOpacity={0.8}
          onPress={() => onSelectStatus('all')}
          style={[styles.statusFilterPill, activeStatus === 'all' && styles.filterChipActive]}
        >
          <Text
            style={[
              styles.statusFilterText,
              activeStatus === 'all' && styles.filterChipTextActive,
            ]}
          >
            All Statuses
          </Text>
        </TouchableOpacity>

        {entries.map(({ status, count }) => {
          const isSelected = activeStatus === status;
          const tone = getStatusPillTheme(status);
          return (
            <TouchableOpacity
              key={status}
              accessibilityRole="button"
              accessibilityState={{ selected: isSelected }}
              activeOpacity={0.8}
              onPress={() => onSelectStatus(isSelected ? 'all' : status)}
              style={[
                styles.statusFilterPill,
                { backgroundColor: isSelected ? THEME.primary : tone.bg, borderColor: isSelected ? THEME.primaryLight : tone.border },
              ]}
            >
              <Text
                style={[
                  styles.statusFilterText,
                  { color: isSelected ? '#ffffff' : tone.text },
                ]}
              >
                {status} ({count})
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );
}

function CategoryFilterBar({
  allSections,
  activeGroup,
  onSelectGroup,
  visibleSectionCount,
  visibleMetricCount,
  allCollapsed,
  onToggleCollapseAll,
}) {
  const groupCounts = useMemo(() => {
    const counts = { all: allSections.length };
    for (const section of allSections) {
      const groupId = section.group || 'core';
      counts[groupId] = (counts[groupId] || 0) + 1;
    }
    return counts;
  }, [allSections]);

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
          Showing {visibleSectionCount} categories · {visibleMetricCount} metrics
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
      value: availability.accel === false ? 'Unsupported Hardware' : formatAxisReading(readings.accel, 'g'),
    },
    {
      label: 'Gyroscope',
      value: availability.gyro === false ? 'Unsupported Hardware' : formatAxisReading(readings.gyro, 'rad/s'),
    },
    {
      label: 'Magnetometer',
      value: availability.mag === false ? 'Unsupported Hardware' : formatAxisReading(readings.mag, 'µT'),
    },
    {
      label: 'Barometer',
      value:
        availability.baro === false
          ? 'Unsupported Hardware'
          : typeof readings.baro?.pressure === 'number'
            ? `${readings.baro.pressure.toFixed(1)} hPa`
            : 'Waiting...',
    },
    {
      label: 'Ambient Light',
      value:
        availability.light === false
          ? 'Unsupported Hardware'
          : typeof readings.light?.illuminance === 'number'
            ? `${readings.light.illuminance.toFixed(1)} lx`
            : 'Waiting...',
    },
    {
      label: 'Foldable Hinge',
      value:
        availability.hinge === false
          ? 'Unsupported Hardware'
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
              <Text selectable style={[styles.value, row.value === 'Unsupported Hardware' && styles.valueMuted]}>
                {row.value}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

function LocationLiveFooter({
  gpsSnapshot,
  gpsLoading,
  lightLoading,
  illuminanceSample,
  lightSupported,
  disabled,
  onRunGpsSnapshot,
  onRunLightSample,
}) {
  const gpsRows = formatGpsSnapshotRows(gpsSnapshot);

  return (
    <View style={styles.cardFooter}>
      <View style={styles.footerActionHeader}>
        <Text style={styles.footerLabel}>ON-DEMAND GPS &amp; SENSORS</Text>
        <View style={styles.permissionChipRow}>
          {lightSupported ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityState={{ disabled, busy: lightLoading }}
              activeOpacity={0.8}
              disabled={disabled}
              onPress={onRunLightSample}
              style={[styles.inlineActionBtn, disabled && styles.buttonDisabled]}
            >
              {lightLoading ? (
                <ActivityIndicator color="#ffffff" size="small" />
              ) : (
                <Text style={styles.inlineActionBtnText}>
                  {typeof illuminanceSample === 'number' ? 'Resample Light' : 'Sample Light'}
                </Text>
              )}
            </TouchableOpacity>
          ) : null}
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
      </View>

      {typeof illuminanceSample === 'number' ? (
        <View style={styles.footerResultBox}>
          <View style={[styles.dataRow, styles.dataRowFirst]}>
            <Text style={styles.label}>Ambient light sample</Text>
            <Text selectable style={[styles.value, styles.valuePositive]}>
              {illuminanceSample.toFixed(1)} lx
            </Text>
          </View>
        </View>
      ) : null}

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

function PermissionsActionFooter({
  actions,
  permissionStates,
  blockedIds,
  busyPermissionId,
  isBusy,
  onRequestPermission,
  onOpenSettings,
}) {
  const hasBlocked = actions.some((item) => {
    const state = permissionStates?.[item.id];
    return Boolean(blockedIds?.[item.id] || (state && !state.granted && state.canAskAgain === false));
  });

  return (
    <View style={styles.cardFooter}>
      <Text style={styles.footerLabel}>REQUEST OPTIONAL PERMISSIONS</Text>
      <Text style={styles.footerHint}>
        {hasBlocked
          ? 'Some permissions are blocked ("Don’t ask again"). Tap Open App Settings below to grant them, then return to auto-refresh.'
          : 'Granting permissions unlocks carrier details, Wi-Fi SSID/BSSID, cell signal dBm, and Bluetooth adapter state on rescan.'}
      </Text>
      <View style={styles.permissionChipRow}>
        {actions.map((item) => {
          const isLoading = busyPermissionId === item.id;
          const state = permissionStates?.[item.id];
          const isGranted = Boolean(state?.granted);
          const isBlocked = Boolean(
            blockedIds?.[item.id] || (state && !state.granted && state.canAskAgain === false)
          );
          return (
            <TouchableOpacity
              key={item.id}
              accessibilityRole="button"
              accessibilityState={{ disabled: isBusy, busy: isLoading }}
              activeOpacity={0.8}
              disabled={isBusy}
              onPress={() => onRequestPermission(item, isBlocked)}
              style={[
                styles.permActionChip,
                isGranted && styles.permActionChipGranted,
                isBlocked && styles.permActionChipBlocked,
                isBusy && styles.buttonDisabled,
              ]}
            >
              {isLoading ? (
                <ActivityIndicator color={THEME.text} size="small" />
              ) : (
                <Text style={styles.permActionChipText}>
                  {item.label}
                  {isGranted ? ' (Granted)' : isBlocked ? ' (Blocked)' : ''}
                </Text>
              )}
            </TouchableOpacity>
          );
        })}
        <TouchableOpacity
          accessibilityRole="button"
          activeOpacity={0.8}
          disabled={isBusy}
          onPress={onOpenSettings}
          style={[styles.inlineActionBtn, isBusy && styles.buttonDisabled]}
        >
          <Text style={styles.inlineActionBtnText}>Open App Settings</Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function formatRowMetadataLine(row) {
  const parts = [];
  if (typeof row.isLive === 'boolean') {
    parts.push(row.isLive ? 'Live' : 'Static');
  }
  if (row.source) {
    parts.push(`Source: ${row.source}`);
  }
  if (row.permissionRequirement && row.permissionRequirement !== 'None') {
    parts.push(`Perm: ${row.permissionRequirement}`);
  }
  if (typeof row.apiLevel === 'number') {
    parts.push(`Android API ${row.apiLevel}`);
  }
  if (row.androidProperty) {
    parts.push(
      typeof row.minApiLevel === 'number'
        ? `${row.androidProperty} (API ${row.minApiLevel}+)`
        : row.androidProperty
    );
  }
  if (row.status === REPORT_STATUSES.COLLECTION_FAILED && row.errorDetails && row.errorDetails !== row.detail) {
    parts.push(`Error: ${row.errorDetails}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function RowValueContent({ row, stackRow }) {
  const rowStatus = row.status || REPORT_STATUSES.AVAILABLE;
  const metaLine = formatRowMetadataLine(row);
  const showBuildBadge = Boolean(row.androidProperty);

  if (rowStatus === REPORT_STATUSES.AVAILABLE && !showBuildBadge) {
    return (
      <View style={[styles.statusValueWrapper, stackRow && styles.statusValueWrapperStacked]}>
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
        {metaLine ? (
          <Text
            selectable
            style={[styles.rowMetaLine, stackRow && styles.rowStatusDetailStacked]}
          >
            {metaLine}
          </Text>
        ) : null}
      </View>
    );
  }

  const tone = getStatusPillTheme(rowStatus);
  const badgeLabel = row.statusCode ? `${rowStatus} (${row.statusCode})` : rowStatus;

  return (
    <View style={[styles.statusValueWrapper, stackRow && styles.statusValueWrapperStacked]}>
      {rowStatus === REPORT_STATUSES.AVAILABLE ? (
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
      ) : null}
      <View
        style={[
          styles.rowStatusBadge,
          { backgroundColor: tone.bg, borderColor: tone.border },
        ]}
      >
        <Text style={[styles.rowStatusBadgeText, { color: tone.text }]}>{badgeLabel}</Text>
      </View>
      {rowStatus !== REPORT_STATUSES.AVAILABLE && row.detail ? (
        <Text
          selectable
          style={[styles.rowStatusDetail, stackRow && styles.rowStatusDetailStacked]}
        >
          {row.detail}
        </Text>
      ) : null}
      {metaLine ? (
        <Text
          selectable
          style={[styles.rowMetaLine, stackRow && styles.rowStatusDetailStacked]}
        >
          {metaLine}
        </Text>
      ) : null}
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
                isNarrowScreen ||
                row.status !== REPORT_STATUSES.AVAILABLE ||
                Boolean(row.androidProperty) ||
                row.value.length > 30 ||
                row.label.length > 26;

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
                  <RowValueContent row={row} stackRow={stackRow} />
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

// function EmptyStateCard() {
//   return (
//     <View style={styles.emptyCard}>
//       <View style={styles.emptyHero}>
//         <BrandLogoBadge size={74} />
//         <Text style={styles.emptyTitle}>Ready to Inspect Your Device</Text>
//       </View>
//       <Text style={styles.emptyDescription}>
//         Tap Check Device above to inspect hardware specs, CPU/RAM, storage, battery, GPU, network, sensors, camera capabilities, security, and permissions.
//       </Text>
//       <View style={styles.categoryTagList}>
//         {DIAGNOSTIC_CATEGORIES.map((category) => (
//           <View key={category} style={styles.categoryTag}>
//             <Text style={styles.categoryTagText}>{category}</Text>
//           </View>
//         ))}
//       </View>
//     </View>
//   );
// }

function DiagnoScreen() {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [scanError, setScanError] = useState(null);
  const [exporting, setExporting] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const [activeGroup, setActiveGroup] = useState('all');
  const [activeStatus, setActiveStatus] = useState('all');
  const [collapsedIds, setCollapsedIds] = useState({});

  const [gpsLoading, setGpsLoading] = useState(false);
  const [lightLoading, setLightLoading] = useState(false);
  const [gpsSnapshot, setGpsSnapshot] = useState(null);
  const [busyPermissionId, setBusyPermissionId] = useState(null);
  const [blockedPermissionIds, setBlockedPermissionIds] = useState({});

  const [sensorsStreaming, setSensorsStreaming] = useState(false);
  const [sensorReadings, setSensorReadings] = useState({});
  const [sensorAvailability, setSensorAvailability] = useState({});
  const [liveEnvSamples, setLiveEnvSamples] = useState({});
  const [showLaunchSplash, setShowLaunchSplash] = useState(true);

  const [activeModuleTab, setActiveModuleTab] = useState('diagnostics');
  const [appInventory, setAppInventory] = useState(null);
  const [appsLoading, setAppsLoading] = useState(false);
  const [appsError, setAppsError] = useState(null);

  const [screenTimePreset, setScreenTimePreset] = useState('today');
  const [screenTimeCustomRange, setScreenTimeCustomRange] = useState({
    startDate: '',
    endDate: '',
  });
  const [screenTimeReport, setScreenTimeReport] = useState(null);
  const [screenTimeLoading, setScreenTimeLoading] = useState(false);

  const [batteryReport, setBatteryReport] = useState(null);
  const [batteryLoading, setBatteryLoading] = useState(false);

  const launchOpacity = useRef(new Animated.Value(1)).current;
  const isMountedRef = useRef(true);
  const operationLockRef = useRef(false);
  const sensorSubsRef = useRef([]);
  const sensorSessionIdRef = useRef(0);
  const appStateRef = useRef(AppState.currentState);
  const pendingSettingsRefreshRef = useRef(false);

  const dismissLaunchSplash = useCallback(() => {
    Animated.timing(launchOpacity, {
      toValue: 0,
      duration: 320,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && isMountedRef.current) {
        setShowLaunchSplash(false);
      }
    });
  }, [launchOpacity]);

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
    SplashScreen.hideAsync().catch(() => {});
    const splashTimer = setTimeout(() => {
      dismissLaunchSplash();
    }, 950);
    return () => {
      clearTimeout(splashTimer);
      isMountedRef.current = false;
      stopSensorStream();
    };
  }, [dismissLaunchSplash, stopSensorStream]);

  const isNarrowScreen = width < 360;
  const isVeryNarrowScreen = width < 320;
  const horizontalPadding = width >= 600 ? 28 : 16;

  const effectiveReport = useMemo(
    () => applyLiveSamplesToReport(report, gpsSnapshot, liveEnvSamples),
    [report, gpsSnapshot, liveEnvSamples]
  );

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

    const subscribeSensor = (sensorModule, key, available, onSample) => {
      if (!available) return;
      try {
        sensorModule.setUpdateInterval(SENSOR_POLL_INTERVAL_MS);
        const sub = sensorModule.addListener((reading) => {
          if (!isMountedRef.current || sensorSessionIdRef.current !== sessionId) {
            return;
          }
          setSensorReadings((prev) => ({ ...prev, [key]: reading }));
          if (onSample) {
            onSample(reading);
          }
        });
        sensorSubsRef.current.push(sub);
      } catch {
        // Ignore unavailable native sensor listeners.
      }
    };

    subscribeSensor(Accelerometer, 'accel', accel);
    subscribeSensor(Gyroscope, 'gyro', gyro);
    subscribeSensor(Magnetometer, 'mag', mag);
    subscribeSensor(Barometer, 'baro', baro, (reading) => {
      if (typeof reading?.pressure === 'number') {
        setLiveEnvSamples((prev) => ({ ...prev, pressure: reading.pressure }));
      }
    });
    subscribeSensor(LightSensor, 'light', light, (reading) => {
      if (typeof reading?.illuminance === 'number') {
        setLiveEnvSamples((prev) => ({ ...prev, illuminance: reading.illuminance }));
      }
    });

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

  const handleCheckDevice = useCallback(async ({ clearSamples = true } = {}) => {
    if (operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    setLoading(true);
    setScanError(null);
    if (clearSamples) {
      setFeedback(null);
    }

    try {
      const nextReport = await createDeviceReport();
      if (!isMountedRef.current) {
        return;
      }
      setReport(nextReport);
      if (clearSamples) {
        setGpsSnapshot(null);
        setLiveEnvSamples({});
      }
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
  }, []);

  const iconLookup = useMemo(() => {
    const map = new Map();
    for (const app of appInventory?.apps || []) {
      if (app?.packageName && app?.iconUri) {
        map.set(app.packageName, app.iconUri);
      }
    }
    return map;
  }, [appInventory]);

  const loadAppInventory = useCallback(async () => {
    setAppsLoading(true);
    setAppsError(null);
    try {
      const next = await collectAppInventory(true);
      if (isMountedRef.current) {
        setAppInventory(next);
      }
    } catch (error) {
      if (isMountedRef.current) {
        setAppsError(getErrorMessage(error));
      }
    } finally {
      if (isMountedRef.current) {
        setAppsLoading(false);
      }
    }
  }, []);

  const loadScreenTime = useCallback(
    async (presetOverride = null, rangeOverride = null) => {
      const targetPreset = presetOverride || screenTimePreset;
      const targetRange = rangeOverride || screenTimeCustomRange;
      setScreenTimeLoading(true);
      try {
        const next = await collectScreenTimeReport({
          preset: targetPreset,
          customRange: targetRange,
          iconLookup,
        });
        if (isMountedRef.current) {
          setScreenTimeReport(next);
        }
      } catch (error) {
        if (isMountedRef.current) {
          setFeedback({
            type: 'error',
            message: `Unable to load screen time: ${getErrorMessage(error)}`,
          });
        }
      } finally {
        if (isMountedRef.current) {
          setScreenTimeLoading(false);
        }
      }
    },
    [screenTimePreset, screenTimeCustomRange, iconLookup]
  );

  const loadBatteryAnalytics = useCallback(async () => {
    setBatteryLoading(true);
    try {
      const next = await collectBatteryAnalyticsReport();
      if (isMountedRef.current) {
        setBatteryReport(next);
      }
    } catch (error) {
      if (isMountedRef.current) {
        setFeedback({
          type: 'error',
          message: `Unable to load battery analytics: ${getErrorMessage(error)}`,
        });
      }
    } finally {
      if (isMountedRef.current) {
        setBatteryLoading(false);
      }
    }
  }, []);

  const handleClearBatteryHistory = useCallback(async () => {
    await clearBatteryHistory();
    await loadBatteryAnalytics();
  }, [loadBatteryAnalytics]);

  const handleOpenUsageSettings = useCallback(async () => {
    const opened = await openUsageAccessSettings();
    if (!opened && isMountedRef.current) {
      setFeedback({
        type: 'info',
        message: 'Could not open Android Usage Access Settings directly. Open Settings -> Apps -> Special app access -> Usage access.',
      });
    }
  }, []);

  const handleSelectModuleTab = useCallback(
    (tabId) => {
      setActiveModuleTab(tabId);
      if (tabId === 'apps' && !appInventory && !appsLoading) {
        loadAppInventory();
      } else if (tabId === 'screen_time' && !screenTimeReport && !screenTimeLoading) {
        loadScreenTime();
      } else if (tabId === 'battery' && !batteryReport && !batteryLoading) {
        loadBatteryAnalytics();
      }
    },
    [
      appInventory,
      appsLoading,
      loadAppInventory,
      screenTimeReport,
      screenTimeLoading,
      loadScreenTime,
      batteryReport,
      batteryLoading,
      loadBatteryAnalytics,
    ]
  );

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      const wasBackground =
        appStateRef.current === 'background' || appStateRef.current === 'inactive';
      appStateRef.current = nextState;
      if (wasBackground && nextState === 'active') {
        if (activeModuleTab === 'screen_time') {
          loadScreenTime();
        } else if (pendingSettingsRefreshRef.current) {
          pendingSettingsRefreshRef.current = false;
          handleCheckDevice({ clearSamples: false });
        }
      }
    });
    return () => {
      sub?.remove?.();
    };
  }, [activeModuleTab, loadScreenTime, handleCheckDevice]);

  const contextualUsage = useMemo(
    () => buildContextualUsageComparison(screenTimeReport, batteryReport?.historyStats),
    [screenTimeReport, batteryReport?.historyStats]
  );

  const combinedExportReport = useMemo(() => {
    const hasIntel = Boolean(appInventory || screenTimeReport || batteryReport);
    if (!effectiveReport && !hasIntel) {
      return null;
    }

    const base = effectiveReport || {
      generatedAt: new Date().toISOString(),
      runtimeMode:
        appInventory?.apps?.length > 0 || screenTimeReport?.granted ? 'native' : undefined,
      sections: [],
    };

    return {
      ...base,
      applicationIntelligence: {
        ...(appInventory ? { appInventory } : {}),
        ...(screenTimeReport ? { screenTime: screenTimeReport } : {}),
        ...(batteryReport
          ? {
              batteryAnalytics: {
                ...batteryReport,
                ...(contextualUsage ? { contextualUsage } : {}),
              },
            }
          : {}),
      },
    };
  }, [effectiveReport, appInventory, screenTimeReport, batteryReport, contextualUsage]);

  const handleExport = async (format) => {
    if (!combinedExportReport || operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    setExporting(format);
    setFeedback(null);

    try {
      const result =
        format === 'json'
          ? await exportReportAsJson(combinedExportReport)
          : await exportReportAsPdf(combinedExportReport);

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

  const handleOpenAppSettings = useCallback(() => {
    pendingSettingsRefreshRef.current = true;
    Linking.openSettings().catch((err) => {
      pendingSettingsRefreshRef.current = false;
      setFeedback({
        type: 'error',
        message: `Unable to open App Settings: ${getErrorMessage(err)}`,
      });
    });
  }, []);

  const handleRunLightSample = useCallback(async () => {
    if (operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    setLightLoading(true);
    setFeedback(null);

    let subscription = null;
    let timerId = null;

    try {
      const available = await LightSensor.isAvailableAsync();
      if (!isMountedRef.current) return;

      if (!available) {
        setFeedback({
          type: 'info',
          message: 'Ambient Light Sensor is not supported on this hardware.',
        });
        return;
      }

      const reading = await new Promise((resolve, reject) => {
        LightSensor.setUpdateInterval(100);
        timerId = setTimeout(() => {
          reject(new Error('Light sensor did not emit a reading within 2.5 seconds.'));
        }, 2500);
        subscription = LightSensor.addListener((sample) => {
          if (typeof sample?.illuminance === 'number' && Number.isFinite(sample.illuminance)) {
            resolve(sample);
          }
        });
      });

      if (!isMountedRef.current) return;
      setLiveEnvSamples((prev) => ({
        ...prev,
        illuminance: reading.illuminance,
        illuminanceAt: Date.now(),
      }));
      setFeedback({
        type: 'success',
        message: `Ambient light sampled: ${reading.illuminance.toFixed(1)} lx`,
      });
    } catch (error) {
      if (isMountedRef.current) {
        setFeedback({
          type: 'error',
          message: `Light sample failed: ${getErrorMessage(error)}`,
        });
      }
    } finally {
      if (timerId) {
        clearTimeout(timerId);
      }
      try {
        subscription?.remove?.();
      } catch {
        // Ignore cleanup error on sensor unsubscribe.
      }
      operationLockRef.current = false;
      if (isMountedRef.current) {
        setLightLoading(false);
      }
    }
  }, []);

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
        const permanentlyDenied = perm?.canAskAgain === false;
        if (permanentlyDenied) {
          setBlockedPermissionIds((prev) => ({ ...prev, location: true }));
          Alert.alert(
            'Location Permission Blocked',
            'Foreground Location was denied with "Don’t ask again". Open App Settings to allow Location access.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Open Settings', onPress: handleOpenAppSettings },
            ]
          );
        }
        setGpsSnapshot({
          status: REPORT_STATUSES.PERMISSION_REQUIRED,
          error: permanentlyDenied
            ? 'Location permission permanently denied — allow Location in App Settings.'
            : 'Location permission denied — allow location in Settings to read GPS coordinates.',
        });
        return;
      }
      setBlockedPermissionIds((prev) => ({ ...prev, location: false }));

      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!isMountedRef.current) return;

      if (!servicesEnabled) {
        setGpsSnapshot({
          status: REPORT_STATUSES.COLLECTION_FAILED,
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
          status: REPORT_STATUSES.COLLECTION_FAILED,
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
        setGpsSnapshot({
          status: REPORT_STATUSES.COLLECTION_FAILED,
          error: getErrorMessage(error),
        });
      }
    } finally {
      operationLockRef.current = false;
      if (isMountedRef.current) {
        setGpsLoading(false);
      }
    }
  };

  const handleRequestPermission = async (item, alreadyBlocked = false) => {
    if (operationLockRef.current) {
      return;
    }

    if (alreadyBlocked) {
      Alert.alert(
        `${item.label} Permission Blocked`,
        `${item.label} access was permanently denied. Enable it in Android App Settings, then return to auto-refresh Diagno.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Open App Settings', onPress: handleOpenAppSettings },
        ]
      );
      return;
    }

    operationLockRef.current = true;
    setBusyPermissionId(item.id);

    try {
      const response = await item.request();
      if (!isMountedRef.current) return;

      const blocked = !response?.granted && response?.canAskAgain === false;
      setBlockedPermissionIds((prev) => ({
        ...prev,
        [item.id]: blocked,
      }));

      const updatedReport = await createDeviceReport();
      if (!isMountedRef.current) return;

      setReport(updatedReport);
      if (blocked) {
        setFeedback({
          type: 'info',
          message: `${item.label} is blocked ("Don’t ask again"). Use Open App Settings to enable it.`,
        });
        Alert.alert(
          `${item.label} Permission Blocked`,
          `Android blocked further prompts for ${item.label}. Open App Settings to enable it manually.`,
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open App Settings', onPress: handleOpenAppSettings },
          ]
        );
      } else {
        setFeedback({
          type: response?.granted ? 'success' : 'info',
          message: response?.granted
            ? `${item.label} permission granted — report refreshed.`
            : `${item.label} permission status: ${response?.status || 'denied'}.`,
        });
      }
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
    if (!effectiveReport?.sections) {
      return [];
    }

    const byGroup =
      activeGroup === 'all'
        ? effectiveReport.sections
        : effectiveReport.sections.filter((section) => section.group === activeGroup);

    if (activeStatus === 'all') {
      return byGroup;
    }

    return byGroup
      .map((section) => ({
        ...section,
        rows: section.rows.filter((row) => (row.status || REPORT_STATUSES.AVAILABLE) === activeStatus),
      }))
      .filter((section) => section.rows.length > 0);
  }, [effectiveReport, activeGroup, activeStatus]);

  const visibleMetricCount = useMemo(
    () => filteredSections.reduce((sum, section) => sum + section.rows.length, 0),
    [filteredSections]
  );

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

  const isBusy =
    loading ||
    exporting !== null ||
    gpsLoading ||
    lightLoading ||
    busyPermissionId !== null ||
    appsLoading ||
    screenTimeLoading ||
    batteryLoading;
  const exportsDisabled = !combinedExportReport || isBusy;

  const lightSensorSupported = useMemo(() => {
    const sensorsSec = effectiveReport?.sections?.find((s) => s.id === 'sensors');
    const lightRow = sensorsSec?.rows?.find((r) => r.label === 'Ambient Light Sensor');
    return lightRow ? lightRow.value === 'Yes' : false;
  }, [effectiveReport]);

  const headerStatus = loading
    ? { label: 'Scanning', variant: 'busy' }
    : exporting
      ? { label: `Exporting ${exporting.toUpperCase()}`, variant: 'busy' }
      : scanError
        ? { label: 'Error', variant: 'error' }
        : effectiveReport
          ? { label: 'Report Ready', variant: 'ready' }
          : { label: 'Idle', variant: 'idle' };

  const runtimeBadge = effectiveReport ? formatRuntimeModeLabel(effectiveReport.runtimeMode) : null;
  const showLiveSensorsCard =
    Boolean(effectiveReport) &&
    activeStatus === 'all' &&
    (activeGroup === 'all' || activeGroup === 'sensors_media');

  const permissionActions = useMemo(() => {
    if (
      Platform.OS === 'android' &&
      Platform.Version >= 31 &&
      effectiveReport?.runtimeMode === 'native'
    ) {
      return [...BASE_PERMISSION_ACTIONS, BLUETOOTH_PERMISSION_ACTION];
    }
    return BASE_PERMISSION_ACTIONS;
  }, [effectiveReport?.runtimeMode]);

  const contentInsetsStyle = {
    paddingTop: Math.max(insets.top, 12) + 10,
    paddingBottom: Math.max(insets.bottom, 16) + 20,
    paddingLeft: Math.max(insets.left, horizontalPadding),
    paddingRight: Math.max(insets.right, horizontalPadding),
  };

  const moduleNavHeader = (
    <View style={styles.moduleNavHeader}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.moduleTabsScroll}
      >
        {MODULE_TABS.map((tab) => {
          const active = activeModuleTab === tab.id;
          return (
            <TouchableOpacity
              key={tab.id}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => handleSelectModuleTab(tab.id)}
              style={[styles.moduleTabBtn, active && styles.moduleTabBtnActive]}
            >
              <Text style={[styles.moduleTabText, active && styles.moduleTabTextActive]}>
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </ScrollView>

      {activeModuleTab !== 'diagnostics' ? (
        <View style={styles.tabExportStrip}>
          <ExportActions
            disabled={exportsDisabled}
            exporting={exporting}
            isStacked={isVeryNarrowScreen}
            onExportJson={() => handleExport('json')}
            onExportPdf={() => handleExport('pdf')}
          />
          <FeedbackBanner feedback={feedback} onDismiss={() => setFeedback(null)} />
        </View>
      ) : null}
    </View>
  );

  return (
    <ImageBackground
      source={DIAGNO_WALLPAPER}
      resizeMode="cover"
      style={styles.screen}
    >
      <StatusBar style="light" />
      {activeModuleTab === 'apps' ? (
        <AppManagerSection
          inventory={appInventory}
          loading={appsLoading}
          error={appsError}
          onRefresh={loadAppInventory}
          ListHeaderExtra={moduleNavHeader}
          contentContainerStyle={[
            styles.scrollContent,
            contentInsetsStyle,
            width >= 760 && { paddingHorizontal: Math.round((width - 720) / 2) },
          ]}
        />
      ) : (
        <ScrollView
          contentContainerStyle={[styles.scrollContent, contentInsetsStyle]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.innerColumn}>
            {moduleNavHeader}

            {activeModuleTab === 'screen_time' ? (
              <ScreenTimeSection
                report={screenTimeReport}
                preset={screenTimePreset}
                customRange={screenTimeCustomRange}
                loading={screenTimeLoading}
                onSelectPreset={(nextPreset) => {
                  setScreenTimePreset(nextPreset);
                  if (nextPreset !== 'custom') {
                    loadScreenTime(nextPreset, screenTimeCustomRange);
                  }
                }}
                onApplyCustomRange={(nextRange) => {
                  setScreenTimeCustomRange(nextRange);
                  loadScreenTime('custom', nextRange);
                }}
                onOpenSettings={handleOpenUsageSettings}
                onRefresh={() => loadScreenTime()}
              />
            ) : activeModuleTab === 'battery' ? (
              <BatteryAnalyticsSection
                report={batteryReport}
                contextualUsage={contextualUsage}
                loading={batteryLoading}
                onRefresh={loadBatteryAnalytics}
                onClearHistory={handleClearBatteryHistory}
              />
            ) : (
              <>
                {/* <Header
                  statusLabel={headerStatus.label}
                  statusVariant={headerStatus.variant}
                  runtimeBadge={runtimeBadge}
                /> */}

                <View style={styles.controlCard}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel={effectiveReport ? 'Re-scan device information' : 'Check device information'}
                    accessibilityState={{ disabled: isBusy, busy: loading }}
                    activeOpacity={0.85}
                    disabled={isBusy}
                    onPress={() => handleCheckDevice()}
                    style={[styles.checkButton, isBusy && styles.buttonDisabled]}
                  >
                    {loading ? (
                      <View style={styles.buttonInlineContent}>
                        <ActivityIndicator color="#ffffff" size="small" />
                        <Text style={styles.checkButtonText}>Scanning Device...</Text>
                      </View>
                    ) : (
                      <Text style={styles.checkButtonText}>
                        {effectiveReport ? 'Refresh Device Report' : 'Check Device'}
                      </Text>
                    )}
                  </TouchableOpacity>

                  <View style={styles.timestampRow}>
                    <Text style={styles.timestampLabel}>Last scan</Text>
                    <Text style={styles.timestampValue}>
                      {effectiveReport ? formatTimestamp(effectiveReport.generatedAt) : 'Not run yet'}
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
                      onPress={() => handleCheckDevice()}
                      style={[styles.retryButton, isBusy && styles.buttonDisabled]}
                    >
                      <Text style={styles.retryButtonText}>Try Again</Text>
                    </TouchableOpacity>
                  </View>
                ) : null}

                {loading && !effectiveReport ? (
                  <View style={styles.loadingCard}>
                    <BrandLogoBadge size={62} />
                    <ActivityIndicator color={THEME.primaryLight} size="large" />
                    <Text style={styles.loadingTitle}>Collecting Device Diagnostics...</Text>
                    <Text style={styles.loadingSubtitle}>
                      Reading hardware specs, SoC/GPU, network, cellular, battery, storage, sensors, and security.
                    </Text>
                  </View>
                ) : null}

                {loading && effectiveReport ? (
                  <View style={[styles.banner, styles.bannerInfo]}>
                    <ActivityIndicator color={THEME.primaryLight} size="small" />
                    <Text style={[styles.bannerMessage, styles.bannerTextInfo]}>
                      Refreshing diagnostics...
                    </Text>
                  </View>
                ) : null}

                {effectiveReport ? (
                  <View style={styles.reportContainer}>
                    <RuntimeModeNotice runtimeMode={effectiveReport.runtimeMode} />
                    <SummaryStrip report={effectiveReport} isNarrowScreen={isNarrowScreen} />

                    <StatusSummaryStrip
                      statusCounts={effectiveReport.statusCounts}
                      activeStatus={activeStatus}
                      onSelectStatus={setActiveStatus}
                    />

                    <CategoryFilterBar
                      allSections={effectiveReport.sections}
                      activeGroup={activeGroup}
                      onSelectGroup={setActiveGroup}
                      visibleSectionCount={filteredSections.length}
                      visibleMetricCount={visibleMetricCount}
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

                    {filteredSections.length === 0 ? (
                      <View style={styles.emptyCard}>
                        <Text style={styles.emptyTitle}>No Matching Metrics</Text>
                        <Text style={styles.emptyDescription}>
                          No metrics match the active category and status filter combination.
                        </Text>
                      </View>
                    ) : null}

                    {filteredSections.map((section) => {
                      let extraFooter = null;
                      if (section.id === 'location' && activeStatus === 'all') {
                        extraFooter = (
                          <LocationLiveFooter
                            gpsSnapshot={gpsSnapshot}
                            gpsLoading={gpsLoading}
                            lightLoading={lightLoading}
                            illuminanceSample={liveEnvSamples?.illuminance}
                            lightSupported={lightSensorSupported}
                            disabled={isBusy}
                            onRunGpsSnapshot={handleRunGpsSnapshot}
                            onRunLightSample={handleRunLightSample}
                          />
                        );
                      } else if (section.id === 'permissions' && activeStatus === 'all') {
                        extraFooter = (
                          <PermissionsActionFooter
                            actions={permissionActions}
                            permissionStates={effectiveReport.permissionStates}
                            blockedIds={blockedPermissionIds}
                            busyPermissionId={busyPermissionId}
                            isBusy={isBusy}
                            onRequestPermission={handleRequestPermission}
                            onOpenSettings={handleOpenAppSettings}
                          />
                        );
                      }

                      return (
                        <ReportSectionCard
                          key={section.id}
                          section={section}
                          metrics={effectiveReport.metrics}
                          isNarrowScreen={isNarrowScreen}
                          collapsed={Boolean(collapsedIds[section.id])}
                          onToggleCollapse={() => handleToggleCollapseSection(section.id)}
                          extraFooter={extraFooter}
                        />
                      );
                    })}

                    <View style={styles.brandFooter}>
                      <BrandLogoBadge size={26} />
                      <Text style={styles.brandFooterText}>Diagno Device Diagnostics</Text>
                    </View>
                  </View>
                ) : !loading && !scanError ? (
                  // <EmptyStateCard />
                  <></>
                ) : null}
              </>
            )}
          </View>
        </ScrollView>
      )}
      {showLaunchSplash ? (
        <LaunchSplashOverlay opacity={launchOpacity} onSkip={dismissLaunchSplash} />
      ) : null}
    </ImageBackground>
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
  heroHeaderCard: {
    backgroundColor: THEME.surface,
    borderColor: THEME.accentLimeBorder,
    borderRadius: 20,
    borderWidth: 1,
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  headerTopRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'space-between',
  },
  headerBrandChip: {
    alignItems: 'center',
    backgroundColor: THEME.accentLimeSoft,
    borderColor: THEME.accentLimeBorder,
    borderRadius: 999,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  headerBrandChipText: {
    color: THEME.accentLime,
    fontSize: 11,
    fontWeight: '700',
  },
  headerHeroCenter: {
    alignItems: 'center',
    gap: 8,
    paddingBottom: 4,
  },
  headerHeroLogoWrap: {
    borderRadius: 24,
    borderColor: THEME.accentLimeBorder,
    borderWidth: 1.5,
    padding: 5,
    backgroundColor: THEME.accentLimeSoft,
  },
  logoBadge: {
    alignItems: 'center',
    backgroundColor: '#9BFF3B',
    borderColor: 'rgba(155, 255, 59, 0.55)',
    borderWidth: 1.5,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  logoBadgeGlow: {
    elevation: 6,
    shadowColor: '#9BFF3B',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  title: {
    color: THEME.text,
    fontSize: 32,
    fontWeight: '800',
    letterSpacing: -0.5,
    textAlign: 'center',
  },
  subtitle: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '500',
    textAlign: 'center',
  },
  launchOverlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50,
  },
  launchWallpaper: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    padding: 24,
  },
  launchContent: {
    alignItems: 'center',
    gap: 14,
    justifyContent: 'center',
    width: '100%',
  },
  launchNameRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 10,
  },
  launchAccentDot: {
    backgroundColor: THEME.accentLime,
    borderRadius: 5,
    height: 8,
    width: 8,
  },
  launchTitle: {
    color: THEME.text,
    fontSize: 38,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  launchLogoRing: {
    backgroundColor: THEME.accentLimeSoft,
    borderColor: THEME.accentLimeBorder,
    borderRadius: 36,
    borderWidth: 2,
    padding: 8,
  },
  launchSubtitle: {
    color: THEME.textSecondary,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  launchStatusChip: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 999,
    borderWidth: 1,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  launchStatusText: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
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
  emptyHero: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 14,
  },
  emptyTitle: {
    color: THEME.text,
    flexShrink: 1,
    fontSize: 17,
    fontWeight: '700',
  },
  brandFooter: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 8,
    justifyContent: 'center',
    paddingVertical: 8,
  },
  brandFooterText: {
    color: THEME.textMuted,
    fontSize: 12,
    fontWeight: '600',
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
  statusStripContainer: {
    gap: 6,
  },
  statusFilterPill: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: THEME.border,
    backgroundColor: THEME.surface,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  statusFilterText: {
    color: THEME.textSecondary,
    fontSize: 11,
    fontWeight: '700',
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
  permActionChipGranted: {
    backgroundColor: THEME.successBg,
    borderColor: THEME.successBorder,
  },
  permActionChipBlocked: {
    backgroundColor: THEME.errorBg,
    borderColor: THEME.errorBorder,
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
    gap: 5,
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
  statusValueWrapper: {
    alignItems: 'flex-end',
    flex: 1.1,
    gap: 4,
  },
  statusValueWrapperStacked: {
    alignItems: 'flex-start',
    flex: 0,
  },
  rowStatusBadge: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 2,
  },
  rowStatusBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  rowStatusDetail: {
    color: THEME.textMuted,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'right',
  },
  rowMetaLine: {
    color: THEME.textSecondary,
    fontSize: 11,
    lineHeight: 16,
    opacity: 0.85,
    textAlign: 'right',
  },
  rowStatusDetailStacked: {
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
  moduleNavHeader: {
    gap: 10,
  },
  moduleTabsScroll: {
    flexDirection: 'row',
    gap: 8,
  },
  moduleTabBtn: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  moduleTabBtnActive: {
    backgroundColor: THEME.primary,
    borderColor: THEME.accentLimeBorder,
  },
  moduleTabText: {
    color: THEME.textSecondary,
    fontSize: 13,
    fontWeight: '700',
  },
  moduleTabTextActive: {
    color: '#ffffff',
  },
  tabExportStrip: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 16,
    borderWidth: 1,
    gap: 10,
    padding: 14,
  },
});
