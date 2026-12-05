/**
 * Component parity specimens (WP0.3b-1). The e2e worker reads this table:
 *
 *   screen   prototype screen id to open in the v5 harness
 *   selector CSS selector of the instance inside the harness `.ph-view`
 *   nth      0-based index when the selector matches several elements
 *   bg       token suffix for the surface the specimen sits on (`--c-<bg>`)
 *
 * The specimen route renders the same instance at `x`, `y` and `width` from
 * the URL, so `expectParity(page, screen, theme, { clip })` can compare the
 * same CSS-px rectangle of both pages. `colours` is the full 394x853 page.
 */
export type SpecimenKey =
  | 'tabbar'
  | 'page-head'
  | 'buttons'
  | 'chips'
  | 'seg'
  | 'toggles'
  | 'otp'
  | 'wheel'
  | 'place-rows'
  | 'tags'
  | 'inputbar'
  | 'colours';

export interface Specimen {
  key: SpecimenKey;
  screen: string;
  selector: string;
  nth: number;
  bg: string;
}

export const SPECIMENS: Specimen[] = [
  { key: 'tabbar', screen: 'meals-home', selector: 'nav.ph-tabs', nth: 0, bg: 'bg' },
  { key: 'page-head', screen: 'settings', selector: '.hd', nth: 0, bg: 'bg' },
  { key: 'buttons', screen: 'levelup', selector: '.pg-foot', nth: 0, bg: 'bg' },
  // The 預算 chips live on the meal page in v5 (`meal`, line 152); meal-new
  // has the meeting-point chips. We use the 預算 instance the brief describes.
  { key: 'chips', screen: 'meal', selector: '.chips[data-one]', nth: 0, bg: 'card' },
  { key: 'seg', screen: 'settings', selector: '.seg', nth: 0, bg: 'card' },
  { key: 'toggles', screen: 'settings', selector: '.pg-sc > .card', nth: 1, bg: 'bg' },
  { key: 'otp', screen: 'onboard-code', selector: 'label:has(> .otp)', nth: 0, bg: 'bg' },
  { key: 'wheel', screen: 'meal-new', selector: '#wh-t', nth: 0, bg: 'card' },
  { key: 'place-rows', screen: 'map-half', selector: '.rows.flat', nth: 0, bg: 'card' },
  { key: 'tags', screen: 'table', selector: '.pg-sc > .chips', nth: 0, bg: 'bg' },
  { key: 'inputbar', screen: 'meal-chat', selector: '.inputbar', nth: 0, bg: 'card' },
  { key: 'colours', screen: 'colours', selector: '.pg', nth: 0, bg: 'bg' },
];

export const SPECIMEN_BY_KEY: ReadonlyMap<string, Specimen> = new Map(
  SPECIMENS.map((specimen) => [specimen.key, specimen]),
);
