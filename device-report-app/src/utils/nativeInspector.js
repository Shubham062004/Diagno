import { Platform } from 'react-native';
import DiagnoInspector from '../../modules/diagno-inspector';

/**
 * Indicates whether the optional local DiagnoInspector Kotlin module is linked in this binary.
 * Returns false in Expo Go and true in custom development/production builds.
 */
export function hasNativeInspector() {
  return (
    Platform.OS === 'android' &&
    DiagnoInspector !== null &&
    typeof DiagnoInspector?.collectAllDiagnosticsAsync === 'function'
  );
}

/**
 * Collects native Android hardware/OS telemetry when running in a Development Build.
 * Safely returns { available: false, data: null } in Expo Go.
 */
export async function collectNativeDiagnostics() {
  if (!hasNativeInspector()) {
    return { available: false, data: null };
  }

  try {
    const data = await DiagnoInspector.collectAllDiagnosticsAsync();
    return {
      available: true,
      data: data && typeof data === 'object' ? data : null,
    };
  } catch (error) {
    console.warn('DiagnoInspector native diagnostics failed.', error);
    return { available: false, data: null };
  }
}
