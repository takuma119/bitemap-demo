/** The four price chips on place-new / place-edit (`rules.md` §21.1). */

export type PriceBandKey = 'under100' | '100-200' | '200-400' | 'over400';

export interface PriceBand {
  key: PriceBandKey;
  label: string;
  min: number;
  /** `null` = open-ended (400 以上). */
  max: number | null;
}

export const PRICE_BANDS: readonly PriceBand[] = [
  { key: 'under100', label: '100 內', min: 0, max: 100 },
  { key: '100-200', label: '100–200', min: 100, max: 200 },
  { key: '200-400', label: '200–400', min: 200, max: 400 },
  { key: 'over400', label: '400 以上', min: 400, max: null },
];

/** The chip matching a stored range, or null when it isn't one of the four. */
export function bandOf(min: number | null, max: number | null): PriceBandKey | null {
  const band = PRICE_BANDS.find((entry) => entry.min === min && entry.max === max);
  return band?.key ?? null;
}

/** The range a chip stores; `max` is undefined for the open-ended band. */
export function rangeOf(band: PriceBandKey): { min: number; max: number | undefined } {
  const entry = PRICE_BANDS.find((candidate) => candidate.key === band);
  return entry === undefined
    ? { min: 0, max: undefined }
    : { min: entry.min, max: entry.max ?? undefined };
}
