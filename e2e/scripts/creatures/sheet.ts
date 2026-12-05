/**
 * Render the creature contact sheets for review:
 *
 *   design/creature-sheets/hats.png         6 species x (no hat + 6 hats)
 *   design/creature-sheets/accessories.png  6 species x (none + 11 accessories)
 *   design/creature-sheets/combos.png       6 species x 6 hats x 3 accessories
 *
 * Uses the shared parametric renderer directly (no app server) and freezes the
 * CSS animations at frame 0 so the sheets are deterministic.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';
import type { Page } from '@playwright/test';

import { chromiumFlags } from '../../chromium-flags';
import { freezeSvgAnimations } from '../../lib/v5-harness';
import {
  ACC_KEYS,
  ACCESSORIES,
  HAT_KEYS,
  HATS,
  SPECIES,
  type AccKey,
  type HatKey,
  type SpeciesKey,
} from '../../../packages/shared/src/catalogs';
import { creatureSvg } from '../../../packages/shared/src/creature/compose';

const OUT_DIR = fileURLToPath(new URL('../../../design/creature-sheets/', import.meta.url));
const CELL = 96;

interface CellSpec {
  label: string;
  species: SpeciesKey;
  hat?: HatKey | null;
  acc?: AccKey | null;
}

interface RowSpec {
  label: string;
  cells: CellSpec[];
}

function zh<T extends string>(
  list: ReadonlyArray<{ key: T; zh: string }>,
  key: T | null,
  fallback: string,
): string {
  if (key === null) return fallback;
  return list.find((item) => item.key === key)?.zh ?? key;
}

function image(cell: CellSpec): string {
  const svg = creatureSvg(
    {
      species: cell.species,
      colour: 'orig',
      state: 'idle',
      hat: cell.hat ?? null,
      acc: cell.acc ?? null,
      frame: 'visual',
    },
    { standalone: true },
  );
  return (
    '<img alt="" src="data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(freezeSvgAnimations(svg)) +
    '">'
  );
}

function renderTable(rows: RowSpec[], corner: string, headerCells?: CellSpec[]): string {
  const header = headerCells ?? rows[0]?.cells ?? [];
  const head = [
    `<th class="corner">${corner}</th>`,
    ...header.map((cell) => `<th>${cell.label}</th>`),
  ].join('');
  const body = rows
    .map(
      (row) =>
        '<tr>' +
        `<th class="row">${row.label}</th>` +
        row.cells
          .map(
            (cell) =>
              '<td><div class="cell">' +
              '<span class="guide"></span>' +
              image(cell) +
              '</div></td>',
          )
          .join('') +
        '</tr>',
    )
    .join('');
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function hatsSheet(): string {
  const rows: RowSpec[] = SPECIES.map((species) => ({
    label: species.zh,
    cells: [null, ...HAT_KEYS].map((hat) => ({
      label: zh(HATS, hat, '無'),
      species: species.key,
      hat,
    })),
  }));
  return renderTable(rows, '帽子');
}

function accessoriesSheet(): string {
  const rows: RowSpec[] = SPECIES.map((species) => ({
    label: species.zh,
    cells: [null, ...ACC_KEYS].map((acc) => ({
      label: zh(ACCESSORIES, acc, '無'),
      species: species.key,
      acc,
    })),
  }));
  return renderTable(rows, '配件');
}

function combosSheet(): string {
  const comboAccs = ['chopsticks', 'lantern', 'napkin'] as const;
  const header: CellSpec[] = HAT_KEYS.flatMap((hat) =>
    comboAccs.map((acc) => ({
      label: `${zh(HATS, hat, hat)}·${zh(ACCESSORIES, acc, acc)}`,
      species: 'pig',
      hat,
      acc,
    })),
  );
  const rows: RowSpec[] = SPECIES.map((species) => ({
    label: species.zh,
    cells: header.map((cell) => ({
      label: cell.label,
      species: species.key,
      hat: cell.hat,
      acc: cell.acc,
    })),
  }));
  return renderTable(rows, '帽子·配件', header);
}

const FONT_DIR = fileURLToPath(
  new URL('../../node_modules/@fontsource/noto-sans-tc/', import.meta.url),
);

/**
 * Embed only the Noto Sans TC subsets that cover the sheet's labels. The VM
 * has no system CJK font, so a plain font stack renders tofu boxes.
 */
function fontFaceCss(): string {
  const labels = [
    ...SPECIES.map((species) => species.zh),
    ...HATS.map((hat) => hat.zh),
    ...ACCESSORIES.map((acc) => acc.zh),
    '無',
    '帽子',
    '配件',
    '帽子·配件',
  ].join('');
  const wanted = new Set([...labels].map((character) => character.codePointAt(0) ?? 0));
  const source = readFileSync(`${FONT_DIR}400.css`, 'utf8');
  const blocks: string[] = [];
  for (const block of source.split('\n\n')) {
    const rangeText = /unicode-range:\s*([^;]+);/.exec(block)?.[1];
    if (!rangeText) continue;
    const ranges = rangeText.split(',').map((part): [number, number] => {
      const match = /U\+([0-9a-fA-F]+)(?:-([0-9a-fA-F]+))?/.exec(part);
      if (match === null) return [0, -1];
      const start = Number.parseInt(match[1]!, 16);
      return [start, match[2] === undefined ? start : Number.parseInt(match[2], 16)];
    });
    const hit = [...wanted].some((code) =>
      ranges.some(([start, end]) => code >= start && code <= end),
    );
    if (!hit) continue;
    const file = /url\(\.\/files\/([^)]+\.woff2)\)/.exec(block)?.[1];
    if (file === undefined) continue;
    const base64 = readFileSync(`${FONT_DIR}files/${file}`).toString('base64');
    blocks.push(
      block.replace(/src:[^;]+;/, `src: url(data:font/woff2;base64,${base64}) format('woff2');`),
    );
  }
  return blocks.join('\n');
}

const CSS = `
${fontFaceCss()}
*{animation-play-state:paused!important}
html,body{margin:0;background:#fff;color:#152b32;
  font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei",system-ui,sans-serif}
#sheet{display:inline-block;padding:16px;background:#fff}
table{border-collapse:collapse}
th{font-weight:500;font-size:10px;color:#5d6d71;padding:2px 4px;white-space:nowrap}
th.corner{font-size:11px;color:#142b32}
th.row{text-align:right;font-size:12px;color:#142b32;padding-right:8px}
td{padding:2px}
.cell{position:relative;width:${CELL}px;height:${CELL}px;display:grid;place-items:center}
.guide{position:absolute;width:84px;height:84px;border-radius:50%;
  background:#fafafa;box-shadow:inset 0 0 0 1px #eeeeee}
.cell img{position:relative;display:block;width:${CELL}px;height:${CELL}px}
`;

const HEADER = `<!doctype html><html><head><meta charset="utf-8"><style>${CSS}</style></head><body>`;

async function shoot(page: Page, file: string, table: string): Promise<number> {
  await page.setContent(`${HEADER}<div id="sheet">${table}</div></body></html>`, {
    waitUntil: 'load',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(
      Array.from(document.images).map((image) => image.decode().catch(() => undefined)),
    );
  });
  const png = await page.locator('#sheet').screenshot({ animations: 'disabled' });
  writeFileSync(`${OUT_DIR}${file}`, png);
  return png.length;
}

async function main(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({ args: [...chromiumFlags] });
  const page = await browser.newPage({ viewport: { width: 2200, height: 900 } });
  try {
    const hats = await shoot(page, 'hats.png', hatsSheet());
    const accessories = await shoot(page, 'accessories.png', accessoriesSheet());
    const combos = await shoot(page, 'combos.png', combosSheet());
    console.log(
      `creatures:sheet: hats.png ${hats} B, accessories.png ${accessories} B, combos.png ${combos} B`,
    );
  } finally {
    await browser.close();
  }
}

await main();
