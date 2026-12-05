import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import process from 'node:process';

const webPort = Number(process.env.WEB_PORT ?? 5180);
const apiPort = Number(process.env.PORT ?? 5181);

export default defineConfig({
  plugins: [react()],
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
