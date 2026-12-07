/**
 * Meal-domain e2e helpers (WP4.3): throwaway accounts, direct tRPC calls that
 * share the page's cookie jar, a valid future meet time and a meal created
 * through the real router. Nothing here signs in as a seeded persona; every
 * account is onboarded from a fresh phone number so parallel specs never share
 * state.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { randomInt } from 'node:crypto';

interface TrpcData<T> {
  result: { data: T };
}

/** The `meals.create` input, spelled out so e2e need not depend on shared. */
export interface MealCreateInput {
  meetAt: number;
  meet: { spotId: string } | { lat: number; lng: number; label: string };
  mode: 'swipe' | 'fixed';
  placeId?: string;
  foodKeys: string[];
  budgetMax?: number | null;
  inviteUserIds: string[];
  openToNearby: boolean;
  approvalRequired: boolean;
  womenOnly: boolean;
  sameSchoolOnly: boolean;
  capacity?: number;
}

/** 中原大學's centre, copied from `apps/server/seed/town.ts` (`TOWN.center`). */
const CYCU_CENTER = { lat: 24.957113, lng: 121.242553 } as const;

const MEET_STEP_MS = 5 * 60_000;
const MEET_LEAD_MS = 60 * 60_000;

const usedPhones = new Set<string>();

/** A fresh Taiwan mobile number for every call (the DB persists in one run). */
export function uniquePhone(): string {
  for (;;) {
    const phone = `09${String(randomInt(0, 100_000_000)).padStart(8, '0')}`;
    if (usedPhones.has(phone)) continue;
    usedPhones.add(phone);
    return phone;
  }
}

/** The project's app origin, needed as `Origin` on tRPC POSTs. */
function originOf(): string {
  const base = test.info().project.use.baseURL;
  if (typeof base !== 'string') throw new Error('the chromium project needs a baseURL');
  return new URL(base).origin;
}

/** GETs a tRPC query through the page's cookie jar and unwraps `result.data`. */
export async function trpcGet<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const response = await page.request.get(`/api/trpc/${path}${query}`);
  expect(response.ok(), `${path} HTTP ${response.status()}`).toBe(true);
  return ((await response.json()) as TrpcData<T>).result.data;
}

/** POSTs a tRPC mutation through the page's cookie jar and unwraps `result.data`. */
export async function trpcPost<T>(page: Page, path: string, input?: unknown): Promise<T> {
  const response = await page.context().request.post(`/api/trpc/${path}`, {
    data: input ?? null,
    headers: { origin: originOf() },
  });
  expect(response.ok(), `${path} HTTP ${response.status()}`).toBe(true);
  return ((await response.json()) as TrpcData<T>).result.data;
}

export interface OnboardOptions {
  species?: string;
  colour?: string;
}

export interface OnboardedUser {
  userId: string;
  phone: string;
}

/** OTP sign-up plus the onboarding mutations; returns the new account's id. */
export async function onboardUser(
  page: Page,
  displayName: string,
  opts: OnboardOptions = {},
): Promise<OnboardedUser> {
  const phone = uniquePhone();
  await trpcPost(page, 'auth.requestOtp', { phone });
  const dev = await page.context().request.get(`/api/dev/otp?phone=${encodeURIComponent(phone)}`);
  expect(dev.ok(), 'dev OTP').toBe(true);
  const { code } = (await dev.json()) as { code?: string };
  expect(code).toMatch(/^\d{6}$/);
  await trpcPost(page, 'auth.verifyOtp', { phone, code });
  await trpcPost(page, 'me.setCreature', {
    displayName,
    species: opts.species ?? 'pig',
    colour: opts.colour ?? 'orig',
  });
  await trpcPost(page, 'me.setTaste', { tags: [], budgetBand: 'any' });
  await trpcPost(page, 'me.setVisibility', { mode: 'anon' });
  await trpcPost(page, 'me.completeOnboarding', null);
  const session = await trpcGet<{ userId: string }>(page, 'auth.session');
  return { userId: session.userId, phone };
}

/** Makes two throwaway accounts friends through the dev route. */
export async function befriend(page: Page, aUserId: string, bUserId: string): Promise<void> {
  const response = await page.request.post('/api/dev/befriend', {
    data: { a: aUserId, b: bUserId },
  });
  expect(response.ok(), `dev befriend HTTP ${response.status()}`).toBe(true);
}

/**
 * The first multiple of 5 minutes at least an hour from now; any hour of the
 * day is inside `meetAtValid`'s window (15 minutes to tomorrow 23:55).
 */
export function nextMeetAt(now: number = Date.now()): number {
  return Math.ceil((now + MEET_LEAD_MS) / MEET_STEP_MS) * MEET_STEP_MS;
}

/** The first seeded meeting spot of the cycu town. */
async function firstSpotId(page: Page): Promise<string> {
  const nearest = await trpcGet<{ town: { id: string } }>(page, 'towns.nearest', CYCU_CENTER);
  const town = await trpcGet<{ spots: Array<{ id: string }> }>(page, 'towns.get', {
    id: nearest.town.id,
  });
  const spot = town.spots[0];
  if (spot === undefined) throw new Error('the seeded cycu town has no meeting spots');
  return spot.id;
}

/** Creates a meal through `meals.create`; returns its id. */
export async function createMeal(
  page: Page,
  input: Partial<MealCreateInput> = {},
): Promise<string> {
  const body: MealCreateInput = {
    meetAt: nextMeetAt(),
    meet: { spotId: await firstSpotId(page) },
    mode: 'swipe',
    foodKeys: [],
    inviteUserIds: [],
    openToNearby: false,
    approvalRequired: true,
    womenOnly: false,
    sameSchoolOnly: false,
    ...input,
  };
  const created = await trpcPost<{ id: string }>(page, 'meals.create', body);
  return created.id;
}

/** Mints an invite link and returns the guest path (`/j/<token>`). */
export async function inviteLinkPath(page: Page, mealId: string): Promise<string> {
  const link = await trpcPost<{ path: string }>(page, 'meals.createInviteLink', { id: mealId });
  return link.path;
}
