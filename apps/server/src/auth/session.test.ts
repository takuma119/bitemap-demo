import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { readCookie } from './session';

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

function startApp(): FastifyInstance {
  app = buildApp({ devAuth: true, nodeEnv: 'test', cookieSecure: false });
  return app;
}

describe('readCookie', () => {
  it('returns undefined for a malformed percent-encoded value', () => {
    expect(readCookie('bm_sid=%E0%A4%A', 'bm_sid')).toBeUndefined();
  });

  it('reads a well-formed value among other cookies', () => {
    expect(readCookie('a=1; bm_sid=abc', 'bm_sid')).toBe('abc');
  });
});

describe('malformed session cookie', () => {
  it('is treated as signed out by the stream route', async () => {
    const instance = startApp();
    const response = await instance.inject({
      method: 'GET',
      url: '/api/trpc/events.stream',
      headers: { cookie: 'bm_sid=%E0%A4%A' },
    });
    expect(response.statusCode).toBe(401);
  });

  it('is treated as signed out by a query', async () => {
    const instance = startApp();
    const response = await instance.inject({
      method: 'GET',
      url: '/api/trpc/me.whoami',
      headers: { cookie: 'bm_sid=%E0%A4%A' },
    });
    expect(response.statusCode).toBe(200);
    const body = response.json<{ result: { data: unknown } }>();
    expect(body.result.data).toBeNull();
  });
});
