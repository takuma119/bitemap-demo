/**
 * 第一次打招呼 (`screens.md` §3): the only way into a DM with a stranger. The
 * message is a request the recipient sees under their send-day alias; names
 * are revealed only after they accept (`rules.md` §6).
 */
import {
  MESSAGE_REQUEST_MAX_CHARS,
  formatHHMM,
  taipeiMinute,
  type AwayIntent,
  type GhostCard,
} from '@bitemap/shared';
import { QueryClientContext, useMutation, useQuery } from '@tanstack/react-query';
import { useContext, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import { useSession } from '../../app/useSession';
import { useTRPC } from '../../lib/trpc';
import { Creature, Icon, Modal } from '../../ui';
import { queueIntentToast } from '../map/useMyIntent';
import { foodZh, intentFoodTime } from './labels';

function prefillFor(intent: AwayIntent | null): string {
  if (intent === null || intent.foodKey === 'any') return '嗨！一起吃飯嗎？';
  const time = formatHHMM(taipeiMinute(intent.untilAt));
  return `嗨！我也想吃${foodZh(intent.foodKey)}，${time} 前一起嗎？`;
}

function suggestionsFor(intent: AwayIntent | null): string[] {
  const first =
    intent === null || intent.foodKey === 'any' ? '我也想吃' : `我也想吃${foodZh(intent.foodKey)}`;
  return [first, '剛下課，一起吃？', '可以併桌嗎？'];
}

export function WaveScreen() {
  const client = useContext(QueryClientContext);
  return client === undefined ? <p className="muted bm-placeholder">WP 待做</p> : <ConnectedWave />;
}

function ConnectedWave() {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const location = useLocation();
  const ghostId = new URLSearchParams(location.search).get('g');
  const { ready, session } = useSession();
  const enabled = ghostId !== null && ready && session !== null && session.onboardingDone;

  const card = useQuery({
    ...trpc.people.ghost.queryOptions({ ghostId: ghostId ?? '' }),
    enabled,
    retry: false,
  });

  const close = () => {
    if (location.key !== 'default') {
      void navigate(-1);
    } else {
      void navigate('/');
    }
  };

  const ghost = card.data;
  const body = ghost === undefined ? null : <WaveForm ghost={ghost} onClose={close} />;
  return (
    body ?? (
      <Modal bot animUp className="bm-wave">
        <div className="m-hd">
          <button type="button" className="rb" aria-label="關閉" onClick={close}>
            <Icon name="x" />
          </button>
          <div className="hd-t">傳訊息</div>
          <span />
        </div>
      </Modal>
    )
  );
}

function WaveForm({ ghost, onClose }: { ghost: GhostCard; onClose: () => void }) {
  const trpc = useTRPC();
  const navigate = useNavigate();
  const intent = ghost.intent;
  const [text, setText] = useState(() => prefillFor(intent));
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (message === null) return undefined;
    const timer = window.setTimeout(() => setMessage(null), 2600);
    return () => window.clearTimeout(timer);
  }, [message]);

  const send = useMutation(
    trpc.requests.send.mutationOptions({
      onSuccess: () => {
        queueIntentToast('已送出，等對方接受');
        void navigate('/', { replace: true });
      },
      onError: (error) => setMessage(error.message),
    }),
  );

  const trimmed = text.trim();
  return (
    <>
      <Modal bot animUp className="bm-wave">
        <div className="m-hd">
          <button type="button" className="rb" aria-label="關閉" onClick={onClose}>
            <Icon name="x" />
          </button>
          <div className="hd-t">傳訊息</div>
          <span />
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="tile l">
            <Creature species={ghost.species} colour={ghost.colour} hat={ghost.hat} size={62} />
          </span>
          <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <b style={{ fontSize: 17 }}>{ghost.alias}</b>
            <small className="muted">
              {intent === null ? '想找人吃飯' : intentFoodTime(intent)}
            </small>
          </span>
        </div>

        <div
          style={{
            border: '1.5px solid var(--c-line)',
            borderRadius: 16,
            padding: '12px 14px',
            background: 'var(--c-card)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <textarea
            id="w-text"
            rows={3}
            maxLength={MESSAGE_REQUEST_MAX_CHARS}
            value={text}
            onChange={(event) => setText(event.target.value)}
            aria-label="訊息內容"
            style={{
              border: 0,
              outline: 0,
              resize: 'none',
              background: 'none',
              fontSize: 16,
              lineHeight: 1.45,
              color: 'var(--c-ink)',
            }}
          />
          <small className="faint" style={{ alignSelf: 'flex-end' }}>
            {text.length}/{MESSAGE_REQUEST_MAX_CHARS}
          </small>
        </div>

        <div className="chips">
          {suggestionsFor(intent).map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="chip sm"
              onClick={() => setText(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>

        <button
          type="button"
          className="b coral full"
          disabled={trimmed === '' || send.isPending}
          onClick={() => send.mutate({ ghostId: ghost.ghostId, body: trimmed })}
        >
          送出訊息請求
        </button>
        <p className="cap">對方接受後才能繼續聊，也才看得到彼此的名字</p>
      </Modal>
      {message === null ? null : (
        <div className="bm-toast" role="status">
          {message}
        </div>
      )}
    </>
  );
}
