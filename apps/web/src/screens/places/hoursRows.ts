/**
 * Weekly-hours <-> editable-rows converters for the contribution screens
 * (`rules.md` §21.1–21.2). Rows are pure data: seven rows, each either 休息 or
 * up to two spans. A span's `closeMin` may run past 1440 (past midnight).
 */
import { formatHHMM, normalizeHours } from '@bitemap/shared';
import type { HoursInterval, WeeklyHours } from '@bitemap/shared';

/** One opening span inside a day. */
export interface HoursSpan {
  openMin: number;
  closeMin: number;
}

/** One weekday's editable state. */
export interface HoursRow {
  closed: boolean;
  spans: HoursSpan[];
}

export type HoursRows = HoursRow[];

/** Weekday labels, Monday first (matching `HoursInterval.weekday`). */
export const WEEKDAY_ZH = ['一', '二', '三', '四', '五', '六', '日'] as const;

/** The seven empty rows a closed/unknown week shows. */
function emptyRows(): HoursRows {
  return Array.from({ length: 7 }, () => ({ closed: true, spans: [] as HoursSpan[] }));
}

/** Expands weekly hours into seven editable rows (`null` → seven closed rows). */
export function hoursToRows(hours: WeeklyHours): HoursRows {
  const rows = emptyRows();
  if (hours === null) return rows;
  for (const interval of hours) {
    const row = rows[interval.weekday];
    if (row === undefined) continue;
    row.closed = false;
    row.spans.push({ openMin: interval.openMin, closeMin: interval.closeMin });
  }
  for (const row of rows) row.spans.sort((a, b) => a.openMin - b.openMin);
  return rows;
}

/**
 * Flattens rows back into canonical weekly hours. All-rest rows become
 * `null` (不確定), matching the editor's representation of an untouched week.
 */
export function rowsToHours(rows: readonly HoursRow[]): WeeklyHours {
  const intervals: HoursInterval[] = [];
  rows.forEach((row, weekday) => {
    if (row.closed) return;
    for (const span of row.spans) {
      intervals.push({ weekday, openMin: span.openMin, closeMin: span.closeMin });
    }
  });
  if (intervals.length === 0) return null;
  return normalizeHours(intervals);
}

/** `11:00–21:00`, with a past-midnight close shown as 「隔天 01:00」. */
export function formatSpan(span: HoursSpan): string {
  const open = formatHHMM(span.openMin);
  const close =
    span.closeMin > 1440 ? `隔天 ${formatHHMM(span.closeMin - 1440)}` : formatHHMM(span.closeMin);
  return `${open}–${close}`;
}

/** One row's text; 休息 when closed or empty. */
export function formatRow(row: HoursRow): string {
  if (row.closed || row.spans.length === 0) return '休息';
  return row.spans.map(formatSpan).join('、');
}

/** A compact weekly summary for the edit history (`每天 11:00–21:00 · …`). */
export function hoursSummary(hours: WeeklyHours): string {
  if (hours === null) return '不確定';
  if (hours.length === 0) return '休息';
  const texts = hoursToRows(hours).map(formatRow);
  const groups: Array<{ start: number; end: number; text: string }> = [];
  for (const [index, text] of texts.entries()) {
    const last = groups[groups.length - 1];
    if (last !== undefined && last.text === text) {
      last.end = index;
    } else {
      groups.push({ start: index, end: index, text });
    }
  }
  if (groups.length === 1) {
    const only = groups[0];
    if (only === undefined) return '不確定';
    return only.start === 0 && only.end === 6
      ? `每天 ${only.text}`
      : `${dayRange(only)} ${only.text}`;
  }
  return groups.map((group) => `${dayRange(group)} ${group.text}`).join(' · ');
}

function dayRange(group: { start: number; end: number }): string {
  const first = WEEKDAY_ZH[group.start] ?? '';
  const last = WEEKDAY_ZH[group.end] ?? '';
  return group.start === group.end ? first : `${first}–${last}`;
}
