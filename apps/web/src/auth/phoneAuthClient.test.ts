import { describe, expect, it } from 'vitest';

import { firebaseErrorMessage } from './phoneAuthClient';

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
