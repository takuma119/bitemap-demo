/**
 * The 開放飯局 join button (`screens.md` §2 table, `rules.md` §8.7): what the
 * foot button says and whether it can be pressed, from my status and the
 * server's eligibility. Pure so every ineligible reason is covered by a unit
 * test.
 */
import type { MealTableOutput } from '@bitemap/shared';

/** The disabled button's copy for each reason `meals.table` can report. */
export const INELIGIBLE_REASON_ZH = {
  full: '已經滿了',
  women_only: '限女生',
  same_school: '限同校',
  state: '已經結束',
} as const;

export type IneligibleReason = keyof typeof INELIGIBLE_REASON_ZH;

export function ineligibleReasonZh(reason: IneligibleReason): string {
  return INELIGIBLE_REASON_ZH[reason];
}

export type TableJoinVariant = 'coral' | 'leaf' | 'soft';

export interface TableJoinButton {
  label: string;
  disabled: boolean;
  variant: TableJoinVariant;
}

/**
 * My status wins over eligibility (a pending request stays 「已送出」 even if
 * the table filled up meanwhile); eligibility reasons come in the server's
 * order and are only consulted while I have no status here.
 */
export function tableJoinButton(
  table: Pick<MealTableOutput, 'myStatus' | 'eligibility'>,
): TableJoinButton {
  if (table.myStatus === 'joined') {
    return { label: '進入飯局', disabled: false, variant: 'coral' };
  }
  if (table.myStatus === 'requested') {
    return { label: '已送出 · 等主揪同意', disabled: true, variant: 'leaf' };
  }
  if (table.myStatus === 'declined') {
    return { label: '這次沒有加入', disabled: true, variant: 'soft' };
  }
  if (!table.eligibility.ok) {
    return {
      label: ineligibleReasonZh(table.eligibility.reason),
      disabled: true,
      variant: 'soft',
    };
  }
  return { label: '我也要加入', disabled: false, variant: 'coral' };
}
