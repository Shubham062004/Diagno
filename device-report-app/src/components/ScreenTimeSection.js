import { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { THEME } from '../theme/theme';
import { formatTimestamp } from '../utils/formatters';
import {
  formatIntelligenceStatusLabel,
  formatScreenDuration,
} from '../utils/intelligenceSchema';
import { SCREEN_TIME_PRESETS } from '../utils/screenTime';

function BarChartCard({ title, subtitle, bars, valueFormatter }) {
  if (!Array.isArray(bars) || bars.length === 0) {
    return null;
  }

  const maxVal = Math.max(1, ...bars.map((b) => b.value || 0));

  return (
    <View style={styles.card}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {subtitle ? <Text style={styles.sectionSub}>{subtitle}</Text> : null}
      <View style={styles.chartRows}>
        {bars.map((bar) => {
          const pct = Math.max(4, Math.min(100, Math.round(((bar.value || 0) / maxVal) * 100)));
          return (
            <View key={bar.key} style={styles.chartRow}>
              <Text style={styles.chartLabel} numberOfLines={1}>
                {bar.label}
              </Text>
              <View style={styles.chartTrack}>
                <View style={[styles.chartFill, { width: `${pct}%` }]} />
              </View>
              <Text style={styles.chartValue}>{valueFormatter(bar.value)}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

/**
 * Screen Time & Usage Analytics dashboard supporting date presets,
 * Settings.ACTION_USAGE_ACCESS_SETTINGS onboarding, daily/weekly trends, and session breakdowns.
 */
export function ScreenTimeSection({
  report,
  preset,
  customRange,
  loading,
  onSelectPreset,
  onApplyCustomRange,
  onOpenSettings,
  onRefresh,
}) {
  const [startInput, setStartInput] = useState(customRange?.startDate || '');
  const [endInput, setEndInput] = useState(customRange?.endDate || '');
  const [showSessions, setShowSessions] = useState(false);

  const granted = Boolean(report?.granted);
  const totalMetric = report?.metrics?.totalScreenTimeMs;
  const maxAppMs = Math.max(1, ...(report?.apps || []).map((a) => a.durationMs || 0));

  const dailyBars = (report?.dailyTotals || []).map((d) => ({
    key: d.date,
    label: d.date.slice(5),
    value: d.durationMs || 0,
  }));

  const weeklyTrend = report?.weeklyTrend;
  const weeklyBars = (weeklyTrend?.days || []).map((d) => ({
    key: `wk-${d.date}`,
    label: d.date.slice(5),
    value: d.durationMs || 0,
  }));

  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <View style={styles.cardTopRow}>
          <View style={styles.titleBlock}>
            <Text style={styles.sectionTitle}>Screen Time &amp; App Usage</Text>
            <Text style={styles.sectionSub}>
              Derived from Android UsageStatsManager &amp; foreground session events.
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
              <Text style={styles.refreshBtnText}>Refresh</Text>
            )}
          </TouchableOpacity>
        </View>

        <View style={styles.privacyBox}>
          <Text style={styles.privacyText}>
            Privacy Notice: Usage Access reads local foreground app events strictly on-device. Nothing is uploaded, and you can revoke access in Android Settings at any time.
          </Text>
        </View>

        <Text style={styles.filterHeading}>DATE RANGE FILTER</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {SCREEN_TIME_PRESETS.map((p) => {
            const active = preset === p.id;
            return (
              <TouchableOpacity
                key={p.id}
                onPress={() => onSelectPreset(p.id)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{p.label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {preset === 'custom' ? (
          <View style={styles.customBox}>
            <View style={styles.customInputsRow}>
              <TextInput
                value={startInput}
                onChangeText={setStartInput}
                placeholder="Start YYYY-MM-DD"
                placeholderTextColor={THEME.textMuted}
                style={styles.dateInput}
              />
              <TextInput
                value={endInput}
                onChangeText={setEndInput}
                placeholder="End YYYY-MM-DD"
                placeholderTextColor={THEME.textMuted}
                style={styles.dateInput}
              />
            </View>
            <TouchableOpacity
              accessibilityRole="button"
              onPress={() => onApplyCustomRange({ startDate: startInput.trim(), endDate: endInput.trim() })}
              style={styles.applyRangeBtn}
            >
              <Text style={styles.applyRangeText}>Apply Custom Date Range</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      {loading && !report ? (
        <View style={styles.card}>
          <ActivityIndicator color={THEME.primaryLight} size="large" />
          <Text style={styles.emptyTitle}>Calculating Foreground Sessions...</Text>
        </View>
      ) : null}

      {report && !granted ? (
        <View style={styles.card}>
          <View style={styles.statusRow}>
            <Text style={styles.sectionTitle}>Usage Access Status</Text>
            <View style={[styles.statusBadge, report.status === 'permission_required' ? styles.badgeWarn : styles.badgeMuted]}>
              <Text style={styles.statusBadgeText}>
                {formatIntelligenceStatusLabel(report.status)}
              </Text>
            </View>
          </View>
          <Text style={styles.emptyDesc}>
            {report.detail ||
              'Usage Access (PACKAGE_USAGE_STATS) is required to read foreground usage duration and session history.'}
          </Text>
          {report.status === 'permission_required' ? (
            <TouchableOpacity
              accessibilityRole="button"
              onPress={onOpenSettings}
              style={styles.settingsButton}
            >
              <Text style={styles.settingsButtonText}>Open Usage Access Settings</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {report && granted ? (
        <>
          <View style={styles.card}>
            <View style={styles.statusRow}>
              <Text style={styles.filterHeading}>{report.range?.label || 'TOTAL SCREEN TIME'}</Text>
              <View style={[styles.statusBadge, report.status === 'partial_data' ? styles.badgeWarn : styles.badgeOk]}>
                <Text style={styles.statusBadgeText}>
                  {formatIntelligenceStatusLabel(report.status)}
                </Text>
              </View>
            </View>

            <Text style={styles.heroDuration}>
              {totalMetric?.value !== null && totalMetric?.value !== undefined
                ? formatScreenDuration(totalMetric.value)
                : 'Unavailable'}
            </Text>

            <Text style={styles.methodNote}>
              Method: {totalMetric?.collectionMethod || 'UsageStatsManager'}
            </Text>
            {report.detail ? <Text style={styles.partialWarnText}>{report.detail}</Text> : null}

            <View style={styles.summaryRow}>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryLabel}>Sessions (Diagno)</Text>
                <Text style={styles.summaryVal}>
                  {report.metrics?.totalSessions?.value ?? 'N/A'}
                </Text>
              </View>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryLabel}>Active Apps</Text>
                <Text style={styles.summaryVal}>
                  {report.metrics?.activeAppsCount?.value ?? 'N/A'}
                </Text>
              </View>
              <View style={styles.summaryBox}>
                <Text style={styles.summaryLabel}>Android Agg.</Text>
                <Text style={styles.summaryVal}>
                  {report.metrics?.androidUsageStatsTotalMs?.value != null
                    ? formatScreenDuration(report.metrics.androidUsageStatsTotalMs.value)
                    : 'N/A'}
                </Text>
              </View>
            </View>
          </View>

          <BarChartCard
            title="Daily Screen Time Breakdown"
            subtitle="Calculated by Diagno from deduplicated foreground events (clipped at midnight & lock)"
            bars={dailyBars}
            valueFormatter={formatScreenDuration}
          />

          {weeklyBars.length > 0 ? (
            <BarChartCard
              title="Weekly Trend"
              subtitle={`Avg ${weeklyTrend.dailyAverageMs != null ? formatScreenDuration(weeklyTrend.dailyAverageMs) : 'N/A'}/day · Peak ${weeklyTrend.peakDay ? `${weeklyTrend.peakDay.date.slice(5)} (${formatScreenDuration(weeklyTrend.peakDay.durationMs)})` : 'N/A'}`}
              bars={weeklyBars}
              valueFormatter={formatScreenDuration}
            />
          ) : null}

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Most-Used Applications</Text>
            <Text style={styles.sectionSub}>
              Ranked by foreground duration; includes calculation attribution per row.
            </Text>

            {(report.apps || []).length === 0 ? (
              <Text style={styles.emptyDesc}>No foreground app activity recorded in this window.</Text>
            ) : (
              report.apps.slice(0, 35).map((app) => {
                const barPct = Math.max(4, Math.min(100, Math.round(((app.durationMs || 0) / maxAppMs) * 100)));
                return (
                  <View key={app.packageName} style={styles.appUsageRow}>
                    <View style={styles.appUsageTop}>
                      {app.iconUri ? (
                        <Image source={{ uri: app.iconUri }} style={styles.smallIcon} />
                      ) : null}
                      <View style={styles.appUsageNameCol}>
                        <Text style={styles.appUsageName} numberOfLines={1}>
                          {app.appName || app.packageName}
                        </Text>
                        <Text style={styles.appUsageMeta} numberOfLines={1}>
                          {app.durationSource} · {app.sessionCount} sessions
                        </Text>
                      </View>
                      <Text style={styles.appUsageDur}>{formatScreenDuration(app.durationMs)}</Text>
                    </View>
                    <View style={styles.chartTrack}>
                      <View style={[styles.chartFill, { width: `${barPct}%` }]} />
                    </View>
                    <Text style={styles.appUsageTimeFoot}>
                      Last used:{' '}
                      {app.lastUsedTime
                        ? formatTimestamp(new Date(app.lastUsedTime).toISOString())
                        : 'Unavailable'}
                    </Text>
                  </View>
                );
              })
            )}
          </View>

          {(report.sessions || []).length > 0 ? (
            <View style={styles.card}>
              <TouchableOpacity
                accessibilityRole="button"
                onPress={() => setShowSessions((s) => !s)}
                style={styles.sessionToggleRow}
              >
                <Text style={styles.sectionTitle}>
                  Foreground Session Log ({report.sessions.length})
                </Text>
                <Text style={styles.toggleText}>{showSessions ? 'Hide' : 'Show'}</Text>
              </TouchableOpacity>
              {showSessions
                ? report.sessions.slice(0, 40).map((s, idx) => (
                    <View key={`${s.packageName}-${s.startTime}-${idx}`} style={styles.sessionRow}>
                      <View style={styles.sessionTop}>
                        <Text style={styles.sessionApp} numberOfLines={1}>
                          {s.appName || s.packageName}
                        </Text>
                        <Text style={styles.sessionDur}>{formatScreenDuration(s.durationMs)}</Text>
                      </View>
                      <Text style={styles.sessionTimes}>
                        {formatTimestamp(new Date(s.startTime).toISOString())} →{' '}
                        {formatTimestamp(new Date(s.endTime).toISOString())}
                      </Text>
                      {s.crossedMidnightOrWindow || s.closedBySystemEvent || s.clippedAtEnd ? (
                        <Text style={styles.sessionTag}>
                          {[
                            s.crossedMidnightOrWindow ? 'Clipped at window start/midnight' : null,
                            s.closedBySystemEvent ? 'Closed at lock/screen-off/shutdown' : null,
                            s.clippedAtEnd ? 'Active at scan end' : null,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </Text>
                      ) : null}
                    </View>
                  ))
                : null}
            </View>
          ) : null}
        </>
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
    minWidth: 84,
    paddingHorizontal: 14,
  },
  refreshBtnText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  btnDisabled: { opacity: 0.45 },
  privacyBox: {
    backgroundColor: THEME.infoBg,
    borderColor: THEME.infoBorder,
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
  },
  privacyText: { color: THEME.infoText, fontSize: 12, lineHeight: 17 },
  filterHeading: { color: THEME.textMuted, fontSize: 11, fontWeight: '700', letterSpacing: 0.7 },
  chipsRow: { flexDirection: 'row', gap: 8 },
  chip: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.borderSubtle,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chipActive: { backgroundColor: THEME.primary, borderColor: THEME.primaryLight },
  chipText: { color: THEME.textSecondary, fontSize: 12, fontWeight: '600' },
  chipTextActive: { color: '#ffffff' },
  customBox: { gap: 8 },
  customInputsRow: { flexDirection: 'row', gap: 8 },
  dateInput: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.border,
    borderRadius: 10,
    borderWidth: 1,
    color: THEME.text,
    flex: 1,
    fontSize: 13,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  applyRangeBtn: {
    alignItems: 'center',
    backgroundColor: THEME.secondaryBtn,
    borderColor: THEME.primaryLight,
    borderRadius: 10,
    borderWidth: 1,
    paddingVertical: 10,
  },
  applyRangeText: { color: THEME.text, fontSize: 13, fontWeight: '700' },
  statusRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  statusBadge: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 3 },
  badgeOk: { backgroundColor: THEME.successBg, borderColor: THEME.successBorder },
  badgeWarn: { backgroundColor: THEME.warningBg, borderColor: THEME.warningBorder },
  badgeMuted: { backgroundColor: THEME.mutedBg, borderColor: THEME.mutedBorder },
  statusBadgeText: { color: THEME.text, fontSize: 11, fontWeight: '700' },
  settingsButton: {
    alignItems: 'center',
    backgroundColor: THEME.primary,
    borderRadius: 12,
    paddingVertical: 12,
  },
  settingsButtonText: { color: '#ffffff', fontSize: 14, fontWeight: '700' },
  heroDuration: { color: THEME.accentLime, fontSize: 32, fontWeight: '800' },
  methodNote: { color: THEME.textSecondary, fontSize: 12 },
  partialWarnText: { color: THEME.warningText, fontSize: 12, lineHeight: 17 },
  summaryRow: { flexDirection: 'row', gap: 8 },
  summaryBox: {
    backgroundColor: THEME.surfaceAlt,
    borderColor: THEME.borderSubtle,
    borderRadius: 10,
    borderWidth: 1,
    flex: 1,
    padding: 10,
  },
  summaryLabel: { color: THEME.textMuted, fontSize: 11 },
  summaryVal: { color: THEME.text, fontSize: 14, fontWeight: '700', marginTop: 2 },
  chartRows: { gap: 8 },
  chartRow: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  chartLabel: { color: THEME.textSecondary, fontSize: 11, width: 46 },
  chartTrack: {
    backgroundColor: THEME.surfaceAlt,
    borderRadius: 999,
    flex: 1,
    height: 8,
    overflow: 'hidden',
  },
  chartFill: { backgroundColor: THEME.primaryLight, borderRadius: 999, height: '100%' },
  chartValue: { color: THEME.text, fontSize: 11, fontWeight: '700', textAlign: 'right', width: 52 },
  appUsageRow: {
    borderTopColor: THEME.borderSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 6,
    paddingTop: 10,
  },
  appUsageTop: { alignItems: 'center', flexDirection: 'row', gap: 10 },
  smallIcon: { borderRadius: 8, height: 32, width: 32 },
  appUsageNameCol: { flex: 1, gap: 2 },
  appUsageName: { color: THEME.text, fontSize: 14, fontWeight: '700' },
  appUsageMeta: { color: THEME.textMuted, fontSize: 11 },
  appUsageDur: { color: THEME.accentLime, fontSize: 13, fontWeight: '800' },
  appUsageTimeFoot: { color: THEME.textMuted, fontSize: 11 },
  sessionToggleRow: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between' },
  toggleText: { color: THEME.primaryLight, fontSize: 13, fontWeight: '700' },
  sessionRow: {
    borderTopColor: THEME.borderSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 3,
    paddingTop: 8,
  },
  sessionTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  sessionApp: { color: THEME.text, flex: 1, fontSize: 13, fontWeight: '600' },
  sessionDur: { color: THEME.textSecondary, fontSize: 12, fontWeight: '700' },
  sessionTimes: { color: THEME.textMuted, fontSize: 11 },
  sessionTag: { color: THEME.warningText, fontSize: 11 },
  emptyTitle: { color: THEME.text, fontSize: 15, fontWeight: '700', textAlign: 'center' },
  emptyDesc: { color: THEME.textMuted, fontSize: 13, lineHeight: 19 },
});
