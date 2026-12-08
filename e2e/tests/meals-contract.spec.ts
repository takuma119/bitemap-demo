/**
 * WP4.3 meal contract smoke: the e2e helpers in `e2e/lib/meals.ts` drive a real
 * meal end to end — a friend accepts an invite, and two anonymous visitors
 * join the same invite link as distinct guests.
 */
import { expect, test } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';

import {
  befriend,
  createMeal,
  inviteLinkPath,
  nextMeetAt,
  onboardUser,
  trpcGet,
  trpcPost,
} from '../lib/meals';

interface InvitesForMe {
  items: Array<{ inviteId: string; mealId: string }>;
}

interface MealViewLike {
  members: Array<{ kind: 'user' | 'guest'; name: string; me: boolean }>;
}

interface GuestSession {
  mealId: string;
  nickname: string;
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      errors.push(`console: ${message.text()} ${message.location().url}`);
    }
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

test('a meal invite and two guest links through one contract', async ({ browser }) => {
  test.setTimeout(40_000);
  const contexts: BrowserContext[] = [];
  const errors: string[] = [];
  const open = async (): Promise<Page> => {
    const context = await browser.newContext();
    contexts.push(context);
    const page = await context.newPage();
    errors.push(...watchErrors(page));
    return page;
  };

  try {
    const pageA = await open();
    const pageB = await open();
    const a = await onboardUser(pageA, '小安');
    const b = await onboardUser(pageB, '小寶');
    await befriend(pageA, a.userId, b.userId);

    // A creates a meal with B invited; B accepts and appears as joined.
    expect(nextMeetAt()).toBeGreaterThan(Date.now());
    const mealId = await createMeal(pageA, { inviteUserIds: [b.userId] });

    const invites = await trpcGet<InvitesForMe>(pageB, 'meals.invitesForMe', {});
    const invite = invites.items.find((item) => item.mealId === mealId);
    if (invite === undefined) throw new Error('B should see the invite');
    await trpcPost(pageB, 'meals.respondInvite', {
      inviteId: invite.inviteId,
      action: 'accept',
    });
    const bView = await trpcGet<MealViewLike>(pageB, 'meals.get', { id: mealId });
    expect(bView.members.some((member) => member.me && member.kind === 'user')).toBe(true);

    // The guest link opens anonymously, and each visitor joins as themselves.
    const path = await inviteLinkPath(pageA, mealId);
    const token = path.split('/').pop() ?? '';
    expect(token.length).toBeGreaterThan(0);

    const pageC = await open();
    await pageC.goto(path);
    await expect(pageC.locator('.ph-view[data-screen="guest"]')).toBeVisible();
    // The real guest screen renders the link preview with a nickname field.
    await expect(pageC.locator('#g-nick')).toBeVisible();
    await trpcPost(pageC, 'guest.join', { token, nickname: 'Kiki' });
    expect(await trpcGet<GuestSession | null>(pageC, 'guest.session')).toEqual({
      mealId,
      nickname: 'Kiki',
    });

    const pageD = await open();
    await trpcPost(pageD, 'guest.join', { token, nickname: 'Nana' });
    expect(await trpcGet<GuestSession | null>(pageD, 'guest.session')).toEqual({
      mealId,
      nickname: 'Nana',
    });

    // The shared link token is not an identity: the host sees two guests.
    const aView = await trpcGet<MealViewLike>(pageA, 'meals.get', { id: mealId });
    const guestNames = aView.members
      .filter((member) => member.kind === 'guest')
      .map((member) => member.name)
      .sort();
    expect(guestNames).toEqual(['Kiki', 'Nana']);

    expect(errors).toEqual([]);
  } finally {
    await Promise.all(contexts.map((context) => context.close()));
  }
});
