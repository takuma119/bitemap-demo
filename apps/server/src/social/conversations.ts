/**
 * Conversation reads shared by the `conversations` router (`data-and-api.md`
 * §2): visibility (membership, blocks and 示範資料), unread counts, sender
 * display names and the tab-bar badge (`rules.md` §5, §20.4).
 */
import {
  CHAT_PLAN_WINDOW_AFTER_MEET_MS,
  DAY_MS,
  DM_SAFETY_TIP_DAYS,
  NEW_FRIEND_DAYS,
  type FriendUser,
} from '@bitemap/shared';
import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, ne } from 'drizzle-orm';

import type { DbHandle } from '../db';
import {
  conversationMembers,
  conversations,
  mealGuests,
  mealInvites,
  meals,
  messageRequests,
  messages,
  notifications,
  places,
  profiles,
} from '../db/schema';
import { hidesMock, isMockUser } from '../mock/visibility';
import { isShadowRestricted } from '../safety/shadow';
import { blockedEitherWaySet, friendshipCreatedAt, isBlockedEitherWay } from './relations';

export type ConversationRow = typeof conversations.$inferSelect;
export type ConversationMemberRow = typeof conversationMembers.$inferSelect;
export type MealRow = typeof meals.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;

/** The member key of a user in a conversation or meal (`u:<id>`). */
export function userMemberKey(userId: string): string {
  return `u:${userId}`;
}

/** A visible conversation together with the rows its summary/header needs. */
export interface VisibleConversation {
  conversation: ConversationRow;
  member: ConversationMemberRow;
  /** The meal of a meal chat; `null` for a DM. */
  meal: MealRow | null;
  /** The other user of a DM; `null` for a meal chat. */
  peerId: string | null;
}

/**
 * A caller of the chat endpoints: a user's key or a guest's `g:` key. A
 * guest has no `userId` and so can never reach a DM.
 */
export interface ChatMember {
  memberKey: string;
  userId: string | null;
}

export function chatMemberForUser(userId: string): ChatMember {
  return { memberKey: userMemberKey(userId), userId };
}

/**
 * The conversation as `caller` may see it, or `null` when it is absent, they
 * left, the DM peer is blocked either way, or 示範資料 hides a mock peer/meal.
 */
export function findVisibleConversationFor(
  h: DbHandle,
  caller: ChatMember,
  mockWorld: boolean,
  conversationId: string,
): VisibleConversation | null {
  const conversation = h.db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .get();
  if (conversation === undefined) return null;

  const member = h.db
    .select()
    .from(conversationMembers)
    .where(
      and(
        eq(conversationMembers.conversationId, conversationId),
        eq(conversationMembers.memberKey, caller.memberKey),
        isNull(conversationMembers.leftAt),
      ),
    )
    .get();
  if (member === undefined) return null;

  if (conversation.kind === 'dm') {
    if (caller.userId === null) return null;
    const peerId = otherDmUser(h, conversationId, caller.userId);
    if (peerId === null) return null;
    if (isBlockedEitherWay(h, caller.userId, peerId)) return null;
    if (hidesMock(h, caller.userId, mockWorld) && isMockUser(h, peerId)) return null;
    return { conversation, member, meal: null, peerId };
  }

  if (conversation.mealId === null) return null;
  const meal = h.db.select().from(meals).where(eq(meals.id, conversation.mealId)).get();
  if (meal === undefined) return null;
  if (hidesMock(h, caller.userId, mockWorld) && meal.isMock) return null;
  return { conversation, member, meal, peerId: null };
}

/** The conversation as `userId` may see it (the user callers' short form). */
export function findVisibleConversation(
  h: DbHandle,
  userId: string,
  mockWorld: boolean,
  conversationId: string,
): VisibleConversation | null {
  return findVisibleConversationFor(h, chatMemberForUser(userId), mockWorld, conversationId);
}

/** Every conversation `caller` may see, newest activity first. */
export function listVisibleConversationsFor(
  h: DbHandle,
  caller: ChatMember,
  mockWorld: boolean,
): VisibleConversation[] {
  const rows = h.db
    .select({ conversationId: conversationMembers.conversationId })
    .from(conversationMembers)
    .where(
      and(eq(conversationMembers.memberKey, caller.memberKey), isNull(conversationMembers.leftAt)),
    )
    .all();
  const seen: VisibleConversation[] = [];
  for (const row of rows) {
    const visible = findVisibleConversationFor(h, caller, mockWorld, row.conversationId);
    if (visible !== null) seen.push(visible);
  }
  seen.sort((a, b) => {
    if (a.conversation.lastMessageAt !== b.conversation.lastMessageAt) {
      return b.conversation.lastMessageAt - a.conversation.lastMessageAt;
    }
    return a.conversation.id < b.conversation.id ? 1 : -1;
  });
  return seen;
}

/** Every conversation `userId` may see, newest activity first. */
export function listVisibleConversations(
  h: DbHandle,
  userId: string,
  mockWorld: boolean,
): VisibleConversation[] {
  return listVisibleConversationsFor(h, chatMemberForUser(userId), mockWorld);
}

/** The id of the other user in a DM, or `null` when the pair is incomplete. */
export function otherDmUser(h: DbHandle, conversationId: string, userId: string): string | null {
  const mine = userMemberKey(userId);
  const rows = h.db
    .select({ memberKey: conversationMembers.memberKey })
    .from(conversationMembers)
    .where(eq(conversationMembers.conversationId, conversationId))
    .all();
  for (const row of rows) {
    if (row.memberKey !== mine && row.memberKey.startsWith('u:')) {
      return row.memberKey.slice(2);
    }
  }
  return null;
}

/** The public friend card of a user, or `null` when they have no profile. */
export function friendUserFor(h: DbHandle, userId: string): FriendUser | null {
  const row = h.db
    .select({
      userId: profiles.userId,
      displayName: profiles.displayName,
      handle: profiles.handle,
      species: profiles.species,
      colour: profiles.colour,
      hat: profiles.hat,
      acc: profiles.acc,
      titleKey: profiles.titleKey,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId))
    .get();
  return row ?? null;
}

/**
 * Messages in a conversation after the read pointer, from others. `viewerKey`
 * is the caller's stored `u:`/`g:` member key.
 */
export function unreadCount(
  h: DbHandle,
  conversationId: string,
  lastReadMessageId: string | null,
  viewerKey: string,
): number {
  const conditions = [
    eq(messages.conversationId, conversationId),
    isNotNull(messages.senderKey),
    ne(messages.senderKey, viewerKey),
  ];
  if (lastReadMessageId !== null) conditions.push(gt(messages.id, lastReadMessageId));
  const row = h.db
    .select({ n: count() })
    .from(messages)
    .where(and(...conditions))
    .get();
  return row?.n ?? 0;
}

/** The newest message of a conversation, or `null` when it has none. */
export function lastMessageOf(h: DbHandle, conversationId: string): MessageRow | null {
  return (
    h.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(desc(messages.id))
      .limit(1)
      .get() ?? null
  );
}

/** The oldest message of a conversation, or `null` when it has none. */
export function firstMessageOf(h: DbHandle, conversationId: string): MessageRow | null {
  return (
    h.db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conversationId))
      .orderBy(asc(messages.id))
      .limit(1)
      .get() ?? null
  );
}

/** Display names for a set of sender keys (`u:`, `g:` or the system). */
export function senderNamesFor(
  h: DbHandle,
  senderKeys: readonly (string | null)[],
  viewerId: string | null,
): Map<string, string | null> {
  const names = new Map<string, string | null>();
  const mine = viewerId === null ? null : userMemberKey(viewerId);
  const userIds: string[] = [];
  const guestIds: string[] = [];
  for (const key of senderKeys) {
    if (key === null) {
      names.set('', null);
      continue;
    }
    if (key === mine) {
      names.set(key, '你');
    } else if (key.startsWith('u:')) {
      userIds.push(key.slice(2));
    } else if (key.startsWith('g:')) {
      guestIds.push(key.slice(2));
    }
  }
  if (userIds.length > 0) {
    const rows = h.db
      .select({ userId: profiles.userId, displayName: profiles.displayName })
      .from(profiles)
      .where(inArray(profiles.userId, [...new Set(userIds)]))
      .all();
    const byId = new Map(rows.map((row) => [row.userId, row.displayName]));
    for (const id of userIds) names.set(`u:${id}`, byId.get(id) ?? null);
  }
  if (guestIds.length > 0) {
    const rows = h.db
      .select({ id: mealGuests.id, nickname: mealGuests.nickname })
      .from(mealGuests)
      .where(inArray(mealGuests.id, [...new Set(guestIds)]))
      .all();
    const byId = new Map(rows.map((row) => [row.id, row.nickname]));
    for (const id of guestIds) names.set(`g:${id}`, byId.get(id) ?? null);
  }
  return names;
}

/** The name shown for one sender key; the system has none. */
export function senderNameFor(
  h: DbHandle,
  senderKey: string | null,
  viewerId: string | null,
): string | null {
  if (senderKey === null) return null;
  return senderNamesFor(h, [senderKey], viewerId).get(senderKey) ?? null;
}

/** The meal title shown in a chat list, falling back to the place name. */
export function mealConversationTitle(h: DbHandle, meal: MealRow): string {
  if (meal.title.trim() !== '') return meal.title;
  if (meal.placeId !== null) {
    const place = h.db
      .select({ name: places.name })
      .from(places)
      .where(eq(places.id, meal.placeId))
      .get();
    if (place !== undefined) return `一起吃 ${place.name}`;
  }
  return meal.meetLabel;
}

/** Cut a message body to the list preview length. */
export function previewBody(body: string, limit: number): string {
  return body.length > limit ? body.slice(0, limit) : body;
}

/** True while the connection (friendship, else first message) is younger than `NEW_FRIEND_DAYS`. */
export function newConnectionFor(
  h: DbHandle,
  conversation: ConversationRow,
  viewerId: string,
  peerId: string | null,
  now: number,
): boolean {
  if (peerId !== null) {
    const friendship = friendshipCreatedAt(h, viewerId, peerId);
    if (friendship !== null) return now - friendship < NEW_CONNECTION_MS;
  }
  const first = firstMessageOf(h, conversation.id);
  return first !== null && now - first.createdAt < NEW_CONNECTION_MS;
}

/** The three tab-bar counts (`data-and-api.md` §3 `badge`). */
export interface BadgeCounts {
  meals: number;
  requests: number;
  bell: number;
}

/** True when a message request sender is still visible to the recipient. */
function requestVisible(
  h: DbHandle,
  viewerId: string,
  mockWorld: boolean,
  blocked: Set<string>,
  senderId: string,
  now: number,
): boolean {
  if (blocked.has(senderId)) return false;
  if (hidesMock(h, viewerId, mockWorld) && isMockUser(h, senderId)) return false;
  if (isShadowRestricted(h, senderId, now)) return false;
  return true;
}

/** Counts the three tab-bar badges (`data-and-api.md` §3 `badge`). */
export function computeBadge(
  h: DbHandle,
  userId: string,
  now: number,
  mockWorld: boolean,
): BadgeCounts {
  const blocked = blockedEitherWaySet(h, userId);

  const requestRows = h.db
    .select({ fromUserId: messageRequests.fromUserId })
    .from(messageRequests)
    .where(and(eq(messageRequests.toUserId, userId), eq(messageRequests.status, 'pending')))
    .all();
  const requests = requestRows.filter((row) =>
    requestVisible(h, userId, mockWorld, blocked, row.fromUserId, now),
  ).length;

  const inviteRows = h.db
    .select({
      state: meals.state,
      meetAt: meals.meetAt,
      isMock: meals.isMock,
    })
    .from(mealInvites)
    .innerJoin(meals, eq(meals.id, mealInvites.mealId))
    .where(and(eq(mealInvites.toUserId, userId), eq(mealInvites.status, 'pending')))
    .all();
  const hides = hidesMock(h, userId, mockWorld);
  const invites = inviteRows.filter(
    (row) =>
      row.state !== 'cancelled' &&
      row.state !== 'expired' &&
      row.meetAt > now &&
      !(hides && row.isMock),
  ).length;

  let unread = 0;
  for (const visible of listVisibleConversations(h, userId, mockWorld)) {
    if (visible.member.muted) continue;
    unread += unreadCount(
      h,
      visible.conversation.id,
      visible.member.lastReadMessageId,
      userMemberKey(userId),
    );
  }

  const bellRow = h.db
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)))
    .get();

  return { meals: unread + invites + requests, requests, bell: bellRow?.n ?? 0 };
}

/** True when a decided shared meal still belongs in a DM header. */
export function planWindowOpen(meetAt: number, now: number): boolean {
  return meetAt + CHAT_PLAN_WINDOW_AFTER_MEET_MS > now;
}

/** The age thresholds the DM header uses, in milliseconds. */
export const NEW_CONNECTION_MS = NEW_FRIEND_DAYS * DAY_MS;
export const SAFETY_TIP_MS = DM_SAFETY_TIP_DAYS * DAY_MS;
