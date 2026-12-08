/**
 * The three meal jobs and their boot reconcile (`rules.md` §8.9). Scheduling
 * is deduped on `mealId`; every handler re-checks the meal state, so duplicate
 * rows, late runs and runs of cancelled meals are no-ops.
 */
import { MEAL_EXPIRE_AFTER_MEET_MS, type IdFactory } from '@bitemap/shared';

import type { DbHandle } from '../db';
import type { JobRunner } from '../jobs/runner';
import type { MealRuntime } from './access';
import { deadlineJob, invitesExpireJob, mealSoonJob, windowCloseJob } from './decisions';

export const MEAL_DEADLINE_JOB = 'meal.deadline';
export const MEAL_WINDOW_CLOSE_JOB = 'meal.window_close';
export const MEAL_INVITES_EXPIRE_JOB = 'meal.invites_expire';
export const MEAL_SOON_JOB = 'meal.soon';
export const MEAL_SOON_BEFORE_MS = 30 * 60 * 1000;

export interface SchedulableMeal {
  id: string;
  meetAt: number;
  mode: 'swipe' | 'fixed';
}

/** Schedules the 30-min-before-meeting reminder for a decided meal (`rules.md` §19). */
export function scheduleMealSoonJob(
  jobs: JobRunner | undefined,
  mealId: string,
  meetAt: number,
  now: number,
): void {
  if (!jobs) return;
  const runAt = meetAt - MEAL_SOON_BEFORE_MS;
  if (runAt <= now) return;
  jobs.schedule(MEAL_SOON_JOB, runAt, { mealId, meetAt }, { dedupeKey: `meal.soon:${mealId}` });
}

/** Schedules the jobs of one meal (create, starter pack, boot reconcile). */
export function scheduleMealJobs(jobs: JobRunner, meal: SchedulableMeal, now?: number): void {
  const payload = { mealId: meal.id };
  if (meal.mode === 'swipe') {
    jobs.schedule(MEAL_DEADLINE_JOB, meal.meetAt, payload, { dedupeKey: meal.id });
  } else if (now !== undefined) {
    scheduleMealSoonJob(jobs, meal.id, meal.meetAt, now);
  }
  jobs.schedule(MEAL_INVITES_EXPIRE_JOB, meal.meetAt, payload, { dedupeKey: meal.id });
  jobs.schedule(MEAL_WINDOW_CLOSE_JOB, meal.meetAt + MEAL_EXPIRE_AFTER_MEET_MS, payload, {
    dedupeKey: meal.id,
  });
}

/** The starter pack has no job runner, so it inserts the same pending rows. */
export function insertMealJobs(
  h: DbHandle,
  ids: IdFactory,
  meal: SchedulableMeal,
  createdAt: number,
): void {
  const insert = (kind: string, runAt: number): void => {
    const existing = h.sqlite
      .prepare(
        `SELECT 1 AS hit FROM jobs
          WHERE kind = ? AND dedupe_key = ? AND status = 'pending' LIMIT 1`,
      )
      .get(kind, meal.id) as { hit: number } | undefined;
    if (existing !== undefined) return;
    h.sqlite
      .prepare(
        `INSERT INTO jobs (id, kind, run_at, payload, dedupe_key, status, attempts, last_error, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', 0, NULL, ?)`,
      )
      .run(ids.next(), kind, runAt, JSON.stringify({ mealId: meal.id }), meal.id, createdAt);
  };
  if (meal.mode === 'swipe') insert(MEAL_DEADLINE_JOB, meal.meetAt);
  insert(MEAL_INVITES_EXPIRE_JOB, meal.meetAt);
  insert(MEAL_WINDOW_CLOSE_JOB, meal.meetAt + MEAL_EXPIRE_AFTER_MEET_MS);
}

/** Adds the missing jobs of every choosing/decided meal (boot hook). */
export function reconcileMealJobs(h: DbHandle, jobs: JobRunner, now?: number): void {
  const rows = h.sqlite
    .prepare(
      `SELECT id, meet_at AS meetAt, mode, state FROM meals
        WHERE state IN ('choosing', 'decided')`,
    )
    .all() as Array<SchedulableMeal & { state: string }>;
  for (const row of rows) {
    scheduleMealJobs(jobs, row, now);
    if (row.state === 'decided' && now !== undefined) {
      scheduleMealSoonJob(jobs, row.id, row.meetAt, now);
    }
  }
}

function mealIdOf(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const value = (payload as { mealId?: unknown }).mealId;
  return typeof value === 'string' ? value : null;
}

function mealSoonPayloadOf(payload: unknown): { mealId: string; meetAt: number } | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const mealId = (payload as { mealId?: unknown }).mealId;
  const meetAt = (payload as { meetAt?: unknown }).meetAt;
  if (typeof mealId !== 'string' || typeof meetAt !== 'number') return null;
  return { mealId, meetAt };
}

/** Registers the meal handlers and the boot reconcile on the app's runner. */
export function registerMealJobs(jobs: JobRunner, rt: MealRuntime): void {
  jobs.register(MEAL_DEADLINE_JOB, (payload) => {
    const mealId = mealIdOf(payload);
    if (mealId !== null) deadlineJob(rt, mealId);
  });
  jobs.register(MEAL_WINDOW_CLOSE_JOB, (payload) => {
    const mealId = mealIdOf(payload);
    if (mealId !== null) windowCloseJob(rt, mealId);
  });
  jobs.register(MEAL_INVITES_EXPIRE_JOB, (payload) => {
    const mealId = mealIdOf(payload);
    if (mealId !== null) invitesExpireJob(rt, mealId);
  });
  jobs.register(MEAL_SOON_JOB, (payload) => {
    const parsed = mealSoonPayloadOf(payload);
    if (parsed !== null) mealSoonJob(rt, parsed.mealId, parsed.meetAt);
  });
  jobs.onBoot(() => reconcileMealJobs(rt.h, jobs, rt.clock.now()));
}
