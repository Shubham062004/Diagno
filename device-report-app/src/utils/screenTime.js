import { Platform } from 'react-native';
import {
  INTELLIGENCE_STATUSES,
  createIntelligenceMetric,
  normalizeNativeMetric,
} from './intelligenceSchema';
import {
  collectNativeScreenTimeReport,
  getNativeUsageAccessStatus,
  openNativeUsageAccessSettings,
} from './nativeInspector';

export const SCREEN_TIME_PRESETS = Object.freeze([
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last_7_days', label: 'Last 7 Days' },
  { id: 'last_30_days', label: 'Last 30 Days' },
  { id: 'custom', label: 'Custom' },
]);

const EVENT_RESUMED = 1;
const EVENT_PAUSED = 2;
const EVENT_SCREEN_OFF = 16;
const EVENT_KEYGUARD = 17;
const EVENT_STOPPED = 23;
const EVENT_SHUTDOWN = 26;
const EVENT_STARTUP = 27;

function startOfLocalDayMs(dateObj) {
  const d = new Date(dateObj.getTime());
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function endOfLocalDayMs(dateObj) {
  const d = new Date(dateObj.getTime());
  d.setHours(23, 59, 59, 999);
  return d.getTime();
}

function formatYmd(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseYmdLocal(ymd) {
  if (typeof ymd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ymd.trim())) {
    return null;
  }
  const [y, m, d] = ymd.trim().split('-').map(Number);
  const parsed = new Date(y, m - 1, d, 0, 0, 0, 0);
  if (
    parsed.getFullYear() !== y ||
    parsed.getMonth() !== m - 1 ||
    parsed.getDate() !== d
  ) {
    return null;
  }
  return parsed;
}

/**
 * Computes inclusive [beginMs, endMs] timestamps for screen-time presets and custom YYYY-MM-DD ranges.
 */
export function computeScreenTimeRange(
  preset = 'today',
  customRange = null,
  nowMs = Date.now()
) {
  const nowDate = new Date(nowMs);
  const todayStart = startOfLocalDayMs(nowDate);

  switch (preset) {
    case 'yesterday': {
      const yDate = new Date(todayStart - 24 * 60 * 60 * 1000);
      const beginMs = startOfLocalDayMs(yDate);
      const endMs = endOfLocalDayMs(yDate);
      return {
        preset: 'yesterday',
        label: `Yesterday (${formatYmd(yDate)})`,
        beginMs,
        endMs,
        startDate: formatYmd(yDate),
        endDate: formatYmd(yDate),
        valid: true,
      };
    }
    case 'last_7_days': {
      const startDate = new Date(todayStart - 6 * 24 * 60 * 60 * 1000);
      return {
        preset: 'last_7_days',
        label: 'Last 7 Days',
        beginMs: startOfLocalDayMs(startDate),
        endMs: nowMs,
        startDate: formatYmd(startDate),
        endDate: formatYmd(nowDate),
        valid: true,
      };
    }
    case 'last_30_days': {
      const startDate = new Date(todayStart - 29 * 24 * 60 * 60 * 1000);
      return {
        preset: 'last_30_days',
        label: 'Last 30 Days',
        beginMs: startOfLocalDayMs(startDate),
        endMs: nowMs,
        startDate: formatYmd(startDate),
        endDate: formatYmd(nowDate),
        valid: true,
      };
    }
    case 'custom': {
      const sDate = parseYmdLocal(customRange?.startDate);
      const eDate = parseYmdLocal(customRange?.endDate);
      if (!sDate || !eDate) {
        return {
          preset: 'custom',
          label: 'Custom Range',
          beginMs: todayStart,
          endMs: nowMs,
          startDate: customRange?.startDate || formatYmd(nowDate),
          endDate: customRange?.endDate || formatYmd(nowDate),
          valid: false,
          error: 'Enter valid YYYY-MM-DD start and end dates.',
        };
      }
      const beginMs = startOfLocalDayMs(sDate);
      const endMs = Math.min(nowMs, endOfLocalDayMs(eDate));
      if (beginMs > endMs) {
        return {
          preset: 'custom',
          label: 'Custom Range',
          beginMs: todayStart,
          endMs: nowMs,
          startDate: customRange.startDate,
          endDate: customRange.endDate,
          valid: false,
          error: 'Start date must be on or before end date and not in the future.',
        };
      }
      return {
        preset: 'custom',
        label: `${customRange.startDate} to ${customRange.endDate}`,
        beginMs,
        endMs,
        startDate: customRange.startDate,
        endDate: customRange.endDate,
        valid: true,
      };
    }
    case 'today':
    default:
      return {
        preset: 'today',
        label: `Today (${formatYmd(nowDate)})`,
        beginMs: todayStart,
        endMs: nowMs,
        startDate: formatYmd(nowDate),
        endDate: formatYmd(nowDate),
        valid: true,
      };
  }
}

export function mergeIntervals(intervals) {
  if (!Array.isArray(intervals) || intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const [nextStart, nextEnd] = sorted[i];
    const last = merged[merged.length - 1];
    if (nextStart <= last[1]) {
      last[1] = Math.max(last[1], nextEnd);
    } else {
      merged.push([nextStart, nextEnd]);
    }
  }
  return merged;
}

/**
 * Pure reference event session calculator (mirrors UsageStatsHelper.kt).
 * Prevents double-counting across multi-activity transitions, midnight spans, lock screens, shutdowns, and reboots.
 */
export function clipAndMergeUsageSessions(events, rawBeginMs, rawEndMs, nowMs = Date.now()) {
  const beginMs = Math.max(0, rawBeginMs);
  const endMs = Math.min(nowMs, Math.max(beginMs + 1, rawEndMs));

  const activeByPkg = new Map();
  const openStartByPkg = new Map();
  const sessions = [];

  const closePkg = (pkg, closeTs, closedBySystemEvent, clippedAtEnd) => {
    activeByPkg.delete(pkg);
    const rawStart = openStartByPkg.get(pkg);
    if (rawStart === undefined) return;
    openStartByPkg.delete(pkg);
    if (closeTs <= rawStart) return;
    const clippedStart = Math.max(beginMs, rawStart);
    const clippedEnd = Math.min(endMs, closeTs);
    if (clippedEnd > clippedStart) {
      sessions.push({
        packageName: pkg,
        startTime: clippedStart,
        endTime: clippedEnd,
        durationMs: clippedEnd - clippedStart,
        crossedMidnightOrWindow: rawStart < beginMs,
        clippedAtEnd,
        closedBySystemEvent,
      });
    }
  };

  const closeAll = (closeTs, closedBySystemEvent, clippedAtEnd) => {
    for (const pkg of Array.from(openStartByPkg.keys())) {
      closePkg(pkg, closeTs, closedBySystemEvent, clippedAtEnd);
    }
  };

  const sortedEvents = [...(Array.isArray(events) ? events : [])].sort(
    (a, b) => (a.timeStamp || 0) - (b.timeStamp || 0)
  );

  for (const ev of sortedEvents) {
    const ts = ev.timeStamp;
    if (typeof ts !== 'number' || !Number.isFinite(ts)) continue;
    const pkg = ev.packageName;
    const cls = ev.className || '';

    switch (ev.eventType) {
      case EVENT_RESUMED: {
        if (pkg) {
          if (!activeByPkg.has(pkg)) activeByPkg.set(pkg, new Set());
          activeByPkg.get(pkg).add(`${pkg}|${cls}`);
          if (!openStartByPkg.has(pkg)) {
            openStartByPkg.set(pkg, ts);
          }
        }
        break;
      }
      case EVENT_PAUSED:
      case EVENT_STOPPED: {
        if (pkg && activeByPkg.has(pkg)) {
          const set = activeByPkg.get(pkg);
          if (cls) {
            set.delete(`${pkg}|${cls}`);
          } else {
            set.clear();
          }
          if (set.size === 0) {
            closePkg(pkg, ts, false, false);
          }
        }
        break;
      }
      case EVENT_SCREEN_OFF:
      case EVENT_KEYGUARD:
      case EVENT_SHUTDOWN:
        closeAll(ts, true, false);
        break;
      case EVENT_STARTUP:
        // Discard unclosed pre-reboot state instead of inflating downtime
        activeByPkg.clear();
        openStartByPkg.clear();
        break;
      default:
        break;
    }
  }

  closeAll(endMs, false, true);

  const byPkgIntervals = new Map();
  const countByPkg = new Map();
  const allIntervals = [];
  const dailyIntervals = new Map();

  for (const s of sessions) {
    allIntervals.push([s.startTime, s.endTime]);
    if (!byPkgIntervals.has(s.packageName)) byPkgIntervals.set(s.packageName, []);
    byPkgIntervals.get(s.packageName).push([s.startTime, s.endTime]);
    countByPkg.set(s.packageName, (countByPkg.get(s.packageName) || 0) + 1);

    let cursor = s.startTime;
    while (cursor < s.endTime) {
      const curDate = new Date(cursor);
      const dayEnd = Math.min(s.endTime, endOfLocalDayMs(curDate) + 1);
      const key = formatYmd(curDate);
      if (!dailyIntervals.has(key)) dailyIntervals.set(key, []);
      if (dayEnd > cursor) dailyIntervals.get(key).push([cursor, dayEnd]);
      cursor = dayEnd;
    }
  }

  const totalScreenTimeMs = mergeIntervals(allIntervals).reduce(
    (sum, [s, e]) => sum + (e - s),
    0
  );

  const apps = Array.from(byPkgIntervals.entries())
    .map(([packageName, intervals]) => {
      const merged = mergeIntervals(intervals);
      const durationMs = merged.reduce((sum, [s, e]) => sum + (e - s), 0);
      return {
        packageName,
        durationMs,
        sessionCount: countByPkg.get(packageName) || 0,
        firstForegroundTime: merged[0]?.[0] ?? null,
        lastUsedTime: merged[merged.length - 1]?.[1] ?? null,
      };
    })
    .sort((a, b) => b.durationMs - a.durationMs);

  const dailyTotals = Array.from(dailyIntervals.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => ({
      date,
      durationMs: mergeIntervals(list).reduce((sum, [s, e]) => sum + (e - s), 0),
      sessionCount: list.length,
    }));

  return { totalScreenTimeMs, apps, dailyTotals, sessions };
}

export function computeWeeklyTrendSummary(dailyTotals) {
  if (!Array.isArray(dailyTotals) || dailyTotals.length === 0) {
    return { days: [], totalMs: null, dailyAverageMs: null, peakDay: null };
  }
  const sorted = [...dailyTotals].sort((a, b) => a.date.localeCompare(b.date));
  const last7 = sorted.slice(-7);
  const totalMs = last7.reduce((sum, d) => sum + (d.durationMs || 0), 0);
  const dailyAverageMs = last7.length > 0 ? Math.round(totalMs / last7.length) : null;
  let peakDay = last7[0];
  for (const day of last7) {
    if ((day.durationMs || 0) > (peakDay?.durationMs || 0)) {
      peakDay = day;
    }
  }
  return { days: last7, totalMs, dailyAverageMs, peakDay };
}

export async function checkUsageAccessStatus() {
  if (Platform.OS !== 'android') {
    return {
      granted: false,
      status: INTELLIGENCE_STATUSES.UNSUPPORTED_API,
      source: 'Android UsageStatsManager',
      permissionRequirement: 'Android only',
      collectionMethod: 'Platform check',
      timestamp: Date.now(),
      detail: 'UsageStatsManager is only supported on Android.',
    };
  }

  const res = await getNativeUsageAccessStatus();
  if (!res.available) {
    return {
      granted: false,
      status: INTELLIGENCE_STATUSES.UNAVAILABLE,
      source: 'Android UsageStatsManager',
      permissionRequirement: 'PACKAGE_USAGE_STATS (Custom Development Build required)',
      collectionMethod: 'DiagnoInspector.getUsageAccessStatusAsync',
      timestamp: Date.now(),
      detail:
        'Expo Go does not bundle DiagnoInspector native UsageStatsManager APIs. Build a Custom Development Build to check and request Usage Access.',
    };
  }
  if (res.error || !res.data) {
    return {
      granted: false,
      status: INTELLIGENCE_STATUSES.COLLECTION_FAILED,
      source: 'Android UsageStatsManager',
      permissionRequirement: 'PACKAGE_USAGE_STATS',
      collectionMethod: 'AppOpsManager.OPSTR_GET_USAGE_STATS',
      timestamp: Date.now(),
      detail: res.error || 'Unable to inspect Usage Access state.',
    };
  }
  return res.data;
}

export async function openUsageAccessSettings() {
  const res = await openNativeUsageAccessSettings();
  return Boolean(res.available && res.data === true);
}

/**
 * Collects Screen Time & Usage Analytics for the selected range without fabricating values when denied or unavailable.
 */
export async function collectScreenTimeReport({
  preset = 'today',
  customRange = null,
  iconLookup = null,
} = {}) {
  const range = computeScreenTimeRange(preset, customRange);
  const now = Date.now();

  if (!range.valid) {
    return {
      status: INTELLIGENCE_STATUSES.COLLECTION_FAILED,
      granted: false,
      timestamp: now,
      range,
      detail: range.error,
      metrics: {
        totalScreenTimeMs: createIntelligenceMetric({
          value: null,
          unit: 'ms',
          source: 'Diagno Date Filter',
          timestamp: now,
          status: INTELLIGENCE_STATUSES.COLLECTION_FAILED,
          collectionMethod: 'Date validation',
          detail: range.error,
        }),
      },
      apps: [],
      dailyTotals: [],
      weeklyTrend: computeWeeklyTrendSummary([]),
      sessions: [],
    };
  }

  if (Platform.OS !== 'android') {
    return {
      status: INTELLIGENCE_STATUSES.UNSUPPORTED_API,
      granted: false,
      timestamp: now,
      range,
      detail: 'Screen Time & App Usage tracking via UsageStatsManager is Android-only.',
      metrics: {
        totalScreenTimeMs: createIntelligenceMetric({
          value: null,
          unit: 'ms',
          source: 'Android UsageStatsManager',
          timestamp: now,
          status: INTELLIGENCE_STATUSES.UNSUPPORTED_API,
          permissionRequirement: 'Android only',
          collectionMethod: 'UsageStatsManager',
          detail: 'Android only',
        }),
      },
      apps: [],
      dailyTotals: [],
      weeklyTrend: computeWeeklyTrendSummary([]),
      sessions: [],
    };
  }

  const nativeRes = await collectNativeScreenTimeReport(range.beginMs, range.endMs);
  if (!nativeRes.available) {
    return {
      status: INTELLIGENCE_STATUSES.UNAVAILABLE,
      granted: false,
      timestamp: now,
      range,
      detail:
        'Expo Go does not bundle Android UsageStatsManager native access. Install a Custom Development Build to inspect screen time.',
      metrics: {
        totalScreenTimeMs: createIntelligenceMetric({
          value: null,
          unit: 'ms',
          source: 'Android UsageStatsManager',
          timestamp: now,
          status: INTELLIGENCE_STATUSES.UNAVAILABLE,
          permissionRequirement: 'PACKAGE_USAGE_STATS + Custom Development Build',
          collectionMethod: 'UsageStatsManager.queryEvents',
          detail: 'Requires Custom Development Build',
        }),
      },
      apps: [],
      dailyTotals: [],
      weeklyTrend: computeWeeklyTrendSummary([]),
      sessions: [],
    };
  }

  if (nativeRes.error || !nativeRes.data) {
    return {
      status: INTELLIGENCE_STATUSES.COLLECTION_FAILED,
      granted: false,
      timestamp: now,
      range,
      detail: nativeRes.error || 'Failed to collect UsageStats data.',
      metrics: {
        totalScreenTimeMs: createIntelligenceMetric({
          value: null,
          unit: 'ms',
          source: 'Android UsageStatsManager',
          timestamp: now,
          status: INTELLIGENCE_STATUSES.COLLECTION_FAILED,
          permissionRequirement: 'PACKAGE_USAGE_STATS',
          collectionMethod: 'UsageStatsManager',
          detail: nativeRes.error || 'Collection error',
        }),
      },
      apps: [],
      dailyTotals: [],
      weeklyTrend: computeWeeklyTrendSummary([]),
      sessions: [],
    };
  }

  const data = nativeRes.data;
  const ts = typeof data.timestamp === 'number' ? data.timestamp : now;
  const rawMetrics = data.metrics || {};

  if (!data.granted) {
    return {
      status: INTELLIGENCE_STATUSES.PERMISSION_REQUIRED,
      granted: false,
      timestamp: ts,
      range,
      detail:
        data.detail ||
        'Usage Access is required. Grant PACKAGE_USAGE_STATS in Android Settings to view daily screen time and per-app usage.',
      metrics: {
        totalScreenTimeMs: normalizeNativeMetric(rawMetrics.totalScreenTimeMs, {
          unit: 'ms',
          status: INTELLIGENCE_STATUSES.PERMISSION_REQUIRED,
          timestamp: ts,
        }),
      },
      apps: [],
      dailyTotals: [],
      weeklyTrend: computeWeeklyTrendSummary([]),
      sessions: [],
    };
  }

  const enrichedApps = (Array.isArray(data.apps) ? data.apps : []).map((app) => ({
    ...app,
    iconUri:
      iconLookup && typeof iconLookup.get === 'function'
        ? iconLookup.get(app.packageName) || null
        : null,
  }));

  const dailyTotals = Array.isArray(data.dailyTotals) ? data.dailyTotals : [];

  return {
    status: data.status || INTELLIGENCE_STATUSES.AVAILABLE,
    granted: true,
    timestamp: ts,
    range,
    eventRetentionLimited: Boolean(data.eventRetentionLimited),
    earliestRetainedEventTime: data.earliestRetainedEventTime || null,
    detail: data.detail || null,
    metrics: {
      totalScreenTimeMs: normalizeNativeMetric(rawMetrics.totalScreenTimeMs, {
        unit: 'ms',
        timestamp: ts,
      }),
      totalSessions: normalizeNativeMetric(rawMetrics.totalSessions, {
        unit: 'sessions',
        timestamp: ts,
      }),
      activeAppsCount: normalizeNativeMetric(rawMetrics.activeAppsCount, {
        unit: 'apps',
        timestamp: ts,
      }),
      androidUsageStatsTotalMs: normalizeNativeMetric(rawMetrics.androidUsageStatsTotalMs, {
        unit: 'ms',
        timestamp: ts,
      }),
    },
    apps: enrichedApps,
    dailyTotals,
    weeklyTrend: computeWeeklyTrendSummary(dailyTotals),
    sessions: Array.isArray(data.sessions) ? data.sessions : [],
  };
}
