/**
 * Extra parity rows for the WP3.8 safety center: 小晴's one safety contact and
 * the two blocked people the v5 screen lists. Called at the end of the
 * `seedParity` transaction beside the friends rows; it only ADDS rows, so
 * existing parity rows and counts stay untouched.
 */
import { DAY_MS, createIdFactory, fixedClock, mulberry32 } from '@bitemap/shared';
import { eq } from 'drizzle-orm';

import type { DbHandle } from '../db';
import { blocks, profiles, safetyContacts, users } from '../db/schema';

type DbTransaction = Parameters<Parameters<DbHandle['db']['transaction']>[0]>[0];

/** Independent of the other parity factories so the id streams never collide. */
const PARITY_SAFETY_SEED = 0x73667479; // "sfty"

/** The two blocked people; they appear in no other parity screen. */
const BLOCKED = [
  { displayName: '推銷的假帳號', handle: 'spam_blocked', species: 'tomato' as const },
  { displayName: '一直追問的人', handle: 'pushy_blocked', species: 'bun' as const },
] as const;

export function seedParitySafety(tx: DbTransaction, now: number): void {
  const ids = createIdFactory(fixedClock(now), mulberry32(PARITY_SAFETY_SEED));
  const me = tx
    .select({ userId: profiles.userId, townId: profiles.townId, schoolId: profiles.schoolId })
    .from(profiles)
    .where(eq(profiles.handle, 'xiaoqing'))
    .get();
  if (me === undefined) throw new Error('parity-safety needs 小晴');

  // 小美 is a contact, not a user: only the name and the phone are stored.
  tx.insert(safetyContacts)
    .values({
      id: ids.next(),
      userId: me.userId,
      name: '小美',
      phoneE164: '+886912345678',
      notifyAfterMeal: false,
      createdAt: now - 30 * DAY_MS,
    })
    .run();

  for (const [index, blocked] of BLOCKED.entries()) {
    const userId = ids.next();
    tx.insert(users)
      .values({
        id: userId,
        phoneE164: null,
        role: 'user',
        status: 'active',
        isMock: true,
        adultConfirmedAt: now - 120 * DAY_MS,
        createdAt: now - 100 * DAY_MS,
        deletedAt: null,
      })
      .run();
    tx.insert(profiles)
      .values({
        userId,
        displayName: blocked.displayName,
        handle: blocked.handle,
        species: blocked.species,
        colour: 'orig',
        hat: null,
        acc: null,
        budgetBand: 'any',
        visibility: 'hidden',
        townId: me.townId,
        homeLat: 24.958,
        homeLng: 121.242,
        gender: null,
        lineId: null,
        schoolId: me.schoolId,
        schoolVerifiedAt: null,
        totalXp: 0,
        bitesBalance: 0,
        titleKey: 'newbie',
        phoneSearchable: false,
        mockVisible: true,
        demoLocationOn: false,
        demoLat: null,
        demoLng: null,
        clockSpeed: 1,
        deckTaught: true,
        tableRulesAckAt: now - 80 * DAY_MS,
        onboardingDoneAt: now - 80 * DAY_MS,
        updatedAt: now,
        createdAt: now - 100 * DAY_MS,
      })
      .run();
    tx.insert(blocks)
      .values({
        blockerId: me.userId,
        blockedId: userId,
        createdAt: now - (10 - index) * DAY_MS,
      })
      .run();
  }
}
