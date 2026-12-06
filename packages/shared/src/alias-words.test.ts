import { describe, expect, it } from 'vitest';

import { ALIAS_ADJECTIVES, ALIAS_NOUNS } from './alias-words';
import { ALIAS_MIN_ADJECTIVES, ALIAS_MIN_NOUNS } from './constants';

/** Words the alias lists must offer (the spec's examples). */
const REQUIRED_ADJECTIVES = ['害羞的', '想睡的', '剛下課的', '肚子餓的', '慢吞吞的'];
const REQUIRED_NOUNS = ['蛋餅', '珍奶', '番茄', '布丁', '包子', '鍋貼', '飯糰', '豆花'];

/** Words the alias lists must never contain (`rules.md` §4). */
const FORBIDDEN = [
  '胖胖的',
  '醜的',
  '笨笨的',
  '臭臭的',
  '臭豆腐',
  '豬血糕',
  '大腸',
  '血',
  '肝',
  '酒',
  '甜食控的',
  '愛撒嬌的',
  '迷路中的',
  '剛到家的',
];

describe('alias words', () => {
  it('offers at least the minimum count of unique words', () => {
    expect(new Set(ALIAS_ADJECTIVES).size).toBe(ALIAS_ADJECTIVES.length);
    expect(new Set(ALIAS_NOUNS).size).toBe(ALIAS_NOUNS.length);
    expect(ALIAS_ADJECTIVES.length).toBeGreaterThanOrEqual(ALIAS_MIN_ADJECTIVES);
    expect(ALIAS_NOUNS.length).toBeGreaterThanOrEqual(ALIAS_MIN_NOUNS);
  });

  it('contains the spec examples', () => {
    for (const word of REQUIRED_ADJECTIVES) expect(ALIAS_ADJECTIVES).toContain(word);
    for (const word of REQUIRED_NOUNS) expect(ALIAS_NOUNS).toContain(word);
  });

  it('keeps every adjective 2–3 characters before 的', () => {
    for (const word of ALIAS_ADJECTIVES) {
      expect(word, word).toMatch(/^[一-鿿]{2,3}的$/);
    }
  });

  it('keeps every noun 1–3 characters', () => {
    for (const word of ALIAS_NOUNS) {
      expect(word, word).toMatch(/^[一-鿿]{1,3}$/);
    }
  });

  it('contains none of the forbidden words', () => {
    for (const word of [...ALIAS_ADJECTIVES, ...ALIAS_NOUNS]) {
      for (const forbidden of FORBIDDEN) {
        expect(word.includes(forbidden), `${word} contains ${forbidden}`).toBe(false);
      }
    }
  });
});
