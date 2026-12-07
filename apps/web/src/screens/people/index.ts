import type { ComponentType } from 'react';

import { GhostCardScreen } from './GhostCardScreen';
import { WaveScreen } from './WaveScreen';

/** The stranger-card and first-message overlays, keyed by screen id. */
export const PEOPLE_SCREENS: Record<string, ComponentType> = {
  'ghost-card': GhostCardScreen,
  'ghost-eat': GhostCardScreen,
  wave: WaveScreen,
};
