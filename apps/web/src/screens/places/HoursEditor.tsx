/**
 * The weekly-hours editor shared by place-new and place-edit (`rules.md`
 * §21.1–21.2). Seven rows, a wheel picker per row, 每天一樣 and 不確定.
 */
import { formatHHMM } from '@bitemap/shared';
import type { WeeklyHours } from '@bitemap/shared';
import { useState } from 'react';
import type { ReactNode } from 'react';

import { Chip, Icon, Wheel } from '../../ui';
import {
  WEEKDAY_ZH,
  formatRow,
  hoursToRows,
  rowsToHours,
  type HoursRow,
  type HoursSpan,
} from './hoursRows';

const HOUR_ITEMS = Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, '0'));
const MINUTE_ITEMS = ['00', '15', '30', '45'];
const DEFAULT_SPAN: HoursSpan = { openMin: 11 * 60, closeMin: 21 * 60 };

function quarterIndex(minute: number): number {
  return Math.max(0, Math.min(MINUTE_ITEMS.length - 1, Math.round(minute / 15)));
}

function spanToDraft(span: HoursSpan): number[] {
  const closeMin = span.closeMin > 1440 ? span.closeMin - 1440 : span.closeMin;
  return [
    Math.floor(span.openMin / 60),
    quarterIndex(span.openMin % 60),
    Math.floor(closeMin / 60),
    quarterIndex(closeMin % 60),
  ];
}

function closeLabel(closeMin: number): string {
  return closeMin > 1440 ? `隔天 ${formatHHMM(closeMin - 1440)}` : formatHHMM(closeMin);
}

interface Editing {
  day: number;
  slot: number;
}

export interface HoursEditorProps {
  hours: WeeklyHours;
  onChange: (next: WeeklyHours) => void;
}

export function HoursEditor({ hours, onChange }: HoursEditorProps) {
  const rows = hoursToRows(hours);
  const [sameEveryDay, setSameEveryDay] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [draft, setDraft] = useState<number[]>([11, 0, 21, 0]);

  const changeRows = (next: readonly HoursRow[]) => {
    onChange(rowsToHours(next));
  };

  const rowText = (row: HoursRow): string => (hours === null ? '不確定' : formatRow(row));

  const openEditor = (day: number, slot: number) => {
    const span = rows[day]?.spans[slot] ?? DEFAULT_SPAN;
    setDraft(spanToDraft(span));
    setEditing({ day, slot });
  };

  const copyMonday = () => {
    if (sameEveryDay) {
      setSameEveryDay(false);
      return;
    }
    const monday = rows[0];
    const source =
      monday === undefined || monday.closed || monday.spans.length === 0
        ? { closed: false, spans: [{ ...DEFAULT_SPAN }] }
        : { closed: false, spans: monday.spans.map((span) => ({ ...span })) };
    setSameEveryDay(true);
    changeRows(
      rows.map(() => ({ closed: source.closed, spans: source.spans.map((span) => ({ ...span })) })),
    );
  };

  const draftOpen = (draft[0] ?? 0) * 60 + (draft[1] ?? 0) * 15;
  const draftCloseBase = (draft[2] ?? 0) * 60 + (draft[3] ?? 0) * 15;
  const draftClose = draftCloseBase <= draftOpen ? draftCloseBase + 1440 : draftCloseBase;

  const commit = () => {
    if (editing === null) return;
    const next = rows.map((row, day) => {
      if (!sameEveryDay && day !== editing.day) return row;
      const spans = row.spans.map((span) => ({ ...span }));
      if (editing.slot < spans.length) {
        spans[editing.slot] = { openMin: draftOpen, closeMin: draftClose };
      } else {
        spans.push({ openMin: draftOpen, closeMin: draftClose });
      }
      spans.sort((a, b) => a.openMin - b.openMin);
      return { closed: false, spans };
    });
    changeRows(next);
    setEditing(null);
  };

  const setRest = () => {
    if (editing === null) return;
    const next = rows.map((row, day) =>
      !sameEveryDay && day !== editing.day ? row : { closed: true, spans: [] },
    );
    changeRows(next);
    setEditing(null);
  };

  const modal: ReactNode =
    editing === null ? null : (
      <>
        <div className="scrim" onClick={() => setEditing(null)} />
        <div className="modal bot bm-hours-modal" role="dialog" aria-label="營業時間">
          <div className="q-h">
            <b>{`週${WEEKDAY_ZH[editing.day] ?? ''} 營業時間`}</b>
            <span className="ans">{`${formatHHMM(draftOpen)}–${closeLabel(draftClose)}`}</span>
          </div>
          <div className="bm-hours-wheels">
            <Wheel
              id="bm-hours-open"
              rows={3}
              columns={[
                { items: HOUR_ITEMS, width: 56 },
                { items: MINUTE_ITEMS, width: 56 },
              ]}
              separators={[':']}
              value={draft.slice(0, 2)}
              onChange={(next) => {
                setDraft([next[0] ?? 0, next[1] ?? 0, draft[2] ?? 0, draft[3] ?? 0]);
              }}
            />
            <span className="bm-hours-dash">–</span>
            <Wheel
              id="bm-hours-close"
              rows={3}
              columns={[
                { items: HOUR_ITEMS, width: 56 },
                { items: MINUTE_ITEMS, width: 56 },
              ]}
              separators={[':']}
              value={draft.slice(2, 4)}
              onChange={(next) => {
                setDraft([draft[0] ?? 0, draft[1] ?? 0, next[0] ?? 0, next[1] ?? 0]);
              }}
            />
          </div>
          <div className="b2">
            <button type="button" className="b line" onClick={setRest}>
              休息
            </button>
            <button type="button" className="b coral" onClick={commit}>
              儲存
            </button>
          </div>
        </div>
      </>
    );

  return (
    <div className="bm-hours-editor">
      <div className="chips">
        <Chip selected={hours === null} onClick={() => onChange(null)}>
          不確定
        </Chip>
        <Chip selected={sameEveryDay} onClick={copyMonday}>
          {sameEveryDay ? <Icon name="check" className="ic-s" /> : null}
          每天一樣
        </Chip>
      </div>
      {rows.map((row, day) => (
        <div className="bm-hours-row" data-weekday={day} key={day}>
          <b className="bm-hours-day">{WEEKDAY_ZH[day]}</b>
          <button
            type="button"
            className={row.closed ? 'bm-hours-val closed' : 'bm-hours-val'}
            onClick={() => openEditor(day, 0)}
          >
            {rowText(row)}
          </button>
          {!row.closed && row.spans.length < 2 ? (
            <button
              type="button"
              className="link u"
              style={{ fontSize: 12.5 }}
              onClick={() => openEditor(day, row.spans.length)}
            >
              ＋第二段
            </button>
          ) : (
            <span />
          )}
        </div>
      ))}
      {modal}
    </div>
  );
}
