/** True under `?parity=1` in a dev build; read at render time, not module load. */
export function isParity(): boolean {
  return (
    import.meta.env.DEV &&
    typeof document !== 'undefined' &&
    document.documentElement.dataset.parity === '1'
  );
}

/** The five steps' ids, in order, for back navigation before history exists. */
export const ONBOARDING_PATHS = [
  '/onboard-phone',
  '/onboard-code',
  '/onboard-creature',
  '/onboard-taste',
  '/onboard-visible',
] as const;
