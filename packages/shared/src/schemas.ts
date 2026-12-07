import { z } from 'zod';

import {
  ACC_KEYS,
  BUDGET_BAND_KEYS,
  COLOUR_KEYS,
  CROWD_TAG_KEYS,
  CUISINE_KEYS,
  FOOD_KEYS,
  HAT_KEYS,
  PLACE_EDIT_FIELD_KEYS,
  REPORT_KIND_KEYS,
  SPECIES_KEYS,
  TASTE_TAG_KEYS,
  VISIBILITY_MODE_KEYS,
  isReservedHandle,
} from './catalogs';
import { parseHHMM } from './time';

/** A point: lat in [-90, 90], lng in [-180, 180]. */
export const latLng = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
});

export type LatLngInput = z.infer<typeof latLng>;

const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isRealCalendarDay(value: string): boolean {
  if (!DAY_KEY_PATTERN.test(value)) return false;
  const [y, mo, da] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, da));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === da;
}

/** A real calendar date in the `YYYY-MM-DD` Taipei day-key format. */
export const dayKey = z
  .string()
  .regex(DAY_KEY_PATTERN, 'expected YYYY-MM-DD')
  .refine(isRealCalendarDay, 'not a real calendar date');

export type DayKey = z.infer<typeof dayKey>;

/** Wall-clock `HH:MM` from 00:00 through 24:00. */
export const hhmm = z.string().refine((value) => {
  try {
    parseHHMM(value);
    return true;
  } catch {
    return false;
  }
}, 'expected HH:MM between 00:00 and 24:00');

export type Hhmm = z.infer<typeof hhmm>;

/** Minutes of a Taipei day, 0–1439. */
export const minuteOfDay = z.number().int().min(0).max(1439);

export type MinuteOfDay = z.infer<typeof minuteOfDay>;

/** A UUIDv7 identifier (all table ids). */
export const id = z.uuidv7();

export type Id = z.infer<typeof id>;

/**
 * Taiwan mobile input. Accepts `09xxxxxxxx`, `9xxxxxxxx` and `+8869xxxxxxxx`
 * with optional spaces or dashes, and returns the stored E.164 value
 * `+8869XXXXXXXX`; anything else returns `null`.
 */
export function normalizePhone(raw: string): string | null {
  const compact = raw.replace(/[\s-]/g, '');
  let national: string | null = null;
  if (/^09\d{8}$/.test(compact)) {
    national = `9${compact.slice(2)}`;
  } else if (/^9\d{8}$/.test(compact)) {
    national = compact;
  } else if (/^\+8869\d{8}$/.test(compact)) {
    national = compact.slice(4);
  }
  return national === null ? null : `+886${national}`;
}

/** A phone input that normalises to a valid Taiwan mobile. */
export const phoneInput = z
  .string()
  .refine((value) => normalizePhone(value) !== null, 'expected a Taiwan mobile number');

export type PhoneInput = z.infer<typeof phoneInput>;

/** A six-digit OTP code. */
export const otpCode = z.string().regex(/^\d{6}$/, 'expected 6 digits');

export type OtpCode = z.infer<typeof otpCode>;

/** Onboarding display name: 1–10 chars (the prototype input's maxlength). */
export const displayName = z.string().trim().min(1).max(10);

export type DisplayName = z.infer<typeof displayName>;

/** Handle: 3–20 chars of lowercase letters, digits, `_` or `.`, lowercased. */
export const handle = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9_.]{3,20}$/, 'expected 3–20 lowercase letters, digits, _ or .');

export type Handle = z.infer<typeof handle>;

/** Optional private gender (§22); `null` clears it. */
export const gender = z.enum(['female', 'male', 'other']);

export type Gender = z.infer<typeof gender>;

/** LINE ID: 4–20 of `a-z 0-9 _ . -`, trimmed and lowercased (§22). */
export const lineId = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{4,20}$/, 'expected 4–20 lowercase letters, digits, _ . or -');

export type LineId = z.infer<typeof lineId>;

/** Catalog key enums; each accepts exactly its catalog's keys. */
export const cuisineKey = z.enum(CUISINE_KEYS);
export const foodKey = z.enum(FOOD_KEYS);
export const tasteTag = z.enum(TASTE_TAG_KEYS);
export const budgetBand = z.enum(BUDGET_BAND_KEYS);
export const species = z.enum(SPECIES_KEYS);
export const colour = z.enum(COLOUR_KEYS);
export const hat = z.enum(HAT_KEYS);
export const acc = z.enum(ACC_KEYS);
export const visibility = z.enum(VISIBILITY_MODE_KEYS);
export const crowdTag = z.enum(CROWD_TAG_KEYS);
export const reportKind = z.enum(REPORT_KIND_KEYS);
export const placeEditField = z.enum(PLACE_EDIT_FIELD_KEYS);

/** `me.update` input (§22); a reserved handle is rejected here. */
export const profileUpdateInput = z.object({
  displayName: displayName.optional(),
  handle: handle.refine((value) => !isReservedHandle(value), '這個 ID 不能使用').optional(),
  gender: gender.nullable().optional(),
  lineId: lineId.nullable().optional(),
  phoneSearchable: z.boolean().optional(),
});

export type ProfileUpdateInput = z.infer<typeof profileUpdateInput>;

/** `me.setHomeZone` input; `null` clears the home zone. */
export const setHomeZoneInput = z.object({ zone: latLng.nullable() });

export type SetHomeZoneInput = z.infer<typeof setHomeZoneInput>;

export const setHomeZoneOutput = z.object({ homeZone: latLng.nullable() });

export type SetHomeZoneOutput = z.infer<typeof setHomeZoneOutput>;

/** `me.privacy`: the visibility preview needs my own daily alias. */
export const mePrivacyOutput = z.object({
  mode: visibility,
  alias: z.string().min(1),
  homeZone: latLng.nullable(),
});

export type MePrivacyOutput = z.infer<typeof mePrivacyOutput>;

/** `me.deleteAccount` confirmation (§22): the user must type 刪除. */
export const deleteAccountInput = z.object({ confirm: z.literal('刪除') });

export type DeleteAccountInput = z.infer<typeof deleteAccountInput>;
