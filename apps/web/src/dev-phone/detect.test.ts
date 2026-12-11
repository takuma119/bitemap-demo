import { describe, expect, it } from 'vitest';

import { isViewOnlyDevPlatform, shouldShowDevPhone, type DevPhoneEnv } from './detect';

/** A desktop top-window dev page: the one shape that shows the shell. */
const desktop: DevPhoneEnv = {
  isDev: true,
  isTopWindow: true,
  viewportWidth: 1440,
  search: '',
  pathname: '/',
};

describe('shouldShowDevPhone', () => {
  it('shows on a desktop-width dev top window', () => {
    expect(shouldShowDevPhone(desktop)).toBe(true);
  });

  it('shows at exactly 768 px and hides at 767 px', () => {
    expect(shouldShowDevPhone({ ...desktop, viewportWidth: 768 })).toBe(true);
    expect(shouldShowDevPhone({ ...desktop, viewportWidth: 767 })).toBe(false);
  });

  it('hides on mobile and Playwright phone widths', () => {
    expect(shouldShowDevPhone({ ...desktop, viewportWidth: 394 })).toBe(false);
    expect(shouldShowDevPhone({ ...desktop, viewportWidth: 402 })).toBe(false);
  });

  it('hides outside dev builds', () => {
    expect(shouldShowDevPhone({ ...desktop, isDev: false })).toBe(false);
  });

  it('hides inside an iframe (the preview frame itself)', () => {
    expect(shouldShowDevPhone({ ...desktop, isTopWindow: false })).toBe(false);
  });

  it('hides with ?raw=1, ?parity=1, or ?dev_phone=0', () => {
    expect(shouldShowDevPhone({ ...desktop, search: '?raw=1' })).toBe(false);
    expect(shouldShowDevPhone({ ...desktop, search: '?parity=1' })).toBe(false);
    expect(shouldShowDevPhone({ ...desktop, search: '?dev_phone=0' })).toBe(false);
    expect(shouldShowDevPhone({ ...desktop, search: '?raw=1&parity=1' })).toBe(false);
  });

  it('still shows with unrelated params and with ?dev_phone=1', () => {
    expect(shouldShowDevPhone({ ...desktop, search: '?theme=dark' })).toBe(true);
    expect(shouldShowDevPhone({ ...desktop, search: '?dev_phone=1' })).toBe(true);
    expect(shouldShowDevPhone({ ...desktop, search: 'theme=dark&dev_phone=1' })).toBe(true);
  });

  it('does not treat look-alike values as opt-outs', () => {
    expect(shouldShowDevPhone({ ...desktop, search: '?raw=0' })).toBe(true);
    expect(shouldShowDevPhone({ ...desktop, search: '?parity=10' })).toBe(true);
    expect(shouldShowDevPhone({ ...desktop, search: '?dev_phone=10' })).toBe(true);
  });

  it('hides on the dev gallery', () => {
    expect(shouldShowDevPhone({ ...desktop, pathname: '/__gallery' })).toBe(false);
    expect(shouldShowDevPhone({ ...desktop, pathname: '/__gallery/colours' })).toBe(false);
    expect(shouldShowDevPhone({ ...desktop, pathname: '/__gallery/specimen/pig' })).toBe(false);
  });

  it('shows on ordinary app routes', () => {
    for (const pathname of ['/', '/meals', '/me', '/onboard-phone', '/j/some-token']) {
      expect(shouldShowDevPhone({ ...desktop, pathname }), pathname).toBe(true);
    }
  });

  it('is view-only on win32 only', () => {
    expect(isViewOnlyDevPlatform('win32')).toBe(true);
    expect(isViewOnlyDevPlatform('linux')).toBe(false);
    expect(isViewOnlyDevPlatform('darwin')).toBe(false);
  });

  it('hides on a non-finite viewport width', () => {
    expect(shouldShowDevPhone({ ...desktop, viewportWidth: Number.NaN })).toBe(false);
    expect(shouldShowDevPhone({ ...desktop, viewportWidth: Number.POSITIVE_INFINITY })).toBe(false);
  });
});
