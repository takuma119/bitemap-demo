/**
 * Wire contracts for sign-in (`rules.md` §1). The client asks which phone
 * provider is configured, then either runs the OTP flow or signs in with
 * Firebase and posts the ID token. Only public Firebase config crosses the
 * wire; the verifier never does.
 */
import { z } from 'zod';

import { FIREBASE_ID_TOKEN_MAX_CHARS, OAUTH_PROVIDERS } from './constants';

/** The OAuth identity providers a user can link (`rules.md` §1, D13). */
export const oauthProviderSchema = z.enum(OAUTH_PROVIDERS);

export type OAuthProvider = z.infer<typeof oauthProviderSchema>;

/** Which phone sign-in provider the deployment uses. */
export const phoneAuthConfigSchema = z.discriminatedUnion('phoneAuthProvider', [
  z
    .object({
      phoneAuthProvider: z.literal('otp'),
      lineEnabled: z.boolean(),
      googleEnabled: z.boolean(),
    })
    .strict(),
  z
    .object({
      phoneAuthProvider: z.literal('firebase'),
      lineEnabled: z.boolean(),
      googleEnabled: z.boolean(),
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

/** `me.unlinkProvider` input: which linked identity to remove. */
export const unlinkProviderInputSchema = z.object({ provider: oauthProviderSchema }).strict();

export type UnlinkProviderInput = z.infer<typeof unlinkProviderInputSchema>;

/** `me.unlinkProvider` result: the providers still linked after the change. */
export const unlinkProviderOutputSchema = z
  .object({
    ok: z.literal(true),
    linkedProviders: z.array(oauthProviderSchema),
  })
  .strict();

export type UnlinkProviderOutput = z.infer<typeof unlinkProviderOutputSchema>;
