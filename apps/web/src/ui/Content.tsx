import type { CSSProperties, ReactNode } from 'react';

import type { ColourKey, SpeciesKey } from '@bitemap/shared';

import { Creature } from './Creature';
import { Icon } from './Icon';
import { resolvePlaceVisual } from './place-icons';

export type MealState = 'choose' | 'decided' | 'done' | 'invite';

export interface CardProps {
  tight?: boolean;
  flat?: boolean;
  state?: MealState;
  className?: string;
  children?: ReactNode;
}

export function Card({ tight = false, flat = false, state, className, children }: CardProps) {
  return (
    <div
      className={[
        'card',
        tight ? 'tight' : '',
        flat ? 'flat' : '',
        state ? 'st' : '',
        state ? `st-${state}` : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {children}
    </div>
  );
}

export interface RowProps {
  tile?: ReactNode;
  title?: ReactNode;
  subtitle?: ReactNode;
  end?: ReactNode;
  chevron?: boolean;
  onClick?: () => void;
  className?: string;
  children?: ReactNode;
}

export function Row({
  tile,
  title,
  subtitle,
  end,
  chevron,
  onClick,
  className,
  children,
}: RowProps) {
  const body = (
    <>
      {tile}
      <span className="tx">
        {title ? <b>{title}</b> : null}
        {subtitle ? <small>{subtitle}</small> : null}
        {children}
      </span>
      {end ? <span className="end">{end}</span> : null}
      {chevron ? <Icon name="chev" className="ic-s" /> : null}
    </>
  );
  const classes = ['row', className].filter(Boolean).join(' ');
  return onClick ? (
    <button type="button" className={classes} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={classes}>{body}</div>
  );
}

export type TileSize = 'm' | 'l';

export interface TileProps {
  cuisine: string;
  placeName?: string;
  size?: TileSize;
  iconSize?: number;
  ring?: boolean;
  className?: string;
}

/** A place tile: cuisine key → --cat tint, with the matching food icon (V5.tf). */
export function Tile({
  cuisine,
  placeName,
  size,
  iconSize = 32,
  ring = false,
  className,
}: TileProps) {
  const visual = resolvePlaceVisual(cuisine, placeName);
  return (
    <span
      className={['tile', size, ring ? 'ring' : '', className].filter(Boolean).join(' ')}
      style={{ '--cat': visual.tintColor } as CSSProperties}
    >
      <img
        className="fi"
        src={visual.iconUrl}
        alt=""
        draggable={false}
        style={{ width: iconSize, height: iconSize }}
      />
    </span>
  );
}

export type TagVariant =
  'coral' | 'leaf' | 'solid-leaf' | 'solid-coral' | 'butter' | 'sky' | 'ink' | 'line';

export interface TagProps {
  variant?: TagVariant;
  className?: string;
  children?: ReactNode;
}

export function Tag({ variant, className, children }: TagProps) {
  return <span className={['tag', variant, className].filter(Boolean).join(' ')}>{children}</span>;
}

export interface BadgeProps {
  flat?: boolean;
  className?: string;
  children?: ReactNode;
}

export function Badge({ flat = false, className, children }: BadgeProps) {
  return (
    <span className={['bdg', flat ? 'flat' : '', className].filter(Boolean).join(' ')}>
      {children}
    </span>
  );
}

export type PillVariant = 'sky' | 'coral';

export interface PillProps {
  variant?: PillVariant;
  icon?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export function Pill({ variant, icon, className, children }: PillProps) {
  return (
    <span className={['pill', variant, className].filter(Boolean).join(' ')}>
      {icon}
      {children}
    </span>
  );
}

export interface TipProps {
  top?: boolean;
  icon?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export function Tip({ top = false, icon, className, children }: TipProps) {
  return (
    <div className={['tip', top ? 'top' : '', className].filter(Boolean).join(' ')}>
      {icon}
      {children}
    </div>
  );
}

export interface InsetProps {
  className?: string;
  children?: ReactNode;
}

export function Inset({ className, children }: InsetProps) {
  return <div className={['inset', className].filter(Boolean).join(' ')}>{children}</div>;
}

export type ProgressVariant = 'butter' | 'coral' | 'leaf';

export interface ProgressProps {
  value: number;
  variant?: ProgressVariant;
  className?: string;
}

export function Progress({ value, variant, className }: ProgressProps) {
  const pct = Math.max(0, Math.min(1, value)) * 100;
  return (
    <div className={['prog', variant, className].filter(Boolean).join(' ')}>
      <i style={{ width: `${pct}%` }} />
    </div>
  );
}

export interface RingProps {
  value: number;
  size?: number;
  color?: string;
  className?: string;
}

/** SVG progress ring from s-map.js `ring` (circumference is data-c on the moving arc). */
export function Ring({ value, size = 168, color = 'var(--c-coral-hi)', className }: RingProps) {
  const r = size / 2 - 7;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value));
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      style={{ position: 'absolute', inset: 0, transform: 'rotate(-90deg)' }}
    >
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--c-line)"
        strokeWidth={7}
      />
      <circle
        className="ring-p"
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={7}
        strokeLinecap="round"
        strokeDasharray={c.toFixed(1)}
        strokeDashoffset={(c * (1 - pct)).toFixed(1)}
        data-c={c.toFixed(1)}
      />
    </svg>
  );
}

export type MedalPlace = 1 | 2 | 3;
export type MedalVariant = 'gold' | 'silver' | 'bronze';

export interface MedalProps {
  place?: MedalPlace;
  variant?: MedalVariant;
  className?: string;
  children?: ReactNode;
}

const MEDAL_PLACE: Record<MedalVariant, MedalPlace> = {
  gold: 1,
  silver: 2,
  bronze: 3,
};

export function Medal({ place, variant, className, children }: MedalProps) {
  const rank = place ?? (variant ? MEDAL_PLACE[variant] : 1);
  return (
    <b className={['medal', `m${rank}`, className].filter(Boolean).join(' ')}>{children ?? rank}</b>
  );
}

export interface CoinProps {
  large?: boolean;
  className?: string;
}

export function Coin({ large = false, className }: CoinProps) {
  return <i className={['coin', large ? 'l' : '', className].filter(Boolean).join(' ')} />;
}

export interface FacePerson {
  species: SpeciesKey;
  colour?: ColourKey;
  alt?: string;
  bg?: string;
}

export interface FacesProps {
  people: FacePerson[];
  className?: string;
}

export function Faces({ people, className }: FacesProps) {
  return (
    <span className={['faces', className].filter(Boolean).join(' ')}>
      {people.map((person, index) => (
        <span
          key={`${person.species}-${index}`}
          className="face"
          style={person.bg ? { background: person.bg } : undefined}
        >
          <Creature species={person.species} colour={person.colour} alt={person.alt} />
        </span>
      ))}
    </span>
  );
}

export interface MePillProps {
  name: string;
  level: number;
  bites: number;
  species?: SpeciesKey;
  onClick?: () => void;
  className?: string;
}

export function MePill({ name, level, bites, species = 'pig', onClick, className }: MePillProps) {
  return (
    <button
      type="button"
      className={['me-pill', className].filter(Boolean).join(' ')}
      data-go="me"
      onClick={onClick}
    >
      <span className="av">
        <Creature species={species} />
      </span>
      <span className="nm">
        <b>{name}</b>
        <small>
          <span className="lv">Lv.{level}</span>·<Coin />
          {bites.toLocaleString('en-US')}
        </small>
      </span>
    </button>
  );
}

export interface WaitDotsProps {
  className?: string;
}

export function WaitDots({ className }: WaitDotsProps) {
  return (
    <span className={['wait-dots', className].filter(Boolean).join(' ')} aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

export interface BangProps {
  className?: string;
  children?: ReactNode;
}

/** V5.bang: a trailing full-width ！/？ title gets the optical pull-back; other text stays plain. */
export function Bang({ className, children }: BangProps) {
  if (typeof children === 'string' && /[！？]$/.test(children)) {
    return <span className={['bang', className].filter(Boolean).join(' ')}>{children}</span>;
  }
  return <>{children}</>;
}
