/** 美食名片 (WP5.5): my card or a friend's card, plus client-side 月食記 share. */
import { TASTE_TAGS, TITLES, type TasteTag, type TitleKey } from '@bitemap/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { isParity } from '../onboarding/parity';
import { Creature, Icon, Page, Skeleton } from '../../ui';
import { renderMonthRecapImage, shareOrDownloadMonthRecap } from './monthRecapImage';

function titleLabel(key: TitleKey): string {
  return TITLES.find((t) => t.key === key)?.zh ?? '';
}

function tasteLabel(key: TasteTag): string {
  return TASTE_TAGS.find((t) => t.key === key)?.zh ?? key;
}

export function BiteCardScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const back = useBack('/me');
  const [params] = useSearchParams();
  const targetUserId = params.get('userId');
  const [mode, setMode] = useState<'me' | 'friend'>(targetUserId === null ? 'me' : 'friend');
  const [pickedFriendId, setPickedFriendId] = useState<string | null>(targetUserId);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [sharing, setSharing] = useState(false);

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const signedIn = session.data?.onboardingDone === true;

  const friendsQuery = useQuery({
    ...trpc.friends.list.queryOptions(),
    retry: false,
    enabled: signedIn,
  });

  const sortedFriends = useMemo(() => {
    const items = friendsQuery.data?.items ?? [];
    return [...items].sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-Hant'));
  }, [friendsQuery.data?.items]);

  const activeFriend =
    sortedFriends.find((f) => f.userId === pickedFriendId) ?? sortedFriends[0] ?? null;

  const cardInput = mode === 'friend' && activeFriend ? { userId: activeFriend.userId } : undefined;
  const cardQuery = useQuery({
    ...trpc.me.card.queryOptions(cardInput),
    retry: false,
    enabled: signedIn,
  });

  const meQuery = useQuery({
    ...trpc.me.get.queryOptions(),
    retry: false,
    enabled: signedIn,
  });

  const onShareRecap = async () => {
    if (sharing) return;
    setSharing(true);
    try {
      const recap = await queryClient.fetchQuery(trpc.me.monthRecap.queryOptions());
      const creature = meQuery.data
        ? {
            species: meQuery.data.species,
            colour: meQuery.data.colour,
            hat: meQuery.data.hat,
            acc: meQuery.data.acc,
          }
        : {
            species: cardQuery.data?.species ?? 'pig',
            colour: cardQuery.data?.colour ?? 'orig',
            hat: cardQuery.data?.hat ?? null,
            acc: cardQuery.data?.acc ?? null,
          };
      const blob = await renderMonthRecapImage(recap, creature);
      await shareOrDownloadMonthRecap(blob, recap.month);
    } finally {
      setSharing(false);
    }
  };

  if (session.data === null) {
    return (
      <Page title="美食名片" hasTab onBack={back}>
        <span className="muted">請先登入</span>
      </Page>
    );
  }

  if (cardQuery.isPending) {
    return (
      <Page title="美食名片" hasTab onBack={back}>
        {cardQuery.data === undefined && !isParity() ? (
          <Skeleton lines={4} height={52} radius={14} />
        ) : (
          <span className="muted">載入中…</span>
        )}
      </Page>
    );
  }

  if (cardQuery.isError || cardQuery.data === undefined) {
    return (
      <Page title="美食名片" hasTab onBack={back}>
        <span className="muted">載入失敗，請再試一次</span>
      </Page>
    );
  }

  const card = cardQuery.data;
  const stats = [
    [String(card.stats.stamps), '印章'],
    [String(card.stats.cuisines), '料理'],
    [String(card.stats.meals), '成局'],
  ] as const;

  return (
    <Page title="美食名片" hasTab onBack={back}>
      <div className="seg">
        <button
          type="button"
          className={mode === 'me' ? 'on' : undefined}
          onClick={() => {
            setMode('me');
            setPickerOpen(false);
          }}
        >
          我的
        </button>
        <button
          type="button"
          className={mode === 'friend' ? 'on' : undefined}
          disabled={sortedFriends.length === 0}
          onClick={() => {
            if (mode !== 'friend') {
              setMode('friend');
              if (sortedFriends.length > 1) setPickerOpen(true);
            } else if (sortedFriends.length > 1) {
              setPickerOpen((open) => !open);
            }
          }}
        >
          {activeFriend?.displayName ?? '好友'}
        </button>
      </div>

      {mode === 'friend' && pickerOpen && sortedFriends.length > 1 ? (
        <div className="chips bm-bitecard-picker" role="listbox" aria-label="選擇好友">
          {sortedFriends.map((friend) => (
            <button
              key={friend.userId}
              type="button"
              role="option"
              aria-selected={activeFriend?.userId === friend.userId}
              className={`chip sm${activeFriend?.userId === friend.userId ? ' on' : ''}`}
              onClick={() => {
                setPickedFriendId(friend.userId);
                setPickerOpen(false);
              }}
            >
              {friend.displayName}
            </button>
          ))}
        </div>
      ) : null}

      <div
        className="card"
        style={{
          background: 'linear-gradient(160deg, var(--c-coral-soft), var(--c-card) 45%)',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <small className="muted" style={{ fontWeight: 650 }}>
            BiteMap 美食名片
          </small>
          <span className="tag butter">Lv.{card.level}</span>
        </div>

        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <span
            style={{
              width: 78,
              height: 78,
              borderRadius: '50%',
              border: '3px solid var(--c-leaf)',
              background: 'var(--c-card)',
              display: 'grid',
              placeItems: 'end center',
              overflow: 'hidden',
              flex: 'none',
            }}
          >
            <Creature
              species={card.species}
              colour={card.colour}
              hat={card.hat}
              acc={card.acc}
              size={76}
              style={{ marginBottom: -6 }}
            />
          </span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <b style={{ font: '400 26px/1.1 var(--f-disp)' }}>{card.displayName}</b>
            <small className="muted">
              @{card.handle}
              {card.school !== null ? (
                <>
                  {' · '}
                  <Icon name="cap" className="ic-s" /> {card.school}
                </>
              ) : null}
            </small>
            <b style={{ color: 'var(--c-butter-text)', fontSize: 14 }}>
              Lv.{card.level} {titleLabel(card.titleKey)}
            </b>
          </span>
        </div>

        <div className="chips">
          {card.tasteTags.slice(0, 3).map((tag) => (
            <span key={tag} className="tag">
              {tasteLabel(tag)}
            </span>
          ))}
        </div>

        <div
          className="hr"
          style={{ borderTop: '1px dashed var(--c-line-2)', background: 'none' }}
        />

        <div
          style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', textAlign: 'center' }}
        >
          {stats.map(([n, t]) => (
            <span key={t}>
              <b style={{ font: '400 26px/1.1 var(--f-disp)', display: 'block' }}>{n}</b>
              <small className="muted">{t}</small>
            </span>
          ))}
        </div>
      </div>

      <button
        type="button"
        className="b coral full"
        disabled={sharing}
        onClick={() => void onShareRecap()}
      >
        <Icon name="share" className="ic-s" />
        {sharing ? '產生中…' : '分享月食記'}
      </button>
      <p className="cap">陌生人只看得到料理標籤</p>
    </Page>
  );
}
