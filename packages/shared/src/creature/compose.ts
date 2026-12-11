/**
 * Parametric creature renderer. Every piece of markup comes from
 * `parts.generated.ts` (itself generated from our own v5 assets); this module
 * only substitutes the per-instance gradient id, applies the colour palette
 * and state patches, and positions the shared hat/accessory layers with the
 * per-species anchor table.
 */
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

import {
  CREATURE_ACCS,
  CREATURE_HATS,
  CREATURE_RIG_BOXES,
  CREATURE_ROOT_SIZE,
  CREATURE_SCALE,
  CREATURE_SPECIES,
  CREATURE_STATE_PATCHES,
  CREATURE_STYLE,
  CREATURE_TRANSFORM,
} from './parts.generated';
import type {
  CreatureAnchorName,
  CreatureBox,
  CreatureLayerParts,
  CreaturePoint,
  CreatureSpeciesParts,
} from './parts.generated';

export type CreatureState = 'idle' | 'walk' | 'eat' | 'sleep' | 'hop';

export type CreatureFrame = 'source' | 'visual';

export type CreatureFacing = 'front' | 'back';

export interface CreatureParams {
  readonly species: SpeciesKey;
  /** Palette key; defaults to `orig`. */
  readonly colour?: ColourKey;
  /** State; defaults to `idle`. `hop` is idle art with the hop animation. */
  readonly state?: CreatureState;
  readonly hat?: HatKey | null;
  readonly acc?: AccKey | null;
  /** `source` keeps the 256 box; `visual` centres on the drawn bounds. */
  readonly frame?: CreatureFrame;
  /** `front` shows the face; `back` renders the creature from behind. Defaults to `front`. */
  readonly facing?: CreatureFacing;
}

export interface CreatureParts {
  /** SVG `viewBox` value. */
  readonly viewBox: string;
  /** Root state class, e.g. `cr-a-walk`. */
  readonly rootClass: string;
  /** Markup for the SVG's children, with prefixed gradient ids. */
  readonly inner: string;
}

export interface CreatureSvgOptions {
  /** Prefix for the radial-gradient id; defaults to `cr`. */
  readonly idPrefix?: string;
  /** Include the original `<style>` block; defaults to true. */
  readonly standalone?: boolean;
}

const STATES: readonly CreatureState[] = ['idle', 'walk', 'eat', 'sleep', 'hop'];
const FRAMES: readonly CreatureFrame[] = ['source', 'visual'];
const FACINGS: readonly CreatureFacing[] = ['front', 'back'];

const ROOT_CLASS: Readonly<Record<CreatureState, string>> = {
  idle: 'cr-a-idle',
  walk: 'cr-a-walk',
  eat: 'cr-a-eat',
  sleep: 'cr-a-sleep',
  hop: 'cr-a-hop',
};

/** Side of the visual frame in inner (64-unit) space, rounded for output. */
export const VISUAL_FRAME_SIDE = round3(CREATURE_ROOT_SIZE / CREATURE_SCALE);

function round3(value: number): number {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function keyOf<T extends string>(allowed: readonly T[], value: string, label: string): T {
  if (!(allowed as readonly string[]).includes(value)) {
    throw new Error(`unknown creature ${label} "${value}"`);
  }
  return value as T;
}

function fillMarkup(markup: string, palette: readonly string[], idPrefix: string): string {
  return markup
    .replace(/\{\{gid\}\}/g, `${idPrefix}-b`)
    .replace(/\{\{c(\d+)\}\}/g, (_match, index: string) => {
      const value = palette[Number(index)];
      if (value === undefined) throw new Error(`creature palette is missing slot ${index}`);
      return value;
    });
}

function anchorOf(species: SpeciesKey, name: CreatureAnchorName): CreaturePoint {
  return CREATURE_SPECIES[species].anchors[name];
}

function offsetFor(species: SpeciesKey, name: CreatureAnchorName): CreaturePoint {
  const target = anchorOf(species, name);
  const pig = anchorOf('pig', name);
  return { x: round3(target.x - pig.x), y: round3(target.y - pig.y) };
}

function num(value: number): string {
  return `${round3(value)}`;
}

/** The layer transform, or the verbatim markup when it sits at its pig spot. */
function placeLayer(
  markup: string,
  layer: CreatureLayerParts,
  species: SpeciesKey,
  scale: number,
): string {
  const offset = offsetFor(species, layer.anchor);
  if (offset.x === 0 && offset.y === 0 && scale === 1) return markup;
  if (scale === 1) {
    return `<g transform="translate(${num(offset.x)},${num(offset.y)})">${markup}</g>`;
  }
  const anchor = anchorOf(species, layer.anchor);
  return (
    `<g transform="translate(${num(offset.x)},${num(offset.y)}) ` +
    `translate(${num(anchor.x)},${num(anchor.y)}) ` +
    `scale(${num(scale)}) ` +
    `translate(${num(-anchor.x)},${num(-anchor.y)})">${markup}</g>`
  );
}

function rigBoxKey(hat: HatKey | null, acc: AccKey | null): string {
  return `${hat ?? 'none'}+${acc ?? 'none'}`;
}

/** Bounds of everything the visual frame centres on (no shadow/bowl/zz). */
function rigBounds(species: SpeciesKey, hat: HatKey | null, acc: AccKey | null): CreatureBox {
  const box = CREATURE_RIG_BOXES[species][rigBoxKey(hat, acc)];
  if (box === undefined) throw new Error(`no measured rig box for ${species} ${hat} ${acc}`);
  if (box.w > VISUAL_FRAME_SIDE + 1e-9 || box.h > VISUAL_FRAME_SIDE + 1e-9) {
    throw new Error(
      `creature ${species}${hat ? `+${hat}` : ''}${acc ? `+${acc}` : ''} ` +
        `does not fit the visual frame (${box.w} x ${box.h} > ${VISUAL_FRAME_SIDE})`,
    );
  }
  return box;
}

function visualViewBox(species: SpeciesKey, hat: HatKey | null, acc: AccKey | null): string {
  const box = rigBounds(species, hat, acc);
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const x = round3(cx - VISUAL_FRAME_SIDE / 2);
  const y = round3(cy - VISUAL_FRAME_SIDE / 2);
  return `${x} ${y} ${VISUAL_FRAME_SIDE} ${VISUAL_FRAME_SIDE}`;
}

/**
 * The front-face markup (eyes, cheeks, mouth) shared verbatim by every
 * species body, at the very end of `.cr-body`. Stripped for the back view.
 */
const FRONT_FACE_MARKUP =
  '<circle cx="25.8" cy="38.5" r="2" fill="#142b32"></circle>' +
  '<circle cx="38.2" cy="38.5" r="2" fill="#142b32"></circle>' +
  '<ellipse cx="21.200000000000003" cy="43.7" rx="3.2" ry="1.7" fill="#f26b4f" opacity=".38"></ellipse>' +
  '<ellipse cx="42.800000000000004" cy="43.7" rx="3.2" ry="1.7" fill="#f26b4f" opacity=".38"></ellipse>' +
  '<path d="M29.6 43.9c.8.9 4 .9 4.8 0" fill="none" stroke="#142b32" stroke-opacity=".55" stroke-width="1.2" stroke-linecap="round"></path>';

/** The pig snout in the raw body template; stripped for the back view. */
const PIG_SNOUT_MARKUP =
  '<ellipse cx="32" cy="43.8" rx="6.4" ry="4.4" fill="{{c1}}" opacity=".5"></ellipse>' +
  '<circle cx="30" cy="43.4" r="1.05" fill="{{c2}}"></circle>' +
  '<circle cx="34" cy="43.4" r="1.05" fill="{{c2}}"></circle>';

/** Curly pig tail for the back view; `{{c2}}` resolves through the palette. */
const PIG_BACK_TAIL_MARKUP =
  '<path class="cr-tail" d="M32 45.2c2.2-1.8 4.4-.6 3.8 1.4-.5 1.7-2.8 1.5-2.6-.1.2-1.1 1.4-1 1.4-.2" fill="none" stroke="{{c2}}" stroke-width="1.7" stroke-linecap="round"></path>';

function bodyMarkup(
  data: CreatureSpeciesParts,
  palette: readonly string[],
  state: CreatureState,
  idPrefix: string,
  species: SpeciesKey,
  facing: CreatureFacing,
): string {
  if (facing === 'back') {
    let rawBody = data.body;
    if (!rawBody.includes(FRONT_FACE_MARKUP)) {
      throw new Error('creature front-face markup does not match the extracted body');
    }
    rawBody = rawBody.replace(FRONT_FACE_MARKUP, '');
    if (species === 'pig') {
      if (!rawBody.includes(PIG_SNOUT_MARKUP)) {
        throw new Error('creature pig snout markup does not match the extracted body');
      }
      rawBody = rawBody.replace(PIG_SNOUT_MARKUP, '');
      const close = rawBody.lastIndexOf('</g>');
      if (close < 0) throw new Error('creature pig body has no closing group');
      rawBody = rawBody.slice(0, close) + PIG_BACK_TAIL_MARKUP + rawBody.slice(close);
    }
    return fillMarkup(rawBody, palette, idPrefix);
  }
  let body = fillMarkup(data.body, palette, idPrefix);
  if (state === 'sleep') {
    if (!body.includes(CREATURE_STATE_PATCHES.sleep.eyeFrom)) {
      throw new Error('creature sleep patch does not match the extracted body');
    }
    body = body.replace(CREATURE_STATE_PATCHES.sleep.eyeFrom, CREATURE_STATE_PATCHES.sleep.eyeTo);
  }
  return body;
}

export function creatureParts(params: CreatureParams, idPrefix: string): CreatureParts {
  if (idPrefix.length === 0) throw new Error('creature idPrefix must not be empty');
  const species = keyOf(SPECIES_KEYS, params.species, 'species');
  const colour = keyOf(COLOUR_KEYS, params.colour ?? 'orig', 'colour');
  const state = keyOf(STATES, params.state ?? 'idle', 'state');
  const frame = keyOf(FRAMES, params.frame ?? 'source', 'frame');
  const facing = keyOf(FACINGS, params.facing ?? 'front', 'facing');
  const hat =
    params.hat === undefined || params.hat === null ? null : keyOf(HAT_KEYS, params.hat, 'hat');
  const acc =
    params.acc === undefined || params.acc === null ? null : keyOf(ACC_KEYS, params.acc, 'acc');

  const data = CREATURE_SPECIES[species];
  const palette = data.palettes[colour];
  if (palette === undefined) throw new Error(`creature ${species} has no ${colour} palette`);

  const body = bodyMarkup(data, palette, state, idPrefix, species, facing);
  const extras: string[] = [];
  if (state === 'eat') extras.push(CREATURE_STATE_PATCHES.eat);
  if (state === 'sleep') extras.push(CREATURE_STATE_PATCHES.sleep.zz);
  if (hat !== null) {
    extras.push(placeLayer(CREATURE_HATS[hat].markup, CREATURE_HATS[hat], species, data.hatScale));
  }
  if (acc !== null) {
    extras.push(placeLayer(CREATURE_ACCS[acc].markup, CREATURE_ACCS[acc], species, 1));
  }

  const rig = `<g class="cr-rig">${body}${extras.join('')}</g>`;
  const contents = `${fillMarkup(data.defs, palette, idPrefix)}${fillMarkup(
    data.shadow,
    palette,
    idPrefix,
  )}${rig}`;
  const inner =
    frame === 'source'
      ? `<g transform="${CREATURE_TRANSFORM}">${contents}</g>`
      : `<g>${contents}</g>`;

  return {
    viewBox:
      frame === 'source'
        ? `0 0 ${CREATURE_ROOT_SIZE} ${CREATURE_ROOT_SIZE}`
        : visualViewBox(species, hat, acc),
    rootClass: ROOT_CLASS[state],
    inner,
  };
}

/** A complete `<svg>` string; `standalone` adds the original `<style>` block. */
export function creatureSvg(params: CreatureParams, options: CreatureSvgOptions = {}): string {
  const idPrefix = options.idPrefix ?? 'cr';
  const standalone = options.standalone ?? true;
  const parts = creatureParts(params, idPrefix);
  const style = standalone ? `<style>${CREATURE_STYLE}</style>` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${CREATURE_ROOT_SIZE}" ` +
    `height="${CREATURE_ROOT_SIZE}" viewBox="${parts.viewBox}" class="${parts.rootClass}">` +
    `${style}${parts.inner}</svg>`
  );
}
