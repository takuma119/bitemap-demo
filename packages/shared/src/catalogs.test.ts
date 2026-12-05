import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import {
  ACC_KEYS,
  ACCESSORIES,
  BUDGET_BANDS,
  COLOURS,
  COLOUR_KEYS,
  CUISINES,
  CUISINE_KEYS,
  CROWD_TAGS,
  FOOD_KEYS,
  HATS,
  HAT_KEYS,
  ITEM_CATALOG,
  type ItemKind,
  PLACE_EDIT_FIELDS,
  REPORT_KINDS,
  SPECIES,
  SPECIES_KEYS,
  TASTE_TAGS,
  TITLES,
  VISIBILITY_MODES,
} from './catalogs';
import {
  acc,
  budgetBand,
  colour,
  crowdTag,
  cuisineKey,
  foodKey,
  hat,
  placeEditField,
  reportKind,
  species,
  tasteTag,
  visibility,
} from './schemas';

interface ManifestEntry {
  id: string;
  zh: string;
}

interface Manifest {
  creatures: {
    species: ManifestEntry[];
    colours: ManifestEntry[];
    hats: ManifestEntry[];
    accs: ManifestEntry[];
  };
  icons: ManifestEntry[];
}

const root = new URL('../../../', import.meta.url);

function readRepoFile(path: string): string {
  return readFileSync(new URL(path, root), 'utf8');
}

const manifest = JSON.parse(readRepoFile('design/v5-prototype/assets/manifest.json')) as Manifest;

const kit = readRepoFile('design/v5-prototype/js/kit.js');
const catsLine = kit.split('\n').find((line) => line.includes('V5.CATS = ['));
if (catsLine === undefined) throw new Error('V5.CATS not found in kit.js');
const catPairs: ReadonlyArray<readonly [string, string]> = [
  ...catsLine.matchAll(/\["([a-z]+)",\s*"([^"]+)"\]/g),
].map((match) => [match[1] ?? '', match[2] ?? ''] as const);

const tokensCss = readRepoFile('apps/web/src/styles/tokens.css');

const manifestPairs = (entries: ManifestEntry[]): ReadonlyArray<readonly [string, string]> =>
  entries.map((entry) => [entry.id, entry.zh] as const);

function expectUniqueKeys(keys: readonly string[]): void {
  expect(new Set(keys).size).toBe(keys.length);
}

describe('creature catalogs match the asset manifest', () => {
  it('species', () => {
    expect(SPECIES.map((entry) => [entry.key, entry.zh])).toEqual(
      manifestPairs(manifest.creatures.species),
    );
    expect(SPECIES).toHaveLength(6);
    expectUniqueKeys(SPECIES.map((entry) => entry.key));
  });

  it('colours', () => {
    expect(COLOURS.map((entry) => [entry.key, entry.zh])).toEqual(
      manifestPairs(manifest.creatures.colours),
    );
    expect(COLOURS).toHaveLength(6);
    expectUniqueKeys(COLOURS.map((entry) => entry.key));
  });

  it('hats', () => {
    expect(HATS.map((entry) => [entry.key, entry.zh])).toEqual(
      manifestPairs(manifest.creatures.hats),
    );
    expect(HATS).toHaveLength(6);
    expectUniqueKeys(HATS.map((entry) => entry.key));
  });

  it('accessories', () => {
    expect(ACCESSORIES.map((entry) => [entry.key, entry.zh])).toEqual(
      manifestPairs(manifest.creatures.accs),
    );
    expect(ACCESSORIES).toHaveLength(11);
    expectUniqueKeys(ACCESSORIES.map((entry) => entry.key));
  });
});

describe('cuisine catalog', () => {
  it('has the nine V5.CATS cuisines in chip order', () => {
    expect(CUISINES.map((entry) => [entry.key, entry.zh])).toEqual(catPairs);
    expect(CUISINES).toHaveLength(9);
    expectUniqueKeys(CUISINES.map((entry) => entry.key));
  });

  it('uses manifest food icons and tint variables that tokens.css defines', () => {
    const iconIds = new Set(manifest.icons.map((icon) => icon.id));
    for (const cuisine of CUISINES) {
      expect(iconIds.has(cuisine.icon), cuisine.key).toBe(true);
      expect(tokensCss.includes(`${cuisine.tint}:`), cuisine.tint).toBe(true);
    }
  });

  it('includes every cuisine key in FOOD_KEYS plus any', () => {
    expect([...FOOD_KEYS]).toEqual([...CUISINE_KEYS, 'any']);
  });
});

describe('other catalogs', () => {
  it('have unique keys and a zh label each', () => {
    for (const list of [
      TASTE_TAGS,
      CROWD_TAGS,
      REPORT_KINDS,
      PLACE_EDIT_FIELDS,
      VISIBILITY_MODES,
      TITLES,
    ]) {
      expectUniqueKeys(list.map((entry) => entry.key));
      for (const entry of list) expect(entry.zh.length, entry.key).toBeGreaterThan(0);
    }
    expect(TASTE_TAGS).toHaveLength(10);
    expect(CROWD_TAGS).toHaveLength(6);
  });

  it('orders titles by the §12.5 priority list', () => {
    expect(TITLES.map((title) => title.zh)).toEqual([
      '宵夜魂',
      '夜市常客',
      '早餐控',
      '拉麵派',
      '麵食派',
      '甜點胃',
      '咖啡因',
      '便當派',
      '小吃控',
      '手搖控',
      '咖哩派',
      '巷口常客',
      '覓食新手',
    ]);
  });
});

describe('item catalog', () => {
  it('lists every wardrobe item exactly once', () => {
    const groups: Array<
      readonly [ItemKind, readonly string[], readonly { key: string; zh: string }[]]
    > = [
      ['species', SPECIES_KEYS, SPECIES],
      ['colour', COLOUR_KEYS, COLOURS],
      ['hat', HAT_KEYS, HATS],
      ['acc', ACC_KEYS, ACCESSORIES],
    ];
    expect(ITEM_CATALOG).toHaveLength(6 + 6 + 6 + 11);
    expectUniqueKeys(ITEM_CATALOG.map((item) => item.id));
    for (const [kind, keys, defs] of groups) {
      const items = ITEM_CATALOG.filter((item) => item.kind === kind);
      expect(items.map((item) => item.key)).toEqual([...keys]);
      for (const item of items) {
        const def = defs.find((entry) => entry.key === item.key);
        expect(item.zh, item.id).toBe(def?.zh);
      }
    }
  });

  it('marks unlock-only items as unbuyable', () => {
    for (const itemId of ['species:bun', 'colour:douhua', 'acc:lantern']) {
      const item = ITEM_CATALOG.find((entry) => entry.id === itemId);
      expect(item?.price, itemId).toBeNull();
      expect(item?.unlock, itemId).not.toBeNull();
    }
  });

  it('unlocks hats with the §12.6 cuisines', () => {
    const hatCuisines = ITEM_CATALOG.filter((item) => item.kind === 'hat').map((item) => {
      return item.unlock?.kind === 'cuisine_stamps' ? item.unlock.cuisine : null;
    });
    expect(hatCuisines).toEqual(['ramen', 'bento', 'snack', 'breakfast', 'dessert', 'drink']);
  });
});

describe('catalog key schemas', () => {
  const cases: Array<
    [string, { safeParse: (value: unknown) => { success: boolean } }, readonly string[]]
  > = [
    ['cuisineKey', cuisineKey, CUISINES.map((entry) => entry.key)],
    ['foodKey', foodKey, FOOD_KEYS],
    ['tasteTag', tasteTag, TASTE_TAGS.map((entry) => entry.key)],
    ['budgetBand', budgetBand, BUDGET_BANDS.map((entry) => entry.key)],
    ['species', species, SPECIES.map((entry) => entry.key)],
    ['colour', colour, COLOURS.map((entry) => entry.key)],
    ['hat', hat, HATS.map((entry) => entry.key)],
    ['acc', acc, ACCESSORIES.map((entry) => entry.key)],
    ['visibility', visibility, VISIBILITY_MODES.map((entry) => entry.key)],
    ['crowdTag', crowdTag, CROWD_TAGS.map((entry) => entry.key)],
    ['reportKind', reportKind, REPORT_KINDS.map((entry) => entry.key)],
    ['placeEditField', placeEditField, PLACE_EDIT_FIELDS.map((entry) => entry.key)],
  ];

  it.each(cases)('%s accepts every catalog key and rejects nope', (_name, schema, keys) => {
    for (const key of keys) expect(schema.safeParse(key).success, key).toBe(true);
    expect(schema.safeParse('nope').success).toBe(false);
  });
});
