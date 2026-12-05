import { createTRPCClient, httpSubscriptionLink } from '@trpc/client';
import { EventSource, type EventSourceFetchInit } from 'eventsource';
import type { FastifyInstance } from 'fastify';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import type { AppRouter } from '../trpc/root';
import { buildApp } from '../app';
import type { ServerEvent } from './events';

type Client = ReturnType<typeof makeClient>;

interface ReceivedEvent {
  id: string;
  data: ServerEvent;
}

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function startApp(
  options: Parameters<typeof buildApp>[0] = {},
): Promise<{ instance: FastifyInstance; port: number }> {
  const instance = buildApp({ devAuth: true, nodeEnv: 'test', cookieSecure: false, ...options });
  await instance.listen({ host: '127.0.0.1', port: 0 });
  app = instance;
  const address = instance.server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('expected a TCP address');
  }
  return { instance, port: address.port };
}

async function createSession(instance: FastifyInstance, userId: string): Promise<string> {
  const response = await instance.inject({
    method: 'POST',
    url: '/api/dev/session',
    payload: { userId },
  });
  expect(response.statusCode).toBe(200);
  const raw = response.headers['set-cookie'];
  const cookie = Array.isArray(raw) ? raw[0] : raw;
  const token = cookie === undefined ? undefined : /bm_sid=([^;]+)/.exec(cookie)?.[1];
  if (token === undefined) throw new Error('dev session did not set bm_sid');
  return decodeURIComponent(token);
}

async function emit(instance: FastifyInstance, userId: string, n: number): Promise<void> {
  const response = await instance.inject({
    method: 'POST',
    url: '/api/dev/emit',
    payload: { userId, event: { type: 'debug', n } },
  });
  expect(response.statusCode).toBe(200);
}

function fetchWithCookie(token: string) {
  return async (url: string | URL, init: EventSourceFetchInit): Promise<Response> =>
    fetch(url, {
      method: 'GET',
      headers: { ...init.headers, Cookie: `bm_sid=${token}` },
      signal: init.signal as AbortSignal | undefined,
    });
}

function makeClient(port: number, token?: string) {
  return createTRPCClient<AppRouter>({
    links: [
      httpSubscriptionLink<AppRouter, typeof EventSource>({
        url: `http://127.0.0.1:${port}/api/trpc`,
        EventSource,
        eventSourceOptions: token === undefined ? undefined : { fetch: fetchWithCookie(token) },
      }),
    ],
  });
}

function subscribe(
  client: Client,
  input: { lastEventId?: string | null } = {},
): {
  events: ReceivedEvent[];
  waitFor: (count: number, timeoutMs?: number) => Promise<ReceivedEvent[]>;
  unsubscribe: () => void;
} {
  const events: ReceivedEvent[] = [];
  const subscription = client.events.stream.subscribe(input, {
    onData: (event) => {
      events.push(event);
    },
    onError: () => {
      /* the raw-401 case is asserted through the error callback in its own test */
    },
  });

  async function waitFor(count: number, timeoutMs = 8_000): Promise<ReceivedEvent[]> {
    const deadline = Date.now() + timeoutMs;
    while (events.length < count) {
      if (Date.now() > deadline) {
        throw new Error(`timed out waiting for ${count} events, saw ${events.length}`);
      }
      await delay(10);
    }
    return events.slice();
  }

  return { events, waitFor, unsubscribe: () => subscription.unsubscribe() };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sequence(id: string): number {
  return Number(id.split('.')[1]);
}

function eventsOf(received: ReceivedEvent[]): ServerEvent[] {
  return received.map((event) => event.data);
}

describe('events.stream over HTTP', () => {
  it('replays only the events missed across a drop, then continues live', async () => {
    const { instance, port } = await startApp();
    const token = await createSession(instance, 'alice');

    const first = subscribe(makeClient(port, token));
    await first.waitFor(1);
    expect(first.events[0]!.data).toEqual({ type: 'ready' });

    await emit(instance, 'alice', 1);
    await emit(instance, 'alice', 2);
    await emit(instance, 'alice', 3);
    const received = await first.waitFor(4);
    expect(eventsOf(received.slice(1))).toEqual([
      { type: 'debug', n: 1 },
      { type: 'debug', n: 2 },
      { type: 'debug', n: 3 },
    ]);
    const seqs = received.slice(1).map((event) => sequence(event.id));
    expect(seqs).toEqual([1, 2, 3]);
    const lastId = received[3]!.id;
    first.unsubscribe();

    await emit(instance, 'alice', 4);
    await emit(instance, 'alice', 5);

    const resumed = subscribe(makeClient(port, token), { lastEventId: lastId });
    const missed = await resumed.waitFor(2);
    expect(eventsOf(missed)).toEqual([
      { type: 'debug', n: 4 },
      { type: 'debug', n: 5 },
    ]);
    expect(missed.some((event) => event.data.type === 'ready')).toBe(false);
    expect(missed.map((event) => sequence(event.id))).toEqual([4, 5]);

    await emit(instance, 'alice', 6);
    const live = await resumed.waitFor(3);
    expect(live[2]!.data).toEqual({ type: 'debug', n: 6 });
    resumed.unsubscribe();
  });

  it('gives a fresh client a cursor it can resume from before any real event', async () => {
    const { instance, port } = await startApp();
    const token = await createSession(instance, 'bob');

    const fresh = subscribe(makeClient(port, token));
    await fresh.waitFor(1);
    expect(fresh.events[0]!.data).toEqual({ type: 'ready' });
    const cursor = fresh.events[0]!.id;
    fresh.unsubscribe();

    await emit(instance, 'bob', 7);
    await emit(instance, 'bob', 8);

    const resumed = subscribe(makeClient(port, token), { lastEventId: cursor });
    const missed = await resumed.waitFor(2);
    expect(eventsOf(missed)).toEqual([
      { type: 'debug', n: 7 },
      { type: 'debug', n: 8 },
    ]);
    resumed.unsubscribe();
  });

  it('never crosses two users and resyncs when given another boot/seq', async () => {
    const { instance, port } = await startApp();
    const tokenA = await createSession(instance, 'carol');
    const tokenB = await createSession(instance, 'dave');

    const a = subscribe(makeClient(port, tokenA));
    const b = subscribe(makeClient(port, tokenB));
    await Promise.all([a.waitFor(1), b.waitFor(1)]);

    await emit(instance, 'carol', 10);
    await emit(instance, 'dave', 20);
    await emit(instance, 'dave', 21);
    await emit(instance, 'dave', 22);

    await a.waitFor(2);
    await b.waitFor(4);
    expect(eventsOf(a.events.slice(1))).toEqual([{ type: 'debug', n: 10 }]);
    expect(eventsOf(b.events.slice(1))).toEqual([
      { type: 'debug', n: 20 },
      { type: 'debug', n: 21 },
      { type: 'debug', n: 22 },
    ]);

    const bLast = b.events[3]!.id;
    const aResumed = subscribe(makeClient(port, tokenA), { lastEventId: bLast });
    await aResumed.waitFor(1);
    expect(aResumed.events[0]!.data).toEqual({ type: 'resync' });
    await delay(150);
    const foreign = aResumed.events.some(
      (event) => event.data.type === 'debug' && [20, 21, 22].includes(event.data.n),
    );
    expect(foreign).toBe(false);

    a.unsubscribe();
    b.unsubscribe();
    aResumed.unsubscribe();
  });

  it('rejects an unauthenticated stream with 401, not an open stream', async () => {
    const { instance, port } = await startApp();
    const url = '/api/trpc/events.stream?input=%7B%7D';

    const anonymous = await instance.inject({
      method: 'GET',
      url,
      headers: { accept: 'text/event-stream' },
    });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.headers['content-type'] ?? '').not.toContain('text/event-stream');

    const unknown = await instance.inject({
      method: 'GET',
      url,
      headers: { accept: 'text/event-stream', cookie: 'bm_sid=not-a-real-token' },
    });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.headers['content-type'] ?? '').not.toContain('text/event-stream');

    const client = makeClient(port);
    const errors: unknown[] = [];
    const subscription = client.events.stream.subscribe(
      {},
      {
        onData: () => {
          /* never called */
        },
        onError: (error) => {
          errors.push(error);
        },
      },
    );
    const deadline = Date.now() + 8_000;
    while (errors.length === 0 && Date.now() < deadline) {
      await delay(10);
    }
    expect(errors).toHaveLength(1);
    expect(String(errors[0])).toMatch(/401|UNAUTHORIZED/i);
    subscription.unsubscribe();
  });

  it('checks mutation origins, unknown API routes and the SPA fallback', async () => {
    const instance = buildApp({ devAuth: true, nodeEnv: 'test', cookieSecure: false });
    app = instance;

    const evil = await instance.inject({
      method: 'POST',
      url: '/api/trpc/health.ping',
      headers: { origin: 'http://evil.example', host: '127.0.0.1:9999' },
      payload: {},
    });
    expect(evil.statusCode).toBe(403);

    const same = await instance.inject({
      method: 'POST',
      url: '/api/trpc/health.ping',
      headers: { origin: 'http://127.0.0.1:9999', host: '127.0.0.1:9999' },
      payload: {},
    });
    expect(same.statusCode).not.toBe(403);

    const unknownApi = await instance.inject({ method: 'GET', url: '/api/nope' });
    expect(unknownApi.statusCode).toBe(404);
    expect(unknownApi.headers['content-type']).toContain('application/json');

    const dir = await mkdtemp(join(tmpdir(), 'bitemap-webdist-'));
    await writeFile(join(dir, 'index.html'), '<!doctype html><h1>SPA</h1>');
    await mkdir(join(dir, 'assets'));
    await writeFile(join(dir, 'assets', 'x.js'), 'console.log("x");');
    const spa = buildApp({ webDist: dir });
    try {
      const page = await spa.inject({ method: 'GET', url: '/meals/abc' });
      expect(page.statusCode).toBe(200);
      expect(page.headers['cache-control']).toBe('no-cache');
      expect(page.body).toContain('SPA');

      const asset = await spa.inject({ method: 'GET', url: '/assets/x.js' });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(asset.body).toContain('console.log');

      const api = await spa.inject({ method: 'GET', url: '/api/nope' });
      expect(api.statusCode).toBe(404);
      expect(api.headers['content-type']).toContain('application/json');
      expect(api.body).not.toContain('SPA');
    } finally {
      await spa.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
