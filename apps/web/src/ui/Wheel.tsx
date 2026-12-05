import { Fragment, useEffect, useRef, useState } from 'react';

const ROW_HEIGHT = 36;
const SETTLE_MS = 70;
const DEFAULT_COLUMN_WIDTH = 70;

export interface WheelColumn {
  items: string[];
  width?: number;
}

export interface WheelProps {
  columns: WheelColumn[];
  value: number[];
  onChange: (next: number[]) => void;
  rows?: 5 | 3;
  separators?: string[];
  id?: string;
  className?: string;
}

function clampIndex(index: number, length: number): number {
  return Math.max(0, Math.min(length - 1, index));
}

function normalize(value: number[], columns: WheelColumn[]): number[] {
  return columns.map((column, index) => {
    const selected = value[index] ?? 0;
    return column.items.length ? clampIndex(selected, column.items.length) : 0;
  });
}

function sameSelection(a: number[], b: number[]): boolean {
  return a.length === b.length && a.every((n, index) => n === b[index]);
}

/** iOS-style wheel picker: 36 px rows, snap, 70 ms settle (V5.wheel + V5.mountWheel). */
export function Wheel({
  columns,
  value,
  onChange,
  rows = 5,
  separators,
  id,
  className,
}: WheelProps) {
  const [selected, setSelected] = useState<number[]>(() => normalize(value, columns));
  const selectedRef = useRef(selected);
  const columnsRef = useRef(columns);
  const colRefs = useRef<Array<HTMLDivElement | null>>([]);
  const timers = useRef<Array<number | undefined>>([]);
  const lastEmitted = useRef<number[] | null>(null);
  const mounted = useRef(false);
  const onChangeRef = useRef(onChange);

  useEffect(() => {
    columnsRef.current = columns;
  }, [columns]);

  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);

  useEffect(() => {
    const next = normalize(value, columnsRef.current);
    const emitted = lastEmitted.current;
    if (emitted && sameSelection(emitted, next)) {
      lastEmitted.current = null;
      return;
    }
    if (mounted.current && sameSelection(next, selectedRef.current)) return;
    mounted.current = true;

    timers.current.forEach((timer) => {
      if (timer !== undefined) window.clearTimeout(timer);
    });
    timers.current = [];

    selectedRef.current = next;
    setSelected(next);
    next.forEach((index, columnIndex) => {
      const el = colRefs.current[columnIndex];
      if (el) el.scrollTop = index * ROW_HEIGHT;
    });
  }, [value]);

  useEffect(
    () => () => {
      timers.current.forEach((timer) => {
        if (timer !== undefined) window.clearTimeout(timer);
      });
      timers.current = [];
    },
    [],
  );

  const handleScroll = (columnIndex: number) => () => {
    const pending = timers.current[columnIndex];
    if (pending !== undefined) window.clearTimeout(pending);
    timers.current[columnIndex] = window.setTimeout(() => {
      timers.current[columnIndex] = undefined;
      const el = colRefs.current[columnIndex];
      const column = columnsRef.current[columnIndex];
      if (!el || !column || column.items.length === 0) return;
      const index = clampIndex(Math.round(el.scrollTop / ROW_HEIGHT), column.items.length);
      const current = selectedRef.current;
      const next = current.slice();
      next[columnIndex] = index;
      const changed = current[columnIndex] !== index;
      selectedRef.current = next;
      setSelected(next);
      if (changed) {
        lastEmitted.current = next;
        onChangeRef.current(next);
      }
    }, SETTLE_MS);
  };

  const scrollToRow = (columnIndex: number, index: number) => {
    const el = colRefs.current[columnIndex];
    if (!el || typeof el.scrollTo !== 'function') return;
    el.scrollTo({ top: index * ROW_HEIGHT, behavior: 'smooth' });
  };

  return (
    <div id={id} className={['wheel', rows === 3 ? 'c3' : '', className].filter(Boolean).join(' ')}>
      {columns.map((column, columnIndex) => (
        <Fragment key={columnIndex}>
          {columnIndex > 0 && separators?.[columnIndex - 1] ? (
            <span className="wh-sep">{separators[columnIndex - 1]}</span>
          ) : null}
          <div
            ref={(el) => {
              colRefs.current[columnIndex] = el;
            }}
            className="wh-col"
            data-col={columnIndex}
            style={{ width: column.width ?? DEFAULT_COLUMN_WIDTH }}
            onScroll={handleScroll(columnIndex)}
          >
            <div className="wh-pad" />
            {column.items.map((item, index) => (
              <div
                key={index}
                className={`wh-it${selected[columnIndex] === index ? ' on' : ''}`}
                data-i={index}
                onClick={() => scrollToRow(columnIndex, index)}
              >
                {item}
              </div>
            ))}
            <div className="wh-pad" />
          </div>
        </Fragment>
      ))}
    </div>
  );
}
