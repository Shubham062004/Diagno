import { Platform } from 'react-native';
import { GLView } from 'expo-gl';

const GL_PROBE_TIMEOUT_MS = 2500;

/**
 * Probes native OpenGL ES GPU renderer information using a headless EXGL context.
 * Works inside Expo Go on Android/iOS; safely returns null if unsupported or remote debugging is active.
 */
export async function inspectGpuInfo() {
  if (Platform.OS === 'web') {
    return null;
  }

  let gl = null;
  try {
    const createPromise = GLView.createContextAsync();
    const timeoutPromise = new Promise((resolve) =>
      setTimeout(() => resolve(null), GL_PROBE_TIMEOUT_MS)
    );

    gl = await Promise.race([createPromise, timeoutPromise]);
    if (!gl) {
      return null;
    }

    const safeParam = (pname) => {
      try {
        return gl.getParameter(pname);
      } catch {
        return null;
      }
    };

    return {
      vendor: safeParam(gl.VENDOR),
      renderer: safeParam(gl.RENDERER),
      version: safeParam(gl.VERSION),
      shadingLanguageVersion: safeParam(gl.SHADING_LANGUAGE_VERSION),
      maxTextureSize: safeParam(gl.MAX_TEXTURE_SIZE),
    };
  } catch (error) {
    console.warn('Unable to inspect GPU info via expo-gl.', error);
    return null;
  } finally {
    if (gl) {
      try {
        await GLView.destroyContextAsync(gl);
      } catch {
        // Ignore cleanup failure when context already released.
      }
    }
  }
}
