import type { MealMemberRole, MealMemberStatus, MealMode, MealState } from './types';

/** §8.2 events that drive the meal state machine. */
export type MealEventType = 'decide' | 'redeal' | 'chengju' | 'expire' | 'cancel';

/** State and decision kind a meal is created with (§8.2, L9). */
export function initialMealState(mode: MealMode): {
  state: MealState;
  decisionKind: 'fixed' | null;
} {
  void mode;
  throw new Error('not implemented: WP4.1');
}

/** The state after `event`, or null when the event is illegal (§8.2, L9). */
export function nextMealState(state: MealState, event: MealEventType): MealState | null {
  void state;
  void event;
  throw new Error('not implemented: WP4.1');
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
  void members;
  throw new Error('not implemented: WP4.1');
}

/** Whether a new member may join at `capacity` (L11). */
export function canJoin(members: readonly MealMemberRule[], capacity: number): boolean {
  void members;
  void capacity;
  throw new Error('not implemented: WP4.1');
}

/** Whether every joined member has finished, with at least 2 joined (L11). */
export function shouldAutoDecide(members: readonly MealMemberRule[]): boolean {
  void members;
  throw new Error('not implemented: WP4.1');
}

/** The meet deadline has arrived (L12). */
export function deadlineDue(meetAt: number, now: number): boolean {
  void meetAt;
  void now;
  throw new Error('not implemented: WP4.1');
}

/** The meal passed 成局 window and expired (L12). */
export function expiryDue(meetAt: number, now: number): boolean {
  void meetAt;
  void now;
  throw new Error('not implemented: WP4.1');
}

/** Membership after `leavingKey` leaves (§8.1, L10). */
export function afterLeave(
  members: readonly MealMemberRule[],
  leavingKey: string,
): { members: MealMemberRule[]; newHostKey: string | null; cancel: boolean } {
  void members;
  void leavingKey;
  throw new Error('not implemented: WP4.1');
}
