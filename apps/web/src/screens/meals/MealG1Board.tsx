/**
 * G1 (`暖紙報刊感`) pieces of the 飯局 screen: the masthead, the candidate vote
 * board and the pinned chat bar. Pure presentation — `MealScreen` owns the data
 * and the mutations, so these components stay testable and layout-only.
 */
import { type MealMemberView, type MealView } from '@bitemap/shared';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import type { ReactNode } from 'react';

import { useTRPC } from '../../lib/trpc';
import { Creature, Icon, Tile } from '../../ui';
import { chatClock } from '../chat/time';
import { meetDayLabel, useNow } from './meal-shared';

export interface MealG1HeaderProps {
  meal: MealView;
  isHost: boolean;
  statusLabel: string;
  statusKind: 'choosing' | 'decided' | 'done' | 'ended';
  onRenameClick: () => void;
  onInviteClick: () => void;
  onShareClick: () => void;
}

/** Masthead: status line, editable title, when/where and the roster bar. */
export function MealG1Header({
  meal,
  isHost,
  statusLabel,
  statusKind,
  onRenameClick,
  onInviteClick,
  onShareClick,
}: MealG1HeaderProps): ReactNode {
  const now = useNow();
  return (
    <section className="bm-ml-hero">
      <div className={`bm-ml-status is-${statusKind}`}>
        <span className="bm-ml-status-dot" aria-hidden="true" />
        <span>{statusLabel}</span>
      </div>
      {isHost ? (
        <h1
          className="bm-ml-title is-editable"
          role="button"
          tabIndex={0}
          aria-label="重新命名"
          onClick={onRenameClick}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onRenameClick();
          }}
        >
          {meal.title}
        </h1>
      ) : (
        <h1 className="bm-ml-title">{meal.title}</h1>
      )}
      <div className="bm-ml-when">
        <span>
          {meetDayLabel(meal.meetAt, now)} {chatClock(meal.meetAt)}
        </span>
        <span aria-hidden="true">·</span>
        <span>{meal.meet.label}</span>
        <span aria-hidden="true">·</span>
        <span>{meal.members.length} 人參與</span>
      </div>
      <div className="bm-ml-roster-bar">
        <div className="bm-ml-avatars">
          {meal.members.map((member) => (
            <span key={member.ref} className="bm-ml-av-item">
              <span className={`bm-ml-av-ring${member.me ? ' is-me' : ''}`}>
                <Creature
                  species={member.species}
                  colour={member.colour}
                  hat={member.hat}
                  acc={member.acc}
                  size={30}
                />
              </span>
              <span className="bm-ml-av-name">{member.me ? '你' : member.name}</span>
            </span>
          ))}
        </div>
        <div className="bm-ml-roster-actions">
          {meal.members.length < meal.capacity ? (
            <button type="button" className="bm-ml-pill-btn" onClick={onInviteClick}>
              ＋ 邀請
            </button>
          ) : null}
          <button type="button" className="bm-ml-pill-btn" onClick={onShareClick}>
            LINE 連結
          </button>
        </div>
      </div>
    </section>
  );
}

interface OptionVoteRowProps {
  option: MealView['options'][number];
  members: MealMemberView[];
  maxVotes: number;
  tiedTopCount: number;
  votePending: boolean;
  onVote: (placeId: string, liked: boolean) => void;
  onLeaderNameChange?: (name: string | null) => void;
  reportLeader: (name: string | null) => void;
}

/** One candidate row: proportional bar, place tile, tally and my vote toggle. */
function OptionVoteRow({
  option,
  members,
  maxVotes,
  tiedTopCount,
  votePending,
  onVote,
  onLeaderNameChange,
  reportLeader,
}: OptionVoteRowProps): ReactNode {
  const trpc = useTRPC();
  const place = useQuery({ ...trpc.places.get.queryOptions({ id: option.placeId }), retry: false });

  const isLeader = maxVotes > 0 && option.votes === maxVotes;
  const isUniqueLeader = isLeader && tiedTopCount === 1;

  useEffect(() => {
    if (!isUniqueLeader) return;
    if (place.data === undefined) return;
    if (onLeaderNameChange === undefined) return;
    reportLeader(place.data.name);
  }, [isUniqueLeader, place.data, onLeaderNameChange, reportLeader]);

  const denom = Math.max(members.length, maxVotes, 1);
  const pct = option.votes > 0 ? Math.min(100, Math.round((option.votes / denom) * 100)) : 0;

  const voterNames = option.voterRefs
    .map((ref) => {
      const member = members.find((entry) => entry.ref === ref);
      if (member === undefined) return undefined;
      return member.me ? '你' : member.name;
    })
    .filter((name): name is string => name !== undefined);

  const rowClass = `bm-ml-row${isLeader ? ' is-leader' : option.votes > 0 ? ' is-voted' : ''}`;
  const sub =
    option.votes > 0
      ? `${option.votes} 票${voterNames.length > 0 ? ` · ${voterNames.join('、')}` : ''}`
      : '尚未有人投票';

  return (
    <div className={rowClass}>
      <span className="bm-ml-row-fill" style={{ width: `${pct}%` }} aria-hidden="true" />
      <Tile cuisine={place.data?.category ?? 'snack'} size="m" iconSize={26} />
      <span className="bm-ml-row-tx">
        <span className="bm-ml-row-name">{place.data?.name ?? '載入餐廳中…'}</span>
        <span className="bm-ml-row-sub">{sub}</span>
      </span>
      <button
        type="button"
        className={`bm-ml-vote-btn${option.myVote ? ' is-mine' : ''}`}
        disabled={votePending}
        onClick={() => onVote(option.placeId, !option.myVote)}
      >
        {option.myVote ? '已投票' : '投票'}
      </button>
    </div>
  );
}

export interface MealG1VoteBoardProps {
  meal: MealView;
  unvotedOnly: boolean;
  onToggleUnvoted: () => void;
  votePending: boolean;
  onVote: (placeId: string, liked: boolean) => void;
  onSwipeBrowse: () => void;
  onAddPlace: () => void;
  onLeaderNameChange?: (name: string | null) => void;
}

/** Candidate board: ranked rows, filter, tie banner and the browse/add footer. */
export function MealG1VoteBoard({
  meal,
  unvotedOnly,
  onToggleUnvoted,
  votePending,
  onVote,
  onSwipeBrowse,
  onAddPlace,
  onLeaderNameChange,
}: MealG1VoteBoardProps): ReactNode {
  const maxVotes = Math.max(0, ...meal.options.map((option) => option.votes));
  const tiedTopCount =
    maxVotes > 0 ? meal.options.filter((option) => option.votes === maxVotes).length : 0;

  // Only the first notification per distinct leader name reaches the parent, so
  // an inline `onLeaderNameChange` identity cannot ping-pong state between renders.
  const reportedLeader = useRef<string | null | undefined>(undefined);
  const reportLeader = useCallback(
    (name: string | null) => {
      if (reportedLeader.current === name) return;
      reportedLeader.current = name;
      onLeaderNameChange?.(name);
    },
    [onLeaderNameChange],
  );

  const hasUniqueLeader = maxVotes > 0 && tiedTopCount === 1;
  useEffect(() => {
    if (hasUniqueLeader) return;
    if (onLeaderNameChange === undefined) return;
    reportLeader(null);
  }, [hasUniqueLeader, onLeaderNameChange, reportLeader]);

  const rows = meal.options
    .map((option, index) => ({ option, index }))
    .sort((a, b) => b.option.votes - a.option.votes || a.index - b.index)
    .map((entry) => entry.option)
    .filter((option) => !unvotedOnly || !option.myVote);

  return (
    <section className="bm-ml-board" aria-label="候選餐廳">
      <div className="bm-ml-board-hd">
        <span className="bm-ml-board-title">候選餐廳 {meal.options.length} 家</span>
        <button
          type="button"
          className="bm-ml-filter-btn"
          aria-pressed={unvotedOnly}
          onClick={onToggleUnvoted}
        >
          {unvotedOnly ? '顯示全部' : '只看未投'}
        </button>
      </div>
      {tiedTopCount >= 2 ? (
        <p className="bm-ml-tie">目前 {tiedTopCount} 家同票平手，確認餐廳將啟動轉盤決定</p>
      ) : null}
      <div className="bm-ml-rows">
        {rows.map((option) => (
          <OptionVoteRow
            key={option.placeId}
            option={option}
            members={meal.members}
            maxVotes={maxVotes}
            tiedTopCount={tiedTopCount}
            votePending={votePending}
            onVote={onVote}
            onLeaderNameChange={onLeaderNameChange}
            reportLeader={reportLeader}
          />
        ))}
      </div>
      <div className="bm-ml-board-foot">
        <button type="button" className="bm-ml-foot-btn" onClick={onSwipeBrowse}>
          一起滑瀏覽
        </button>
        <button type="button" className="bm-ml-foot-btn" onClick={onAddPlace}>
          ＋ 新增候選餐廳
        </button>
      </div>
    </section>
  );
}

export interface MealG1ChatBarProps {
  meal: MealView;
  lastMessage: { mine: boolean; senderName?: string | null; body: string } | undefined;
  unread: number;
  onOpenChat: () => void;
}

/** The pinned chat bar under the board: avatar, last line and the unread badge. */
export function MealG1ChatBar({
  meal,
  lastMessage,
  unread,
  onOpenChat,
}: MealG1ChatBarProps): ReactNode {
  const avatarMember: MealMemberView | undefined =
    lastMessage === undefined
      ? meal.members[0]
      : lastMessage.mine
        ? meal.members.find((member) => member.me)
        : (meal.members.find((member) => member.name === lastMessage.senderName) ??
          meal.members[0]);

  const preview =
    lastMessage === undefined
      ? '還沒有訊息，先打個招呼吧'
      : `${lastMessage.mine ? '你' : (lastMessage.senderName ?? '')}：${lastMessage.body}`;

  return (
    <button type="button" className="bm-ml-chat-bar" onClick={onOpenChat}>
      <span className="bm-ml-chat-av">
        {avatarMember === undefined ? (
          <Icon name="msg" className="ic-s" />
        ) : (
          <Creature
            species={avatarMember.species}
            colour={avatarMember.colour}
            hat={avatarMember.hat}
            acc={avatarMember.acc}
            size={24}
          />
        )}
      </span>
      <span className="bm-ml-chat-label">飯局聊天</span>
      <span className="bm-ml-chat-text">{preview}</span>
      {unread > 0 ? <span className="bm-ml-chat-badge">{unread}</span> : null}
      <Icon name="chev" className="ic-s bm-ml-chat-chev" />
    </button>
  );
}
