/**
 * ETA display rules (`rules.md` §11.1): only minutes are shared, never
 * positions. A member reads 「{n} 分」 while their ETA is at most three minutes
 * old, 「路上」 once it is older, and 「已到 ✓」 once they arrived (an arrival
 * wins over any ETA). A member with no ETA gets no chip.
 */
import { ETA_STALE_MS } from '../constants';

/** The fields a chip needs, present on `MealMemberView`. */
export interface EtaMember {
  etaMin: number | null;
  etaAt: number | null;
  arrivedAt: number | null;
}

export type EtaChip =
  | { kind: 'arrived' }
  | { kind: 'minutes'; minutes: number }
  | { kind: 'onTheWay' }
  | { kind: 'none' };

export function etaChip(member: EtaMember, now: number): EtaChip {
  if (member.arrivedAt !== null) return { kind: 'arrived' };
  if (member.etaMin === null) return { kind: 'none' };
  // A row seeded without `eta_at` carries no age; its minutes are still the
  // best information available.
  if (member.etaAt !== null && now - member.etaAt > ETA_STALE_MS) return { kind: 'onTheWay' };
  return { kind: 'minutes', minutes: member.etaMin };
}
