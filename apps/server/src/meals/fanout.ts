/**
 * Collects the events of one meal transition and publishes them only after the
 * transaction committed (`rules.md` §8.9). Exactly one `meal.changed` per
 * recipient, carrying the final version; extras follow it.
 */
import type { ServerEvent } from '../realtime/events';
import type { EventHub } from '../realtime/hub';

export interface OutboundEvent {
  key: string;
  event: ServerEvent;
}

export class MealFanout {
  readonly mealId: string;
  private readonly recipients = new Set<string>();
  private readonly extras: OutboundEvent[] = [];

  constructor(mealId: string) {
    this.mealId = mealId;
  }

  /** Adds hub keys that receive one `meal.changed` (deduplicated). */
  addRecipients(keys: Iterable<string>): void {
    for (const key of keys) this.recipients.add(key);
  }

  /** Queues an event for one hub key (messages, invites, `meal.decided`). */
  push(key: string, event: ServerEvent): void {
    this.extras.push({ key, event });
  }

  get empty(): boolean {
    return this.recipients.size === 0 && this.extras.length === 0;
  }

  /** Publishes the batch: every `meal.changed` first, then the extras. */
  publish(hub: EventHub, version: number): void {
    for (const key of this.recipients) {
      hub.publishToUser(key, { type: 'meal.changed', mealId: this.mealId, version });
    }
    for (const entry of this.extras) hub.publishToUser(entry.key, entry.event);
  }
}

/** Queues one `invite` event per invitee (`to_user_id` is the hub key). */
export function fanoutInvites(
  fanout: MealFanout,
  invitees: ReadonlyArray<{ inviteId: string; userId: string }>,
): void {
  for (const invitee of invitees) {
    fanout.push(invitee.userId, {
      type: 'invite',
      inviteId: invitee.inviteId,
      mealId: fanout.mealId,
    });
  }
}
