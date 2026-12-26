import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import pkg from './package.json' with { type: 'json' };

const host = process.env.TAURI_DEV_HOST;

/** Excalidraw adds a CDN copy of every font as a second source. The app ships them, so drop it. */
function offlineWhiteboardFonts(): Plugin {
  let done = false;
  return {
    name: 'offline-whiteboard-fonts',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('@excalidraw/excalidraw') || !code.includes('ASSETS_FALLBACK_URL')) return;
      const out = code.replace(/return (\w+)\.push\(new URL\(\w+,\w+\.ASSETS_FALLBACK_URL\)\),\1/, 'return $1');
      done = out !== code;
      return { code: out, map: null };
    },
    buildEnd(error) {
      if (!error && !done) this.error('The font fallback in Excalidraw changed: update offlineWhiteboardFonts');
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), offlineWhiteboardFonts()],
  clearScreen: false,
  define: { __APP_VERSION__: JSON.stringify(pkg.version) },
  // jsquash codecs load their .wasm through import.meta.url; pre-bundling breaks that.
  optimizeDeps: { exclude: ['@jsquash/webp', '@jsquash/avif'] },
  worker: { format: 'es' },
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 4096,
    sourcemap: false,
  },
});
