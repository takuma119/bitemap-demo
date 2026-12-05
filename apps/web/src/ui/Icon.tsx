import { HAND_PATH, ICON_PATHS, type IconName } from './icons';

export interface IconProps {
  name: IconName;
  className?: string;
}

/** Exactly V5.ic's markup: a 24 px grid stroke icon at 1.9. */
export function Icon({ name, className }: IconProps) {
  return (
    <svg
      className={['ic', className].filter(Boolean).join(' ')}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: ICON_PATHS[name] }}
    />
  );
}

export interface HandProps {
  className?: string;
}

/** V5.HAND: the teach hand used by the deck. */
export function Hand({ className }: HandProps) {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={{ width: '100%', height: '100%' }}
    >
      <path
        d={HAND_PATH}
        fill="white"
        stroke="rgb(28 42 47)"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
