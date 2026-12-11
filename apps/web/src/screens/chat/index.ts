import type { ComponentType } from 'react';

import { ChatFriendsScreen } from './ChatFriendsScreen';
import { DmScreen } from './DmScreen';
import { MealsHomeScreen } from './MealsHomeScreen';
import { ReportBlockScreen } from './ReportBlockScreen';

/** The chat-area screens, keyed by their v5 / registry screen id. */
export const CHAT_SCREENS: Record<string, ComponentType> = {
  'meals-home': MealsHomeScreen,
  'chat-home': ChatFriendsScreen,
  dm: DmScreen,
  'report-block': ReportBlockScreen,
  'ghost-report': ReportBlockScreen,
};
