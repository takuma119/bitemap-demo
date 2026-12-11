/**
 * Meal-domain e2e helpers (WP4.3): throwaway accounts, direct tRPC calls that
 * share the page's cookie jar, a valid future meet time and a meal created
 * through the real router. Nothing here signs in as a seeded persona; every
 * account gets a fresh id through the dev sign-in route so parallel specs
 * never share state and never spend the OTP per-IP budget.
 */
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';

interface TrpcData<T> {
  result: { data: T };
}

/** The `meals.create` input, spelled out so e2e need not depend on shared. */
export interface MealCreateInput {
  meetAt: number;
  meet: { spotId: string } | { lat: number; lng: number; label: string };
  mode: 'swipe' | 'fixed';
  placeId?: string;
  candidatePlaceIds?: string[];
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

/** A fresh UUIDv7 for every call (the DB persists in one run; v4 ids are rejected). */
function uuidv7(): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(Date.now(), 0, 6);
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return (
    `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-` +
    `${hex.slice(16, 20)}-${hex.slice(20)}`
  );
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
  /** Synthetic dev accounts have no phone number. */
  phone: null;
}

/** Dev sign-in plus the onboarding mutations; returns the new account's id. */
export async function onboardUser(
  page: Page,
  displayName: string,
  opts: OnboardOptions = {},
): Promise<OnboardedUser> {
  const userId = uuidv7();
  const signedIn = await page
    .context()
    .request.post('/api/dev/session', { data: { userId, profile: true } });
  expect(signedIn.ok(), `dev session HTTP ${signedIn.status()}`).toBe(true);
  await trpcPost(page, 'me.setCreature', {
    displayName,
    species: opts.species ?? 'pig',
    colour: opts.colour ?? 'orig',
  });
  await trpcPost(page, 'me.setTaste', { tags: [], budgetBand: 'any' });
  await trpcPost(page, 'me.setVisibility', { mode: 'anon' });
  await trpcPost(page, 'me.completeOnboarding', null);
  return { userId, phone: null };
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
