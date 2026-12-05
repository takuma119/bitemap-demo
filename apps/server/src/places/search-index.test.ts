import { describe, expect, it } from 'vitest';

import { searchInitials, searchName } from './search-index';

function hanCount(text: string): number {
  let count = 0;
  for (const character of text) if (/\p{Script=Han}/u.test(character)) count += 1;
  return count;
}

function bopomofoCount(text: string): number {
  let count = 0;
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    if (code >= 0x3105 && code <= 0x3129) count += 1;
  }
  return count;
}

describe('searchName', () => {
  it('normalises width, case and whitespace', () => {
    expect(searchName('ＡＢＣ　拉麵')).toBe('abc 拉麵');
    expect(searchName('  拉麵   職人  ')).toBe('拉麵 職人');
    expect(searchName('Ramen')).toBe('ramen');
  });
});

describe('searchInitials', () => {
  it('uses the initial consonant of each Han character', () => {
    expect(searchInitials('牛肉麵')).toBe('ㄋㄖㄇ');
    expect(searchInitials('拉麵職人')).toBe('ㄌㄇㄓㄖ');
  });

  it('handles zero initials, y/w and ü', () => {
    expect(searchInitials('一魚武阿')).toBe('ㄧㄩㄨㄚ');
    expect(searchInitials('二安恩歐')).toBe('ㄦㄢㄣㄡ');
    expect(searchInitials('綠女')).toBe('ㄌㄋ');
  });

  it('drops non-Han characters', () => {
    expect(searchInitials('Mia 的店')).toBe('ㄉㄉ');
    expect(searchInitials('早安蛋餅屋')).toBe('ㄗㄢㄉㄅㄨ');
  });

  it('resolves polyphones from the whole name', () => {
    expect(searchInitials('銀行')).toBe('ㄧㄒ');
  });

  it('emits one symbol per Han character for typical shop names', () => {
    const names = [
      '牛肉麵',
      '拉麵職人',
      '阿嬤便當',
      '實踐路牛肉麵',
      '早安蛋餅屋',
      '夜市豆花',
      '珍奶研究所',
      '巷口咖哩',
      'Mia 的店',
      '臺灣小吃',
    ];
    for (const name of names) {
      expect(bopomofoCount(searchInitials(name)), name).toBe(hanCount(name));
    }
  });
});
