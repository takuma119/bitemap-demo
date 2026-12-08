/**
 * WP4.7 stub for the mock driver's meal reactions (`rules.md` §20.3).
 * Implementation lands in the follow-up pass; tests assert against this interface.
 */

export interface PersonaDeckCandidate {
  placeId: string;
  position: number;
  cuisine: string;
  score: number;
}

/** Places a persona likes in one deck round (`rules.md` §20.3). */
export function personaDeckLikes(
  candidates: readonly PersonaDeckCandidate[],
  tasteCuisines: ReadonlySet<string>,
): Set<string> {
  void candidates;
  void tasteCuisines;
  throw new Error('not implemented');
}

/** Canned meal-chat replies: the persona lines of v5's meal-chat screen. */
export const MEAL_CHAT_REPLIES: readonly string[] = [
  '我先去佔位子',
  '幫我點一碗豚骨',
  '我在路上，五分鐘',
  '我想吃咖哩',
] as const;
