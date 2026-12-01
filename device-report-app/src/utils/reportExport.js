import { Platform } from 'react-native';
import { Directory, File, FileMode, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { formatFileTimestamp, formatTimestamp, getErrorMessage } from './formatters';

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

/**
 * Generates printable HTML markup from a device report.
 * @param {{ generatedAt: string, runtimeMode?: string, sections: Array<{ title: string, rows: Array<{ label: string, value: string }> }> }} report
 * @returns {string}
 */
export function createReportHtml(report) {
  const generatedLabel = formatTimestamp(report.generatedAt);
  const runtimeLabel = formatRuntimeModeLabel(report.runtimeMode);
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
                      <td>${escapeHtml(row.value)}</td>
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
      h1 {
        color: #0f172a;
        font-size: 24px;
        margin: 0 0 4px 0;
      }
      .subtitle {
        color: #1d4ed8;
        font-size: 13px;
        font-weight: 600;
        margin: 0 0 6px 0;
      }
      .generated {
        color: #475569;
        font-size: 12px;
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
      <h1>Diagno</h1>
      <p class="subtitle">Device Information &amp; Diagnostics Report</p>
      <div class="generated">Generated: ${escapeHtml(generatedLabel)}${runtimeLabel ? ` · Mode: ${escapeHtml(runtimeLabel)}` : ''} · Categories: ${report.sections.length}</div>
    </header>
    ${sectionsMarkup}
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
  if (!exportDir.exists) {
    throw new Error('Unable to initialize export directory.');
  }

  return exportDir;
}

function cleanupOldExports(exportDir, extension, activeFilename) {
  try {
    const entries = exportDir.list();
    for (const entry of entries) {
      if (
        entry instanceof File &&
        entry.name.startsWith(FILE_PREFIX) &&
        entry.name.endsWith(extension) &&
        entry.name !== activeFilename
      ) {
        entry.delete();
      }
    }
  } catch (error) {
    console.warn('Unable to prune old export files.', error);
  }
}

function verifyPdfHeader(file) {
  const handle = file.open(FileMode.ReadOnly);
  try {
    const header = handle.readBytesSync(4);
    if (
      header.length < 4 ||
      header[0] !== 0x25 || // %
      header[1] !== 0x50 || // P
      header[2] !== 0x44 || // D
      header[3] !== 0x46 // F
    ) {
      throw new Error('Generated PDF file failed integrity verification.');
    }
  } finally {
    handle.close();
  }
}

function verifyExportedFile(file, { checkPdfSignature = false } = {}) {
  if (!file.uri || !file.uri.startsWith('file://')) {
    throw new Error('Exported file URI is invalid.');
  }

  if (!file.exists) {
    throw new Error('Exported file could not be verified in app storage.');
  }

  const fileInfo = file.info();
  if (!fileInfo.exists || typeof fileInfo.size !== 'number' || fileInfo.size <= 0) {
    throw new Error('Exported file is empty or unreadable.');
  }

  if (checkPdfSignature) {
    verifyPdfHeader(file);
  }

  return fileInfo.size;
}

function isShareCancellation(error) {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const name = 'name' in error ? String(error.name) : '';
  const message = 'message' in error ? String(error.message) : '';
  return name === 'AbortError' || /cancel(l)?ed/i.test(message);
}

async function openShareSheet(fileUri, mimeType, dialogTitle, uti) {
  const available = await Sharing.isAvailableAsync();
  if (!available) {
    throw new Error('The native share sheet is unavailable on this device.');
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
 * @param {{ generatedAt: string, sections: Array<{ title: string, rows: Array<{ label: string, value: string }> }> }} report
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
    sections: report.sections.map(({ id, group, title, rows }) => ({
      ...(id ? { id } : {}),
      ...(group ? { group } : {}),
      title,
      rows: rows.map(({ label, value }) => ({ label, value })),
    })),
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
 * @param {{ generatedAt: string, sections: Array<{ title: string, rows: Array<{ label: string, value: string }> }> }} report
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
