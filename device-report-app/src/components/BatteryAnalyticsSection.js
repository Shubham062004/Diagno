import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { THEME } from '../theme/theme';
import { formatTimestamp } from '../utils/formatters';
import {
  formatIntelligenceStatusLabel,
  formatIntelligenceValue,
  formatScreenDuration,
} from '../utils/intelligenceSchema';

function MetricTile({ label, metric, formatter }) {
  const valueText = formatIntelligenceValue(metric, formatter);
  const available = metric?.status === 'available';

  return (
    <View style={styles.metricTile}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={[styles.metricValue, !available && styles.metricMuted]}>
        {available ? valueText : formatIntelligenceStatusLabel(metric?.status)}
      </Text>
      <Text style={styles.metricMethod} numberOfLines={2}>
        {available ? metric?.collectionMethod : metric?.detail || metric?.collectionMethod}
      </Text>
    </View>
  );
}

/**
 * Battery Analytics view: live BatteryManager metrics, Diagno local sample history & deltas,
 * and honest public-API disclosure regarding per-app battery consumption.
 */
export function BatteryAnalyticsSection({
  report,
  contextualUsage,
  loading,
  onRefresh,
  onClearHistory,
}) {
  const m = report?.metrics || {};
  const stats = report?.historyStats || {};
  const history = Array.isArray(report?.history) ? report.history : [];
  const perAppMetric = m.perAppBatteryConsumption;

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.cardTopRow}>
          <View style={styles.titleBlock}>
            <Text style={styles.sectionTitle}>Battery Analytics</Text>
            <Text style={styles.sectionSub}>
              Live telemetry via Android BatteryManager &amp; Diagno-recorded level history.
            </Text>
          </View>
          <TouchableOpacity
            accessibilityRole="button"
            disabled={loading}
            onPress={onRefresh}
            style={[styles.refreshBtn, loading && styles.btnDisabled]}
          >
            {loading ? (
              <ActivityIndicator color="#ffffff" size="small" />
            ) : (
              <Text style={styles.refreshBtnText}>Sample Now</Text>
            )}
          </TouchableOpacity>
        </View>

        {report?.detail ? (
          <View style={styles.noticeWarnBox}>
            <Text style={styles.noticeWarnText}>{report.detail}</Text>
          </View>
        ) : null}

        <View style={styles.tileGrid}>
          <MetricTile label="Battery Level" metric={m.levelPercent} />
          <MetricTile label="Charge State" metric={m.chargeState} />
          <MetricTile label="Power Source" metric={m.chargingSource} />
          <MetricTile label="Temperature" metric={m.temperatureC} />
          <MetricTile label="Voltage" metric={m.voltageMv} />
          <MetricTile label="Chemistry" metric={m.technology} />
          <MetricTile label="Battery Health" metric={m.health} />
          <MetricTile label="Cycle Count" metric={m.cycleCount} />
          <MetricTile
            label="Charge Counter"
            metric={m.chargeCounterMicroAh}
            formatter={(v) => `${Math.round(v / 1000)} mAh`}
          />
          <MetricTile
            label="Instant Current"
            metric={m.currentNowMicroA}
            formatter={(v) => `${Math.round(v / 1000)} mA`}
          />
        </View>
      </View>

      <View style={styles.card}>
        <View style={styles.cardTopRow}>
          <View style={styles.titleBlock}>
            <Text style={styles.sectionTitle}>Recorded Battery History</Text>
            <Text style={styles.sectionSub}>
              Locally stored snapshots recorded whenever Diagno scans or samples battery telemetry.
            </Text>
          </View>
          {history.length > 0 ? (
            <TouchableOpacity onPress={onClearHistory} style={styles.clearBtn}>
              <Text style={styles.clearBtnText}>Clear</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.tileGrid}>
          <View style={styles.metricTile}>
            <Text style={styles.metricLabel}>Recorded Samples</Text>
            <Text style={styles.metricValue}>{stats.sampleCount ?? 0}</Text>
          </View>
          <View style={styles.metricTile}>
            <Text style={styles.metricLabel}>Level Change</Text>
            <Text style={styles.metricValue}>
              {typeof stats.levelDeltaPercent === 'number'
                ? `${stats.levelDeltaPercent > 0 ? '+' : ''}${stats.levelDeltaPercent}%`
                : 'Need 2+ samples'}
            </Text>
          </View>
          <View style={styles.metricTile}>
            <Text style={styles.metricLabel}>Drain Rate</Text>
            <Text style={styles.metricValue}>
              {typeof stats.drainRatePerHour === 'number' ? `${stats.drainRatePerHour}% / hr` : 'Insufficient span'}
            </Text>
          </View>
          <View style={styles.metricTile}>
            <Text style={styles.metricLabel}>Charge Rate</Text>
            <Text style={styles.metricValue}>
              {typeof stats.chargeRatePerHour === 'number' ? `${stats.chargeRatePerHour}% / hr` : 'Insufficient span'}
            </Text>
          </View>
        </View>

        {history.slice(-8).reverse().map((sample) => (
          <View key={sample.timestamp} style={styles.sampleRow}>
            <View style={styles.sampleLeft}>
              <Text style={styles.samplePct}>{sample.levelPercent}%</Text>
              <Text style={styles.sampleState}>
                {sample.chargeState}
                {sample.chargingSource ? ` · ${sample.chargingSource}` : ''}
              </Text>
            </View>
            <View style={styles.sampleRight}>
              <Text style={styles.sampleTime}>
                {formatTimestamp(new Date(sample.timestamp).toISOString())}
              </Text>
              {sample.temperatureC != null || sample.voltageMv != null ? (
                <Text style={styles.sampleSub}>
                  {[
                    sample.temperatureC != null ? `${sample.temperatureC}°C` : null,
                    sample.voltageMv != null ? `${sample.voltageMv} mV` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </Text>
              ) : null}
            </View>
          </View>
        ))}
      </View>

      <View style={styles.card}>
        <View style={styles.statusRow}>
          <Text style={styles.sectionTitle}>Per-App Battery Consumption</Text>
          <View style={styles.badgeRestricted}>
            <Text style={styles.badgeRestrictedText}>Restricted by Android</Text>
          </View>
        </View>
        <Text style={styles.restrictedMessage}>
          {perAppMetric?.detail || 'Per-app battery consumption unavailable through public Android APIs.'}
        </Text>
        <Text style={styles.sectionSub}>
          Android restricts internal BatteryStats per-app mAh telemetry to system-privileged apps. Diagno never guesses or substitutes screen time as battery drain.
        </Text>
      </View>

      {contextualUsage ? (
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Contextual Usage Overview</Text>
          <View style={styles.noticeWarnBox}>
            <Text style={styles.noticeWarnText}>{contextualUsage.disclaimer}</Text>
          </View>
          <Text style={styles.sectionSub}>
            Range: {contextualUsage.rangeLabel} · Overall battery delta:{' '}
            {typeof contextualUsage.overallBatteryDeltaPercent === 'number'
              ? `${contextualUsage.overallBatteryDeltaPercent > 0 ? '+' : ''}${contextualUsage.overallBatteryDeltaPercent}%`
              : 'Need 2+ battery samples'}
          </Text>
          {contextualUsage.topContextualApps.map((app) => (
            <View key={app.packageName} style={styles.contextRow}>
              <Text style={styles.contextName} numberOfLines={1}>
                {app.appName || app.packageName}
              </Text>
              <Text style={styles.contextMeta}>
                {formatScreenDuration(app.foregroundDurationMs)} screen time (non-mAh)
              </Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 14 },
  card: {
    backgroundColor: THEME.surface,
    borderColor: THEME.border,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
    padding: 16,
  },
  cardTopRow: { alignItems: 'center', flexDirection: 'row', gap: 12, justifyContent: 'space-between' },
  titleBlock: { flex: 1, gap: 3 },
  sectionTitle: { color: THEME.text, fontSize: 16, fontWeight: '700' },
  sectionSub: { color: THEME.textMuted, fontSize: 12, lineHeight: 17 },
  refreshBtn: {
    alignItems: 'center',
    backgroundColor: THEME.primary,
    borderRadius: 10,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: 14,
  },
  refreshBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  clearBtn: {
    backgroundColor: THEME.secondaryBtn,
    borderColor: THEME.border,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  clearBtnText: { color: THEME.text, fontSize: 12, fontWeight: '600' },
  btnDisabled: { opacity: 0.45 },
  noticeWarnBox: {
    backgroundColor: THEME.warningBg,
    borderColor: THEME.warningBorder,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  noticeWarnText: { color: THEME.warningText, fontSize: 12, lineHeight: 17 },
  tileGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metricTile: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    borderWidth: 1,
    flexBasis: '47%',
    flexGrow: 1,
    gap: 3,
    minWidth: 130,
    padding: 10,
  },
  metricLabel: { color: THEME.textMuted, fontSize: 11, fontWeight: '700' },
  metricValue: { color: THEME.text, fontSize: 15, fontWeight: '800' },
  metricMuted: { color: THEME.warningText, fontSize: 13 },
  metricMethod: { color: THEME.textMuted, fontSize: 10, lineHeight: 14 },
  sampleRow: {
    alignItems: 'center',
    borderTopColor: THEME.borderSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 8,
  },
  sampleLeft: { flex: 1, gap: 2 },
  samplePct: { color: THEME.accentLime, fontSize: 14, fontWeight: '800' },
  sampleState: { color: THEME.textSecondary, fontSize: 12 },
  sampleRight: { alignItems: 'flex-end', gap: 2 },
  sampleTime: { color: THEME.textMuted, fontSize: 11 },
  sampleSub: { color: THEME.textSecondary, fontSize: 11 },
  statusRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  badgeRestricted: {
    backgroundColor: THEME.errorBg,
    borderColor: THEME.errorBorder,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  badgeRestrictedText: { color: THEME.errorText, fontSize: 11, fontWeight: '700' },
  restrictedMessage: { color: THEME.text, fontSize: 13, fontWeight: '700' },
  contextRow: {
    borderTopColor: THEME.borderSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 8,
  },
  contextName: { color: THEME.text, flex: 1, fontSize: 13, fontWeight: '600' },
  contextMeta: { color: THEME.textMuted, fontSize: 12 },
});
