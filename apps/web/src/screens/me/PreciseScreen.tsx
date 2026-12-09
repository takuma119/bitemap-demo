/**
 * 分享精確位置 (`screens.md` §3 precise, `rules.md` §3.7): pick friends, pick a
 * duration, tick the consent box once per share, then `precise.start`.
 */
import {
  PRECISE_SHARE_MAX_TARGETS,
  PRECISE_SHARE_MIN_FRIENDSHIP_MS,
  type PreciseDuration,
} from '@bitemap/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useBack } from '../../app/useBack';
import { useTRPC } from '../../lib/trpc';
import { Creature, Icon } from '../../ui';

const DURATIONS: Array<{ value: PreciseDuration; label: string }> = [
  { value: '15m', label: '15 分鐘' },
  { value: '1h', label: '1 小時' },
  { value: '8h', label: '8 小時' },
];

/** `precise?meal=<id>` from a meal screen preselects 到飯局結束 (§3). */
const MEAL_DURATION: { value: PreciseDuration; label: string } = {
  value: 'meal',
  label: '到飯局結束',
};

const EXPLANATION = [
  '只有你選的好友看得到，陌生人永遠看不到。',
  '只在 BiteMap 開著時更新；關掉後，他們看到的是你最後的位置和時間。',
  '在隱私區裡不會顯示精確位置（可在下方更改）。',
  '對方可能截圖或轉告別人，請只分享給你信任的人。',
  '沒有人可以要求你分享。如果有人逼你，這是你的錯，安全中心有求助管道。',
];

export function PreciseScreen() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const location = useLocation();
  const mealId = new URLSearchParams(location.search).get('meal');
  const back = useBack(
    mealId !== null ? `/meal-chat?id=${encodeURIComponent(mealId)}` : '/visibility',
  );

  const [selected, setSelected] = useState<string[]>([]);
  const [duration, setDuration] = useState<PreciseDuration>(mealId === null ? '1h' : 'meal');
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const session = useQuery({ ...trpc.auth.session.queryOptions(), retry: false });
  const signedIn = session.data != null;
  const friends = useQuery({
    ...trpc.friends.list.queryOptions(),
    enabled: signedIn,
    retry: false,
  });

  useEffect(() => {
    if (message === null) return undefined;
    const timer = window.setTimeout(() => setMessage(null), 2_500);
    return () => window.clearTimeout(timer);
  }, [message]);

  const start = useMutation(
    trpc.precise.start.mutationOptions({
      onSuccess: () => {
        void queryClient.invalidateQueries({ queryKey: trpc.precise.active.queryKey() });
        void navigate('/visibility', { state: { toast: '開始分享位置' } });
      },
      onError: (error) => setMessage(error.message),
    }),
  );

  const toggleFriend = (userId: string) => {
    setSelected((current) => {
      if (current.includes(userId)) return current.filter((id) => id !== userId);
      if (current.length >= PRECISE_SHARE_MAX_TARGETS) {
        setMessage(`最多 ${PRECISE_SHARE_MAX_TARGETS} 人`);
        return current;
      }
      return [...current, userId];
    });
  };

  const submit = () => {
    if (!consent || selected.length === 0 || start.isPending) return;
    if (duration === 'meal' && mealId === null) return;
    start.mutate({
      friendIds: selected,
      duration,
      consent: true,
      ...(duration === 'meal' && mealId !== null ? { mealId } : {}),
    });
  };

  const rows = friends.data?.items ?? [];
  const eligible = (since: number) => now - since >= PRECISE_SHARE_MIN_FRIENDSHIP_MS;

  return (
    <div className="modal bot anim-up pr bm-precise-sheet" role="dialog" aria-label="分享精確位置">
      <div className="m-hd">
        <button type="button" className="rb" aria-label="關閉" onClick={back}>
          <Icon name="x" />
        </button>
        <div className="hd-t">分享精確位置</div>
        <span />
      </div>

      <div className="pr-info">
        <p className="lead">
          你選的好友會在地圖上看到你的即時位置（誤差約 10–50 公尺），直到時間到或你按停止。
        </p>
        {EXPLANATION.map((line) => (
          <p key={line}>・{line}</p>
        ))}
      </div>

      <div className="pr-g">
        <span className="lab">分享給誰</span>
        {rows.length === 0 ? (
          <p className="muted">
            還沒有好友可以分享{' '}
            <button type="button" className="link" onClick={() => void navigate('/friends')}>
              好友
            </button>
          </p>
        ) : (
          <div className="chips">
            {rows.map((friend) => {
              const disabled = !eligible(friend.since);
              return (
                <button
                  key={friend.userId}
                  type="button"
                  className={selected.includes(friend.userId) ? 'chip on' : 'chip'}
                  aria-pressed={selected.includes(friend.userId)}
                  disabled={disabled}
                  data-friend-id={friend.userId}
                  onClick={() => toggleFriend(friend.userId)}
                >
                  <Creature
                    species={friend.species}
                    colour={friend.colour}
                    hat={friend.hat}
                    acc={friend.acc}
                    size={22}
                  />
                  {friend.displayName}
                </button>
              );
            })}
          </div>
        )}
        <small className="pr-hint">
          最多 {PRECISE_SHARE_MAX_TARGETS} 人。成為好友滿 24 小時後才能分享。
        </small>
      </div>

      <div className="pr-g">
        <span className="lab">分享多久</span>
        <div className="chips">
          {(mealId === null ? DURATIONS : [MEAL_DURATION, ...DURATIONS]).map((option) => (
            <button
              key={option.value}
              type="button"
              className={duration === option.value ? 'chip sm on' : 'chip sm'}
              aria-pressed={duration === option.value}
              data-duration={option.value}
              onClick={() => setDuration(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>

      <button
        type="button"
        className={consent ? 'chk on' : 'chk'}
        aria-pressed={consent}
        onClick={() => setConsent((current) => !current)}
      >
        <span className="bx">
          <Icon name="check" className="ic-s" />
        </span>
        我了解，只分享給我信任的人
      </button>

      <button
        type="button"
        className="b coral full"
        disabled={!consent || selected.length === 0 || start.isPending}
        onClick={submit}
      >
        開始分享
      </button>

      {message === null ? null : (
        <div className="bm-toast" role="status">
          {message}
        </div>
      )}
    </div>
  );
}
