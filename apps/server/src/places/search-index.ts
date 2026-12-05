/**
 * Place search index fields (§14): `search_name` and `search_initials`.
 *
 * `search_name` is the normalised name used for substring matching.
 * `search_initials` has one Bopomofo symbol per Han character, so a query made
 * of 注音 can be matched against a contiguous run of it.
 */
import { pinyin } from 'pinyin-pro';

const HAN = /\p{Script=Han}/u;

/** Consonant initials; zh/ch/sh must be tried before z/c/s. */
const INITIALS: ReadonlyArray<readonly [string, string]> = [
  ['zh', 'ㄓ'],
  ['ch', 'ㄔ'],
  ['sh', 'ㄕ'],
  ['b', 'ㄅ'],
  ['p', 'ㄆ'],
  ['m', 'ㄇ'],
  ['f', 'ㄈ'],
  ['d', 'ㄉ'],
  ['t', 'ㄊ'],
  ['n', 'ㄋ'],
  ['l', 'ㄌ'],
  ['g', 'ㄍ'],
  ['k', 'ㄎ'],
  ['h', 'ㄏ'],
  ['j', 'ㄐ'],
  ['q', 'ㄑ'],
  ['x', 'ㄒ'],
  ['r', 'ㄖ'],
  ['z', 'ㄗ'],
  ['c', 'ㄘ'],
  ['s', 'ㄙ'],
];

/** Zero-initial syllables map to their whole final. */
const ZERO_INITIALS: ReadonlyMap<string, string> = new Map([
  ['a', 'ㄚ'],
  ['ai', 'ㄞ'],
  ['an', 'ㄢ'],
  ['ang', 'ㄤ'],
  ['ao', 'ㄠ'],
  ['o', 'ㄛ'],
  ['ou', 'ㄡ'],
  ['e', 'ㄜ'],
  ['ei', 'ㄟ'],
  ['en', 'ㄣ'],
  ['eng', 'ㄥ'],
  ['er', 'ㄦ'],
]);

/** Maps one tone-less pinyin syllable to its Bopomofo initial symbol. */
function syllableInitial(syllable: string): string {
  if (syllable.startsWith('yu') || syllable.startsWith('v')) return 'ㄩ';
  if (syllable.startsWith('y')) return 'ㄧ';
  if (syllable.startsWith('w')) return 'ㄨ';
  const zero = ZERO_INITIALS.get(syllable);
  if (zero !== undefined) return zero;
  for (const [initial, symbol] of INITIALS) {
    if (syllable.startsWith(initial)) return symbol;
  }
  return '';
}

/** NFKC, lowercase, trim and collapse inner whitespace. */
export function searchName(name: string): string {
  return name.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu, ' ');
}

/**
 * One Bopomofo symbol per Han character; non-Han characters are dropped.
 * The whole name is converted at once so pinyin-pro can resolve polyphones
 * from context.
 */
export function searchInitials(name: string): string {
  const syllables = pinyin(name, { toneType: 'none', type: 'array', v: true });
  let result = '';
  let index = 0;
  for (const character of name) {
    const syllable = syllables[index] ?? '';
    index += 1;
    if (HAN.test(character)) result += syllableInitial(syllable);
  }
  return result;
}
