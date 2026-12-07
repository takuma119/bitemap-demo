import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const webPort = Number(process.env.WEB_PORT ?? 5180);
const apiPort = Number(process.env.PORT ?? 5181);

export default defineConfig({
  plugins: [react()],
  // Worktrees share node_modules (and so node_modules/.vite) with the main
  // tree: concurrent dev servers then keep re-optimizing each other's cache
  // and reloading pages mid-test. Keep the cache inside this checkout.
  cacheDir: fileURLToPath(new URL('./.vite-cache', import.meta.url)),
  resolve: {
    // Resolve the workspace package from this checkout's source. pnpm links
    // node_modules into the main tree, so the bare specifier can point at a
    // different checkout in a worktree.
    alias: {
      '@bitemap/shared': fileURLToPath(
        new URL('../../packages/shared/src/index.ts', import.meta.url),
      ),
    },
  },
  server: {
    host: '127.0.0.1',
    port: webPort,
    strictPort: true,
    proxy: {
      // SSE (`events.stream`) must stream straight through: no buffering.
      '/api': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: false,
        configure: (proxy) => {
          // Propagate an upstream SSE drop to the browser so EventSource
          // reconnects at once instead of waiting for its own timeout.
          proxy.on('proxyRes', (proxyRes, _req, res) => {
            let ended = false;
            proxyRes.on('end', () => {
              ended = true;
            });
            const closeDownstream = () => {
              if (!ended && !proxyRes.complete && !res.writableEnded) res.destroy();
            };
            proxyRes.on('close', closeDownstream);
            proxyRes.on('aborted', closeDownstream);
            proxyRes.on('error', closeDownstream);
          });
          proxy.on('error', (_error, _req, res) => {
            res.destroy();
          });
        },
      },
    },
  },
});
