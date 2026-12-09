/**
 * Wire contracts for sign-in (`rules.md` §1). The client asks which phone
 * provider is configured, then either runs the OTP flow or signs in with
 * Firebase and posts the ID token. Only public Firebase config crosses the
 * wire; the verifier never does.
 */
import { z } from 'zod';

import { FIREBASE_ID_TOKEN_MAX_CHARS } from './constants';

/** Which phone sign-in provider the deployment uses. */
export const phoneAuthConfigSchema = z.discriminatedUnion('phoneAuthProvider', [
  z.object({ phoneAuthProvider: z.literal('otp') }).strict(),
  z
    .object({
      phoneAuthProvider: z.literal('firebase'),
      firebase: z
        .object({
          apiKey: z.string(),
          authDomain: z.string(),
          projectId: z.string(),
        })
        .strict(),
    })
    .strict(),
]);

export type PhoneAuthConfig = z.infer<typeof phoneAuthConfigSchema>;

/** `auth.verifyFirebasePhone` input: the Firebase ID token from the client. */
export const verifyFirebasePhoneInputSchema = z
  .object({
    idToken: z.string().min(1).max(FIREBASE_ID_TOKEN_MAX_CHARS),
  })
  .strict();

export type VerifyFirebasePhoneInput = z.infer<typeof verifyFirebasePhoneInputSchema>;

/** `auth.verifyFirebasePhone` result. */
export const verifyFirebasePhoneOutputSchema = z.object({ isNew: z.boolean() });

export type VerifyFirebasePhoneOutput = z.infer<typeof verifyFirebasePhoneOutputSchema>;
