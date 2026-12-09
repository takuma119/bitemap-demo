import type { CSSProperties, ReactNode } from 'react';

export interface SkeletonProps {
  /** Number of stacked bars to render (default 1). */
  lines?: number;
  /** Bar height in px (default 16); ignored when children are given. */
  height?: number;
  /** Bar width: px number or CSS length (default '100%'). */
  width?: number | string;
  /** Corner radius in px (default 8). */
  radius?: number;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

/**
 * Layout-matched loading placeholder for a cold query (`data === undefined`).
 * Warm screens render cached data immediately and never swap in a skeleton.
 */
export function Skeleton({
  lines = 1,
  height = 16,
  width = '100%',
  radius = 8,
  className,
  style,
  children,
}: SkeletonProps) {
  if (children !== undefined) {
    return (
      <div
        className={['bm-skel-wrap', className].filter(Boolean).join(' ')}
        role="status"
        aria-busy="true"
        aria-label="載入中"
        style={style}
      >
        {children}
      </div>
    );
  }
  const barStyle: CSSProperties = { height, width, borderRadius: radius };
  return (
    <div
      className={['bm-skel-wrap', className].filter(Boolean).join(' ')}
      role="status"
      aria-busy="true"
      aria-label="載入中"
      style={style}
    >
      {Array.from({ length: Math.max(1, lines) }, (_, i) => (
        <span key={i} className="bm-skel bm-skel-bar" style={barStyle} aria-hidden="true" />
      ))}
    </div>
  );
}

/** Cold-load test shared by screens: no cached data yet and still pending. */
export function isColdPending(query: { data: unknown; isPending: boolean }): boolean {
  return query.data === undefined && query.isPending;
}
