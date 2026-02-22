import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';
import { resolve } from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [preact()],
  resolve: {
    alias: {
      '@kt/core': resolve(__dirname, '../../packages/core/src'),
      '@kt/ui': resolve(__dirname, '../../packages/ui/src'),
    },
  },
  // Prevent Vite from obscuring Rust errors
  clearScreen: false,
  server: {
    // Tauri expects a fixed port; fail if unavailable
    port: 1420,
    strictPort: true,
    // Enable HMR with Tauri
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  build: {
    // Tauri uses Chromium on Windows and WebKit on macOS/Linux
    target: process.env.TAURI_ENV_PLATFORM === 'windows' ? 'chrome105' : 'safari14',
    // Don't minify for debug builds
    minify: !process.env.TAURI_ENV_DEBUG ? 'esbuild' : false,
    // Produce source maps for debug builds
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
});
