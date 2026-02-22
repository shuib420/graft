import { defineConfig } from 'wxt';
import preact from '@preact/preset-vite';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import { resolve } from 'path';

export default defineConfig({
  webExt: {
    disabled: true,
  },
  manifest: {
    name: 'Graft',
    description: 'Capture, organize, and share web knowledge — no servers required.',
    permissions: ['sidePanel', 'activeTab', 'storage', 'contextMenus', 'offscreen', 'alarms'],
  },
  vite: () => ({
    plugins: [
      preact(),
      nodePolyfills({
        include: ['events', 'path', 'crypto', 'buffer', 'stream', 'process', 'util'],
      }),
    ],
    resolve: {
      alias: {
        '@kt/core': resolve(__dirname, '../../packages/core/src'),
        '@kt/ui': resolve(__dirname, '../../packages/ui/src'),
        // Node-only modules that WebTorrent's browser field stubs out
        'bittorrent-dht': resolve(__dirname, 'lib/empty-module.ts'),
        'bittorrent-lsd': resolve(__dirname, 'lib/empty-module.ts'),
        'load-ip-set': resolve(__dirname, 'lib/empty-module.ts'),
        'ut_pex': resolve(__dirname, 'lib/empty-module.ts'),
        '@silentbot1/nat-api': resolve(__dirname, 'lib/empty-module.ts'),
      },
    },
  }),
});
