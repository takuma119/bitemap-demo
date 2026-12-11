import {
  phoneAuthConfigSchema,
  verifyFirebasePhoneInputSchema,
  verifyFirebasePhoneOutputSchema,
} from '@bitemap/shared';
import { TRPCError, tracked } from '@trpc/server';
import { z } from 'zod';

import { verifyFirebasePhone } from '../auth/firebase';
import { AuthError, requestOtp, verifyOtp, type AuthErrorCode, type OtpDeps } from '../auth/otp';
import { readCookie, SESSION_COOKIE, sessionCookieOptions } from '../auth/session';
import type { Context } from './context';
import { guestOrUserProcedure, publicProcedure, router, userProcedure } from './init';
import { adminRouter } from './routers/admin';
import { bitesRouter } from './routers/bites';
import { conversationsRouter } from './routers/conversations';
import { demoRouter } from './routers/demo';
import { friendsRouter } from './routers/friends';
import { guestRouter } from './routers/guest';
import { intentsRouter } from './routers/intents';
import { mealsRouter } from './routers/meals';
import { meRouter } from './routers/me';
import { navRouter } from './routers/nav';
import { notificationsRouter } from './routers/notifications';
import { peopleRouter } from './routers/people';
import { placesRouter } from './routers/places';
import { preciseRouter } from './routers/precise';
import { presenceRouter } from './routers/presence';
import { rankRouter } from './routers/rank';
import { requestsRouter } from './routers/requests';
import { safetyRouter } from './routers/safety';
import { stampsRouter } from './routers/stamps';
import { townsRouter } from './routers/towns';
import { wardrobeRouter } from './routers/wardrobe';

const streamInput = z
  .object({
    lastEventId: z.string().max(64).nullish(),
  })
  .nullish();

/** Maps each domain failure onto the HTTP-facing tRPC code. */
const AUTH_TRPC_CODES = {
  INVALID_PHONE: 'BAD_REQUEST',
  RESEND_TOO_SOON: 'TOO_MANY_REQUESTS',
  RATE_LIMITED: 'TOO_MANY_REQUESTS',
  NO_ACTIVE_CODE: 'BAD_REQUEST',
  CODE_EXPIRED: 'BAD_REQUEST',
  CODE_WRONG: 'BAD_REQUEST',
  TOO_MANY_ATTEMPTS: 'BAD_REQUEST',
  ACCOUNT_DISABLED: 'FORBIDDEN',
  SMS_FAILED: 'INTERNAL_SERVER_ERROR',
  FIREBASE_TOKEN_INVALID: 'BAD_REQUEST',
  FIREBASE_UNAVAILABLE: 'INTERNAL_SERVER_ERROR',
  PROVIDER_DISABLED: 'PRECONDITION_FAILED',
} as const satisfies Record<AuthErrorCode, string>;

/** Builds the OTP dependencies from the request context. */
function otpDepsFrom(ctx: Context): OtpDeps {
  if (ctx.sms === undefined || ctx.sessions === undefined || ctx.otpPepper === undefined) {
    throw new Error('auth procedures need the auth context wiring');
  }
  return {
    h: ctx.h,
    clock: ctx.clock,
    sms: ctx.sms,
    sessions: ctx.sessions,
    pepper: ctx.otpPepper,
    fixedCode: ctx.otpFixedCode ?? null,
    // Local dev (`NODE_ENV=development`, already wired onto ctx by
    // `buildApp`/`createContextFactory`) accepts any phone number and any
    // OTP code with no opt-in; test and production stay strict.
    devAcceptAny: ctx.nodeEnv === 'development',
  };
}

/** Converts a domain AuthError into a TRPCError that carries `data.auth`. */
function rethrowAuthError(error: unknown): never {
  if (error instanceof AuthError) {
    throw new TRPCError({
      code: AUTH_TRPC_CODES[error.code],
      message: error.code,
      cause: error,
    });
  }
  throw error;
}

interface SessionRow {
  role: 'user' | 'admin';
  onboarding_done_at: number | null;
}

export const appRouter = router({
  health: router({
    ping: publicProcedure.query(() => ({ ok: true as const })),
  }),
  auth: router({
    config: publicProcedure.output(phoneAuthConfigSchema).query(({ ctx }) => {
      const firebase = ctx.firebase ?? null;
      const oauth = ctx.oauth ?? null;
      const lineEnabled = oauth?.line != null;
      const googleEnabled = oauth?.google != null;
      if (firebase === null) {
        return { phoneAuthProvider: 'otp' as const, lineEnabled, googleEnabled };
      }
      return {
        phoneAuthProvider: 'firebase' as const,
        lineEnabled,
        googleEnabled,
        firebase: {
          apiKey: firebase.apiKey,
          authDomain: firebase.authDomain,
          projectId: firebase.projectId,
        },
      };
    }),
    requestOtp: publicProcedure
      .input(z.object({ phone: z.string() }))
      .mutation(async ({ ctx, input }) => {
        if ((ctx.firebase ?? null) !== null) rethrowAuthError(new AuthError('PROVIDER_DISABLED'));
        try {
          const result = await requestOtp(otpDepsFrom(ctx), {
            phone: input.phone,
            ip: ctx.ip,
          });
          return { resendAt: result.resendAt, expiresAt: result.expiresAt };
        } catch (error) {
          rethrowAuthError(error);
        }
      }),
    verifyOtp: publicProcedure
      .input(z.object({ phone: z.string(), code: z.string() }))
      .mutation(async ({ ctx, input }) => {
        if ((ctx.firebase ?? null) !== null) rethrowAuthError(new AuthError('PROVIDER_DISABLED'));
        try {
          const result = await verifyOtp(otpDepsFrom(ctx), {
            phone: input.phone,
            code: input.code,
            userAgent: ctx.req.headers['user-agent'] ?? null,
          });
          ctx.res.setCookie(
            SESSION_COOKIE,
            result.token,
            sessionCookieOptions(ctx.cookieSecure ?? false),
          );
          return { isNew: result.isNew };
        } catch (error) {
          rethrowAuthError(error);
        }
      }),
    verifyFirebasePhone: publicProcedure
      .input(verifyFirebasePhoneInputSchema)
      .output(verifyFirebasePhoneOutputSchema)
      .mutation(async ({ ctx, input }) => {
        const firebase = ctx.firebase ?? null;
        if (firebase === null) rethrowAuthError(new AuthError('PROVIDER_DISABLED'));
        if (ctx.sessions === undefined) {
          throw new Error('auth procedures need the auth context wiring');
        }
        try {
          const result = await verifyFirebasePhone(
            { h: ctx.h, clock: ctx.clock, sessions: ctx.sessions, verifier: firebase.verifier },
            { idToken: input.idToken, userAgent: ctx.req.headers['user-agent'] ?? null },
          );
          ctx.res.setCookie(
            SESSION_COOKIE,
            result.token,
            sessionCookieOptions(ctx.cookieSecure ?? false),
          );
          return { isNew: result.isNew };
        } catch (error) {
          rethrowAuthError(error);
        }
      }),
    session: publicProcedure.query(({ ctx }) => {
      if (ctx.userId === null) return null;
      const row = ctx.h.sqlite
        .prepare(
          `SELECT u.role AS role, p.onboarding_done_at AS onboarding_done_at
             FROM users u
             LEFT JOIN profiles p ON p.user_id = u.id
            WHERE u.id = ?`,
        )
        .get(ctx.userId) as SessionRow | undefined;
      if (row === undefined) return null;
      return {
        userId: ctx.userId,
        role: row.role,
        onboardingDone: row.onboarding_done_at !== null,
      };
    }),
    logout: userProcedure.mutation(({ ctx }) => {
      const token = readCookie(ctx.req.headers.cookie, SESSION_COOKIE);
      if (token !== undefined) ctx.sessions?.delete(token);
      ctx.res.setCookie(SESSION_COOKIE, '', {
        ...sessionCookieOptions(ctx.cookieSecure ?? false),
        maxAge: 0,
      });
      return { ok: true };
    }),
  }),
  me: meRouter,
  towns: townsRouter,
  presence: presenceRouter,
  people: peopleRouter,
  intents: intentsRouter,
  requests: requestsRouter,
  precise: preciseRouter,
  friends: friendsRouter,
  conversations: conversationsRouter,
  meals: mealsRouter,
  guest: guestRouter,
  safety: safetyRouter,
  places: placesRouter,
  rank: rankRouter,
  bites: bitesRouter,
  nav: navRouter,
  stamps: stampsRouter,
  wardrobe: wardrobeRouter,
  demo: demoRouter,
  notifications: notificationsRouter,
  admin: adminRouter,
  events: router({
    stream: guestOrUserProcedure.input(streamInput).subscription(async function* ({
      ctx,
      input,
      signal,
    }) {
      const hubKey = ctx.userId ?? `g:${ctx.guest?.guestId ?? ''}`;
      for await (const item of ctx.hub.subscribeUser(hubKey, {
        lastEventId: input?.lastEventId ?? null,
        signal,
        sessionId: ctx.sessionId ?? null,
        onDrop: () => {
          if (!ctx.res.raw.destroyed) ctx.res.raw.destroy();
        },
      })) {
        yield tracked(item.id, item.event);
      }
    }),
  }),
});

export type AppRouter = typeof appRouter;
export type { ServerEvent } from '../realtime/events';
