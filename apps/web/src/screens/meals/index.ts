import type { ComponentType } from 'react';

import { ChengjuScreen } from './ChengjuScreen';
import { ChooseScreen } from './ChooseScreen';
import { DeckStripScreen } from './DeckStripScreen';
import { DeckWinScreen } from './DeckWinScreen';
import { GuestScreen } from './GuestScreen';
import { MealChatScreen } from './MealChatScreen';
import { MealMenuScreen } from './MealMenuScreen';
import { MealNewScreen } from './MealNewScreen';
import { MealScreen } from './MealScreen';
import { PlacePickerScreen } from './PlacePickerScreen';
import { RouletteScreen } from './RouletteScreen';
import { TableScreen } from './TableScreen';

export { ChengjuWatcher } from './ChengjuWatcher';
export { MealRequests } from './MealRequests';

/** The meal-area screens, keyed by their v5 / registry screen id. */
export const MEAL_SCREENS: Record<string, ComponentType> = {
  'meal-new': MealNewScreen,
  meal: MealScreen,
  guest: GuestScreen,
  'place-picker': PlacePickerScreen,
  'meal-menu': MealMenuScreen,
  choose: ChooseScreen,
  'deck-strip': DeckStripScreen,
  'deck-win': DeckWinScreen,
  roulette: RouletteScreen,
  'meal-chat': MealChatScreen,
  table: TableScreen,
  chengju: ChengjuScreen,
};
