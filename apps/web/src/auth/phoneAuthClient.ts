/**
 * Firebase Phone Auth behind a small interface, so the onboarding screens
 * never import `@firebase/*` themselves and tests can inject a fake. The real
 * implementation lives in `firebasePhone.ts`, reached only through the dynamic
 * import below (it must stay in its own chunk).
 */
import { createContext } from 'react';

/** One SMS sign-in session; `confirm` resolves the Firebase ID token. */
export interface PendingPhoneSignIn {
  confirm(code: string): Promise<string>;
}

/** The client the onboarding screens use when the server is on Firebase. */
export interface PhoneAuthClient {
  sendCode(phoneE164: string): Promise<PendingPhoneSignIn>;
  warmUp?(): void;
  dispose(): void;
}

/** The public Firebase config `auth.config` sends to the browser. */
export interface FirebasePhoneConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
}

/** Public config → a live client; async because the SDK is loaded lazily. */
export type PhoneAuthClientLoader = (config: FirebasePhoneConfig) => Promise<PhoneAuthClient>;

export const loadFirebasePhoneClient: PhoneAuthClientLoader = (config) =>
  import('./firebasePhone').then((module) => module.createFirebasePhoneClient(config));

/** Tests provide a fake loader; the app uses the real (lazy) Firebase one. */
export const PhoneAuthLoaderContext = createContext<PhoneAuthClientLoader>(loadFirebasePhoneClient);

/** Firebase's error `code` on a rejected promise, if it has one. */
export function firebaseErrorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : undefined;
}

const INVALID_PHONE_MESSAGE = '手機號碼格式不對，請再檢查一次';
const WRONG_CODE_MESSAGE = '驗證碼不對，請再試一次';
const CODE_EXPIRED_MESSAGE = '驗證碼過期了，請重新傳送';
const TOO_MANY_REQUESTS_MESSAGE = '嘗試太多次了，請晚點再試';
const QUOTA_MESSAGE = '簡訊暫時傳不出去，請晚點再試';
const NETWORK_MESSAGE = '網路不穩，請再試一次';
const CAPTCHA_MESSAGE = '安全驗證沒通過，請再試一次';

/** The user-facing copy for a Firebase Phone Auth failure. */
export function firebaseErrorMessage(code: string | undefined, step: 'send' | 'confirm'): string {
  switch (code) {
    case 'auth/invalid-phone-number':
    case 'auth/missing-phone-number':
      return INVALID_PHONE_MESSAGE;
    case 'auth/invalid-verification-code':
    case 'auth/missing-verification-code':
      return WRONG_CODE_MESSAGE;
    case 'auth/code-expired':
      return CODE_EXPIRED_MESSAGE;
    case 'auth/too-many-requests':
      return TOO_MANY_REQUESTS_MESSAGE;
    case 'auth/quota-exceeded':
      return QUOTA_MESSAGE;
    case 'auth/network-request-failed':
      return NETWORK_MESSAGE;
    case 'auth/captcha-check-failed':
    case 'auth/invalid-app-credential':
      return CAPTCHA_MESSAGE;
    default:
      return step === 'send' ? '傳送失敗，請再試一次' : '登入失敗，請再試一次';
  }
}
