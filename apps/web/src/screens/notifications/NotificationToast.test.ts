import { describe, expect, it } from 'vitest';

import { shouldToastNotification } from './shouldToastNotification';

describe('shouldToastNotification', () => {
  const mealNotif = {
    refType: 'meal',
    refId: 'M',
    href: '/meal?id=M',
  };

  it('suppresses meal notification when on /deck-win?id=M', () => {
    expect(shouldToastNotification(mealNotif, { pathname: '/deck-win', search: '?id=M' })).toBe(
      false,
    );
  });

  it('shows meal notification when on /deck-win?id=OTHER', () => {
    expect(shouldToastNotification(mealNotif, { pathname: '/deck-win', search: '?id=OTHER' })).toBe(
      true,
    );
  });

  it('shows meal notification when on /', () => {
    expect(shouldToastNotification(mealNotif, { pathname: '/', search: '' })).toBe(true);
  });

  it('suppresses friend request notification when on /friends with href /friends', () => {
    expect(
      shouldToastNotification(
        { refType: 'friend', refId: 'F1', href: '/friends' },
        { pathname: '/friends', search: '' },
      ),
    ).toBe(false);
  });

  it('suppresses any notification when on /notifications', () => {
    expect(shouldToastNotification(mealNotif, { pathname: '/notifications', search: '' })).toBe(
      false,
    );
  });

  it('suppresses notification when href carries id=<refId> and current URL has matching id', () => {
    expect(
      shouldToastNotification(
        { refType: null, refId: 'M', href: '/meal-chat?id=M' },
        { pathname: '/deck-win', search: '?id=M' },
      ),
    ).toBe(false);
  });
});
