import { beforeEach, describe, expect, it, vi } from 'vitest';

import { firebaseErrorMessage } from './phoneAuthClient';

const firebaseMocks = vi.hoisted(() => {
  const render = vi.fn(() => Promise.resolve('widget-id'));
  const clear = vi.fn();
  const instances: Array<{ container: HTMLElement }> = [];
  const signOut = vi.fn(() => Promise.resolve());
  const signInWithPhoneNumber = vi.fn(() =>
    Promise.resolve({
      confirm: () =>
        Promise.resolve({
          user: { getIdToken: () => Promise.resolve('id-token') },
        }),
    }),
  );
  return { render, clear, instances, signOut, signInWithPhoneNumber };
});

vi.mock('@firebase/app', () => ({
  getApps: () => [],
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('@firebase/auth', () => {
  class RecaptchaVerifier {
    render = firebaseMocks.render;
    clear = firebaseMocks.clear;

    constructor(_auth: unknown, container: HTMLElement) {
      firebaseMocks.instances.push({ container });
    }
  }
  return {
    initializeAuth: vi.fn(() => ({ languageCode: 'en' })),
    inMemoryPersistence: {},
    RecaptchaVerifier,
    signInWithPhoneNumber: firebaseMocks.signInWithPhoneNumber,
    signOut: firebaseMocks.signOut,
  };
});

/**
 * The exact copy `rules.md` requires for each Firebase Phone Auth failure.
 * Every mapped code reads the same in both steps; only the fallback differs.
 */
const MAPPED: ReadonlyArray<readonly [string, string]> = [
  ['auth/invalid-phone-number', '手機號碼格式不對，請再檢查一次'],
  ['auth/missing-phone-number', '手機號碼格式不對，請再檢查一次'],
  ['auth/invalid-verification-code', '驗證碼不對，請再試一次'],
  ['auth/missing-verification-code', '驗證碼不對，請再試一次'],
  ['auth/code-expired', '驗證碼過期了，請重新傳送'],
  ['auth/too-many-requests', '嘗試太多次了，請晚點再試'],
  ['auth/quota-exceeded', '簡訊暫時傳不出去，請晚點再試'],
  ['auth/network-request-failed', '網路不穩，請再試一次'],
  ['auth/captcha-check-failed', '安全驗證沒通過，請再試一次'],
  ['auth/invalid-app-credential', '安全驗證沒通過，請再試一次'],
];

describe('firebaseErrorMessage', () => {
  it.each(MAPPED)('%s maps to its copy in both steps', (code, expected) => {
    expect(firebaseErrorMessage(code, 'send')).toBe(expected);
    expect(firebaseErrorMessage(code, 'confirm')).toBe(expected);
  });

  it('falls back per step for unknown and undefined codes', () => {
    for (const code of ['auth/unknown-code', 'auth/internal-error', undefined]) {
      expect(firebaseErrorMessage(code, 'send')).toBe('傳送失敗，請再試一次');
      expect(firebaseErrorMessage(code, 'confirm')).toBe('登入失敗，請再試一次');
    }
  });
});

describe('createFirebasePhoneClient', () => {
  beforeEach(() => {
    firebaseMocks.render.mockClear();
    firebaseMocks.clear.mockClear();
    firebaseMocks.signOut.mockClear();
    firebaseMocks.signInWithPhoneNumber.mockClear();
    firebaseMocks.instances.length = 0;
    document.body.innerHTML = '';
  });

  it('hides the reCAPTCHA container and warmUp renders the verifier once', async () => {
    const { createFirebasePhoneClient } = await import('./firebasePhone');
    const client = createFirebasePhoneClient({
      apiKey: 'test-key',
      authDomain: 'test.firebaseapp.com',
      projectId: 'test-proj',
    });

    client.warmUp?.();

    expect(firebaseMocks.render).toHaveBeenCalledTimes(1);
    const container = firebaseMocks.instances[0]?.container;
    expect(container?.getAttribute('aria-hidden')).toBe('true');
    expect(container?.style.position).toBe('fixed');
    expect(container?.style.width).toBe('0px');
    expect(container?.style.height).toBe('0px');
    expect(container?.style.overflow).toBe('hidden');
    expect(container?.style.opacity).toBe('0');
    expect(container?.style.pointerEvents).toBe('none');

    client.dispose();
    client.warmUp?.();
    expect(firebaseMocks.render).toHaveBeenCalledTimes(1);
  });

  it('confirm resolves the ID token without awaiting signOut', async () => {
    firebaseMocks.signOut.mockImplementationOnce(() => new Promise<void>(() => undefined));
    const { createFirebasePhoneClient } = await import('./firebasePhone');
    const client = createFirebasePhoneClient({
      apiKey: 'test-key',
      authDomain: 'test.firebaseapp.com',
      projectId: 'test-proj',
    });

    const pending = await client.sendCode('+886912345678');
    await expect(pending.confirm('123456')).resolves.toBe('id-token');
    expect(firebaseMocks.signOut).toHaveBeenCalledTimes(1);

    client.dispose();
  });
});
