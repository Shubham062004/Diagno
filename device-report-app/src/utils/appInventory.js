import { Platform } from 'react-native';
import {
  INTELLIGENCE_STATUSES,
  createIntelligenceMetric,
  formatAppClassification,
  formatInstallerName,
  normalizeNativeMetric,
  sanitizeAppRecordForExport,
} from './intelligenceSchema';
import { collectNativeAppInventory } from './nativeInspector';

export { formatAppClassification, formatInstallerName, sanitizeAppRecordForExport };

export const APP_FILTERS = Object.freeze([
  { id: 'all', label: 'All Visible' },
  { id: 'user', label: 'User Apps' },
  { id: 'system', label: 'System Apps' },
  { id: 'enabled', label: 'Enabled' },
  { id: 'disabled', label: 'Disabled' },
  { id: 'recent_installed', label: 'Recently Installed' },
  { id: 'recent_updated', label: 'Recently Updated' },
]);

export const APP_SORTS = Object.freeze([
  { id: 'name', label: 'Name (A–Z)' },
  { id: 'install_desc', label: 'Newest Installed' },
  { id: 'update_desc', label: 'Recently Updated' },
  { id: 'target_sdk_desc', label: 'Target SDK' },
  { id: 'apk_size_desc', label: 'APK Size' },
]);

const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const FOURTEEN_DAYS_MS = 14 * 24 * 60 * 60 * 1000;

function unavailableAppInventory(status, detail, source = 'Android PackageManager') {
  const now = Date.now();
  const metricTemplate = (unit) =>
    createIntelligenceMetric({
      value: null,
      unit,
      source,
      timestamp: now,
      status,
      permissionRequirement:
        Platform.OS === 'android'
          ? 'Targeted <queries> (MAIN/LAUNCHER) in Development Build'
          : 'Android only',
      collectionMethod: 'DiagnoInspector.getAppInventoryAsync',
      detail,
    });

  return {
    status,
    timestamp: now,
    hasQueryAllPackages: false,
    coverageStatus: status,
    coverageLabel: detail,
    permissionRequirement:
      Platform.OS === 'android'
        ? 'Requires Custom Development Build (Expo Go does not bundle PackageManager inventory module)'
        : 'Android only',
    collectionMethod: 'DiagnoInspector.getAppInventoryAsync',
    source,
    detail,
    metrics: {
      visibleCount: metricTemplate('apps'),
      userCount: metricTemplate('apps'),
      systemCount: metricTemplate('apps'),
      enabledCount: metricTemplate('apps'),
      disabledCount: metricTemplate('apps'),
    },
    apps: [],
  };
}

/**
 * Collects installed visible Android applications and normalizes every metric under Module 4.
 * Never invents counts or sizes when unavailable in Expo Go or restricted by Android.
 */
export async function collectAppInventory(includeIcons = true) {
  if (Platform.OS !== 'android') {
    return unavailableAppInventory(
      INTELLIGENCE_STATUSES.UNSUPPORTED_API,
      'Installed application inventory via Android PackageManager is only supported on Android.',
      'Platform Check'
    );
  }

  const nativeRes = await collectNativeAppInventory(includeIcons);
  if (!nativeRes.available) {
    return unavailableAppInventory(
      INTELLIGENCE_STATUSES.UNAVAILABLE,
      'Expo Go cannot enumerate device packages because DiagnoInspector native module is not bundled. Open Diagno in a Custom Development Build.'
    );
  }

  if (nativeRes.error || !nativeRes.data || typeof nativeRes.data !== 'object') {
    return unavailableAppInventory(
      INTELLIGENCE_STATUSES.COLLECTION_FAILED,
      nativeRes.error || 'Failed to collect package inventory from Android PackageManager.'
    );
  }

  const data = nativeRes.data;
  const rawMetrics = data.metrics || {};
  const ts = typeof data.timestamp === 'number' ? data.timestamp : Date.now();
  const apps = Array.isArray(data.apps) ? data.apps : [];

  return {
    status: data.coverageStatus || INTELLIGENCE_STATUSES.PARTIAL_DATA,
    timestamp: ts,
    hasQueryAllPackages: Boolean(data.hasQueryAllPackages),
    coverageStatus: data.coverageStatus || INTELLIGENCE_STATUSES.PARTIAL_DATA,
    coverageLabel:
      data.coverageLabel ||
      'Partial — Launcher-visible apps via Android 11+ <queries> visibility rules',
    permissionRequirement:
      data.permissionRequirement || 'Targeted <queries> (ACTION_MAIN + CATEGORY_LAUNCHER)',
    collectionMethod: data.collectionMethod || 'Android PackageManager',
    source: data.source || 'Android PackageManager',
    detail: null,
    metrics: {
      visibleCount: normalizeNativeMetric(rawMetrics.visibleCount, { unit: 'apps', timestamp: ts }),
      userCount: normalizeNativeMetric(rawMetrics.userCount, { unit: 'apps', timestamp: ts }),
      systemCount: normalizeNativeMetric(rawMetrics.systemCount, { unit: 'apps', timestamp: ts }),
      enabledCount: normalizeNativeMetric(rawMetrics.enabledCount, { unit: 'apps', timestamp: ts }),
      disabledCount: normalizeNativeMetric(rawMetrics.disabledCount, { unit: 'apps', timestamp: ts }),
    },
    apps,
  };
}

/**
 * Filters and sorts collected applications purely in memory for fast responsive UI updates.
 */
export function filterAndSortApps(
  apps,
  { filter = 'all', query = '', sortBy = 'name', nowMs = Date.now() } = {}
) {
  if (!Array.isArray(apps)) return [];

  const q = typeof query === 'string' ? query.trim().toLowerCase() : '';
  const filtered = apps.filter((app) => {
    if (!app) return false;
    if (q) {
      const nameMatch = String(app.appName || '').toLowerCase().includes(q);
      const pkgMatch = String(app.packageName || '').toLowerCase().includes(q);
      if (!nameMatch && !pkgMatch) return false;
    }

    switch (filter) {
      case 'user':
        return app.isUserApp === true || app.classification === 'user';
      case 'system':
        return app.isSystemApp === true;
      case 'enabled':
        return app.enabled === true;
      case 'disabled':
        return app.enabled === false;
      case 'recent_installed':
        return (
          typeof app.firstInstallTime === 'number' &&
          nowMs - app.firstInstallTime >= 0 &&
          nowMs - app.firstInstallTime <= THIRTY_DAYS_MS
        );
      case 'recent_updated':
        return (
          typeof app.lastUpdateTime === 'number' &&
          nowMs - app.lastUpdateTime >= 0 &&
          nowMs - app.lastUpdateTime <= FOURTEEN_DAYS_MS
        );
      case 'all':
      default:
        return true;
    }
  });

  const effectiveSort =
    filter === 'recent_installed' && sortBy === 'name'
      ? 'install_desc'
      : filter === 'recent_updated' && sortBy === 'name'
        ? 'update_desc'
        : sortBy;

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (effectiveSort) {
      case 'install_desc':
        return (b.firstInstallTime || 0) - (a.firstInstallTime || 0);
      case 'update_desc':
        return (b.lastUpdateTime || 0) - (a.lastUpdateTime || 0);
      case 'target_sdk_desc':
        return (b.targetSdkVersion || 0) - (a.targetSdkVersion || 0);
      case 'apk_size_desc':
        return (b.apkSizeBytes || -1) - (a.apkSizeBytes || -1);
      case 'name':
      default:
        return String(a.appName || a.packageName || '').localeCompare(
          String(b.appName || b.packageName || '')
        );
    }
  });

  return sorted;
}
