import { NOT_AVAILABLE } from './formatters';

export const INTELLIGENCE_STATUSES = Object.freeze({
  AVAILABLE: 'available',
  PERMISSION_REQUIRED: 'permission_required',
  RESTRICTED_BY_ANDROID: 'restricted_by_android',
  UNSUPPORTED_API: 'unsupported_api',
  UNAVAILABLE: 'unavailable',
  COLLECTION_FAILED: 'collection_failed',
  PARTIAL_DATA: 'partial_data',
});

const VALID_INTELLIGENCE_STATUSES = new Set(Object.values(INTELLIGENCE_STATUSES));

export function normalizeIntelligenceStatus(status) {
  if (typeof status === 'string' && VALID_INTELLIGENCE_STATUSES.has(status)) {
    return status;
  }
  return INTELLIGENCE_STATUSES.COLLECTION_FAILED;
}

/**
 * Builds a unified Module 4 telemetry metric object.
 * Never substitutes null/undefined/NaN with zero.
 */
export function createIntelligenceMetric({
  value = null,
  unit = null,
  source = 'Diagno',
  timestamp = Date.now(),
  status = INTELLIGENCE_STATUSES.UNAVAILABLE,
  permissionRequirement = 'None',
  collectionMethod = 'Unknown',
  detail = null,
}) {
  const safeStatus = normalizeIntelligenceStatus(status);
  const ts = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : Date.now();
  const hasConcreteValue =
    value !== null &&
    value !== undefined &&
    !(typeof value === 'string' && value.trim() === '') &&
    !(typeof value === 'number' && !Number.isFinite(value));

  let resolvedStatus = safeStatus;
  let resolvedValue = hasConcreteValue ? value : null;
  let resolvedDetail = typeof detail === 'string' && detail.trim() ? detail.trim() : null;

  if (
    (safeStatus === INTELLIGENCE_STATUSES.AVAILABLE || safeStatus === INTELLIGENCE_STATUSES.PARTIAL_DATA) &&
    !hasConcreteValue
  ) {
    resolvedStatus = INTELLIGENCE_STATUSES.UNAVAILABLE;
    resolvedValue = null;
    if (!resolvedDetail) {
      resolvedDetail = 'Platform returned no value';
    }
  }

  return {
    value: resolvedValue,
    unit: unit || null,
    source: source || 'Diagno',
    timestamp: ts,
    status: resolvedStatus,
    permissionRequirement: permissionRequirement || 'None',
    collectionMethod: collectionMethod || 'Direct probe',
    ...(resolvedDetail ? { detail: resolvedDetail } : {}),
  };
}

/**
 * Hydrates a native metric object into the strict JS schema without inventing zeros for nulls.
 */
export function normalizeNativeMetric(rawMetric, fallbackMeta = {}) {
  if (!rawMetric || typeof rawMetric !== 'object') {
    return createIntelligenceMetric({
      value: null,
      status: INTELLIGENCE_STATUSES.UNAVAILABLE,
      ...fallbackMeta,
    });
  }

  return createIntelligenceMetric({
    value: 'value' in rawMetric ? rawMetric.value : null,
    unit: rawMetric.unit ?? fallbackMeta.unit ?? null,
    source: rawMetric.source ?? fallbackMeta.source ?? 'Android System API',
    timestamp: rawMetric.timestamp ?? fallbackMeta.timestamp ?? Date.now(),
    status: rawMetric.status ?? fallbackMeta.status ?? INTELLIGENCE_STATUSES.UNAVAILABLE,
    permissionRequirement:
      rawMetric.permissionRequirement ?? fallbackMeta.permissionRequirement ?? 'None',
    collectionMethod: rawMetric.collectionMethod ?? fallbackMeta.collectionMethod ?? 'Native module',
    detail: rawMetric.detail ?? fallbackMeta.detail ?? null,
  });
}

export function formatIntelligenceStatusLabel(status) {
  switch (normalizeIntelligenceStatus(status)) {
    case INTELLIGENCE_STATUSES.AVAILABLE:
      return 'Available';
    case INTELLIGENCE_STATUSES.PERMISSION_REQUIRED:
      return 'Permission Required';
    case INTELLIGENCE_STATUSES.RESTRICTED_BY_ANDROID:
      return 'Restricted by Android';
    case INTELLIGENCE_STATUSES.UNSUPPORTED_API:
      return 'Unsupported API';
    case INTELLIGENCE_STATUSES.UNAVAILABLE:
      return 'Unavailable';
    case INTELLIGENCE_STATUSES.PARTIAL_DATA:
      return 'Partial Data';
    case INTELLIGENCE_STATUSES.COLLECTION_FAILED:
    default:
      return 'Collection Failed';
  }
}

export function formatIntelligenceValue(metric, customFormatter = null) {
  if (!metric || metric.value === null || metric.value === undefined) {
    return metric?.detail || NOT_AVAILABLE;
  }
  if (typeof customFormatter === 'function') {
    return customFormatter(metric.value, metric);
  }
  if (typeof metric.value === 'boolean') {
    return metric.value ? 'Yes' : 'No';
  }
  if (typeof metric.value === 'number') {
    const rounded = Number.isInteger(metric.value)
      ? String(metric.value)
      : metric.value.toFixed(1).replace(/\.0$/, '');
    return metric.unit ? `${rounded} ${metric.unit}` : rounded;
  }
  return String(metric.value);
}

/**
 * Formats millisecond durations (e.g., 1h 24m, 18m 12s, 0m) without hiding valid 0ms when available.
 */
export function formatScreenDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return NOT_AVAILABLE;
  }
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return seconds > 0 && minutes < 10 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  return `${seconds}s`;
}

const KNOWN_INSTALLERS = Object.freeze({
  'com.android.vending': 'Google Play Store',
  'com.heytap.market': 'OnePlus / OPPO App Market',
  'com.oplus.appdetail': 'OnePlus / OPPO Installer',
  'com.oppo.market': 'OPPO App Market',
  'com.sec.android.app.samsungapps': 'Samsung Galaxy Store',
  'com.xiaomi.mipicks': 'Xiaomi GetApps',
  'com.amazon.venezia': 'Amazon Appstore',
  'org.fdroid.fdroid': 'F-Droid',
  'com.google.android.packageinstaller': 'Android Package Installer (Sideload)',
  'com.android.packageinstaller': 'Android Package Installer (Sideload)',
});

export function formatInstallerName(pkg) {
  if (!pkg || typeof pkg !== 'string') {
    return 'Unknown / Pre-installed or Direct';
  }
  const clean = pkg.trim();
  if (!clean) return 'Unknown / Pre-installed or Direct';
  return KNOWN_INSTALLERS[clean] ? `${KNOWN_INSTALLERS[clean]} (${clean})` : clean;
}

export function formatAppClassification(app) {
  if (!app) return 'Unknown';
  if (app.classification === 'updated_system' || app.isUpdatedSystemApp) {
    return 'System App (User Updated)';
  }
  if (app.classification === 'system' || app.isSystemApp) {
    return 'System App';
  }
  return 'User-Installed App';
}

/**
 * Strips binary icon URIs when serializing inventories to JSON/PDF reports.
 */
export function sanitizeAppRecordForExport(app) {
  if (!app || typeof app !== 'object') return null;
  const { iconUri: _omittedIcon, ...rest } = app;
  return rest;
}
