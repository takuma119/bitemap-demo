import type { ComponentType } from 'react';

import { MapArriveScreen } from './MapArriveScreen';
import { StampScreen } from './StampScreen';
import { StampDryScreen } from './StampDryScreen';

export { VisitWatcher } from './VisitWatcher';

/** The arrival/stamp screens, keyed by their registry id. */
export const STAMP_SCREENS: Record<string, ComponentType> = {
  'map-arrive': MapArriveScreen,
  stamp: StampScreen,
  'stamp-dry': StampDryScreen,
};
