import { MEAL_EXPIRE_AFTER_MEET_MS } from '../constants';
import type { MealMemberRole, MealMemberStatus, MealMode, MealState } from './types';

/** §8.2 events that drive the meal state machine. */
export type MealEventType = 'decide' | 'redeal' | 'chengju' | 'expire' | 'cancel';

/** State and decision kind a meal is created with (§8.2, L9). */
export function initialMealState(mode: MealMode): {
  state: MealState;
  decisionKind: 'fixed' | null;
} {
  if (mode === 'fixed') return { state: 'decided', decisionKind: 'fixed' };
  return { state: 'choosing', decisionKind: null };
}

/** The state after `event`, or null when the event is illegal (§8.2, L9). */
export function nextMealState(state: MealState, event: MealEventType): MealState | null {
  switch (state) {
    case 'choosing':
      if (event === 'decide') return 'decided';
      if (event === 'redeal') return 'choosing';
      if (event === 'cancel') return 'cancelled';
      return null;
    case 'decided':
      if (event === 'chengju') return 'done';
      if (event === 'expire') return 'expired';
      if (event === 'cancel') return 'cancelled';
      return null;
    case 'expired':
      return event === 'cancel' ? 'cancelled' : null;
    case 'done':
    case 'cancelled':
      return null;
  }
}

/** The member fields the membership rules read (§8.1, L10–L11). */
export interface MealMemberRule {
  key: string;
  userId: string | null;
  role: MealMemberRole;
  status: MealMemberStatus;
  joinedAt: number;
  finished: boolean;
}

/** Number of members whose status is `joined`, including host and guests (L11). */
export function joinedCount(members: readonly MealMemberRule[]): number {
  return members.filter((member) => member.status === 'joined').length;
}

/** Whether a new member may join at `capacity` (L11). */
export function canJoin(members: readonly MealMemberRule[], capacity: number): boolean {
  return joinedCount(members) < capacity;
}

/** Whether every joined member has finished, with at least 2 joined (L11). */
export function shouldAutoDecide(members: readonly MealMemberRule[]): boolean {
  const joined = members.filter((member) => member.status === 'joined');
  return joined.length >= 2 && joined.every((member) => member.finished);
}

/** The meet deadline has arrived (L12). */
export function deadlineDue(meetAt: number, now: number): boolean {
  return now >= meetAt;
}

/** The meal passed 成局 window and expired (L12). */
export function expiryDue(meetAt: number, now: number): boolean {
  return now >= meetAt + MEAL_EXPIRE_AFTER_MEET_MS;
}

/** Membership after `leavingKey` leaves (§8.1, L10). */
export function afterLeave(
  members: readonly MealMemberRule[],
  leavingKey: string,
): { members: MealMemberRule[]; newHostKey: string | null; cancel: boolean } {
  const leaver = members.find((member) => member.key === leavingKey);
  if (leaver === undefined) throw new Error(`leaving member not found: ${leavingKey}`);

  const afterLeft = members.map((member) =>
    member.key === leavingKey ? { ...member, status: 'left' as const } : { ...member },
  );
  const joined = afterLeft.filter((member) => member.status === 'joined');
  const cancel = joined.length === 0;
  if (leaver.role !== 'host') return { members: afterLeft, newHostKey: null, cancel };

  const successor = joined
    .filter((member) => member.userId !== null)
    .sort((a, b) => a.joinedAt - b.joinedAt || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))[0];
  if (successor === undefined) return { members: afterLeft, newHostKey: null, cancel: true };

  return {
    members: afterLeft.map((member) => {
      if (member.key === successor.key) return { ...member, role: 'host' as const };
      if (member.key === leavingKey) return { ...member, role: 'member' as const };
      return member;
    }),
    newHostKey: successor.key,
    cancel,
  };
}
