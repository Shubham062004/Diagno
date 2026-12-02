import { Platform } from 'react-native';
import { GLView } from 'expo-gl';
import { getErrorMessage } from './formatters';

const GL_PROBE_TIMEOUT_MS = 2500;

/**
 * Probes native OpenGL ES GPU renderer information using a headless EXGL context.
 * Works inside Expo Go on Android/iOS; safely returns error metadata if probe fails or times out.
 */
export async function inspectGpuInfo() {
  if (Platform.OS === 'web') {
    return { error: 'OpenGL ES hardware probe unsupported on Web' };
  }

  let gl = null;
  try {
    const createPromise = GLView.createContextAsync();
    const timeoutPromise = new Promise((resolve) =>
      setTimeout(() => resolve({ __timedOut: true }), GL_PROBE_TIMEOUT_MS)
    );

    const result = await Promise.race([createPromise, timeoutPromise]);
    if (!result || result.__timedOut) {
      return { error: 'OpenGL context creation timed out' };
    }
    gl = result;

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
    return { error: getErrorMessage(error) };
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
