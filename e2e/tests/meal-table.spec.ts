/**
 * WP4.6 開放飯局 journeys: a stranger's request approved into a named member,
 * the 見面之前 acknowledgement, the disabled ineligible button (women-only and
 * full), and a direct join when approval is not required.
 *
 * Every account is a throwaway onboarded from a fresh phone number on its own
 * browser context, so no seeded persona state is touched. `workers=1` keeps
 * the run to ≤ 3 contexts.
 */
import { expect, test } from '@playwright/test';
import type { Browser, BrowserContext, Page } from '@playwright/test';

import { createMeal, onboardUser, trpcGet, trpcPost } from '../lib/meals';

interface MealMemberLike {
  name: string;
  role: 'host' | 'member';
  me: boolean;
}

interface MealRequestLike {
  ref: string;
  alias: string;
}

interface MealViewLike {
  id: string;
  members: MealMemberLike[];
  requests: MealRequestLike[];
}

interface TableView {
  id: string;
  joinedCount: number;
  capacity: number;
  seats: Array<{ species: string; colour: string }>;
  host: { name: string; isFriend: boolean };
  myStatus: 'none' | 'requested' | 'joined' | 'declined';
  eligibility: { ok: true } | { ok: false; reason: string };
  ackNeeded: boolean;
}

interface Actor {
  context: BrowserContext;
  page: Page;
  errors: string[];
}

function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  return errors;
}

async function open(browser: Browser): Promise<Actor> {
  const context = await browser.newContext();
  const page = await context.newPage();
  return { context, page, errors: watchErrors(page) };
}

async function closeAll(actors: Actor[]): Promise<void> {
  await Promise.all(actors.map((actor) => actor.context.close()));
}

/** The host's pending request for a meal (the only row while a request is new). */
async function onlyRequest(page: Page, mealId: string): Promise<MealRequestLike> {
  const meal = await trpcGet<MealViewLike>(page, 'meals.get', { id: mealId });
  const request = meal.requests[0];
  if (request === undefined) throw new Error(`meal ${mealId} has no pending request`);
  return request;
}

function names(meal: MealViewLike): string[] {
  return meal.members.map((member) => member.name);
}

test('a request is approved and names are revealed on both sides', async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await open(browser);
  const requester = await open(browser);
  const member = await open(browser);
  try {
    const hostUser = await onboardUser(host.page, '主揪阿宏');
    const requesterUser = await onboardUser(requester.page, '要求的小倫');
    const memberUser = await onboardUser(member.page, '先到的小美');
    expect(hostUser.userId).not.toBe(requesterUser.userId);
    expect(memberUser.userId).not.toBe(requesterUser.userId);

    const mealId = await createMeal(host.page, {
      openToNearby: true,
      approvalRequired: true,
      capacity: 5,
    });

    // One member joins first, so the table shows an anonymous seat.
    await trpcPost(member.page, 'meals.ackTableRules', {});
    await trpcPost(member.page, 'meals.requestJoin', { id: mealId });
    const memberRequest = await onlyRequest(host.page, mealId);
    await trpcPost(host.page, 'meals.approveJoin', {
      id: mealId,
      ref: memberRequest.ref,
      approve: true,
    });

    // The stranger's view: the host's alias, an anonymous seat, no names.
    const asRequester = await trpcGet<TableView>(requester.page, 'meals.table', { id: mealId });
    expect(asRequester.host.isFriend).toBe(false);
    expect(asRequester.host.name).not.toBe('主揪阿宏');
    expect(asRequester.seats).toHaveLength(2);
    expect(asRequester.myStatus).toBe('none');
    expect(asRequester.ackNeeded).toBe(true);

    await requester.page.goto(`/table?id=${encodeURIComponent(mealId)}`);
    await expect(requester.page.locator('.ph-view[data-screen="table"]')).toBeVisible();
    await expect(requester.page.locator('.bm-table-host b')).toHaveText(asRequester.host.name);
    await expect(requester.page.getByText('匿名食靈')).toBeVisible();
    await expect(requester.page.locator('.pg-sc')).not.toContainText('主揪阿宏');
    await expect(requester.page.locator('.pg-sc')).not.toContainText('先到的小美');

    // 見面之前 once, then the pending button.
    await requester.page.getByRole('button', { name: '我也要加入' }).click();
    await expect(requester.page.getByText('見面之前')).toBeVisible();
    await requester.page.getByRole('button', { name: '我知道了，加入' }).click();
    const pendingButton = requester.page.getByRole('button', { name: '已送出 · 等主揪同意' });
    await expect(pendingButton).toBeVisible();
    await expect(pendingButton).toBeDisabled();
    expect((await trpcGet<TableView>(requester.page, 'meals.table', { id: mealId })).myStatus).toBe(
      'requested',
    );

    // The host approves through the meal page's 想加入的人 card; the alias is
    // all the host is shown, never the requester's display name.
    const request = await onlyRequest(host.page, mealId);
    await host.page.goto(`/meal?id=${encodeURIComponent(mealId)}`);
    const requestsCard = host.page.locator('.bm-meal-requests');
    await expect(requestsCard).toBeVisible();
    const requestRow = requestsCard.locator('.row').filter({ hasText: request.alias });
    await expect(requestRow).toHaveCount(1);
    await expect(requestRow).not.toContainText('要求的小倫');
    await requestRow.getByRole('button', { name: '同意' }).click();
    await expect(requestsCard.locator('.row').filter({ hasText: request.alias })).toHaveCount(0);
    await expect(requester.page).toHaveURL(/\/meal\?id=/, { timeout: 15_000 });

    const requesterView = await trpcGet<MealViewLike>(requester.page, 'meals.get', { id: mealId });
    expect(names(requesterView)).toContain('主揪阿宏');
    const hostView = await trpcGet<MealViewLike>(host.page, 'meals.get', { id: mealId });
    expect(names(hostView)).toContain('要求的小倫');

    expect(requester.page.url()).not.toContain('/table');
  } finally {
    await closeAll([host, requester, member]);
  }
  expect(host.errors).toEqual([]);
  expect(requester.errors).toEqual([]);
  expect(member.errors).toEqual([]);
});

test('ineligible viewers get the reason on a disabled button', async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await open(browser);
  const male = await open(browser);
  const member = await open(browser);
  try {
    await onboardUser(host.page, '女生主揪');
    await onboardUser(male.page, '男生訪客');
    await onboardUser(member.page, '先加入的人');
    await trpcPost(host.page, 'me.update', { gender: 'female' });
    await trpcPost(male.page, 'me.update', { gender: 'male' });

    const womenOnly = await createMeal(host.page, {
      openToNearby: true,
      approvalRequired: true,
      womenOnly: true,
      capacity: 4,
    });
    await male.page.goto(`/table?id=${encodeURIComponent(womenOnly)}`);
    const womenButton = male.page.getByRole('button', { name: '限女生' });
    await expect(womenButton).toBeVisible();
    await expect(womenButton).toBeDisabled();

    const full = await createMeal(host.page, {
      openToNearby: true,
      approvalRequired: true,
      capacity: 2,
    });
    await trpcPost(member.page, 'meals.ackTableRules', {});
    await trpcPost(member.page, 'meals.requestJoin', { id: full });
    const memberRequest = await onlyRequest(host.page, full);
    await trpcPost(host.page, 'meals.approveJoin', {
      id: full,
      ref: memberRequest.ref,
      approve: true,
    });

    await male.page.goto(`/table?id=${encodeURIComponent(full)}`);
    const fullButton = male.page.getByRole('button', { name: '已經滿了' });
    await expect(fullButton).toBeVisible();
    await expect(fullButton).toBeDisabled();
    const table = await trpcGet<TableView>(male.page, 'meals.table', { id: full });
    expect(table.eligibility).toEqual({ ok: false, reason: 'full' });
  } finally {
    await closeAll([host, male, member]);
  }
  expect(host.errors).toEqual([]);
  expect(male.errors).toEqual([]);
  expect(member.errors).toEqual([]);
});

test('a direct join lands in the meal without the sheet once acknowledged', async ({ browser }) => {
  test.setTimeout(120_000);
  const host = await open(browser);
  const joiner = await open(browser);
  try {
    await onboardUser(host.page, '直接主揪');
    await onboardUser(joiner.page, '直接加入的人');

    // First table stores the acknowledgement through the sheet.
    const gated = await createMeal(host.page, { openToNearby: true, approvalRequired: true });
    await joiner.page.goto(`/table?id=${encodeURIComponent(gated)}`);
    await joiner.page.getByRole('button', { name: '我也要加入' }).click();
    await expect(joiner.page.getByText('見面之前')).toBeVisible();
    await joiner.page.getByRole('button', { name: '我知道了，加入' }).click();
    await expect(joiner.page.getByRole('button', { name: '已送出 · 等主揪同意' })).toBeVisible();

    // A second table needs no approval; no sheet this time.
    const direct = await createMeal(host.page, { openToNearby: true, approvalRequired: false });
    await joiner.page.goto(`/table?id=${encodeURIComponent(direct)}`);
    const table = await trpcGet<TableView>(joiner.page, 'meals.table', { id: direct });
    expect(table.ackNeeded).toBe(false);
    await joiner.page.getByRole('button', { name: '我也要加入' }).click();
    await expect(joiner.page).toHaveURL(new RegExp(`/meal\\?id=${direct}`), { timeout: 15_000 });
    expect(
      (await trpcGet<MealViewLike>(joiner.page, 'meals.get', { id: direct })).members.some(
        (entry) => entry.me,
      ),
    ).toBe(true);
  } finally {
    await closeAll([host, joiner]);
  }
  expect(host.errors).toEqual([]);
  expect(joiner.errors).toEqual([]);
});
