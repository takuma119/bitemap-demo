import type { ComponentType } from 'react';

import { FriendsScreen } from './FriendsScreen';
import { MyQrScreen } from './MyQrScreen';

export { PendingQrAdd } from './pendingQrAdd';

/** The people-area screens, keyed by their v5 / registry screen id. */
export const FRIENDS_SCREENS: Record<string, ComponentType> = {
  friends: FriendsScreen,
  'my-qr': MyQrScreen,
};
