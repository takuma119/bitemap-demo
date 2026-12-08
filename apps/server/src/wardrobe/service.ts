import type {
  WardrobeBuyOutput,
  WardrobeCatalogOutput,
  WardrobeEquipInput,
  WardrobeEquipped,
} from '@bitemap/shared';

import type { DbHandle } from '../db';

export function wardrobeCatalog(h: DbHandle, userId: string, now: number): WardrobeCatalogOutput {
  void h;
  void userId;
  void now;
  throw new Error('not implemented: wardrobeCatalog');
}

export function buyItem(
  h: DbHandle,
  userId: string,
  itemId: string,
  now: number,
): WardrobeBuyOutput {
  void h;
  void userId;
  void itemId;
  void now;
  throw new Error('not implemented: buyItem');
}

export function equipItems(
  h: DbHandle,
  userId: string,
  input: WardrobeEquipInput,
): WardrobeEquipped {
  void h;
  void userId;
  void input;
  throw new Error('not implemented: equipItems');
}
