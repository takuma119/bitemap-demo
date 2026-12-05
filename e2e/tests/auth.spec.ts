import { expect, test, type Page } from '@playwright/test';

interface TrpcResponse {
  status: number;
  body: unknown;
}

interface TrpcData<T> {
  result: { data: T };
}

interface TrpcErrorBody {
  error: { data: { code: string; auth?: { attemptsLeft?: number } } };
}

interface SessionData {
  userId: string;
  role: string;
  onboardingDone: boolean;
}

/** Calls a tRPC mutation from the page so the browser cookie jar is used. */
async function trpcPost(page: Page, path: string, input: unknown): Promise<TrpcResponse> {
  return page.evaluate(
    async ({ path, input }) => {
      const response = await fetch(`/api/trpc/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      });
      const body: unknown = await response.json();
      return { status: response.status, body };
    },
    { path, input },
  );
}

async function trpcQuery(page: Page, path: string): Promise<TrpcResponse> {
  return page.evaluate(async (path) => {
    const response = await fetch(`/api/trpc/${path}`);
    const body: unknown = await response.json();
    return { status: response.status, body };
  }, path);
}

test('a phone can request a code, sign in, persist the session and log out', async ({
  page,
  context,
}) => {
  await page.goto('/');

  const requested = await trpcPost(page, 'auth.requestOtp', { phone: '0912 345 678' });
  expect(requested.status).toBe(200);

  // The dev SMS sink exposes the code that `index.ts` logged to the console.
  const dev = await page.evaluate(async () => {
    const response = await fetch('/api/dev/otp?phone=0912345678');
    return { status: response.status, body: (await response.json()) as { code?: string } };
  });
  expect(dev.status).toBe(200);
  const code = dev.body.code ?? '';
  expect(code).toMatch(/^\d{6}$/);

  const wrongCode = code === '000000' ? '111111' : '000000';
  const wrong = await trpcPost(page, 'auth.verifyOtp', { phone: '0912 345 678', code: wrongCode });
  expect(wrong.status).toBe(400);
  expect((wrong.body as TrpcErrorBody).error.data.auth?.attemptsLeft).toBe(4);

  const verified = await trpcPost(page, 'auth.verifyOtp', { phone: '0912 345 678', code });
  expect(verified.status).toBe(200);
  expect((verified.body as TrpcData<{ isNew: boolean }>).result.data.isNew).toBe(true);

  const cookie = (await context.cookies()).find((entry) => entry.name === 'bm_sid');
  expect(cookie).toBeDefined();
  expect(cookie?.httpOnly).toBe(true);
  expect(cookie?.sameSite).toBe('Lax');

  const before = await trpcQuery(page, 'auth.session');
  const beforeData = (before.body as TrpcData<SessionData | null>).result.data;
  expect(beforeData).not.toBeNull();

  await page.reload();

  const after = await trpcQuery(page, 'auth.session');
  const afterData = (after.body as TrpcData<SessionData | null>).result.data;
  expect(afterData).not.toBeNull();
  expect(afterData?.userId).toBe(beforeData?.userId);

  const loggedOut = await trpcPost(page, 'auth.logout', null);
  expect(loggedOut.status).toBe(200);

  const anonymous = await trpcQuery(page, 'auth.session');
  expect((anonymous.body as TrpcData<null>).result.data).toBeNull();
  expect((await context.cookies()).find((entry) => entry.name === 'bm_sid')).toBeUndefined();
});
