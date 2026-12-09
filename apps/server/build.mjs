import { build } from 'esbuild';
import { cpSync, readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'));

// Workspace packages are inlined so the bundle carries their source; all other
// runtime dependencies stay external and are resolved from node_modules.
const external = Object.keys(pkg.dependencies ?? {}).filter(
  (name) => !name.startsWith('@bitemap/'),
);

await build({
  entryPoints: ['src/index.ts'],
  outfile: 'dist/index.js',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external,
  sourcemap: true,
  logLevel: 'info',
});

// The bundle resolves migrations next to itself as well as in the package.
cpSync('drizzle', 'dist/drizzle', { recursive: true });

// Committed seed JSON is read at boot (mock world); the bundle resolves it as
// `dist/seed` (see src/seed/paths.ts).
cpSync('seed', 'dist/seed', { recursive: true });
