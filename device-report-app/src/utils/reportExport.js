import { Platform } from 'react-native';
import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { DIAGNO_LOGO_DATA_URI } from '../assets/logoDataUri';
import {
  REPORT_STATUSES,
  countReportStatuses,
  formatDataSize,
  formatFileTimestamp,
  formatTimestamp,
  getErrorMessage,
  normalizeReportStatus,
} from './formatters';
import {
  formatAppClassification,
  formatInstallerName,
  formatIntelligenceStatusLabel,
  formatIntelligenceValue,
  formatScreenDuration,
  sanitizeAppRecordForExport,
} from './intelligenceSchema';

const EXPORT_FOLDER = 'exports';
const FILE_PREFIX = 'Diagno-Report-';

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatRuntimeModeLabel(runtimeMode) {
  if (runtimeMode === 'native') {
    return 'Native Development Build';
  }
  if (runtimeMode === 'expo-go') {
    return 'Expo Go';
  }
  if (runtimeMode === 'standalone') {
    return 'Standalone Build';
  }
  return null;
}

function getHtmlStatusClass(status) {
  switch (status) {
    case REPORT_STATUSES.AVAILABLE:
      return 'badge-available';
    case REPORT_STATUSES.REQUIRES_DEV_BUILD:
      return 'badge-dev';
    case REPORT_STATUSES.PERMISSION_REQUIRED:
      return 'badge-perm';
    case REPORT_STATUSES.RESTRICTED_BY_ANDROID:
      return 'badge-restricted';
    case REPORT_STATUSES.COLLECTION_FAILED:
      return 'badge-failed';
    case REPORT_STATUSES.NOT_TESTED:
      return 'badge-untested';
    default:
      return 'badge-muted';
  }
}

function formatHtmlMetaLine(row) {
  const parts = [];
  if (typeof row?.isLive === 'boolean') {
    parts.push(row.isLive ? 'Live' : 'Static');
  }
  if (row?.source) {
    parts.push(`Collection source: ${row.source}`);
  }
  if (row?.permissionRequirement && row.permissionRequirement !== 'None') {
    parts.push(`Permission: ${row.permissionRequirement}`);
  }
  if (typeof row?.apiLevel === 'number') {
    parts.push(`Android API level: ${row.apiLevel}`);
  }
  if (row?.androidProperty) {
    parts.push(
      typeof row?.minApiLevel === 'number'
        ? `${row.androidProperty} (API ${row.minApiLevel}+)`
        : row.androidProperty
    );
  }
  if (row?.timestamp) {
    const formattedTs = formatTimestamp(row.timestamp);
    if (formattedTs && formattedTs !== 'Not Available') {
      parts.push(`Collected: ${formattedTs}`);
    }
  }
  return parts.length > 0 ? parts.join(' · ') : '';
}

function renderHtmlValueCell(row) {
  const status = normalizeReportStatus(row?.status || REPORT_STATUSES.AVAILABLE);
  const metaLine = formatHtmlMetaLine(row);
  const showAvailableBadge = Boolean(row?.androidProperty);
  const showMetaOnAvailable = Boolean(metaLine && (row?.androidProperty || row?.source));

  if (status === REPORT_STATUSES.AVAILABLE && !showAvailableBadge && !showMetaOnAvailable) {
    return escapeHtml(row.value);
  }

  if (status === REPORT_STATUSES.AVAILABLE && !showAvailableBadge) {
    const metaMarkup = metaLine
      ? `<div class="status-meta">${escapeHtml(metaLine)}</div>`
      : '';
    return `<div class="value-primary">${escapeHtml(row.value)}</div>${metaMarkup}`;
  }

  const badgeLabel = row?.statusCode ? `${status} (${row.statusCode})` : status;
  const badge = `<span class="status-badge ${getHtmlStatusClass(status)}">${escapeHtml(badgeLabel)}</span>`;
  const valueMarkup =
    status === REPORT_STATUSES.AVAILABLE
      ? `<div class="value-primary">${escapeHtml(row.value)}</div>`
      : '';
  const detailMarkup =
    status !== REPORT_STATUSES.AVAILABLE && row?.detail
      ? `<div class="status-detail">${escapeHtml(row.detail)}</div>`
      : '';
  const errorMarkup =
    row?.errorDetails && row.errorDetails !== row?.detail
      ? `<div class="status-detail">Error: ${escapeHtml(row.errorDetails)}</div>`
      : '';
  const metaMarkup = metaLine
    ? `<div class="status-meta">${escapeHtml(metaLine)}</div>`
    : '';
  return `${valueMarkup}${badge}${detailMarkup}${errorMarkup}${metaMarkup}`;
}

function renderMetricSummaryRow(label, metric, customFormatter = null) {
  const valText = formatIntelligenceValue(metric, customFormatter);
  const statusLabel = formatIntelligenceStatusLabel(metric?.status);
  const badgeCls =
    metric?.status === 'available'
      ? 'badge-available'
      : metric?.status === 'partial_data'
        ? 'badge-perm'
        : metric?.status === 'restricted_by_android'
          ? 'badge-restricted'
          : 'badge-muted';
  return `
    <tr>
      <th>${escapeHtml(label)}</th>
      <td>
        ${metric?.value !== null && metric?.value !== undefined ? `<div class="value-primary">${escapeHtml(valText)}</div>` : ''}
        <span class="status-badge ${badgeCls}">${escapeHtml(`${statusLabel} (${metric?.status || 'unavailable'})`)}</span>
        ${metric?.detail ? `<div class="status-detail">${escapeHtml(metric.detail)}</div>` : ''}
        <div class="status-meta">${escapeHtml([
          metric?.source ? `Source: ${metric.source}` : null,
          metric?.collectionMethod ? `Method: ${metric.collectionMethod}` : null,
        ].filter(Boolean).join(' · '))}</div>
      </td>
    </tr>`;
}

function sanitizeIntelligenceForExport(intelligence) {
  if (!intelligence || typeof intelligence !== 'object') {
    return undefined;
  }

  const out = {};

  if (intelligence.appInventory) {
    const inv = intelligence.appInventory;
    out.appInventory = {
      status: inv.status,
      timestamp: inv.timestamp,
      source: inv.source,
      hasQueryAllPackages: Boolean(inv.hasQueryAllPackages),
      coverageStatus: inv.coverageStatus,
      coverageLabel: inv.coverageLabel,
      permissionRequirement: inv.permissionRequirement,
      collectionMethod: inv.collectionMethod,
      ...(inv.detail ? { detail: inv.detail } : {}),
      metrics: inv.metrics || {},
      apps: (Array.isArray(inv.apps) ? inv.apps : [])
        .map(sanitizeAppRecordForExport)
        .filter(Boolean),
    };
  }

  if (intelligence.screenTime) {
    const st = intelligence.screenTime;
    out.screenTime = {
      status: st.status,
      granted: Boolean(st.granted),
      timestamp: st.timestamp,
      range: st.range || null,
      eventRetentionLimited: Boolean(st.eventRetentionLimited),
      ...(st.detail ? { detail: st.detail } : {}),
      metrics: st.metrics || {},
      dailyTotals: Array.isArray(st.dailyTotals) ? st.dailyTotals : [],
      weeklyTrend: st.weeklyTrend || null,
      apps: (Array.isArray(st.apps) ? st.apps : []).map(({ iconUri: _omitted, ...rest }) => rest),
    };
  }

  if (intelligence.batteryAnalytics) {
    const bat = intelligence.batteryAnalytics;
    out.batteryAnalytics = {
      status: bat.status,
      timestamp: bat.timestamp,
      ...(bat.detail ? { detail: bat.detail } : {}),
      metrics: bat.metrics || {},
      historyStats: bat.historyStats || null,
      history: Array.isArray(bat.history) ? bat.history.slice(-30) : [],
      perAppLimitation: bat.perAppLimitation,
      ...(bat.contextualUsage ? { contextualUsage: bat.contextualUsage } : {}),
    };
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function renderIntelligenceHtml(intelligence) {
  const clean = sanitizeIntelligenceForExport(intelligence);
  if (!clean) {
    return '';
  }

  const blocks = [];

  if (clean.appInventory) {
    const inv = clean.appInventory;
    const apps = inv.apps || [];
    const maxPdfApps = 120;
    const appRows = apps.slice(0, maxPdfApps)
      .map(
        (app) => `
          <tr>
            <td><strong>${escapeHtml(app.appName || app.packageName)}</strong><div class="status-meta">${escapeHtml(app.packageName)}</div></td>
            <td>${escapeHtml(formatAppClassification(app))}</td>
            <td>${escapeHtml(app.versionName || 'N/A')}${typeof app.versionCode === 'number' ? ` (${escapeHtml(app.versionCode)})` : ''}</td>
            <td>${app.targetSdkVersion ? `API ${escapeHtml(app.targetSdkVersion)}` : 'N/A'} / ${app.enabled ? 'Enabled' : 'Disabled'}</td>
            <td>${typeof app.apkSizeBytes === 'number' ? escapeHtml(formatDataSize(app.apkSizeBytes)) : 'Unavailable'}</td>
            <td>${escapeHtml(formatInstallerName(app.installingPackage))}<div class="status-meta">Perms: ${escapeHtml(app.requestedPermissionsCount ?? 0)} req${typeof app.grantedPermissionsCount === 'number' ? ` / ${escapeHtml(app.grantedPermissionsCount)} granted` : ''}</div></td>
          </tr>`
      )
      .join('');

    blocks.push(`
      <section class="section">
        <h2>Installed Application Inventory</h2>
        <table>
          <tbody>
            <tr><th>Inventory Coverage</th><td><strong>${escapeHtml(formatIntelligenceStatusLabel(inv.coverageStatus))}</strong><div class="status-detail">${escapeHtml(inv.coverageLabel || inv.detail || '')}</div><div class="status-meta">${escapeHtml(inv.permissionRequirement || '')} · ${escapeHtml(inv.collectionMethod || '')}</div></td></tr>
            ${renderMetricSummaryRow('Visible applications', inv.metrics?.visibleCount, (v) => String(v))}
            ${renderMetricSummaryRow('User applications', inv.metrics?.userCount, (v) => String(v))}
            ${renderMetricSummaryRow('System applications', inv.metrics?.systemCount, (v) => String(v))}
            ${renderMetricSummaryRow('Enabled / Disabled', inv.metrics?.enabledCount, (v) => `${v} enabled / ${inv.metrics?.disabledCount?.value ?? 'N/A'} disabled`)}
          </tbody>
        </table>
        ${
          apps.length > 0
            ? `<table style="margin-top:10px;">
                <thead>
                  <tr><th>Application</th><th>Type</th><th>Version</th><th>SDK / State</th><th>APK Size</th><th>Installer &amp; Permissions</th></tr>
                </thead>
                <tbody>${appRows}</tbody>
              </table>
              ${apps.length > maxPdfApps ? `<p class="status-meta">Showing first ${maxPdfApps} of ${apps.length} visible apps in PDF. Export JSON for the complete package inventory.</p>` : ''}`
            : ''
        }
      </section>`);
  }

  if (clean.screenTime) {
    const st = clean.screenTime;
    const topApps = (st.apps || []).slice(0, 30)
      .map(
        (app) => `
          <tr>
            <td><strong>${escapeHtml(app.appName || app.packageName)}</strong><div class="status-meta">${escapeHtml(app.packageName)}</div></td>
            <td>${escapeHtml(formatScreenDuration(app.durationMs))}</td>
            <td>${escapeHtml(app.sessionCount ?? 0)}</td>
            <td>${escapeHtml(app.lastUsedTime ? formatTimestamp(new Date(app.lastUsedTime).toISOString()) : 'N/A')}</td>
            <td>${escapeHtml(app.durationSource || '')}</td>
          </tr>`
      )
      .join('');

    blocks.push(`
      <section class="section">
        <h2>Screen Time &amp; Application Usage</h2>
        <table>
          <tbody>
            <tr><th>Usage Date Range</th><td>${escapeHtml(st.range?.label || 'N/A')}</td></tr>
            <tr><th>Usage Access Status</th><td>${st.granted ? 'Granted (PACKAGE_USAGE_STATS)' : escapeHtml(formatIntelligenceStatusLabel(st.status))}${st.detail ? `<div class="status-detail">${escapeHtml(st.detail)}</div>` : ''}</td></tr>
            ${renderMetricSummaryRow('Total Screen Time', st.metrics?.totalScreenTimeMs, formatScreenDuration)}
            ${st.granted ? renderMetricSummaryRow('Foreground Sessions (Diagno)', st.metrics?.totalSessions, (v) => String(v)) : ''}
            ${st.granted ? renderMetricSummaryRow('Android UsageStats Aggregate', st.metrics?.androidUsageStatsTotalMs, formatScreenDuration) : ''}
          </tbody>
        </table>
        ${
          st.granted && topApps
            ? `<table style="margin-top:10px;">
                <thead>
                  <tr><th>Application</th><th>Foreground Duration</th><th>Sessions</th><th>Last Used</th><th>Attribution</th></tr>
                </thead>
                <tbody>${topApps}</tbody>
              </table>`
            : ''
        }
      </section>`);
  }

  if (clean.batteryAnalytics) {
    const bat = clean.batteryAnalytics;
    const m = bat.metrics || {};
    const stats = bat.historyStats || {};
    blocks.push(`
      <section class="section">
        <h2>Battery Analytics &amp; Availability</h2>
        <table>
          <tbody>
            ${renderMetricSummaryRow('Battery Level', m.levelPercent)}
            ${renderMetricSummaryRow('Charge State', m.chargeState)}
            ${renderMetricSummaryRow('Power Source', m.chargingSource)}
            ${renderMetricSummaryRow('Temperature', m.temperatureC)}
            ${renderMetricSummaryRow('Voltage', m.voltageMv)}
            ${renderMetricSummaryRow('Chemistry', m.technology)}
            ${renderMetricSummaryRow('Battery Health', m.health)}
            ${renderMetricSummaryRow('Recorded Samples (Diagno)', { value: stats.sampleCount ?? 0, unit: 'samples', status: 'available', source: 'Diagno Local Storage', collectionMethod: 'On-device snapshots' }, (v) => `${v} samples${typeof stats.levelDeltaPercent === 'number' ? ` (Delta ${stats.levelDeltaPercent > 0 ? '+' : ''}${stats.levelDeltaPercent}%)` : ''}`)}
            ${renderMetricSummaryRow('Per-App Battery Consumption', m.perAppBatteryConsumption)}
          </tbody>
        </table>
        ${
          bat.contextualUsage
            ? `<p class="status-meta" style="margin-top:8px;"><strong>Contextual Usage Note:</strong> ${escapeHtml(bat.contextualUsage.disclaimer)}</p>`
            : ''
        }
      </section>`);
  }

  return blocks.join('');
}

/**
 * Generates printable HTML markup from a device report.
 * @param {{ generatedAt: string, runtimeMode?: string, statusCounts?: Record<string, number>, sections: Array<{ title: string, rows: Array<{ label: string, status?: string, detail?: string, value: string }> }>, applicationIntelligence?: Record<string, unknown> }} report
 * @returns {string}
 */
export function createReportHtml(report) {
  const generatedLabel = formatTimestamp(report.generatedAt);
  const runtimeLabel = formatRuntimeModeLabel(report.runtimeMode);
  const statusCounts = report.statusCounts || countReportStatuses(report.sections);
  const intelligenceHtml = renderIntelligenceHtml(report.applicationIntelligence);
  const activeCountChips = Object.entries(statusCounts)
    .filter(([, count]) => count > 0)
    .map(
      ([status, count]) =>
        `<span class="summary-pill ${getHtmlStatusClass(status)}">${escapeHtml(status)}: ${count}</span>`
    )
    .join(' ');

  const sectionsMarkup = report.sections
    .map(
      (section) => `
        <section class="section">
          <h2>${escapeHtml(section.title)}</h2>
          <table>
            <tbody>
              ${section.rows
                .map(
                  (row) => `
                    <tr>
                      <th>${escapeHtml(row.label)}</th>
                      <td>${renderHtmlValueCell(row)}</td>
                    </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </section>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <style>
      @page {
        margin: 18mm 14mm;
      }
      * {
        box-sizing: border-box;
      }
      body {
        color: #0f172a;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
        font-size: 13px;
        line-height: 1.45;
        margin: 0;
        padding: 20px;
      }
      header {
        border-bottom: 2px solid #2563eb;
        margin-bottom: 20px;
        padding-bottom: 12px;
      }
      .header-brand {
        align-items: center;
        display: flex;
        gap: 12px;
        margin-bottom: 6px;
      }
      .header-logo {
        border-radius: 12px;
        flex-shrink: 0;
        height: 54px;
        width: 54px;
      }
      h1 {
        color: #0f172a;
        font-size: 24px;
        margin: 0 0 2px 0;
      }
      .subtitle {
        color: #1d4ed8;
        font-size: 13px;
        font-weight: 600;
        margin: 0;
      }
      .generated {
        color: #475569;
        font-size: 12px;
      }
      .summary-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 10px;
      }
      .summary-pill,
      .status-badge {
        border-radius: 999px;
        display: inline-block;
        font-size: 10px;
        font-weight: 700;
        padding: 2px 8px;
      }
      .badge-available {
        background: #dcfce7;
        color: #166534;
      }
      .badge-dev {
        background: #dbeafe;
        color: #1e40af;
      }
      .badge-perm {
        background: #fef3c7;
        color: #92400e;
      }
      .badge-restricted {
        background: #fee2e2;
        color: #991b1b;
      }
      .badge-failed {
        background: #fecaca;
        color: #7f1d1d;
      }
      .badge-untested {
        background: #e0f2fe;
        color: #075985;
      }
      .badge-muted {
        background: #f1f5f9;
        color: #475569;
      }
      .value-primary {
        color: #0f172a;
        font-weight: 700;
        margin-bottom: 4px;
      }
      .status-detail {
        color: #475569;
        font-size: 11px;
        margin-top: 3px;
      }
      .status-meta {
        color: #64748b;
        font-size: 10.5px;
        margin-top: 3px;
      }
      .section {
        margin-bottom: 18px;
      }
      h2 {
        background: #eff6ff;
        border-left: 4px solid #2563eb;
        border-radius: 4px;
        break-after: avoid;
        color: #1e3a8a;
        font-size: 15px;
        margin: 0 0 8px 0;
        padding: 7px 10px;
        page-break-after: avoid;
      }
      table {
        border-collapse: collapse;
        table-layout: fixed;
        width: 100%;
      }
      tr {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      th,
      td {
        border-bottom: 1px solid #e2e8f0;
        padding: 7px 10px;
        text-align: left;
        vertical-align: top;
      }
      th {
        color: #334155;
        font-weight: 600;
        width: 40%;
      }
      td {
        color: #0f172a;
        overflow-wrap: anywhere;
        word-break: break-word;
      }
    </style>
  </head>
  <body>
    <header>
      <div class="header-brand">
        <img class="header-logo" src="${DIAGNO_LOGO_DATA_URI}" alt="Diagno Logo" />
        <div>
          <h1>Diagno</h1>
          <p class="subtitle">Device Information &amp; Diagnostics Report</p>
        </div>
      </div>
      <div class="generated">Generated: ${escapeHtml(generatedLabel)}${runtimeLabel ? ` · Mode: ${escapeHtml(runtimeLabel)}` : ''} · Categories: ${report.sections.length}</div>
      <div class="summary-row">${activeCountChips}</div>
    </header>
    ${sectionsMarkup}
    ${intelligenceHtml}
  </body>
</html>`;
}

function normalizeFileUri(uri) {
  if (typeof uri !== 'string' || uri.trim() === '') {
    throw new Error('Export failed: generated file URI is empty.');
  }

  const trimmed = uri.trim();
  if (!trimmed.startsWith('file:')) {
    throw new Error(`Unsupported file URI scheme for sharing: ${trimmed}`);
  }

  return trimmed.replace(/^file:\/*/, 'file:///');
}

function getWritableExportDirectory() {
  const baseDir = Paths.cache?.uri ? Paths.cache : Paths.document?.uri ? Paths.document : null;
  if (!baseDir) {
    throw new Error('No accessible application storage directory is available.');
  }

  const exportDir = new Directory(baseDir, EXPORT_FOLDER);
  exportDir.create({ intermediates: true, idempotent: true });
  return exportDir;
}

function cleanupOldExports(exportDir, extension, keepFilename) {
  try {
    for (const entry of exportDir.list()) {
      if (
        entry instanceof File &&
        entry.name !== keepFilename &&
        entry.name.startsWith(FILE_PREFIX) &&
        entry.name.endsWith(extension)
      ) {
        entry.delete();
      }
    }
  } catch (error) {
    console.warn('Unable to prune previous export files.', error);
  }
}

function verifyExportedFile(file, { checkPdfSignature = false } = {}) {
  const info = file.info();
  if (!info.exists) {
    throw new Error('Export verification failed: file was not created.');
  }

  if (typeof info.size !== 'number' || info.size <= 0) {
    throw new Error('Export verification failed: generated file is empty.');
  }

  if (checkPdfSignature) {
    const handle = file.open();
    try {
      const header = handle.readBytesSync(4);
      const signature = String.fromCharCode(...header);
      if (signature !== '%PDF') {
        throw new Error('Generated PDF failed integrity verification (%PDF header missing).');
      }
    } finally {
      handle.close();
    }
  }

  return info.size;
}

function isShareCancellation(error) {
  const name = typeof error?.name === 'string' ? error.name.toLowerCase() : '';
  const code = typeof error?.code === 'string' ? error.code.toLowerCase() : '';
  const message = getErrorMessage(error).toLowerCase();

  return (
    name.includes('abort') ||
    code.includes('cancel') ||
    message.includes('cancel') ||
    message.includes('dismiss')
  );
}

async function openShareSheet(fileUri, mimeType, dialogTitle, uti) {
  const sharingAvailable = await Sharing.isAvailableAsync();
  if (!sharingAvailable) {
    throw new Error('Native share sheet is unavailable on this device.');
  }

  try {
    await Sharing.shareAsync(fileUri, {
      mimeType,
      dialogTitle,
      UTI: uti,
    });
    return { status: 'shared' };
  } catch (error) {
    if (isShareCancellation(error)) {
      return { status: 'cancelled' };
    }
    throw new Error(`Unable to share file: ${getErrorMessage(error)}`);
  }
}

/**
 * Generates a formatted JSON report in accessible app storage, verifies it, and opens the share sheet.
 * @param {{ generatedAt: string, runtimeMode?: string, statusCounts?: Record<string, number>, sections: Array<{ id?: string, group?: string, title: string, rows: Array<{ label: string, status?: string, detail?: string, value: string }> }> }} report
 * @returns {Promise<{ status: 'shared' | 'cancelled', fileUri: string, filename: string, sizeBytes: number }>}
 */
export async function exportReportAsJson(report) {
  if (!report || !Array.isArray(report.sections)) {
    throw new Error('No device report is available to export.');
  }

  if (Platform.OS === 'web') {
    throw new Error('File sharing export is supported on iOS and Android devices.');
  }

  const exportDir = getWritableExportDirectory();
  const filename = `${FILE_PREFIX}${formatFileTimestamp(report.generatedAt)}.json`;
  cleanupOldExports(exportDir, '.json', filename);

  const exportPayload = {
    app: 'Diagno',
    runtimeMode: report.runtimeMode || null,
    generatedAt: report.generatedAt,
    generatedAtLocal: formatTimestamp(report.generatedAt),
    statusCounts: report.statusCounts || countReportStatuses(report.sections),
    sections: report.sections.map(({ id, group, title, rows }) => ({
      ...(id ? { id } : {}),
      ...(group ? { group } : {}),
      title,
      rows: rows.map(
        ({
          label,
          status,
          detail,
          value,
          statusCode,
          timestamp,
          source,
          permissionRequirement,
          errorDetails,
          isLive,
          apiLevel,
          minApiLevel,
          androidProperty,
        }) => ({
          label,
          status: normalizeReportStatus(status || REPORT_STATUSES.AVAILABLE),
          ...(statusCode ? { statusCode } : {}),
          ...(timestamp !== undefined && timestamp !== null ? { timestamp } : {}),
          ...(detail ? { detail } : {}),
          ...(errorDetails ? { errorDetails } : {}),
          value,
          ...(source ? { source } : {}),
          ...(permissionRequirement ? { permissionRequirement } : {}),
          ...(typeof isLive === 'boolean' ? { isLive } : {}),
          ...(typeof apiLevel === 'number' ? { apiLevel } : {}),
          ...(typeof minApiLevel === 'number' ? { minApiLevel } : {}),
          ...(androidProperty ? { androidProperty } : {}),
        })
      ),
    })),
    ...(report.applicationIntelligence
      ? { applicationIntelligence: sanitizeIntelligenceForExport(report.applicationIntelligence) }
      : {}),
  };

  const jsonContent = JSON.stringify(exportPayload, null, 2);
  if (!jsonContent || jsonContent.length === 0) {
    throw new Error('Failed to serialize device report to JSON.');
  }

  const jsonFile = new File(exportDir, filename);
  jsonFile.create({ intermediates: true, overwrite: true });
  await jsonFile.write(jsonContent, { encoding: 'utf8' });

  const sizeBytes = verifyExportedFile(jsonFile);
  const shareResult = await openShareSheet(
    jsonFile.uri,
    'application/json',
    'Share Diagno JSON Report',
    'public.json'
  );

  return {
    status: shareResult.status,
    fileUri: jsonFile.uri,
    filename,
    sizeBytes,
  };
}

/**
 * Generates HTML -> PDF -> verifies/copies into accessible app storage -> opens native share sheet.
 * @param {{ generatedAt: string, runtimeMode?: string, statusCounts?: Record<string, number>, sections: Array<{ title: string, rows: Array<{ label: string, status?: string, detail?: string, value: string }> }> }} report
 * @returns {Promise<{ status: 'shared' | 'cancelled', fileUri: string, filename: string, sizeBytes: number }>}
 */
export async function exportReportAsPdf(report) {
  if (!report || !Array.isArray(report.sections)) {
    throw new Error('No device report is available to export.');
  }

  if (Platform.OS === 'web') {
    throw new Error('PDF file sharing is supported on iOS and Android devices.');
  }

  const html = createReportHtml(report);
  const printResult = await Print.printToFileAsync({
    html,
    base64: true,
  });

  if (!printResult || typeof printResult.uri !== 'string' || printResult.uri.trim() === '') {
    throw new Error('PDF generation did not return a valid file URI.');
  }

  const sourceUri = normalizeFileUri(printResult.uri);
  const exportDir = getWritableExportDirectory();
  const filename = `${FILE_PREFIX}${formatFileTimestamp(report.generatedAt)}.pdf`;
  cleanupOldExports(exportDir, '.pdf', filename);

  const targetFile = new File(exportDir, filename);

  let sourceFile = null;
  let isSourceReadable = false;
  try {
    sourceFile = new File(sourceUri);
    isSourceReadable = sourceFile.exists;
  } catch {
    isSourceReadable = false;
  }

  // In standalone builds, expo-print's file is inside the app's own cacheDir and directly readable.
  // In Expo Go, expo-print writes to the host app's unscoped cacheDir/Print, which Expo Go's
  // FilePermissionService blocks from direct reads; use printResult.base64 as the verified payload.
  if (isSourceReadable && sourceFile) {
    const sourceInfo = sourceFile.info();
    if (!sourceInfo.exists || typeof sourceInfo.size !== 'number' || sourceInfo.size <= 0) {
      throw new Error('Generated PDF file is empty.');
    }

    if (sourceFile.uri !== targetFile.uri) {
      await sourceFile.copy(targetFile, { overwrite: true });
    }
  } else {
    if (typeof printResult.base64 !== 'string' || printResult.base64.trim() === '') {
      throw new Error(
        'Generated PDF is not readable from temporary print storage and no PDF data was returned.'
      );
    }

    targetFile.create({ intermediates: true, overwrite: true });
    await targetFile.write(printResult.base64, { encoding: 'base64' });
  }

  const sizeBytes = verifyExportedFile(targetFile, { checkPdfSignature: true });
  const shareResult = await openShareSheet(
    targetFile.uri,
    'application/pdf',
    'Share Diagno PDF Report',
    'com.adobe.pdf'
  );

  return {
    status: shareResult.status,
    fileUri: targetFile.uri,
    filename,
    sizeBytes,
  };
}
