import { describe, expect, it } from 'vitest';

import {
  parsePushPayload,
  sanitizeNotificationHref,
  shouldHandleNavigationFetch,
} from './sw-logic';

describe('sw-logic', () => {
  describe('sanitizeNotificationHref', () => {
    it('allows same-origin relative paths', () => {
      expect(sanitizeNotificationHref('/notifications')).toBe('/notifications');
      expect(sanitizeNotificationHref('/meal?id=abc-123')).toBe('/meal?id=abc-123');
      expect(sanitizeNotificationHref('/dm?c=1#bottom')).toBe('/dm?c=1#bottom');
      expect(sanitizeNotificationHref('/')).toBe('/');
    });

    it('falls back to / for other-origin, javascript:, protocol-relative, or missing values', () => {
      expect(sanitizeNotificationHref('https://evil.example/phish')).toBe('/');
      expect(sanitizeNotificationHref('http://localhost:5180/meal')).toBe('/');
      expect(sanitizeNotificationHref('//evil.example/phish')).toBe('/');
      expect(sanitizeNotificationHref('javascript:alert(1)')).toBe('/');
      expect(sanitizeNotificationHref('/\\evil.example')).toBe('/');
      expect(sanitizeNotificationHref('')).toBe('/');
      expect(sanitizeNotificationHref(null)).toBe('/');
      expect(sanitizeNotificationHref(undefined)).toBe('/');
      expect(sanitizeNotificationHref(123)).toBe('/');
    });
  });

  describe('parsePushPayload', () => {
    it('parses valid payload and sanitizes href', () => {
      expect(
        parsePushPayload({
          title: '新飯局邀請',
          body: '阿哲邀你吃拉麵',
          href: '/meal?id=m1',
          tag: 'meal-m1',
        }),
      ).toEqual({
        title: '新飯局邀請',
        body: '阿哲邀你吃拉麵',
        href: '/meal?id=m1',
        tag: 'meal-m1',
      });

      expect(parsePushPayload({ title: 'hi', body: 'x', href: 'https://evil.com' })).toEqual({
        title: 'hi',
        body: 'x',
        href: '/',
      });
    });
  });

  describe('shouldHandleNavigationFetch', () => {
    const origin = 'https://bitemap.app';
    it('handles same-origin GET navigations except /api and /media', () => {
      expect(
        shouldHandleNavigationFetch(new URL('https://bitemap.app/'), origin, 'GET', 'navigate'),
      ).toBe(true);
      expect(
        shouldHandleNavigationFetch(
          new URL('https://bitemap.app/notifications'),
          origin,
          'GET',
          'navigate',
        ),
      ).toBe(true);
      expect(
        shouldHandleNavigationFetch(
          new URL('https://bitemap.app/api/trpc'),
          origin,
          'GET',
          'navigate',
        ),
      ).toBe(false);
      expect(
        shouldHandleNavigationFetch(
          new URL('https://bitemap.app/media/1.webp'),
          origin,
          'GET',
          'navigate',
        ),
      ).toBe(false);
      expect(
        shouldHandleNavigationFetch(new URL('https://other.app/'), origin, 'GET', 'navigate'),
      ).toBe(false);
      expect(
        shouldHandleNavigationFetch(new URL('https://bitemap.app/'), origin, 'POST', 'navigate'),
      ).toBe(false);
      expect(
        shouldHandleNavigationFetch(new URL('https://bitemap.app/'), origin, 'GET', 'cors'),
      ).toBe(false);
    });
  });
});
