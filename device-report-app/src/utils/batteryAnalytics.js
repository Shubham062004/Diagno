import { Platform } from 'react-native';
import * as Battery from 'expo-battery';
import { Directory, File, Paths } from 'expo-file-system';
import {
  INTELLIGENCE_STATUSES,
  createIntelligenceMetric,
  normalizeNativeMetric,
} from './intelligenceSchema';
import { collectNativeBatteryAnalytics } from './nativeInspector';

const HISTORY_FOLDER = 'history';
const HISTORY_FILENAME = 'battery-history.json';
const MAX_HISTORY_SAMPLES = 200;
const MIN_SAMPLE_GAP_MS = 15 * 1000;

export const PER_APP_BATTERY_LIMITATION =
  'Per-app battery consumption unavailable through public Android APIs.';

function getHistoryFile() {
  const baseDir = Paths.document?.uri ? Paths.document : Paths.cache?.uri ? Paths.cache : null;
  if (!baseDir) return null;
  const dir = new Directory(baseDir, HISTORY_FOLDER);
  dir.create({ intermediates: true, idempotent: true });
  return new File(dir, HISTORY_FILENAME);
}

export async function loadBatteryHistory() {
  try {
    const file = getHistoryFile();
    if (!file || !file.exists) {
      return [];
    }
    const raw = await file.text();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function clearBatteryHistory() {
  try {
    const file = getHistoryFile();
    if (file && file.exists) {
      file.delete();
    }
    return [];
  } catch {
    return [];
  }
}

export async function recordBatterySample(sample) {
  if (!sample || typeof sample.levelPercent !== 'number' || !Number.isFinite(sample.levelPercent)) {
    return loadBatteryHistory();
  }

  const existing = await loadBatteryHistory();
  const last = existing[existing.length - 1];
  const sameLevel = last && Math.abs(last.levelPercent - sample.levelPercent) < 0.05;
  const sameState = last && last.chargeState === sample.chargeState;
  const recent = last && sample.timestamp - last.timestamp < MIN_SAMPLE_GAP_MS;

  if (recent && sameLevel && sameState) {
    return existing;
  }

  const next = [
    ...existing,
    {
      timestamp: sample.timestamp,
      levelPercent: Math.round(sample.levelPercent * 10) / 10,
      chargeState: sample.chargeState || 'Unknown',
      chargingSource: sample.chargingSource || null,
      temperatureC:
        typeof sample.temperatureC === 'number' ? Math.round(sample.temperatureC * 10) / 10 : null,
      voltageMv: typeof sample.voltageMv === 'number' ? sample.voltageMv : null,
    },
  ].slice(-MAX_HISTORY_SAMPLES);

  try {
    const file = getHistoryFile();
    if (file) {
      file.create({ intermediates: true, overwrite: true });
      await file.write(JSON.stringify(next), { encoding: 'utf8' });
    }
  } catch {
    // Non-fatal if persistence directory unavailable in test environment.
  }

  return next;
}

/**
 * Derives battery level delta, span, and average drain/charge rates over recorded samples.
 */
export function computeBatteryHistoryStats(samples) {
  if (!Array.isArray(samples) || samples.length === 0) {
    return {
      sampleCount: 0,
      levelDeltaPercent: null,
      spanMs: null,
      drainRatePerHour: null,
      chargeRatePerHour: null,
      minTempC: null,
      maxTempC: null,
    };
  }

  const sorted = [...samples].sort((a, b) => a.timestamp - b.timestamp);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const levelDeltaPercent =
    sorted.length >= 2
      ? Math.round((last.levelPercent - first.levelPercent) * 10) / 10
      : null;
  const spanMs = sorted.length >= 2 ? Math.max(0, last.timestamp - first.timestamp) : null;

  let drainDelta = 0;
  let drainMs = 0;
  let chargeDelta = 0;
  let chargeMs = 0;

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    const dt = curr.timestamp - prev.timestamp;
    if (dt <= 0) continue;
    const dl = curr.levelPercent - prev.levelPercent;
    if (dl < 0 && prev.chargeState === 'Discharging') {
      drainDelta += Math.abs(dl);
      drainMs += dt;
    } else if (dl > 0 && prev.chargeState === 'Charging') {
      chargeDelta += dl;
      chargeMs += dt;
    }
  }

  const temps = sorted.map((s) => s.temperatureC).filter((t) => typeof t === 'number');

  return {
    sampleCount: sorted.length,
    firstTimestamp: first.timestamp,
    lastTimestamp: last.timestamp,
    levelDeltaPercent,
    spanMs,
    drainRatePerHour:
      drainMs >= 60 * 1000 ? Math.round((drainDelta / (drainMs / 3600000)) * 10) / 10 : null,
    chargeRatePerHour:
      chargeMs >= 60 * 1000 ? Math.round((chargeDelta / (chargeMs / 3600000)) * 10) / 10 : null,
    minTempC: temps.length > 0 ? Math.min(...temps) : null,
    maxTempC: temps.length > 0 ? Math.max(...temps) : null,
  };
}

function mapExpoBatteryState(state) {
  switch (state) {
    case Battery.BatteryState.CHARGING:
      return 'Charging';
    case Battery.BatteryState.FULL:
      return 'Full';
    case Battery.BatteryState.UNPLUGGED:
      return 'Discharging';
    default:
      return null;
  }
}

/**
 * Collects battery analytics using native BatteryManager where available,
 * with graceful partial fallback to expo-battery in Expo Go and honest per-app restriction disclosure.
 */
export async function collectBatteryAnalyticsReport() {
  const now = Date.now();
  const nativeRes = await collectNativeBatteryAnalytics();

  let metrics;
  let status = INTELLIGENCE_STATUSES.AVAILABLE;
  let detail = null;

  if (nativeRes.available && nativeRes.data?.metrics) {
    const raw = nativeRes.data.metrics;
    const ts = nativeRes.data.timestamp || now;
    metrics = {
      levelPercent: normalizeNativeMetric(raw.levelPercent, { unit: '%', timestamp: ts }),
      chargeState: normalizeNativeMetric(raw.chargeState, { timestamp: ts }),
      chargingSource: normalizeNativeMetric(raw.chargingSource, { timestamp: ts }),
      temperatureC: normalizeNativeMetric(raw.temperatureC, { unit: '°C', timestamp: ts }),
      voltageMv: normalizeNativeMetric(raw.voltageMv, { unit: 'mV', timestamp: ts }),
      technology: normalizeNativeMetric(raw.technology, { timestamp: ts }),
      health: normalizeNativeMetric(raw.health, { timestamp: ts }),
      cycleCount: normalizeNativeMetric(raw.cycleCount, { unit: 'cycles', timestamp: ts }),
      chargeCounterMicroAh: normalizeNativeMetric(raw.chargeCounterMicroAh, { unit: 'uAh', timestamp: ts }),
      currentNowMicroA: normalizeNativeMetric(raw.currentNowMicroA, { unit: 'uA', timestamp: ts }),
      perAppBatteryConsumption: normalizeNativeMetric(raw.perAppBatteryConsumption, {
        status: INTELLIGENCE_STATUSES.RESTRICTED_BY_ANDROID,
        timestamp: ts,
        detail: PER_APP_BATTERY_LIMITATION,
      }),
    };
  } else {
    status = Platform.OS === 'android' ? INTELLIGENCE_STATUSES.PARTIAL_DATA : INTELLIGENCE_STATUSES.PARTIAL_DATA;
    detail =
      nativeRes.error ||
      (Platform.OS === 'android'
        ? 'Running in Expo Go: battery percentage and charging state are read via expo-battery; hardware voltage, temperature, chemistry, and health require a Custom Development Build.'
        : 'Partial battery telemetry via expo-battery.');

    let levelPct = null;
    let stateLabel = null;
    try {
      const supported = await Battery.isAvailableAsync();
      if (supported) {
        const [rawLevel, rawState] = await Promise.all([
          Battery.getBatteryLevelAsync().catch(() => null),
          Battery.getBatteryStateAsync().catch(() => null),
        ]);
        if (typeof rawLevel === 'number' && Number.isFinite(rawLevel) && rawLevel >= 0 && rawLevel <= 1.05) {
          levelPct = Math.min(100, Math.max(0, Math.round(rawLevel * 1000) / 10));
        }
        stateLabel = mapExpoBatteryState(rawState);
      }
    } catch {
      // Preserve null metrics cleanly without crashing.
    }

    const devReq = 'Requires Custom Development Build (Android BatteryManager)';
    const devMissing = (unit = null) =>
      createIntelligenceMetric({
        value: null,
        unit,
        source: 'Android BatteryManager',
        timestamp: now,
        status: INTELLIGENCE_STATUSES.UNAVAILABLE,
        permissionRequirement: 'Custom Development Build required',
        collectionMethod: 'ACTION_BATTERY_CHANGED sticky broadcast',
        detail: devReq,
      });

    metrics = {
      levelPercent: createIntelligenceMetric({
        value: levelPct,
        unit: '%',
        source: 'expo-battery',
        timestamp: now,
        status: levelPct !== null ? INTELLIGENCE_STATUSES.AVAILABLE : INTELLIGENCE_STATUSES.UNAVAILABLE,
        collectionMethod: 'Battery.getBatteryLevelAsync()',
      }),
      chargeState: createIntelligenceMetric({
        value: stateLabel,
        source: 'expo-battery',
        timestamp: now,
        status: stateLabel !== null ? INTELLIGENCE_STATUSES.AVAILABLE : INTELLIGENCE_STATUSES.UNAVAILABLE,
        collectionMethod: 'Battery.getBatteryStateAsync()',
      }),
      chargingSource: devMissing(),
      temperatureC: devMissing('°C'),
      voltageMv: devMissing('mV'),
      technology: devMissing(),
      health: devMissing(),
      cycleCount: devMissing('cycles'),
      chargeCounterMicroAh: devMissing('uAh'),
      currentNowMicroA: devMissing('uA'),
      perAppBatteryConsumption: createIntelligenceMetric({
        value: null,
        unit: null,
        source: 'Android BatteryManager / BatteryStats Policy',
        timestamp: now,
        status: INTELLIGENCE_STATUSES.RESTRICTED_BY_ANDROID,
        permissionRequirement: 'BATTERY_STATS (Privileged / Not available to third-party apps)',
        collectionMethod: 'Public Android API audit',
        detail: PER_APP_BATTERY_LIMITATION,
      }),
    };
  }

  const history = await recordBatterySample({
    timestamp: now,
    levelPercent: metrics.levelPercent.value,
    chargeState: metrics.chargeState.value,
    chargingSource: metrics.chargingSource.value,
    temperatureC: metrics.temperatureC.value,
    voltageMv: metrics.voltageMv.value,
  });

  const historyStats = computeBatteryHistoryStats(history);

  return {
    status,
    timestamp: now,
    detail,
    metrics,
    history,
    historyStats,
    perAppLimitation: PER_APP_BATTERY_LIMITATION,
  };
}

/**
 * Optionally pairs overall battery delta with foreground usage duration solely as contextual telemetry.
 * Explicitly marks every record with isBatteryEstimate: false so screen time is never misrepresented as battery consumption.
 */
export function buildContextualUsageComparison(screenTimeReport, batteryHistoryStats) {
  if (!screenTimeReport?.granted || !Array.isArray(screenTimeReport.apps) || screenTimeReport.apps.length === 0) {
    return null;
  }

  return {
    disclaimer:
      'Contextual foreground usage duration only — Android does not expose per-app battery mAh consumption to third-party apps.',
    isBatteryEstimate: false,
    overallBatteryDeltaPercent: batteryHistoryStats?.levelDeltaPercent ?? null,
    rangeLabel: screenTimeReport.range?.label || 'Selected period',
    topContextualApps: screenTimeReport.apps.slice(0, 6).map((app) => ({
      packageName: app.packageName,
      appName: app.appName,
      foregroundDurationMs: app.durationMs,
      sessionCount: app.sessionCount,
      isBatteryEstimate: false,
    })),
  };
}
