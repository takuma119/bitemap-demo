/**
 * Cuisine-aware 1-tap quick phrases for a stamp's 一句心得 (`screens.md`
 * stamp, stamp-dry; `rules.md` §9). Pure data plus a filter, so the 印章乾了
 * card and the 寫一句留言 sheet offer exactly the same chips. A tap fills the
 * comment field; free keyboard editing stays open on top of it.
 */
import { COMMENT_MAX_CHARS } from '@bitemap/shared';

/** How many quick phrases a stamp offers at most. */
export const STAMP_QUICK_CHIPS_MAX = 4;

const RAMEN_CHIPS = [
  '湯頭超濃，一個人吃也不尷尬！',
  '不用排隊，出餐超快',
  '叉燒厚切很滿足',
  '學生價很划算',
];

const BENTO_CHIPS = ['配菜豐富，學生價吃超飽！', '不用排隊，出餐超快', '一個人吃也很自在'];

const CURRY_CHIPS = ['香料味很濃，加飯超滿足！', '不用排隊，出餐超快', '一個人吃也不尷尬'];

const DESSERT_CHIPS = ['甜度剛好，飯後必吃！', '料給超多很划算', '排隊也值得'];

/** 麵食、早餐 and every other cuisine (小吃、咖啡、手搖…) share these. */
const EVERYDAY_CHIPS = [
  '不用排隊，出餐超快',
  '一個人吃也很自在',
  '份量很足，學生價划算',
  '會想再回訪！',
];

const CHIPS_BY_CATEGORY: Record<string, readonly string[]> = {
  ramen: RAMEN_CHIPS,
  bento: BENTO_CHIPS,
  curry: CURRY_CHIPS,
  dessert: DESSERT_CHIPS,
  noodles: EVERYDAY_CHIPS,
  breakfast: EVERYDAY_CHIPS,
};

/**
 * The 3–4 quick phrases offered for a stamp of `category` (a cuisine key from
 * `CUISINES`). Unknown cuisines fall back to the everyday list; every phrase
 * fits `COMMENT_MAX_CHARS`, the field's own limit.
 */
export function stampQuickChips(category: string, max = STAMP_QUICK_CHIPS_MAX): string[] {
  const source = CHIPS_BY_CATEGORY[category] ?? EVERYDAY_CHIPS;
  return source.filter((text) => text.length <= COMMENT_MAX_CHARS).slice(0, Math.max(0, max));
}
