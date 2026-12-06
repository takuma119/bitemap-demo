/**
 * 編輯資訊 (`rules.md` §21.2, `screens.md` §7): fields, position, price, weekly
 * hours, 歇業, 最近修改 with 還原, and the creator's 刪除這家店.
 */
import { CUISINES, PLACE_NAME_MAX_CHARS, latLng, normalizeHours, taipeiDay } from '@bitemap/shared';
import type { CuisineKey, PlaceEditChanges, PlaceHistoryItem, WeeklyHours } from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { Chip, Field, Page, foodIconUrl } from '../../ui';
import { cuisineZh, priceLabel } from '../map/browse';
import { HoursEditor } from './HoursEditor';
import { contribErrorMessage } from './errors';
import { fieldZh, formatEditValue } from './format';
import { hoursSummary } from './hoursRows';
import { PRICE_BANDS, bandOf, rangeOf, type PriceBandKey } from './priceBands';

function dayOf(at: number): string {
  const [, month, day] = taipeiDay(at).split('-');
  return `${Number(month)}/${Number(day)}`;
}

function sameHours(a: WeeklyHours, b: WeeklyHours): boolean {
  if (a === null || b === null) return a === b;
  return JSON.stringify(normalizeHours(a)) === JSON.stringify(normalizeHours(b));
}

function hoursInput(hours: WeeklyHours) {
  return hours === null ? null : hours.map((interval) => ({ ...interval }));
}

function HistoryRow({
  item,
  onRevert,
}: {
  item: PlaceHistoryItem;
  onRevert: (editId: string) => void;
}) {
  return (
    <div className="bm-history-row">
      <div className="bm-history-main">
        <b>{fieldZh(item.field)}</b>
        <span className="muted">
          {formatEditValue(item.field, item.oldValue)}
          {' → '}
          {formatEditValue(item.field, item.newValue)}
        </span>
        <small className="muted">{`${item.byName} · ${dayOf(item.at)}`}</small>
      </div>
      {item.reverted ? (
        <span className="tag">已還原</span>
      ) : item.canRevert ? (
        <button type="button" className="link u" onClick={() => onRevert(item.editId)}>
          還原
        </button>
      ) : null}
    </div>
  );
}

export function PlaceEditScreen() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { ready, session } = useSession();
  const id = new URLSearchParams(location.search).get('id');

  const detail = useQuery({
    ...trpc.places.get.queryOptions({ id: id ?? '' }),
    enabled: id !== null,
    retry: false,
  });
  const history = useQuery({
    ...trpc.places.history.queryOptions({ id: id ?? '' }),
    enabled: id !== null && session !== null,
    retry: false,
  });

  const [name, setName] = useState('');
  const [category, setCategory] = useState<CuisineKey | null>(null);
  const [priceMin, setPriceMin] = useState<number | null>(null);
  const [priceMax, setPriceMax] = useState<number | null>(null);
  const [hours, setHours] = useState<WeeklyHours>(null);
  const [position, setPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    if (loaded.current || detail.data === undefined) return;
    loaded.current = true;
    const place = detail.data;
    setName(place.name);
    setCategory(place.category);
    setPriceMin(place.priceMin);
    setPriceMax(place.priceMax);
    setHours(place.hours);
    const state = latLng.safeParse(location.state);
    setPosition(state.success ? state.data : { lat: place.lat, lng: place.lng });
  }, [detail.data, location.state]);

  useEffect(() => {
    if (toast === null) return undefined;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: [['places', 'get']] }),
      queryClient.invalidateQueries({ queryKey: [['places', 'history']] }),
    ]);
  };

  const edit = useMutation(trpc.places.edit.mutationOptions());
  const revert = useMutation(trpc.places.revertEdit.mutationOptions());
  const remove = useMutation(trpc.places.remove.mutationOptions());

  const backToCard = () => {
    if (id !== null) {
      void navigate(`/map-place?id=${encodeURIComponent(id)}`);
    } else {
      void navigate('/');
    }
  };

  const save = () => {
    if (id === null || detail.data === undefined || position === null) return;
    const place = detail.data;
    const changes: PlaceEditChanges = {};
    if (name.trim() !== place.name) changes.name = name.trim();
    if (category !== null && category !== place.category) changes.category = category;
    if (position.lat !== place.lat || position.lng !== place.lng) {
      changes.lat = position.lat;
      changes.lng = position.lng;
    }
    if (priceMin !== place.priceMin || priceMax !== place.priceMax) {
      changes.priceMin = priceMin;
      changes.priceMax = priceMax;
    }
    if (!sameHours(hours, place.hours)) changes.hours = hoursInput(hours);
    if (Object.keys(changes).length === 0) {
      setToast('沒有修改');
      return;
    }
    edit.mutate(
      { id, changes },
      {
        onSuccess: (data) => {
          void (async () => {
            await invalidate();
            if (data.held) {
              setToast('修改已送出，審核後生效');
              return;
            }
            backToCard();
          })();
        },
        onError: (error) =>
          setToast(contribErrorMessage(error, { 'daily-limit': '今天的修改次數已達上限' })),
      },
    );
  };

  const changeStatus = (status: 'active' | 'closed') => {
    if (id === null) return;
    edit.mutate(
      { id, changes: { status } },
      {
        onSuccess: (data) => {
          void invalidate();
          if (data.held) {
            setToast('修改已送出，審核後生效');
          } else if (status === 'closed') {
            setToast(
              data.closeVotes !== null && data.closeVotes < 2
                ? '已記下，再一位使用者回報就會標成歇業'
                : '已標成歇業',
            );
          } else {
            setToast('已重新營業');
          }
        },
        onError: (error) =>
          setToast(contribErrorMessage(error, { 'daily-limit': '今天的修改次數已達上限' })),
      },
    );
  };

  const doRevert = (editId: string) => {
    revert.mutate(
      { editId },
      {
        onSuccess: () => {
          void invalidate();
          setToast('已還原');
        },
        onError: (error) => setToast(contribErrorMessage(error)),
      },
    );
  };

  const doRemove = () => {
    if (id === null) return;
    remove.mutate(
      { id },
      {
        onSuccess: () => {
          setConfirmRemove(false);
          void invalidate();
          void navigate('/');
        },
        onError: (error) => {
          setConfirmRemove(false);
          setToast(contribErrorMessage(error));
        },
      },
    );
  };

  if (!ready) {
    return (
      <Page title="編輯資訊" onBack={backToCard}>
        <span className="muted">載入中…</span>
      </Page>
    );
  }

  if (session === null) {
    return (
      <Page title="編輯資訊" onBack={backToCard}>
        <Card>
          <span className="muted">請先登入才能編輯店家資訊。</span>
          <button
            type="button"
            className="b coral full"
            onClick={() => void navigate('/onboard-phone')}
          >
            登入
          </button>
        </Card>
      </Page>
    );
  }

  if (id === null || detail.isError) {
    return (
      <Page title="編輯資訊" onBack={() => void navigate('/')}>
        <span className="muted">找不到這家店</span>
      </Page>
    );
  }

  if (detail.isPending || detail.data === undefined) {
    return (
      <Page title="編輯資訊" onBack={backToCard}>
        <span className="muted">載入中…</span>
      </Page>
    );
  }

  const place = detail.data;
  const band = bandOf(priceMin, priceMax);
  const priceText = priceLabel(priceMin, priceMax);

  const chooseBand = (key: PriceBandKey) => {
    if (band === key) {
      setPriceMin(null);
      setPriceMax(null);
      return;
    }
    const range = rangeOf(key);
    setPriceMin(range.min);
    setPriceMax(range.max ?? null);
  };

  return (
    <Page
      title="編輯資訊"
      onBack={backToCard}
      foot={
        <button type="button" className="b coral full" disabled={edit.isPending} onClick={save}>
          儲存
        </button>
      }
    >
      <div className="card">
        <div className="q-h">
          <b>店名</b>
          <span className="ans">{`${name.length}/${PLACE_NAME_MAX_CHARS}`}</span>
        </div>
        <Field
          id="pe-name"
          maxLength={PLACE_NAME_MAX_CHARS}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>

      <div className="card">
        <div className="q-h">
          <b>吃什麼</b>
          <span className="ans">{category === null ? '未選' : cuisineZh(category)}</span>
        </div>
        <div className="chips">
          {CUISINES.map((entry) => (
            <Chip
              key={entry.key}
              selected={category === entry.key}
              onClick={() => setCategory(entry.key)}
            >
              <img className="fi" src={foodIconUrl(entry.key)} alt="" draggable={false} />
              {entry.zh}
            </Chip>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="q-h">
          <b>位置</b>
          <span className="ans">
            {position === null ? '—' : `${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`}
          </span>
        </div>
        <button
          type="button"
          className="b line full"
          onClick={() => {
            if (id === null || position === null) return;
            void navigate(
              `/place-pin?id=${encodeURIComponent(id)}&lat=${position.lat}&lng=${position.lng}`,
            );
          }}
        >
          調整位置
        </button>
        <span className="muted">一次最多移動 50 公尺。</span>
      </div>

      <div className="card">
        <div className="q-h">
          <b>價位</b>
          <span className="ans">{priceText ?? '不限'}</span>
        </div>
        <div className="chips">
          {PRICE_BANDS.map((entry) => (
            <Chip
              key={entry.key}
              selected={band === entry.key}
              onClick={() => chooseBand(entry.key)}
            >
              {entry.label}
            </Chip>
          ))}
        </div>
      </div>

      <div className="card">
        <div className="q-h">
          <b>營業時間</b>
          <span className="ans">{hoursSummary(hours)}</span>
        </div>
        <HoursEditor hours={hours} onChange={setHours} />
      </div>

      <div className="card">
        <div className="q-h">
          <b>營業狀態</b>
        </div>
        {place.status === 'closed' ? (
          <button
            type="button"
            className="b line full"
            disabled={edit.isPending}
            onClick={() => changeStatus('active')}
          >
            重新營業
          </button>
        ) : (
          <button
            type="button"
            className="b line full"
            disabled={edit.isPending}
            onClick={() => changeStatus('closed')}
          >
            回報歇業
          </button>
        )}
        <span className="muted">需要兩位使用者回報，店家才會標成歇業。</span>
      </div>

      <div className="card">
        <div className="q-h">
          <b>最近修改</b>
          {history.isFetching ? <span className="muted">更新中…</span> : null}
        </div>
        {history.data === undefined || history.data.items.length === 0 ? (
          <span className="muted">還沒有人修改過</span>
        ) : (
          <div className="bm-history">
            {history.data.items.map((item) => (
              <HistoryRow key={item.editId} item={item} onRevert={doRevert} />
            ))}
          </div>
        )}
      </div>

      {place.canRemove ? (
        <button type="button" className="link bm-danger" onClick={() => setConfirmRemove(true)}>
          刪除這家店
        </button>
      ) : null}

      {confirmRemove ? (
        <>
          <div className="scrim" onClick={() => setConfirmRemove(false)} />
          <div className="modal mid bm-confirm" role="dialog" aria-label="刪除這家店">
            <h2 className="big-t" style={{ fontSize: 22 }}>
              刪除這家店？
            </h2>
            <span className="muted">刪除後就不會出現在地圖和搜尋結果。</span>
            <div className="b2">
              <button type="button" className="b line" onClick={() => setConfirmRemove(false)}>
                取消
              </button>
              <button
                type="button"
                className="b coral"
                disabled={remove.isPending}
                onClick={doRemove}
              >
                刪除
              </button>
            </div>
          </div>
        </>
      ) : null}

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </Page>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <div className="card">{children}</div>;
}
