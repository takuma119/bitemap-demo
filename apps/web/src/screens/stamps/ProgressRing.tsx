/**
 * The ring that fills through a visit's dwell. v5's arrival ring uses a
 * 120-unit viewBox on a 110 px box with r=52; the stamp screen uses 168 px
 * with r=75. `fraction` is elapsed / dwell, so the stroke offset shrinks to 0.
 */
import { ringDashOffset } from './stampCopy';

export interface ProgressRingProps {
  fraction: number;
  size: number;
  /** The SVG user-space box; defaults to `size`. */
  viewBox?: number;
  radius: number;
  /** Class on the filled circle (v5 uses `fil` / `ring-p`). */
  filClassName?: string;
  /** Inline width/height styling for the box. */
  className?: string;
}

export function ProgressRing({
  fraction,
  size,
  viewBox,
  radius,
  filClassName = 'fil',
  className,
}: ProgressRingProps) {
  const box = viewBox ?? size;
  const center = box / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = ringDashOffset(fraction, circumference);
  return (
    <svg
      viewBox={`0 0 ${box} ${box}`}
      width={size}
      height={size}
      className={className}
      style={{ transform: 'rotate(-90deg)' }}
      aria-hidden="true"
    >
      <circle
        className="trk"
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        stroke="var(--c-inset)"
        strokeWidth={7}
      />
      <circle
        className={filClassName}
        cx={center}
        cy={center}
        r={radius}
        fill="none"
        stroke="var(--c-coral-hi)"
        strokeWidth={7}
        strokeLinecap="round"
        strokeDasharray={circumference.toFixed(1)}
        strokeDashoffset={offset.toFixed(1)}
      />
    </svg>
  );
}
