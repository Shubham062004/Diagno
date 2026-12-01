export const NOT_AVAILABLE = 'Not Available';

/**
 * Formats an unavailable state with an optional human-readable explanation.
 * @param {string} [reason]
 * @returns {string}
 */
export function notAvailable(reason) {
  return reason ? `${NOT_AVAILABLE} (${reason})` : NOT_AVAILABLE;
}

/**
 * Formats generic values into readable display strings.
 * @param {unknown} value
 * @returns {string}
 */
export function displayValue(value) {
  if (value === null || value === undefined) {
    return NOT_AVAILABLE;
  }

  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }

  if (Array.isArray(value)) {
    const items = value
      .filter((item) => item !== null && item !== undefined && String(item).trim() !== '')
      .map((item) => String(item).trim());
    return items.length > 0 ? items.join(', ') : NOT_AVAILABLE;
  }

  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : NOT_AVAILABLE;
  }

  const text = String(value).trim();
  return text === '' ? NOT_AVAILABLE : text;
}

/**
 * Formats an integer byte count with locale grouping and unit label.
 * @param {unknown} value
 * @returns {string}
 */
export function formatExactBytes(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return NOT_AVAILABLE;
  }
  return `${Math.round(value).toLocaleString()} bytes`;
}

/**
 * Formats byte counts into human-readable B / KB / MB / GB / TB values (SI 1000-based).
 * @param {unknown} bytes
 * @returns {string}
 */
export function formatDataSize(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) {
    return NOT_AVAILABLE;
  }

  if (bytes < 1_000) {
    return `${Math.round(bytes)} B`;
  }
  if (bytes < 1_000_000) {
    return `${(bytes / 1_000).toFixed(2)} KB`;
  }
  if (bytes < 1_000_000_000) {
    return `${(bytes / 1_000_000).toFixed(2)} MB`;
  }
  if (bytes < 1_000_000_000_000) {
    return `${(bytes / 1_000_000_000).toFixed(2)} GB`;
  }
  return `${(bytes / 1_000_000_000_000).toFixed(2)} TB`;
}

/**
 * Formats milliseconds into human-readable uptime duration (Xd Xh Xm Xs).
 * @param {unknown} ms
 * @returns {string}
 */
export function formatDurationMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) {
    return NOT_AVAILABLE;
  }

  const totalSeconds = Math.floor(ms / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  const parts = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || days > 0) parts.push(`${String(hours).padStart(2, '0')}h`);
  if (minutes > 0 || hours > 0 || days > 0) parts.push(`${String(minutes).padStart(2, '0')}m`);
  parts.push(`${String(seconds).padStart(2, '0')}s`);
  return parts.join(' ');
}

/**
 * Formats Wi-Fi frequency in MHz with band label (2.4 GHz / 5 GHz / 6 GHz).
 * @param {unknown} mhz
 * @returns {string}
 */
export function formatFrequencyMhz(mhz) {
  if (typeof mhz !== 'number' || !Number.isFinite(mhz) || mhz <= 0) {
    return NOT_AVAILABLE;
  }
  let band = '';
  if (mhz >= 2400 && mhz < 2500) band = ' (2.4 GHz)';
  else if (mhz >= 5000 && mhz < 5925) band = ' (5 GHz)';
  else if (mhz >= 5925 && mhz <= 7125) band = ' (6 GHz)';
  return `${Math.round(mhz)} MHz${band}`;
}

/**
 * Formats signal strength in dBm.
 * @param {unknown} dbm
 * @returns {string}
 */
export function formatDbm(dbm) {
  if (typeof dbm !== 'number' || !Number.isFinite(dbm)) {
    return NOT_AVAILABLE;
  }
  return `${Math.round(dbm)} dBm`;
}

/**
 * Formats a Date, timestamp, or ISO string into readable local date/time.
 * @param {unknown} value
 * @returns {string}
 */
export function formatTimestamp(value) {
  if (value === null || value === undefined || value === '') {
    return NOT_AVAILABLE;
  }

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return NOT_AVAILABLE;
  }

  try {
    return new Intl.DateTimeFormat(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

/**
 * Formats a compact filesystem-safe timestamp for exported filenames.
 * @param {unknown} value
 * @returns {string}
 */
export function formatFileTimestamp(value) {
  const date = value instanceof Date ? value : new Date(value);
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const pad = (num) => String(num).padStart(2, '0');

  return [
    safeDate.getFullYear(),
    pad(safeDate.getMonth() + 1),
    pad(safeDate.getDate()),
    '-',
    pad(safeDate.getHours()),
    pad(safeDate.getMinutes()),
    pad(safeDate.getSeconds()),
  ].join('');
}

/**
 * Returns the device's UTC offset formatted as UTC±HH:MM.
 * @param {Date} [date]
 * @returns {string}
 */
export function formatUtcOffset(date = new Date()) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return NOT_AVAILABLE;
  }

  const offsetMinutes = -date.getTimezoneOffset();
  if (!Number.isFinite(offsetMinutes)) {
    return NOT_AVAILABLE;
  }

  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absMinutes = Math.abs(offsetMinutes);
  const hours = String(Math.floor(absMinutes / 60)).padStart(2, '0');
  const minutes = String(absMinutes % 60).padStart(2, '0');
  return `UTC${sign}${hours}:${minutes}`;
}

/**
 * Formats battery level (0..1, or -1 if unsupported) into a percentage string.
 * @param {unknown} level
 * @returns {string}
 */
export function formatBatteryLevel(level) {
  if (typeof level !== 'number' || !Number.isFinite(level) || level < 0) {
    return notAvailable('Battery level unsupported');
  }

  if (level > 1.05) {
    return notAvailable('Out-of-range battery reading');
  }

  const percent = Math.min(100, Math.max(0, Math.round(level * 100)));
  return `${percent}%`;
}

/**
 * Formats screen brightness (0..1 expected) while guarding against Android OEM / auto-brightness scaling anomalies.
 * @param {unknown} level
 * @returns {string}
 */
export function formatBrightness(level) {
  if (typeof level !== 'number' || !Number.isFinite(level)) {
    return NOT_AVAILABLE;
  }

  // WindowManager.BRIGHTNESS_OVERRIDE_NONE is -1; treat substantially negative values as unavailable.
  if (level <= -0.02) {
    return notAvailable('Brightness reading unavailable');
  }

  // Android SCREEN_BRIGHTNESS = 0 yields (0 - 1) / 254 ≈ -0.0039 in expo-brightness.
  if (level < 0) {
    return '0%';
  }

  if (level <= 1) {
    return `${Math.round(level * 100)}%`;
  }

  const rawPercent = Math.round(level * 100);
  // Some OEMs expose High Brightness Mode or auto-brightness adjustments slightly above 1.0.
  if (level <= 1.5) {
    return `100% (OEM raw ${rawPercent}%, capped)`;
  }

  return notAvailable(`Unsupported OEM brightness scale (raw ${rawPercent}%)`);
}

/**
 * Formats an Expo PermissionResponse object without collapsing undetermined into denied.
 * @param {unknown} permission
 * @returns {string}
 */
export function formatPermissionResponse(permission) {
  if (!permission || typeof permission !== 'object') {
    return NOT_AVAILABLE;
  }

  if (permission.accessPrivileges === 'limited') {
    return 'Limited Access';
  }

  if (permission.granted === true || permission.status === 'granted') {
    return 'Granted';
  }

  if (permission.status === 'undetermined') {
    return 'Not Requested';
  }

  if (permission.status === 'denied') {
    return permission.canAskAgain === false ? 'Denied (Blocked)' : 'Denied';
  }

  return displayValue(permission.status);
}

/**
 * Formats Expo NetworkStateType / NetInfoStateType values into human-readable labels.
 * @param {unknown} type
 * @returns {string}
 */
export function formatNetworkType(type) {
  const labels = {
    WIFI: 'Wi-Fi',
    wifi: 'Wi-Fi',
    CELLULAR: 'Cellular',
    cellular: 'Cellular',
    BLUETOOTH: 'Bluetooth',
    bluetooth: 'Bluetooth',
    ETHERNET: 'Ethernet',
    ethernet: 'Ethernet',
    WIMAX: 'WiMAX',
    wimax: 'WiMAX',
    VPN: 'VPN',
    vpn: 'VPN',
    NONE: 'None',
    none: 'None',
    UNKNOWN: 'Unknown',
    unknown: 'Unknown',
    OTHER: 'Other',
    other: 'Other',
  };

  if (typeof type === 'string' && labels[type]) {
    return labels[type];
  }

  return displayValue(type);
}

/**
 * Extracts a safe, readable error message from an unknown thrown value.
 * @param {unknown} error
 * @returns {string}
 */
export function getErrorMessage(error) {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error;
  }
  return 'An unexpected error occurred.';
}
