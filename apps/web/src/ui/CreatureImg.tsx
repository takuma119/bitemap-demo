import type { CSSProperties } from 'react';

import manifestJson from '../../../../design/v5-prototype/assets/manifest.json';

/* TEMPORARY until the parametric <Creature> lands in WP0.7: render the v5 SVG file,
   mirroring V5.crSrc's manifest matching (colour base/orig equivalence, idle and
   no-hat/no-acc fallbacks). */
const creatureSvgUrls = import.meta.glob<string>(
  '../../../../design/v5-prototype/assets/creatures/*.svg',
  { query: '?url', import: 'default', eager: true },
);

interface CreatureFile {
  file: string;
  species: string;
  colour?: string | null;
  state?: string | null;
  hat?: string | null;
  acc?: string | null;
  steam?: string | null;
}

interface Manifest {
  creatures?: { files?: CreatureFile[] };
}

const files: CreatureFile[] = (manifestJson as Manifest).creatures?.files ?? [];

const DEFAULT_COLOURS = new Set(['base', 'orig']);
const normColour = (colour?: string | null) => colour || 'base';

function sameColour(a?: string | null, b?: string | null): boolean {
  const na = normColour(a);
  const nb = normColour(b);
  return na === nb || (DEFAULT_COLOURS.has(na) && DEFAULT_COLOURS.has(nb));
}

function urlFor(file: string): string | undefined {
  return creatureSvgUrls[`../../../../design/v5-prototype/assets/${file}`];
}

function creatureSrc(
  species = 'pig',
  options: { colour?: string; state?: string; hat?: string; acc?: string } = {},
): string {
  const colour = options.colour || 'base';
  const state = options.state || 'idle';
  const { hat, acc } = options;
  const match = (f: CreatureFile) =>
    f.species === species &&
    sameColour(f.colour, colour) &&
    (f.state || 'idle') === state &&
    (hat ? f.hat === hat : !f.hat) &&
    (acc ? f.acc === acc : !f.acc) &&
    !f.steam;
  const found =
    files.find(match) ??
    files.find(
      (x) =>
        x.species === species &&
        sameColour(x.colour, colour) &&
        (x.state || 'idle') === 'idle' &&
        !x.hat &&
        !x.acc &&
        !x.steam,
    ) ??
    files.find(
      (x) =>
        x.species === species &&
        sameColour(x.colour, 'base') &&
        (x.state || 'idle') === state &&
        !x.hat &&
        !x.acc &&
        !x.steam,
    ) ??
    files.find((x) => x.species === species && !x.hat && !x.acc && !x.steam) ??
    files[0];
  return (found && urlFor(found.file)) ?? '';
}

export interface CreatureImgProps {
  species?: string;
  colour?: string;
  state?: string;
  hat?: string;
  acc?: string;
  size?: number;
  alt?: string;
  className?: string;
  style?: CSSProperties;
}

export function CreatureImg({
  species = 'pig',
  colour,
  state,
  hat,
  acc,
  size,
  alt = '',
  className,
  style,
}: CreatureImgProps) {
  return (
    <img
      className={['cr', className].filter(Boolean).join(' ')}
      src={creatureSrc(species, { colour, state, hat, acc })}
      alt={alt}
      draggable={false}
      style={{ ...(size ? { width: size } : {}), ...style }}
    />
  );
}
