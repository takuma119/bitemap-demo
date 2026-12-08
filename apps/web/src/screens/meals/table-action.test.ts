/** WP4.6: the join button's copy for every eligibility reason and status. */
import type { MealTableOutput } from '@bitemap/shared';
import { describe, expect, it } from 'vitest';

import {
  INELIGIBLE_REASON_ZH,
  ineligibleReasonZh,
  tableJoinButton,
  type IneligibleReason,
} from './table-action';

type ButtonInput = Pick<MealTableOutput, 'myStatus' | 'eligibility'>;

function input(overrides: Partial<ButtonInput> = {}): ButtonInput {
  return { myStatus: 'none', eligibility: { ok: true }, ...overrides };
}

describe('ineligibleReasonZh', () => {
  it('maps every reason to its copy', () => {
    expect(Object.keys(INELIGIBLE_REASON_ZH).sort()).toEqual([
      'full',
      'same_school',
      'state',
      'women_only',
    ]);
    expect(ineligibleReasonZh('full')).toBe('已經滿了');
    expect(ineligibleReasonZh('women_only')).toBe('限女生');
    expect(ineligibleReasonZh('same_school')).toBe('限同校');
    expect(ineligibleReasonZh('state')).toBe('已經結束');
  });

  it('returns a non-empty label for every reason', () => {
    for (const reason of Object.keys(INELIGIBLE_REASON_ZH) as IneligibleReason[]) {
      expect(ineligibleReasonZh(reason).length).toBeGreaterThan(0);
    }
  });
});

describe('tableJoinButton', () => {
  it('offers 我也要加入 while eligible and without a status', () => {
    expect(tableJoinButton(input())).toEqual({
      label: '我也要加入',
      disabled: false,
      variant: 'coral',
    });
  });

  it('disables the button with the reason copy for every ineligible reason', () => {
    for (const reason of Object.keys(INELIGIBLE_REASON_ZH) as IneligibleReason[]) {
      expect(tableJoinButton(input({ eligibility: { ok: false, reason } }))).toEqual({
        label: INELIGIBLE_REASON_ZH[reason],
        disabled: true,
        variant: 'soft',
      });
    }
  });

  it('keeps my status ahead of eligibility', () => {
    expect(
      tableJoinButton(input({ myStatus: 'requested', eligibility: { ok: false, reason: 'full' } })),
    ).toEqual({ label: '已送出 · 等主揪同意', disabled: true, variant: 'leaf' });
    expect(
      tableJoinButton(input({ myStatus: 'declined', eligibility: { ok: false, reason: 'state' } })),
    ).toEqual({ label: '這次沒有加入', disabled: true, variant: 'soft' });
    expect(
      tableJoinButton(input({ myStatus: 'joined', eligibility: { ok: false, reason: 'full' } })),
    ).toEqual({ label: '進入飯局', disabled: false, variant: 'coral' });
  });
});
