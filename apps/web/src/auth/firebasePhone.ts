/**
 * The only module that imports the Firebase SDK. It is loaded through the
 * dynamic `import()` in `phoneAuthClient.ts`, so the SDK stays in its own
 * chunk and never ships to a deployment that uses the local OTP provider.
 *
 * reCAPTCHA runs invisibly inside a container this client owns: no popup and
 * no authDomain iframe (`initializeAuth` gets no `popupRedirectResolver`), so
 * the CSP only has to allow the reCAPTCHA script's origin.
 */
import { getApps, initializeApp, type FirebaseApp } from '@firebase/app';
import {
  initializeAuth,
  inMemoryPersistence,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
  type Auth,
} from '@firebase/auth';

import type { FirebasePhoneConfig, PendingPhoneSignIn, PhoneAuthClient } from './phoneAuthClient';

const APP_NAME = 'bitemap-phone';

let authInstance: Auth | null = null;

/** One Auth per page: a second `initializeAuth` throws `auth/already-initialized`. */
function authFor(config: FirebasePhoneConfig): Auth {
  if (authInstance !== null) return authInstance;
  const app: FirebaseApp =
    getApps().find((candidate) => candidate.name === APP_NAME) ?? initializeApp(config, APP_NAME);
  const auth = initializeAuth(app, { persistence: inMemoryPersistence });
  auth.languageCode = 'zh-TW';
  authInstance = auth;
  return auth;
}

/** Builds the live Firebase client and its (lazily rendered) reCAPTCHA host. */
export function createFirebasePhoneClient(config: FirebasePhoneConfig): PhoneAuthClient {
  const auth = authFor(config);
  const container = document.createElement('div');
  container.setAttribute('data-bm-recaptcha', '');
  container.setAttribute('aria-hidden', 'true');
  container.style.cssText =
    'position:fixed;width:0;height:0;overflow:hidden;opacity:0;pointer-events:none;';
  document.body.appendChild(container);

  let verifier: RecaptchaVerifier | null = null;
  let disposed = false;

  const currentVerifier = (): RecaptchaVerifier => {
    verifier ??= new RecaptchaVerifier(auth, container, { size: 'invisible' });
    return verifier;
  };

  /** A used or failed reCAPTCHA cannot be reused; the next send builds a new one. */
  const discardVerifier = () => {
    verifier?.clear();
    verifier = null;
  };

  return {
    async sendCode(phoneE164: string): Promise<PendingPhoneSignIn> {
      if (disposed) throw new Error('phone auth client disposed');
      let confirmation;
      try {
        confirmation = await signInWithPhoneNumber(auth, phoneE164, currentVerifier());
      } catch (error) {
        discardVerifier();
        throw error;
      }
      return {
        async confirm(code: string): Promise<string> {
          const credential = await confirmation.confirm(code);
          const idToken = await credential.user.getIdToken();
          void signOut(auth).catch(() => undefined);
          return idToken;
        },
      };
    },
    warmUp() {
      if (!disposed)
        void currentVerifier()
          .render()
          .catch(() => undefined);
    },
    dispose() {
      disposed = true;
      discardVerifier();
      container.remove();
    },
  };
}
