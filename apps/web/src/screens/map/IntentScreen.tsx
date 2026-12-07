/**
 * 想約飯 (§7): pick a food, a quarter-hour end, the remaining seats and the
 * audience, with a live preview over my creature. The wheel lists only the
 * quarter hours `intentUntilOptions` accepts for today.
 */
import {
  INTENT_DEFAULT_LEAD_MS,
  INTENT_MAX_SEATS,
  INTENT_MIN_SEATS,
  formatHHMM,
  intentUntilOptions,
  taipeiMinute,
  type FoodKey,
  type IntentAudience,
  type MyIntent,
} from '@bitemap/shared';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { Chip, Creature, Icon, Wheel } from '../../ui';
import type { MapMe } from './useMapMe';
import { useMapMe } from './useMapMe';
import { announceIntentChanged, queueIntentToast, useMyIntent } from './useMyIntent';

const FOODS: readonly { key: FoodKey; label: string }[] = [
  { key: 'ramen', label: '拉麵' },
  { key: 'bento', label: '便當' },
  { key: 'curry', label: '咖哩' },
  { key: 'snack', label: '小吃' },
  { key: 'dessert', label: '甜的' },
  { key: 'any', label: '隨便' },
];

const SEAT_CHOICES = Array.from(
  { length: INTENT_MAX_SEATS - INTENT_MIN_SEATS + 1 },
  (_, index) => INTENT_MIN_SEATS + index,
);

function pad2(n: number): string {
  return n.toString().padStart(2, '0');
}

function firstDefaultUntil(options: readonly number[], now: number): number | null {
  const target = now + INTENT_DEFAULT_LEAD_MS;
  const preferred = options.find((option) => option >= target);
  return preferred ?? options[0] ?? null;
}

function hourOf(untilAt: number): number {
  return Math.floor(taipeiMinute(untilAt) / 60);
}

function minuteOf(untilAt: number): number {
  return taipeiMinute(untilAt) % 60;
}

function foodLabel(foodKey: FoodKey): string {
  return FOODS.find((food) => food.key === foodKey)?.label ?? '';
}

export function IntentScreen() {
  const { ready, session } = useSession();
  const enabled = ready && session !== null && session.onboardingDone;
  const { me } = useMapMe(enabled);
  const myIntent = useMyIntent(enabled);

  // Keying the form on the active id prefills the controls once the intent
  // arrives (or again after an update), without writing state in an effect.
  return <IntentForm key={myIntent?.id ?? 'new'} me={me} myIntent={myIntent} />;
}

function IntentForm({ me, myIntent }: { me: MapMe | null; myIntent: MyIntent | null }) {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();

  const [now] = useState(() => Date.now());
  const options = useMemo(() => intentUntilOptions(now), [now]);
  const defaultUntil = useMemo(() => firstDefaultUntil(options, now), [options, now]);

  const [foodKey, setFoodKey] = useState<FoodKey>(myIntent?.foodKey ?? 'ramen');
  const [seats, setSeats] = useState(myIntent?.seats ?? 2);
  const [audience, setAudience] = useState<IntentAudience>(myIntent?.audience ?? 'nearby');
  const [untilAt, setUntilAt] = useState<number | null>(() =>
    myIntent !== null && options.includes(myIntent.untilAt) ? myIntent.untilAt : defaultUntil,
  );
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (message === null) return undefined;
    const timer = window.setTimeout(() => setMessage(null), 2600);
    return () => window.clearTimeout(timer);
  }, [message]);

  const close = (): void => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else {
      void navigate('/');
    }
  };

  const upsert = useMutation(
    trpc.intents.upsert.mutationOptions({
      onSuccess: () => {
        announceIntentChanged();
        if (myIntent === null) queueIntentToast('開始想約飯');
        close();
      },
      onError: (error) => setMessage(error.message),
    }),
  );
  const end = useMutation(
    trpc.intents.end.mutationOptions({
      onSuccess: () => {
        announceIntentChanged();
        close();
      },
      onError: (error) => setMessage(error.message),
    }),
  );

  const active = myIntent !== null;
  const saving = upsert.isPending || end.isPending;

  // The hour column lists only the hours that have a valid quarter; the
  // minute column follows the selected hour, so the pair is always valid.
  const hourValues = useMemo(() => {
    const seen: number[] = [];
    for (const option of options) {
      const hour = hourOf(option);
      if (!seen.includes(hour)) seen.push(hour);
    }
    return seen;
  }, [options]);
  const selectedHour = untilAt === null ? (hourValues[0] ?? 0) : hourOf(untilAt);
  const minuteValues = useMemo(
    () => options.filter((option) => hourOf(option) === selectedHour).map(minuteOf),
    [options, selectedHour],
  );
  const selectedMinute = untilAt === null ? (minuteValues[0] ?? 0) : minuteOf(untilAt);
  const hourIndex = Math.max(0, hourValues.indexOf(selectedHour));
  const minuteIndex = Math.max(0, minuteValues.indexOf(selectedMinute));

  const onWheelChange = (next: number[]): void => {
    const hour = hourValues[next[0] ?? 0];
    if (hour === undefined) return;
    const minutes = options.filter((option) => hourOf(option) === hour).map(minuteOf);
    const minute = minutes[next[1] ?? 0] ?? minutes[0];
    if (minute === undefined) return;
    const chosen = options.find((option) => hourOf(option) === hour && minuteOf(option) === minute);
    if (chosen !== undefined) setUntilAt(chosen);
  };

  const submit = (): void => {
    if (untilAt === null) return;
    upsert.mutate({ foodKey, untilAt, seats, audience });
  };

  const foodText = foodKey === 'any' ? '想找人吃飯' : `想吃${foodLabel(foodKey)}`;
  const timeText = untilAt === null ? '' : ` · 到 ${formatHHMM(taipeiMinute(untilAt))}`;
  const preview = `${foodText}${timeText} · 還差 ${seats} 人`;

  return (
    <>
      <div className="modal tall fit anim-up" role="dialog" aria-label="想約飯">
        <div className="m-hd">
          <button type="button" className="rb" aria-label="關閉" onClick={close}>
            <Icon name="x" />
          </button>
          <div className="hd-t">想約飯？</div>
          <span />
        </div>

        <span className="lab">地圖上會這樣顯示</span>
        <div className="i-prev">
          <div
            className="bubble"
            style={{
              left: '50%',
              top: '46%',
              minWidth: 0,
              padding: '7px 12px',
              background: 'var(--c-coral-soft)',
            }}
          >
            <b style={{ fontSize: 13.5, color: 'var(--c-coral-text)' }}>{preview}</b>
          </div>
          <div className="pal me" style={{ left: '50%', top: '96%', width: 58 }}>
            <Creature species={me?.species ?? 'bun'} colour={me?.colour} />
          </div>
        </div>

        <span className="lab">想吃</span>
        <div className="chips">
          {FOODS.map((food) => (
            <Chip
              key={food.key}
              sm
              selected={foodKey === food.key}
              onClick={() => setFoodKey(food.key)}
            >
              {food.label}
            </Chip>
          ))}
        </div>

        <span className="lab">到幾點</span>
        {options.length === 0 ? null : (
          <Wheel
            id="intent-wheel"
            rows={3}
            separators={[':']}
            columns={[
              { items: hourValues.map((hour) => pad2(hour)), width: 70 },
              { items: minuteValues.map((minute) => pad2(minute)), width: 70 },
            ]}
            value={[hourIndex, minuteIndex]}
            onChange={onWheelChange}
          />
        )}

        <span className="lab">還可以幾人</span>
        <div className="chips">
          {SEAT_CHOICES.map((count) => (
            <Chip key={count} sm selected={seats === count} onClick={() => setSeats(count)}>
              {`${count} 人`}
            </Chip>
          ))}
        </div>

        <span className="lab">誰看得到</span>
        <div className="chips">
          <Chip sm selected={audience === 'nearby'} onClick={() => setAudience('nearby')}>
            附近的人
          </Chip>
          <Chip sm selected={audience === 'friends'} onClick={() => setAudience('friends')}>
            只有好友
          </Chip>
        </div>

        {options.length === 0 ? <p className="cap">今天太晚了，明天再約</p> : null}
        <button
          type="button"
          className="b coral full"
          disabled={untilAt === null || saving}
          onClick={submit}
        >
          {active ? '更新' : '開始想約飯'}
        </button>
        {active ? (
          <button
            type="button"
            className="b line full"
            disabled={saving}
            onClick={() => end.mutate()}
          >
            結束想約飯
          </button>
        ) : null}
      </div>
      {message === null ? null : (
        <div className="bm-toast" role="status">
          {message}
        </div>
      )}
    </>
  );
}
