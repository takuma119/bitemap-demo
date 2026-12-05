/**
 * Data-only town definition for 中原大學 (CYCU), Zhongli, Taoyuan.
 *
 * Coordinates come from OpenStreetMap, looked up once when this file was
 * written (see town-sources.json for the element or derivation behind each
 * one). Seeds and tests never call the network; this module holds numbers only.
 */

export const TOWN = {
  slug: 'cycu',
  name: '中原大學',
  short: '中原',
  districtLabel: '中原商圈',
  center: { lat: 24.957113, lng: 121.242553 },
  radiusM: 900,
} as const;

/** The five meeting points, in display (sort) order. */
export const TOWN_SPOTS = [
  { name: '校門口', lat: 24.957228, lng: 121.240428 },
  { name: '圖書館前', lat: 24.958276, lng: 121.241094 },
  { name: '夜市入口', lat: 24.955992, lng: 121.240368 },
  { name: '中北路口', lat: 24.956821, lng: 121.239215 },
  { name: '實踐路', lat: 24.955111, lng: 121.241159 },
] as const;

/** The two district zones the map shades. */
export const TOWN_ZONES = [
  { name: '夜市一帶', lat: 24.95486, lng: 121.239589, radiusM: 250 },
  { name: '實踐路一帶', lat: 24.955111, lng: 121.241159, radiusM: 250 },
] as const;

/**
 * The school seeded as verified-email domain owner.
 * WP1.x must confirm that cycu.edu.tw is the current student mail domain.
 */
export const SCHOOL = {
  name: '中原大學',
  emailDomain: 'cycu.edu.tw',
} as const;

/** Fixed instant for every base-seed row, so seeds stay deterministic. */
export const BASE_SEED_NOW_MS = Date.parse('2026-12-01T12:00:00+08:00');

/** Seed for the deterministic UUIDv7 source. */
export const BASE_SEED = 0x63796375; // "cycu"
