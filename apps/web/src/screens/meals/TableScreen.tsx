/**
 * 開放飯局 (`screens.md` §2 table, `rules.md` §8.7): the host's card and rules,
 * the anonymous seats, the 見面之前 acknowledgement once, and the join request
 * whose approval lands me in the meal as a named member.
 */
import type { MealTableOutput, TasteTag } from '@bitemap/shared';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { Button, Creature, Icon, Modal, Page, RoundButton, Scrim, Skeleton, Tag } from '../../ui';
import { confirmInApp } from '../../ui/confirmInApp';
import { isParity } from '../onboarding/parity';
import { tasteZh, titleZh } from '../people/labels';
import { meetClock, useToast } from './meal-shared';
import { tableJoinButton, type TableJoinButton } from './table-action';
import { useMealIdParam, useTable } from './useMeal';

/** The v5 sheet's three promises before meeting a stranger. */
const MEET_RULES = [
  '在公開的地方見面',
  '加入後才看得到名字和聊天',
  'LINE ID 會先隱藏，一起蓋章後才顯示',
] as const;

function errorText(error: unknown): string {
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.length > 0 ? message : '發生錯誤，請再試一次';
}

/** The host card: creature, alias-or-name, title, reliability and 主揪. */
function HostCard({ table }: { table: MealTableOutput }): ReactNode {
  const host = table.host;
  return (
    <div className="card bm-table-host">
      <span className="tile l">
        <Creature
          species={host.species}
          colour={host.colour}
          hat={host.hat}
          acc={host.acc}
          size={62}
        />
      </span>
      <span className="tx">
        <b>{host.name}</b>
        <small className="muted">
          {titleZh(host.titleKey)}
          {host.reliability === null
            ? null
            : ` · 赴約 ${host.reliability.arrived}/${host.reliability.total}`}
          {host.sameSchool ? (
            <>
              {' · '}
              <Icon name="cap" className="ic-s" /> 同校
            </>
          ) : null}
        </small>
      </span>
      <Tag variant="ink">主揪</Tag>
    </div>
  );
}

/** One seat: the host, an anonymous member, or a dashed empty place. */
function Seat({
  species,
  colour,
  label,
  empty = false,
}: {
  species?: MealTableOutput['seats'][number]['species'];
  colour?: MealTableOutput['seats'][number]['colour'];
  label: string;
  empty?: boolean;
}): ReactNode {
  return (
    <span className={empty ? 'bm-table-seat empty' : 'bm-table-seat'}>
      {empty || species === undefined ? (
        <Icon name="plus" />
      ) : (
        <Creature species={species} colour={colour} size={40} />
      )}
      {label}
    </span>
  );
}

export function TableScreen(): ReactNode {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const mealId = useMealIdParam();
  const back = useBack('/meals-home');
  const tableQuery = useTable(mealId);
  const { toast, showToast } = useToast();
  const [localStatus, setLocalStatus] = useState<MealTableOutput['myStatus'] | null>(null);
  const [ackOpen, setAckOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [continueBrowsing, setContinueBrowsing] = useState(false);

  const ack = useMutation(trpc.meals.ackTableRules.mutationOptions());
  const requestJoin = useMutation(trpc.meals.requestJoin.mutationOptions());

  const table = tableQuery.data;
  // A refetched table (the host's decision) is authoritative; the local value
  // only fills the gap until `meal.changed` brings it back.
  const status: MealTableOutput['myStatus'] =
    table === undefined || table.myStatus === 'none' ? (localStatus ?? 'none') : table.myStatus;
  const button: TableJoinButton =
    table === undefined
      ? { label: '我也要加入', disabled: true, variant: 'coral' }
      : tableJoinButton({ myStatus: status, eligibility: table.eligibility });

  // Approved (or already a member): the meal screen owns the rest (§8.7).
  useEffect(() => {
    if (table === undefined || status !== 'joined' || continueBrowsing) return;
    void navigate(`/meal?id=${encodeURIComponent(table.id)}`, { replace: true });
  }, [table, status, continueBrowsing, navigate]);

  const afterJoin = async (joined: boolean, id: string) => {
    if (!joined) return;
    const browse = await confirmInApp({
      title: '已加入飯局',
      description: '要繼續瀏覽餐廳資訊嗎？',
      confirmLabel: '繼續找店',
      cancelLabel: '查看飯局',
    });
    if (browse) {
      setContinueBrowsing(true);
      void navigate('/map-half?focus=search');
    } else {
      void navigate(`/meal?id=${encodeURIComponent(id)}`);
    }
  };

  if (mealId === null || tableQuery.isError) {
    return (
      <Page title="開放飯局" onBack={back}>
        <span className="muted">找不到飯局</span>
      </Page>
    );
  }

  if (table === undefined) {
    return (
      <Page title="開放飯局" onBack={back}>
        {tableQuery.data === undefined && !isParity() ? (
          <Skeleton lines={4} height={52} radius={14} />
        ) : (
          <span className="muted">載入中…</span>
        )}
      </Page>
    );
  }

  const joinNow = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await requestJoin.mutateAsync({ id: table.id });
      setLocalStatus(result.status);
      await afterJoin(result.status === 'joined', table.id);
    } catch (error) {
      showToast(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const onJoin = () => {
    if (button.disabled || busy) return;
    if (table.ackNeeded && !acknowledged) {
      setAckOpen(true);
      return;
    }
    void joinNow();
  };

  const confirmAck = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      await ack.mutateAsync({});
      setAcknowledged(true);
      const result = await requestJoin.mutateAsync({ id: table.id });
      setLocalStatus(result.status);
      await afterJoin(result.status === 'joined', table.id);
      setAckOpen(false);
    } catch (error) {
      showToast(errorText(error));
    } finally {
      setBusy(false);
    }
  };

  const emptySeats = Math.max(0, table.capacity - table.seats.length);
  const ruleTags: ReactNode[] = [];
  if (table.rules.approvalRequired)
    ruleTags.push(
      <Tag key="approval" variant="sky">
        需要我同意
      </Tag>,
    );
  if (table.rules.womenOnly)
    ruleTags.push(
      <Tag key="women" variant="sky">
        限女生
      </Tag>,
    );
  if (table.rules.sameSchoolOnly)
    ruleTags.push(
      <Tag key="school" variant="sky">
        同校
      </Tag>,
    );
  const openMenu = () => {
    void navigate(`/meal-menu?id=${encodeURIComponent(table.id)}`);
  };

  return (
    <>
      <Page
        title="開放飯局"
        onBack={back}
        right={
          status === 'joined' ? (
            <RoundButton icon="dots" label="更多" onClick={openMenu} />
          ) : undefined
        }
        foot={
          <>
            <Button
              variant={button.variant}
              full
              disabled={button.disabled || busy}
              onClick={onJoin}
            >
              {button.label}
            </Button>
            <p className="cap">加入後，大家會看到你的名字和食靈</p>
          </>
        }
      >
        <HostCard table={table} />

        {table.host.tasteTags.length > 0 ? (
          <div className="chips">
            {table.host.tasteTags.map((key) => (
              <Tag key={key}>{tasteZh(key as TasteTag)}</Tag>
            ))}
          </div>
        ) : null}

        <div className="card">
          <div className="bm-table-meet">
            <b>{`${meetClock(table.meetAt)} · ${table.meetLabel}集合`}</b>
            <b className="bm-table-count">{`${table.joinedCount}/${table.capacity} 人`}</b>
          </div>
          <span className="muted bm-table-place">{table.placeName ?? '見面再決定吃什麼'}</span>
          <div className="bm-table-seats">
            {table.seats.map((seat, index) => (
              <Seat
                key={`seat-${index}`}
                species={seat.species}
                colour={seat.colour}
                label={index === 0 ? '主揪' : '匿名食靈'}
              />
            ))}
            {Array.from({ length: emptySeats }, (_, index) => (
              <Seat key={`empty-${index}`} label="空位" empty />
            ))}
          </div>
          {ruleTags.length > 0 ? <div className="chips">{ruleTags}</div> : null}
        </div>
      </Page>

      {ackOpen ? (
        <>
          <Scrim onClick={() => setAckOpen(false)} />
          <Modal bot notab animUp>
            <h2 className="big-t" style={{ fontSize: 24 }}>
              見面之前
            </h2>
            <div className="bm-table-ack-rules">
              {MEET_RULES.map((rule, index) => (
                <div className="bm-table-ack-rule" key={rule}>
                  <span className="bm-table-ack-num">{index + 1}</span>
                  {rule}
                </div>
              ))}
            </div>
            <Button variant="coral" full disabled={busy} onClick={() => void confirmAck()}>
              我知道了，加入
            </Button>
          </Modal>
        </>
      ) : null}

      {toast === null ? null : (
        <div className="bm-toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
