import { defineConfig, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
// @ts-expect-error -- the dev-review plugin is a plain .mjs module with no type declarations.
import * as devReviewPluginModule from '../../scripts/dev-review-plugin.mjs';

const devReviewPlugin = (
  devReviewPluginModule as unknown as {
    devReviewPlugin: (options: { repoRoot: string; webPort: number }) => PluginOption;
  }
).devReviewPlugin;

const webPort = Number(process.env.WEB_PORT ?? 5180);
const apiPort = Number(process.env.PORT ?? 5181);

// Windows dev hosts get only the lightweight view-only preview shell: the
// interactive reviewer plugin is not registered there at all.
const isWindowsDev = process.platform === 'win32';

// Extra dev hosts for the Vite host check, mirroring the DNS-rebinding guard
// in scripts/dev-review-plugin.mjs: DEV_REVIEW_ALLOWED_HOSTS is comma- or
// whitespace-separated, and any scheme or port is stripped. Vite always
// allows loopback hosts, so only the extras are passed through.
function normalizeHostname(hostname: string): string {
  return hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

function hostnameFromAuthority(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const url = trimmed.includes('://') ? new URL(trimmed) : new URL(`http://${trimmed}`);
    return normalizeHostname(url.hostname);
  } catch {
    return null;
  }
}

const extraAllowedHosts = [
  ...new Set(
    (process.env.DEV_REVIEW_ALLOWED_HOSTS ?? '')
      .split(/[,\s]+/)
      .map(hostnameFromAuthority)
      .filter((hostname): hostname is string => hostname !== null),
  ),
];

export default defineConfig({
  define: {
    __DEV_PHONE_VIEW_ONLY__: JSON.stringify(isWindowsDev),
  },
  plugins: [
    react(),
    // Dev-only UI review loop (SSE + /__dev-review/* REST). apply: 'serve'
    // inside the plugin keeps production builds untouched. Windows dev
    // hosts skip it entirely and get the view-only preview shell instead.
    ...(isWindowsDev
      ? []
      : [
          devReviewPlugin({
            repoRoot: fileURLToPath(new URL('../..', import.meta.url)),
            webPort,
          }),
        ]),
  ],
  // Playwright starts several dev servers from this same checkout (one per e2e
  // project, each on its own web port). Vite counts the proxy config in its
  // optimizer hash, so a shared cache is re-optimized on every run and pages
  // reload mid-test. Give every dev-server instance its own cache, inside this
  // checkout (worktrees share node_modules and so node_modules/.vite).
  cacheDir: fileURLToPath(new URL(`./.vite-cache/${webPort}`, import.meta.url)),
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
    ...(extraAllowedHosts.length > 0 ? { allowedHosts: extraAllowedHosts } : {}),
    proxy: {
      // §21.5 photo bytes. Without this, `/media/<id>.webp` hits the Vite
      // dev server and every `<img>` in the place card 404s in dev/e2e.
      '/media': {
        target: `http://127.0.0.1:${apiPort}`,
        changeOrigin: false,
      },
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
