import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  ACC_KEYS,
  COLOUR_KEYS,
  HAT_KEYS,
  SPECIES_KEYS,
  type AccKey,
  type ColourKey,
  type HatKey,
  type SpeciesKey,
} from '../catalogs';

import { VISUAL_FRAME_SIDE, creatureParts, creatureSvg } from './compose';
import { CREATURE_RIG_BOXES, CREATURE_SPECIES } from './parts.generated';
import type { CreatureBox } from './parts.generated';

const DIR = fileURLToPath(
  new URL('../../../../design/v5-prototype/assets/creatures/', import.meta.url),
);

function read(file: string): string {
  return readFileSync(`${DIR}${file}`, 'utf8');
}

const GID = /cr\d+-b/g;

function normalise(svg: string): string {
  return svg
    .replace(/id="cr[^"]*-b"/g, 'id="G"')
    .replace(/url\(#cr[^)]*-b\)/g, 'url(#G)')
    .replace(/>\s+</g, '><')
    .trim();
}

interface FileParams {
  species: SpeciesKey;
  colour: ColourKey;
  state: 'idle' | 'walk' | 'eat' | 'sleep';
  hat: HatKey | null;
  acc: AccKey | null;
}

function paramsFor(file: string): FileParams {
  const colourIdle = /^([a-z]+)-([a-z]+)-idle\.svg$/.exec(file);
  if (colourIdle !== null) {
    return {
      species: colourIdle[1] as SpeciesKey,
      colour: colourIdle[2] as ColourKey,
      state: 'idle',
      hat: null,
      acc: null,
    };
  }
  const base = /^([a-z]+)-base-([a-z]+)\.svg$/.exec(file);
  if (base !== null) {
    return {
      species: base[1] as SpeciesKey,
      colour: 'orig',
      // `anon` is idle art with the user's own colours.
      state: base[2] === 'anon' ? 'idle' : (base[2] as 'walk' | 'eat' | 'sleep'),
      hat: null,
      acc: null,
    };
  }
  const hat = /^pig-base-idle-hat-([a-z]+)\.svg$/.exec(file);
  if (hat !== null) {
    return { species: 'pig', colour: 'orig', state: 'idle', hat: hat[1] as HatKey, acc: null };
  }
  const acc = /^pig-base-idle-acc-([a-z]+)\.svg$/.exec(file);
  if (acc !== null) {
    return { species: 'pig', colour: 'orig', state: 'idle', hat: null, acc: acc[1] as AccKey };
  }
  throw new Error(`unrecognised creature file ${file}`);
}

describe('creature markup reproduces the v5 files', () => {
  const files = readdirSync(DIR)
    .filter((file) => file.endsWith('.svg') && !file.includes('-steam-'))
    .sort();
  const expectedCount = 6 * 6 + 6 * 4 + 6 + 11;

  it('covers all 77 non-steam files', () => {
    expect(files).toHaveLength(expectedCount);
  });

  for (const file of files) {
    it(file, () => {
      const params = paramsFor(file);
      const actual = creatureSvg({
        species: params.species,
        colour: params.colour,
        state: params.state,
        hat: params.hat,
        acc: params.acc,
      });
      expect(normalise(actual)).toBe(normalise(read(file)));
    });
  }
});

// --- colour oracle ---------------------------------------------------------

const TOKEN_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g;

/** `i` after the matching `</g>` of the `<g …>` that starts at `start`. */
function closeOf(text: string, start: number): number {
  const tag = /<g\b[^>]*>|<\/g>/g;
  tag.lastIndex = start;
  let depth = 0;
  for (;;) {
    const match = tag.exec(text);
    if (match === null) throw new Error('unbalanced <g> in an oracle file');
    if (match[0] === '</g>') {
      depth -= 1;
      if (depth === 0) return tag.lastIndex;
    } else {
      depth += 1;
    }
  }
}

/** [start, end) ranges of the gradient stops and the body group. */
function paletteRanges(svg: string): Array<[number, number]> {
  const defs = /<defs>[\s\S]*?<\/defs>/.exec(svg);
  if (defs === null) throw new Error('oracle file has no defs');
  const bodyOpen = svg.indexOf('<g class="cr-body">');
  if (bodyOpen < 0) throw new Error('oracle file has no body');
  const bodyEnd = closeOf(svg, bodyOpen);
  return [
    [defs.index, defs.index + defs[0].length],
    [bodyOpen, bodyEnd],
  ];
}

function regionText(svg: string): string {
  return paletteRanges(svg)
    .map(([start, end]) => svg.slice(start, end))
    .join('');
}

function tokensOf(svg: string): string[] {
  return [...regionText(svg).matchAll(TOKEN_RE)].map((match) => match[0]);
}

/**
 * Map orig → colour from a token diff of the two idle files, asserting the
 * files are otherwise identical and the mapping is one-to-one.
 */
function colourMap(orig: string, colour: string): Map<string, string> {
  expect(regionText(orig).replace(TOKEN_RE, '\u0000').replace(GID, 'G')).toBe(
    regionText(colour).replace(TOKEN_RE, '\u0000').replace(GID, 'G'),
  );
  const from = tokensOf(orig);
  const to = tokensOf(colour);
  expect(to).toHaveLength(from.length);
  const map = new Map<string, string>();
  for (let i = 0; i < from.length; i += 1) {
    const a = from[i]!;
    const b = to[i]!;
    if (a === b) continue;
    const seen = map.get(a);
    if (seen !== undefined) expect(seen).toBe(b);
    map.set(a, b);
  }
  const values = [...map.values()];
  expect(new Set(values).size).toBe(values.length);
  return map;
}

/** Apply a palette map only inside the gradient stops and the body group. */
function swapColours(svg: string, map: Map<string, string>): string {
  const ranges = paletteRanges(svg);
  let out = svg;
  for (const [start, end] of [...ranges].reverse()) {
    const region = out.slice(start, end).replace(TOKEN_RE, (token) => map.get(token) ?? token);
    out = out.slice(0, start) + region + out.slice(end);
  }
  return out;
}

describe('colour swaps match the palette-swapped base files', () => {
  for (const species of SPECIES_KEYS) {
    const orig = read(`${species}-orig-idle.svg`);
    for (const colour of COLOUR_KEYS) {
      if (colour === 'orig') continue;
      const map = colourMap(orig, read(`${species}-${colour}-idle.svg`));
      for (const state of ['walk', 'eat', 'sleep'] as const) {
        it(`${species}-${colour}-${state}`, () => {
          const oracle = swapColours(read(`${species}-base-${state}.svg`), map);
          const actual = creatureSvg({ species, colour, state });
          expect(normalise(actual)).toBe(normalise(oracle));
        });
      }
    }
  }
});

// --- visual frame ----------------------------------------------------------

describe('visual frame centres every combination', () => {
  const hats = [null, ...HAT_KEYS] as const;
  const accs = [null, ...ACC_KEYS] as const;

  for (const species of SPECIES_KEYS) {
    for (const hat of hats) {
      for (const acc of accs) {
        it(`${species}${hat ? `+${hat}` : ''}${acc ? `+${acc}` : ''}`, () => {
          const parts = creatureParts({ species, hat, acc, frame: 'visual' }, 'oracle');
          const [vbX, vbY, vbW, vbH] = parts.viewBox.split(' ').map(Number) as [
            number,
            number,
            number,
            number,
          ];
          expect(vbW).toBe(VISUAL_FRAME_SIDE);
          expect(vbH).toBe(VISUAL_FRAME_SIDE);

          const box: CreatureBox =
            CREATURE_RIG_BOXES[species][`${hat ?? 'none'}+${acc ?? 'none'}`]!;

          expect(box.w).toBeLessThanOrEqual(VISUAL_FRAME_SIDE);
          expect(box.h).toBeLessThanOrEqual(VISUAL_FRAME_SIDE);
          expect(Math.abs(box.x + box.w / 2 - (vbX + vbW / 2))).toBeLessThanOrEqual(0.001);
          expect(Math.abs(box.y + box.h / 2 - (vbY + vbH / 2))).toBeLessThanOrEqual(0.001);
          expect(box.x).toBeGreaterThanOrEqual(vbX - 1e-9);
          expect(box.y).toBeGreaterThanOrEqual(vbY - 1e-9);
          expect(box.x + box.w).toBeLessThanOrEqual(vbX + vbW + 1e-9);
          expect(box.y + box.h).toBeLessThanOrEqual(vbY + vbH + 1e-9);
        });
      }
    }
  }
});

// --- back facing -----------------------------------------------------------

describe('back facing', () => {
  it('defaults to front', () => {
    for (const species of SPECIES_KEYS) {
      expect(creatureParts({ species }, 'facing-default')).toEqual(
        creatureParts({ species, facing: 'front' }, 'facing-default'),
      );
    }
  });

  for (const species of SPECIES_KEYS) {
    it(`${species} back omits eyes, cheeks and mouth but keeps body and feet`, () => {
      const back = creatureParts({ species, facing: 'back' }, 'facing-back');
      expect(back.inner).not.toContain('cx="25.8" cy="38.5"');
      expect(back.inner).not.toContain('cx="38.2" cy="38.5"');
      expect(back.inner).not.toContain('cx="21.200000000000003" cy="43.7"');
      expect(back.inner).not.toContain('M29.6 43.9');
      expect(back.inner).toContain('<g class="cr-body">');
      expect(back.inner).toContain('cy="55.6"');
      expect(back.inner).not.toContain('{{');
      // Sanity: the front view really carries the face being stripped.
      const front = creatureParts({ species }, 'facing-back');
      expect(front.inner).toContain('cx="25.8" cy="38.5"');
    });
  }

  it('pig back removes the snout and adds a tail in the palette colour', () => {
    const back = creatureParts({ species: 'pig', facing: 'back' }, 'facing-pig');
    expect(back.inner).not.toContain('cx="30" cy="43.4"');
    expect(back.inner).not.toContain('cx="34" cy="43.4"');
    const tail = /<path class="cr-tail"[^>]*>/.exec(back.inner)?.[0];
    expect(tail).toBeDefined();
    const tailColour = CREATURE_SPECIES.pig.palettes.orig[2];
    expect(tailColour).toBeDefined();
    expect(tail).toContain(`stroke="${tailColour}"`);
    expect(tail).not.toContain('{{c2}}');
  });

  it('back keeps the walk root class', () => {
    const parts = creatureParts({ species: 'pig', facing: 'back', state: 'walk' }, 'facing-walk');
    expect(parts.rootClass).toBe('cr-a-walk');
  });

  it('back with sleep does not throw and shows no eyes', () => {
    const parts = creatureParts({ species: 'pig', facing: 'back', state: 'sleep' }, 'facing-sleep');
    expect(parts.rootClass).toBe('cr-a-sleep');
    expect(parts.inner).not.toContain('cx="25.8" cy="38.5"');
  });

  it('rejects an unknown facing', () => {
    expect(() =>
      creatureParts({ species: 'pig', facing: 'sideways' as never }, 'facing-invalid'),
    ).toThrow(/unknown creature facing/);
  });
});
