import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * One-off fixture recorder for FOSSGIS OSRM foot (`rules.md` §10).
 * Uses two fictional places near 中原大學 (CYCU).
 */
const FROM = { lat: 24.9575, lng: 121.241 };
const TO = { lat: 24.9554, lng: 121.2427 };
const URL_STR =
  `https://routing.openstreetmap.de/routed-foot/route/v1/foot/` +
  `${FROM.lng},${FROM.lat};${TO.lng},${TO.lat}?overview=full&geometries=geojson&steps=true`;

const outPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '../src/routing/__fixtures__/osrm-foot.json',
);

const res = await fetch(URL_STR, {
  method: 'GET',
  headers: { 'User-Agent': 'BiteMap-dev' },
});

if (!res.ok) {
  throw new Error(`OSRM HTTP ${res.status}`);
}

const json = await res.json();
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(json, null, 2)}\n`, 'utf8');
process.stdout.write(`Wrote ${outPath}\n`);
