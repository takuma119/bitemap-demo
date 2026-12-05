/**
 * Extract the v5 creature SVGs into one small, committed data module.
 *
 *   pnpm creatures:extract          rewrite packages/shared/src/creature/parts.generated.ts
 *   pnpm creatures:extract --check  fail when the committed file is stale
 *
 * The markup is kept verbatim (attribute order, number formatting, whitespace);
 * only the two kinds of things that vary are tokenised:
 *
 *   - the radial-gradient id (per document, so `<Creature>` must prefix it), and
 *   - the palette literals that differ between `{sp}-orig-idle.svg` and the
 *     five other colour files (replaced by `{{c0}}`, `{{c1}}`, ...).
 *
 * Anchors and bounding boxes are measured in Chromium because they come from
 * `getBBox()` on the real paths, including the layer transforms.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { format } from 'prettier';

import {
  ACC_KEYS,
  COLOUR_KEYS,
  HAT_KEYS,
  SPECIES_KEYS,
  type AccKey,
  type ColourKey,
  type HatKey,
  type SpeciesKey,
} from '../../../packages/shared/src/catalogs';

const ASSET_DIR = fileURLToPath(
  new URL('../../../design/v5-prototype/assets/creatures/', import.meta.url),
);
const OUTPUT = fileURLToPath(
  new URL('../../../packages/shared/src/creature/parts.generated.ts', import.meta.url),
);

const ANCHOR_NAMES = ['headTop', 'chest', 'handR', 'handL', 'ground'] as const;
type AnchorName = (typeof ANCHOR_NAMES)[number];

/** Accessories attach to the nearest pig anchor unless overridden here. */
const ACC_ANCHOR_OVERRIDES: Partial<Record<AccKey, AnchorName>> = {
  // Intentionally empty: after measuring, the nearest-anchor pick matched the
  // way each accessory sits on the pig (hair clip -> headTop, bag/lantern ->
  // hands, bib -> chest, ankle pieces -> ground). Keep the map so a future
  // species whose proportions confuse the nearest pick can be corrected.
};

interface Pt {
  x: number;
  y: number;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Split {
  style: string;
  defs: string;
  shadow: string;
  body: string;
  extras: string;
  transform: string;
}

const TOKEN_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;
const GID_RE = /cr\d+-b/g;

/** Round to millimetres-of-a-pixel precision and drop -0. */
function r3(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function tokenize(text: string): string[] {
  return [...text.matchAll(TOKEN_RE)].map((match) => match[0]);
}

function stripTokens(text: string): string {
  return text.replace(TOKEN_RE, '\u0000');
}

function normaliseGid(text: string): string {
  return text.replace(GID_RE, 'G');
}

/** `i` after the matching `</g>` of the `<g …>` that starts at `start`. */
function closeOf(text: string, start: number): number {
  const tag = /<g\b[^>]*>|<\/g>/g;
  tag.lastIndex = start;
  let depth = 0;
  for (;;) {
    const match = tag.exec(text);
    if (match === null) throw new Error('unbalanced <g> while reading a creature SVG');
    if (match[0] === '</g>') {
      depth -= 1;
      if (depth === 0) return tag.lastIndex;
    } else {
      depth += 1;
    }
  }
}

function splitSvg(text: string, file: string): Split {
  const style = /<style>([\s\S]*?)<\/style>/.exec(text);
  if (style === null) throw new Error(`${file}: missing <style>`);
  const afterStyle = text.slice(style.index + style[0].length);
  const svgEnd = afterStyle.lastIndexOf('</svg>');
  if (svgEnd < 0) throw new Error(`${file}: missing </svg>`);
  const inner = afterStyle.slice(0, svgEnd);

  const wrapper = /^<g\b[^>]*>/.exec(inner);
  if (wrapper === null) throw new Error(`${file}: missing outer group`);
  const afterWrapper = inner.slice(wrapper[0].length);

  const defsMatch = /^<defs>[\s\S]*?<\/defs>/.exec(afterWrapper);
  if (defsMatch === null) throw new Error(`${file}: defs must follow the outer group`);
  const defs = defsMatch[0];
  const afterDefs = afterWrapper.slice(defs.length);

  const shadowMatch = /^<ellipse\b[^>]*><\/ellipse>/.exec(afterDefs);
  if (shadowMatch === null) throw new Error(`${file}: shadow ellipse must follow defs`);
  const shadow = shadowMatch[0];
  const rest = afterDefs.slice(shadow.length);

  const rigOpen = rest.indexOf('<g class="cr-rig">');
  if (rigOpen < 0) throw new Error(`${file}: missing .cr-rig`);
  const bodyOpen = rest.indexOf('<g class="cr-body">', rigOpen);
  if (bodyOpen < 0) throw new Error(`${file}: missing .cr-body`);
  const bodyEnd = closeOf(rest, bodyOpen);
  const body = rest.slice(bodyOpen, bodyEnd);
  const tail = rest.slice(bodyEnd);
  if (!tail.endsWith('</g></g>')) throw new Error(`${file}: unexpected rig tail`);
  const extras = tail.slice(0, -'</g></g>'.length);

  const transform = /transform="([^"]*)"/.exec(wrapper[0])?.[1];
  if (transform === undefined) throw new Error(`${file}: outer group has no transform`);

  return { style: style[1]!, defs, shadow, body, extras, transform };
}

function read(file: string): string {
  return readFileSync(`${ASSET_DIR}${file}`, 'utf8');
}

/** Palette literals that vary between orig and any other colour, in file order. */
function paletteFor(species: SpeciesKey): {
  slots: string[];
  palettes: Record<ColourKey, string[]>;
} {
  const orig = splitSvg(read(`${species}-orig-idle.svg`), `${species}-orig-idle.svg`);
  const origTokens = [...tokenize(orig.defs), ...tokenize(orig.body)];
  const values = new Map<string, Map<ColourKey, string>>();

  for (const colour of COLOUR_KEYS) {
    if (colour === 'orig') continue;
    const file = `${species}-${colour}-idle.svg`;
    const other = splitSvg(read(file), file);
    if (other.style !== orig.style) throw new Error(`${file}: style block differs`);
    if (other.transform !== orig.transform) throw new Error(`${file}: outer transform differs`);
    if (other.shadow !== orig.shadow) throw new Error(`${file}: shadow differs`);
    if (normaliseGid(stripTokens(other.defs)) !== normaliseGid(stripTokens(orig.defs))) {
      throw new Error(`${file}: gradient structure differs`);
    }
    if (normaliseGid(stripTokens(other.body)) !== normaliseGid(stripTokens(orig.body))) {
      throw new Error(`${file}: body structure differs`);
    }
    const tokens = [...tokenize(other.defs), ...tokenize(other.body)];
    if (tokens.length !== origTokens.length) throw new Error(`${file}: token count differs`);
    for (let i = 0; i < tokens.length; i += 1) {
      const from = origTokens[i]!;
      const to = tokens[i]!;
      if (from === to) continue;
      const map = values.get(from) ?? new Map<ColourKey, string>();
      const seen = map.get(colour);
      if (seen !== undefined && seen !== to) throw new Error(`${file}: inconsistent palette`);
      map.set(colour, to);
      values.set(from, map);
    }
  }

  const slots = origTokens.filter((token, index) => {
    if (!values.has(token)) return false;
    // First occurrence only; the same literal can show up several times.
    return origTokens.indexOf(token) === index;
  });

  const palettes = {} as Record<ColourKey, string[]>;
  for (const colour of COLOUR_KEYS) {
    palettes[colour] = slots.map((slot) => {
      if (colour === 'orig') return slot;
      return values.get(slot)?.get(colour) ?? slot;
    });
  }

  // One-to-one: two different orig literals must never share a colour literal.
  for (const colour of COLOUR_KEYS) {
    if (colour === 'orig') continue;
    const mapped = palettes[colour];
    if (new Set(mapped).size !== mapped.length) {
      throw new Error(`${species}/${colour}: palette is not one-to-one`);
    }
  }

  return { slots, palettes };
}

function slotMarkup(markup: string, slots: string[]): string {
  let out = markup;
  for (let i = 0; i < slots.length; i += 1) {
    out = out.split(slots[i]!).join(`{{c${i}}}`);
  }
  return out.replace(GID_RE, '{{gid}}');
}

function commonChange(a: string, b: string): { from: string; to: string } {
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix += 1;
  }
  // The changed range may start/end inside a tag (e.g. both begin with `<`).
  // Snap to element boundaries so the patch replaces whole elements.
  const aStart = a.lastIndexOf('<', prefix - 1);
  const aEnd = a.indexOf('>', a.length - suffix);
  const bStart = b.lastIndexOf('<', prefix - 1);
  const bEnd = b.indexOf('>', b.length - suffix);
  if (aStart < 0 || aEnd < 0 || bStart < 0 || bEnd < 0) {
    throw new Error('could not isolate the sleep eye elements');
  }
  return { from: a.slice(aStart, aEnd + 1), to: b.slice(bStart, bEnd + 1) };
}

async function measure(page: Page, svg: string): Promise<unknown> {
  await page.setContent(svg);
  return page.evaluate(MEASURE_BODY);
}

const MEASURE_BODY = `(() => {
  const svg = document.querySelector('svg');
  const box = (element) => {
    const r = element.getBBox();
    return { x: r.x, y: r.y, w: r.width, h: r.height };
  };
  const main = svg.querySelector('g.cr-body [fill^="url("]');
  const body = svg.querySelector('g.cr-body');
  return { main: box(main), body: box(body) };
})()`;

const MEASURE_RIG = `(() => {
  const rig = document.querySelector('g.cr-rig');
  const b = rig.getBBox();
  return { x: b.x, y: b.y, w: b.width, h: b.height };
})()`;

const MEASURE_LAYER = `(() => {
  const layer = document.querySelector('g.cr-hat, g.cr-acc');
  const r = layer.getBBox();
  const matrix = layer.transform.baseVal.consolidate()?.matrix;
  const points = [
    [r.x, r.y],
    [r.x + r.width, r.y],
    [r.x, r.y + r.height],
    [r.x + r.width, r.y + r.height],
  ];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    const px = matrix ? matrix.a * x + matrix.c * y + matrix.e : x;
    const py = matrix ? matrix.b * x + matrix.d * y + matrix.f : y;
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
})()`;

async function measureLayer(page: Page, svg: string): Promise<Box> {
  await page.setContent(svg);
  const box = await page.evaluate<Box>(MEASURE_LAYER);
  return { x: r3(box.x), y: r3(box.y), w: r3(box.w), h: r3(box.h) };
}

function q(value: string): string {
  // Template literals are safe: the source art has no backticks or `${`.
  return `\`${value}\``;
}

function boxLiteral(box: Box): string {
  return `{ x: ${box.x}, y: ${box.y}, w: ${box.w}, h: ${box.h} }`;
}

function ptLiteral(pt: Pt): string {
  return `{ x: ${pt.x}, y: ${pt.y} }`;
}

function numberLiteral(value: number): string {
  return `${value}`;
}

function stringArray(values: string[]): string {
  return `[${values.map(q).join(', ')}]`;
}

async function build(): Promise<string> {
  const browser: Browser = await chromium.launch();
  const page = await browser.newPage();
  try {
    const pig = splitSvg(read('pig-orig-idle.svg'), 'pig-orig-idle.svg');
    if (pig.transform !== 'translate(16.00,40.92) scale(3.5)') {
      throw new Error('unexpected outer transform; update the emitter');
    }

    const species = {} as Record<
      SpeciesKey,
      Split & {
        slots: string[];
        palettes: Record<ColourKey, string[]>;
        anchors: Record<AnchorName, Pt>;
        rigBox: Box;
      }
    >;
    for (const sp of SPECIES_KEYS) {
      const split = splitSvg(read(`${sp}-orig-idle.svg`), `${sp}-orig-idle.svg`);
      if (split.transform !== pig.transform) throw new Error(`${sp}: transform differs`);
      const { slots, palettes } = paletteFor(sp);
      const measured = (await measure(page, read(`${sp}-orig-idle.svg`))) as {
        main: Box;
        body: Box;
      };
      if (measured.main === undefined) throw new Error(`${sp}: main body shape not found`);
      const main = measured.main;
      const bodyBox = measured.body;
      const anchors: Record<AnchorName, Pt> = {
        headTop: { x: r3(main.x + main.w / 2), y: r3(main.y) },
        chest: { x: r3(main.x + main.w / 2), y: r3(main.y + main.h * 0.75) },
        handR: { x: r3(main.x + main.w), y: r3(main.y + main.h / 2) },
        handL: { x: r3(main.x), y: r3(main.y + main.h / 2) },
        ground: { x: r3(main.x + main.w / 2), y: r3(bodyBox.y + bodyBox.h) },
      };
      species[sp] = {
        ...split,
        defs: slotMarkup(split.defs, slots),
        body: slotMarkup(split.body, slots),
        slots,
        palettes,
        anchors,
        rigBox: {
          x: r3(bodyBox.x),
          y: r3(bodyBox.y),
          w: r3(bodyBox.w),
          h: r3(bodyBox.h),
        },
      };
    }

    // State patches: derive each species' eat/sleep/walk/anon diff and require
    // the same patch everywhere, so one shared patch reproduces every file.
    let eatExtra: string | undefined;
    let zzExtra: string | undefined;
    let eyeFrom: string | undefined;
    let eyeTo: string | undefined;
    for (const sp of SPECIES_KEYS) {
      const orig = splitSvg(read(`${sp}-orig-idle.svg`), `${sp}-orig-idle.svg`);
      const anon = splitSvg(read(`${sp}-base-anon.svg`), `${sp}-base-anon.svg`);
      if (
        normaliseGid(anon.body) !== normaliseGid(orig.body) ||
        normaliseGid(anon.defs) !== normaliseGid(orig.defs) ||
        anon.extras !== '' ||
        anon.shadow !== orig.shadow
      ) {
        throw new Error(`${sp}: anon differs from idle by more than the gradient id`);
      }
      const walk = splitSvg(read(`${sp}-base-walk.svg`), `${sp}-base-walk.svg`);
      if (normaliseGid(walk.body) !== normaliseGid(orig.body) || walk.extras !== '') {
        throw new Error(`${sp}: walk art differs`);
      }
      const eat = splitSvg(read(`${sp}-base-eat.svg`), `${sp}-base-eat.svg`);
      if (normaliseGid(eat.body) !== normaliseGid(orig.body)) {
        throw new Error(`${sp}: eat body differs`);
      }
      if (eatExtra === undefined) eatExtra = eat.extras;
      else if (eatExtra !== eat.extras) throw new Error(`${sp}: eat layer differs`);
      const sleep = splitSvg(read(`${sp}-base-sleep.svg`), `${sp}-base-sleep.svg`);
      const change = commonChange(normaliseGid(orig.body), normaliseGid(sleep.body));
      if (eyeFrom === undefined) {
        eyeFrom = change.from;
        eyeTo = change.to;
      } else if (eyeFrom !== change.from || eyeTo !== change.to) {
        throw new Error(`${sp}: sleep eye patch differs`);
      }
      if (zzExtra === undefined) zzExtra = sleep.extras;
      else if (zzExtra !== sleep.extras) throw new Error(`${sp}: zz layer differs`);
    }
    if (
      eatExtra === undefined ||
      zzExtra === undefined ||
      eyeFrom === undefined ||
      eyeTo === undefined
    ) {
      throw new Error('state patches were not collected');
    }
    if (!eatExtra.startsWith('<g class="cr-bowl">')) throw new Error('eat layer is not .cr-bowl');
    if (!zzExtra.startsWith('<g class="cr-zz">')) throw new Error('sleep layer is not .cr-zz');
    // eyeFrom/eyeTo are read against the *orig* body; the generated body has
    // palette slots but the eye ink and its coordinates never use one.
    const slotBody = species.pig.body;
    if (!slotBody.includes(slotMarkup(eyeFrom, species.pig.slots))) {
      throw new Error('sleep eye patch is not present in the tokenised body');
    }

    const hats = {} as Record<HatKey, { markup: string; box: Box }>;
    for (const hat of HAT_KEYS) {
      const file = `pig-base-idle-hat-${hat}.svg`;
      const split = splitSvg(read(file), file);
      if (!new RegExp(`^<g class="cr-hat" data-hat="${hat}"[ >]`).test(split.extras)) {
        throw new Error(`${file}: unexpected hat layer`);
      }
      hats[hat] = { markup: split.extras, box: await measureLayer(page, read(file)) };
    }

    const accs = {} as Record<AccKey, { markup: string; box: Box; anchor: AnchorName }>;
    const pigAnchors = species.pig.anchors;
    for (const acc of ACC_KEYS) {
      const file = `pig-base-idle-acc-${acc}.svg`;
      const split = splitSvg(read(file), file);
      if (!split.extras.startsWith(`<g class="cr-acc" data-acc="${acc}"`)) {
        throw new Error(`${file}: unexpected accessory layer`);
      }
      const box = await measureLayer(page, read(file));
      const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
      let anchor = ACC_ANCHOR_OVERRIDES[acc];
      if (anchor === undefined) {
        anchor = [...ANCHOR_NAMES].sort((a, b) => {
          const da = Math.hypot(pigAnchors[a].x - centre.x, pigAnchors[a].y - centre.y);
          const db = Math.hypot(pigAnchors[b].x - centre.x, pigAnchors[b].y - centre.y);
          return da - db;
        })[0]!;
      }
      accs[acc] = { markup: split.extras, box, anchor };
    }

    const fill = (markup: string, palette: readonly string[], gid: string): string =>
      markup
        .replace(/\{\{gid\}\}/g, gid)
        .replace(/\{\{c(\d+)\}\}/g, (_match, index: string) => palette[Number(index)] ?? '');

    const layerOn = (speciesKey: SpeciesKey, markup: string, anchor: AnchorName): string => {
      const target = species[speciesKey].anchors[anchor];
      const base = species.pig.anchors[anchor];
      const dx = r3(target.x - base.x);
      const dy = r3(target.y - base.y);
      return dx === 0 && dy === 0 ? markup : `<g transform="translate(${dx},${dy})">${markup}</g>`;
    };

    // Chrome's getBBox() of the *composed* rig is the authority for the visual
    // frame. Measuring the parts separately misses stroke/transform details,
    // so measure every species x (none + hats) x (none + accs) combination.
    const rigBoxes = {} as Record<SpeciesKey, Record<string, Box>>;
    for (const sp of SPECIES_KEYS) {
      const data = species[sp];
      const palette = data.palettes.orig;
      rigBoxes[sp] = {};
      for (const hat of [null, ...HAT_KEYS] as const) {
        for (const acc of [null, ...ACC_KEYS] as const) {
          const parts = [
            fill(data.defs, palette, 'measure-b'),
            fill(data.shadow, palette, 'measure-b'),
            '<g class="cr-rig">',
            fill(data.body, palette, 'measure-b'),
            hat === null ? '' : layerOn(sp, hats[hat].markup, 'headTop'),
            acc === null ? '' : layerOn(sp, accs[acc].markup, accs[acc].anchor),
            '</g>',
          ];
          const svg =
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">' +
            parts.join('') +
            '</svg>';
          await page.setContent(svg);
          const box = await page.evaluate<Box>(MEASURE_RIG);
          rigBoxes[sp][`${hat ?? 'none'}+${acc ?? 'none'}`] = {
            x: r3(box.x),
            y: r3(box.y),
            w: r3(box.w),
            h: r3(box.h),
          };
        }
      }
    }

    const style = pig.style;
    const lines: string[] = [];
    lines.push('// generated by pnpm creatures:extract; do not edit');
    lines.push("import type { AccKey, ColourKey, HatKey, SpeciesKey } from '../catalogs';");
    lines.push('');
    lines.push('export interface CreaturePoint {');
    lines.push('  readonly x: number;');
    lines.push('  readonly y: number;');
    lines.push('}');
    lines.push('');
    lines.push('export interface CreatureBox {');
    lines.push('  readonly x: number;');
    lines.push('  readonly y: number;');
    lines.push('  readonly w: number;');
    lines.push('  readonly h: number;');
    lines.push('}');
    lines.push('');
    lines.push(
      "export type CreatureAnchorName = 'headTop' | 'chest' | 'handR' | 'handL' | 'ground';",
    );
    lines.push('');
    lines.push('export interface CreatureSpeciesParts {');
    lines.push('  readonly defs: string;');
    lines.push('  readonly shadow: string;');
    lines.push('  readonly body: string;');
    lines.push('  readonly slots: readonly string[];');
    lines.push('  readonly palettes: Readonly<Record<ColourKey, readonly string[]>>;');
    lines.push('  readonly anchors: Readonly<Record<CreatureAnchorName, CreaturePoint>>;');
    lines.push('  readonly rigBox: CreatureBox;');
    lines.push('  readonly hatScale: number;');
    lines.push('}');
    lines.push('');
    lines.push('export interface CreatureLayerParts {');
    lines.push('  readonly markup: string;');
    lines.push('  readonly box: CreatureBox;');
    lines.push('  readonly anchor: CreatureAnchorName;');
    lines.push('}');
    lines.push('');
    lines.push('export interface CreatureStatePatches {');
    lines.push('  readonly eat: string;');
    lines.push('  readonly sleep: {');
    lines.push('    readonly eyeFrom: string;');
    lines.push('    readonly eyeTo: string;');
    lines.push('    readonly zz: string;');
    lines.push('  };');
    lines.push('}');
    lines.push('');
    lines.push('export const CREATURE_SCALE = 3.5;');
    lines.push('export const CREATURE_ROOT_SIZE = 256;');
    lines.push(`export const CREATURE_TRANSFORM = ${q(pig.transform)};`);
    lines.push('');
    lines.push('export const CREATURE_STYLE = ' + q(style) + ';');
    lines.push('');
    lines.push(
      'export const CREATURE_SPECIES: Readonly<Record<SpeciesKey, CreatureSpeciesParts>> = {',
    );
    for (const sp of SPECIES_KEYS) {
      const data = species[sp];
      lines.push(`  ${sp}: {`);
      lines.push(`    defs: ${q(data.defs)},`);
      lines.push(`    shadow: ${q(data.shadow)},`);
      lines.push(`    body: ${q(data.body)},`);
      lines.push(`    slots: ${stringArray(data.slots)},`);
      lines.push('    palettes: {');
      for (const colour of COLOUR_KEYS) {
        lines.push(`      ${colour}: ${stringArray(data.palettes[colour])},`);
      }
      lines.push('    },');
      lines.push('    anchors: {');
      for (const anchor of ANCHOR_NAMES) {
        lines.push(`      ${anchor}: ${ptLiteral(data.anchors[anchor])},`);
      }
      lines.push('    },');
      lines.push(`    rigBox: ${boxLiteral(data.rigBox)},`);
      lines.push(`    hatScale: ${numberLiteral(1)},`);
      lines.push('  },');
    }
    lines.push('};');
    lines.push('');
    lines.push('export const CREATURE_HATS: Readonly<Record<HatKey, CreatureLayerParts>> = {');
    for (const hat of HAT_KEYS) {
      const data = hats[hat];
      lines.push(`  ${hat}: {`);
      lines.push(`    markup: ${q(data.markup)},`);
      lines.push(`    box: ${boxLiteral(data.box)},`);
      lines.push("    anchor: 'headTop',");
      lines.push('  },');
    }
    lines.push('};');
    lines.push('');
    lines.push('export const CREATURE_ACCS: Readonly<Record<AccKey, CreatureLayerParts>> = {');
    for (const acc of ACC_KEYS) {
      const data = accs[acc];
      lines.push(`  ${acc}: {`);
      lines.push(`    markup: ${q(data.markup)},`);
      lines.push(`    box: ${boxLiteral(data.box)},`);
      lines.push(`    anchor: '${data.anchor}',`);
      lines.push('  },');
    }
    lines.push('};');
    lines.push('');
    lines.push(
      'export const CREATURE_RIG_BOXES: Readonly<Record<SpeciesKey, Readonly<Record<string, CreatureBox>>>> = {',
    );
    for (const sp of SPECIES_KEYS) {
      lines.push(`  ${sp}: {`);
      for (const hat of [null, ...HAT_KEYS] as const) {
        for (const acc of [null, ...ACC_KEYS] as const) {
          lines.push(
            `    '${hat ?? 'none'}+${acc ?? 'none'}': ${boxLiteral(
              rigBoxes[sp][`${hat ?? 'none'}+${acc ?? 'none'}`]!,
            )},`,
          );
        }
      }
      lines.push('  },');
    }
    lines.push('};');
    lines.push('');
    lines.push('export const CREATURE_STATE_PATCHES: CreatureStatePatches = {');
    lines.push(`  eat: ${q(eatExtra)},`);
    lines.push('  sleep: {');
    lines.push(`    eyeFrom: ${q(eyeFrom)},`);
    lines.push(`    eyeTo: ${q(eyeTo)},`);
    lines.push(`    zz: ${q(zzExtra)},`);
    lines.push('  },');
    lines.push('};');
    lines.push('');

    return format(lines.join('\n'), {
      parser: 'typescript',
      singleQuote: true,
      printWidth: 100,
      trailingComma: 'all',
      semi: true,
    });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const check = process.argv.includes('--check');
  const generated = await build();
  if (check) {
    let committed: string;
    try {
      committed = readFileSync(OUTPUT, 'utf8');
    } catch {
      console.error('creatures:extract --check: parts.generated.ts is missing');
      process.exitCode = 1;
      return;
    }
    if (committed !== generated) {
      console.error('creatures:extract --check: parts.generated.ts is out of date');
      process.exitCode = 1;
      return;
    }
    console.log('creatures:extract: parts.generated.ts is up to date');
    return;
  }
  writeFileSync(OUTPUT, generated);
  const bytes = Buffer.byteLength(generated);
  console.log(`creatures:extract: wrote parts.generated.ts (${bytes} bytes)`);
}

await main();
