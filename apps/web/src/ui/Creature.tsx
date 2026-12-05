import { useId } from 'react';
import type { CSSProperties } from 'react';

import {
  creatureParts,
  type AccKey,
  type ColourKey,
  type CreatureFrame,
  type CreatureState,
  type HatKey,
  type SpeciesKey,
} from '@bitemap/shared';

export interface CreatureProps {
  species: SpeciesKey;
  colour?: ColourKey;
  state?: CreatureState;
  hat?: HatKey | null;
  acc?: AccKey | null;
  frame?: CreatureFrame;
  /** Width and height in CSS pixels. Without it the v5 width rules apply. */
  size?: number;
  alt?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * Inline parametric creature. The markup is static generated data filtered by
 * the catalogs, so `dangerouslySetInnerHTML` is safe here; the only per-instance
 * variable is the gradient id.
 */
export function Creature({
  species,
  colour,
  state,
  hat,
  acc,
  frame,
  size,
  alt,
  className,
  style,
}: CreatureProps) {
  const reactId = useId();
  const idPrefix = `cr${reactId.replace(/[^A-Za-z0-9_-]/g, '')}`;
  const parts = creatureParts({ species, colour, state, hat, acc, frame }, idPrefix);
  const classes = ['cr', parts.rootClass, className].filter(Boolean).join(' ');
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={parts.viewBox}
      className={classes}
      role={alt ? 'img' : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
      style={{ ...(size ? { width: `${size}px`, height: `${size}px` } : {}), ...style }}
      dangerouslySetInnerHTML={{ __html: parts.inner }}
    />
  );
}
