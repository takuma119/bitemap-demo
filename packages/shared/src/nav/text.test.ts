import { describe, expect, it } from 'vitest';

import { stepTextZh } from './text';

describe('stepTextZh', () => {
  it('formats special maneuvers', () => {
    expect(stepTextZh({ maneuver: 'depart', modifier: null, street: '中北路' }, '巷口咖哩')).toBe(
      '出發',
    );
    expect(stepTextZh({ maneuver: 'arrive', modifier: null, street: '中北路' }, '巷口咖哩')).toBe(
      '抵達 巷口咖哩',
    );
    expect(stepTextZh({ maneuver: 'arrive', modifier: null, street: null }, null)).toBe('抵達');
    expect(stepTextZh({ maneuver: 'arrive', modifier: null, street: null }, '   ')).toBe('抵達');
    for (const maneuver of ['roundabout', 'rotary', 'roundabout turn']) {
      expect(stepTextZh({ maneuver, modifier: 'right', street: '中北路' }, null)).toBe('進入圓環');
    }
  });

  it('formats modifier rules with named and unnamed streets across maneuvers', () => {
    const maneuvers = [
      'turn',
      'new name',
      'continue',
      'fork',
      'end of road',
      'merge',
      'on ramp',
      'off ramp',
      'notification',
      'exit roundabout',
      'exit rotary',
    ];

    const cases: Array<[string | null, string, string]> = [
      ['left', '左轉 中北路', '左轉'],
      ['sharp left', '左轉 中北路', '左轉'],
      ['right', '右轉 中北路', '右轉'],
      ['sharp right', '右轉 中北路', '右轉'],
      ['slight left', '靠左 中北路', '靠左'],
      ['slight right', '靠右 中北路', '靠右'],
      ['straight', '直走 中北路', '直走'],
      [null, '直走 中北路', '直走'],
      ['uturn', '迴轉', '迴轉'],
    ];

    for (const maneuver of maneuvers) {
      for (const [modifier, namedExpected, unnamedExpected] of cases) {
        expect(stepTextZh({ maneuver, modifier, street: '中北路' }, null)).toBe(namedExpected);
        expect(stepTextZh({ maneuver, modifier, street: null }, null)).toBe(unnamedExpected);
        expect(stepTextZh({ maneuver, modifier, street: '' }, null)).toBe(unnamedExpected);
      }
    }
  });
});
