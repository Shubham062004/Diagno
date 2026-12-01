import { useEffect, useRef, useState } from 'react';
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
  'Application',
  'Network',
  'Cellular',
  'Battery',
  'Display',
  'Storage',
  'Permissions',
  'Locale & Timezone',
];

function getValueToneStyle(value) {
  if (typeof value !== 'string') {
    return null;
  }

  if (value === 'Granted' || value === 'Yes' || value === 'Full') {
    return styles.valuePositive;
  }

  if (value.startsWith('Denied')) {
    return styles.valueWarning;
  }

  if (value.startsWith(NOT_AVAILABLE) || value === 'Not Requested') {
    return styles.valueMuted;
  }

  return null;
}

function ProgressBar({ ratio, color }) {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio)) {
    return null;
  }

  const clampedPct = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  return (
    <View style={styles.progressTrack} accessibilityRole="progressbar" accessibilityValue={{ now: clampedPct, min: 0, max: 100 }}>
      <View style={[styles.progressFill, { width: `${clampedPct}%`, backgroundColor: color }]} />
    </View>
  );
}

function Header({ statusLabel, statusVariant }) {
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
      <View style={[styles.statusPill, pillStyle]}>
        <Text style={styles.statusPillText}>{statusLabel}</Text>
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

function SummaryStrip({ report }) {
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

  const items = [
    { label: 'Battery', value: batteryPct },
    { label: 'Storage', value: storagePct },
    { label: 'Network', value: networkLabel },
  ];

  return (
    <View style={styles.summaryStrip}>
      {items.map((item) => (
        <View key={item.label} style={styles.summaryChip}>
          <Text style={styles.summaryChipLabel}>{item.label}</Text>
          <Text style={styles.summaryChipValue}>{item.value}</Text>
        </View>
      ))}
    </View>
  );
}

function ReportSectionCard({ section, metrics, isNarrowScreen }) {
  const showBatteryBar = section.id === 'battery' && typeof metrics?.batteryRatio === 'number';
  const showStorageBar = section.id === 'storage' && typeof metrics?.storageUsedRatio === 'number';
  const storageBarColor =
    metrics?.storageUsedRatio >= 0.85 ? '#ef4444' : metrics?.storageUsedRatio >= 0.7 ? '#f59e0b' : '#3b82f6';
  const batteryBarColor =
    metrics?.batteryRatio <= 0.2 ? '#ef4444' : metrics?.batteryRatio <= 0.4 ? '#f59e0b' : '#10b981';

  return (
    <View style={styles.card}>
      <View style={styles.cardHeader}>
        <Text style={styles.sectionTitle}>{section.title}</Text>
        <View style={styles.countBadge}>
          <Text style={styles.countBadgeText}>{section.rows.length}</Text>
        </View>
      </View>

      {showBatteryBar ? <ProgressBar ratio={metrics.batteryRatio} color={batteryBarColor} /> : null}
      {showStorageBar ? <ProgressBar ratio={metrics.storageUsedRatio} color={storageBarColor} /> : null}

      <View style={styles.rowsContainer}>
        {section.rows.map((row, index) => {
          const stackRow =
            isNarrowScreen || row.value.length > 32 || row.label.length > 26;

          return (
            <View
              key={`${section.id}-${row.label}`}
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
    </View>
  );
}

function EmptyStateCard() {
  return (
    <View style={styles.emptyCard}>
      <Text style={styles.emptyTitle}>Ready to Inspect Your Device</Text>
      <Text style={styles.emptyDescription}>
        Tap Check Device above to collect live hardware, system, network, storage, and permission
        diagnostics in a structured report.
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
  const [exportFeedback, setExportFeedback] = useState(null);

  const isMountedRef = useRef(true);
  const operationLockRef = useRef(false);

  useEffect(() => {
    SystemUI.setBackgroundColorAsync(THEME.bg).catch(() => {});
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const isNarrowScreen = width < 360;
  const isVeryNarrowScreen = width < 320;
  const horizontalPadding = width >= 600 ? 28 : 16;

  const handleCheckDevice = async () => {
    if (operationLockRef.current) {
      return;
    }

    operationLockRef.current = true;
    setLoading(true);
    setScanError(null);
    setExportFeedback(null);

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
    setExportFeedback(null);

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
        setExportFeedback({
          type: 'info',
          message: `${formatLabel} sharing was cancelled.`,
        });
      } else {
        setExportFeedback({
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
      setExportFeedback({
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

  const isBusy = loading || exporting !== null;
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
          <Header statusLabel={headerStatus.label} statusVariant={headerStatus.variant} />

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
            feedback={exportFeedback}
            onDismiss={() => setExportFeedback(null)}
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
                Reading hardware specs, network status, battery, storage, and permissions.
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
              <SummaryStrip report={report} />
              {report.sections.map((section) => (
                <ReportSectionCard
                  key={section.id}
                  section={section}
                  metrics={report.metrics}
                  isNarrowScreen={isNarrowScreen}
                />
              ))}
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
    paddingHorizontal: 12,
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
    minWidth: 96,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  summaryChipLabel: {
    color: THEME.textMuted,
    fontSize: 11,
    fontWeight: '600',
    textTransform: 'uppercase',
  },
  summaryChipValue: {
    color: THEME.text,
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    marginTop: 3,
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
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  sectionTitle: {
    color: THEME.text,
    fontSize: 16,
    fontWeight: '700',
    letterSpacing: 0.1,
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
