import { describe, expect, it } from 'vitest';

import type { StampsVisitGear, StampsVisitRewards } from '@bitemap/shared';

import {
  dwellMinutes,
  firstVisitRewardText,
  gearStripNumbers,
  gearStripText,
  ringFraction,
  stampDryLine,
  stampRewardText,
  visitNumberLabel,
} from './stampCopy';

const GEAR: StampsVisitGear = {
  cuisine: 'ramen',
  count: 2,
  need: 3,
  hatItemId: 'hat-ramen',
  hatZh: '拉麵帽',
  unlocked: false,
};

describe('ringFraction', () => {
  it('is the elapsed share of the dwell, clamped', () => {
    expect(ringFraction(1_000, 1_000, 180_000)).toBe(0);
    expect(ringFraction(91_000, 1_000, 180_000)).toBe(0.5);
    expect(ringFraction(500_000, 1_000, 180_000)).toBe(1);
    expect(ringFraction(1_000, 1_000, 0)).toBe(1);
  });
});

describe('dwell copy', () => {
  it('reads the minutes from dwellMs, with the ×16 demo dwell still saying 3', () => {
    expect(dwellMinutes(180_000)).toBe(3);
    expect(dwellMinutes(180_000 / 16)).toBe(1);
  });
});

describe('visitNumberLabel', () => {
  it('uses the first-visit wording or the ordinal', () => {
    expect(visitNumberLabel(true, 1)).toBe('第一次來');
    expect(visitNumberLabel(false, 4)).toBe('第 4 次來');
  });
});

describe('stampDryLine', () => {
  it('uses the auto copy only for auto stamps', () => {
    expect(stampDryLine('auto', '拉麵職人')).toBe('待滿 3 分鐘，自動幫你蓋好了');
    expect(stampDryLine('manual', '拉麵職人')).toBe('拉麵職人 · 已收進你的美食護照');
    expect(stampDryLine(null, '拉麵職人')).toBe('拉麵職人 · 已收進你的美食護照');
  });
});

describe('stampRewardText', () => {
  it('shows Bites, the capped copy, or nothing', () => {
    const rewards: StampsVisitRewards = {
      stampBites: 30,
      stampCapped: false,
      firstVisitBites: 20,
      xp: 50,
    };
    expect(stampRewardText(rewards)).toBe('+30 Bites');
    expect(stampRewardText({ ...rewards, stampBites: 0, stampCapped: true })).toBe(
      '今天的蓋章獎勵領完了',
    );
    expect(stampRewardText({ ...rewards, stampBites: 0, stampCapped: false })).toBe('+0 Bites');
    expect(stampRewardText(null)).toBeNull();
  });

  it('shows the first-visit tag only when it landed', () => {
    const rewards: StampsVisitRewards = {
      stampBites: 30,
      stampCapped: false,
      firstVisitBites: 20,
      xp: 50,
    };
    expect(firstVisitRewardText(rewards)).toBe('第一次來 +20');
    expect(firstVisitRewardText({ ...rewards, firstVisitBites: 0 })).toBeNull();
    expect(firstVisitRewardText(null)).toBeNull();
  });
});

describe('gear strip', () => {
  it('previews this place as counted only for a dwelling first visit', () => {
    expect(gearStripNumbers(GEAR, 10, true, true)).toEqual({ n: 11, k: 3 });
    expect(gearStripNumbers(GEAR, 10, false, true)).toEqual({ n: 10, k: 2 });
    expect(gearStripNumbers(GEAR, 10, true, false)).toEqual({ n: 10, k: 2 });
  });

  it('renders the line, and hides it when unlocked or absent', () => {
    expect(gearStripText(GEAR, '拉麵', 10, true, true)).toBe('第 11 家！拉麵 3/3 → 解鎖 拉麵帽');
    expect(gearStripText({ ...GEAR, unlocked: true }, '拉麵', 10, true, true)).toBeNull();
    expect(gearStripText(null, '拉麵', 10, true, true)).toBeNull();
  });
});
