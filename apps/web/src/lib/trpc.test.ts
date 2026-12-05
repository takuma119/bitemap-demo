import { createTRPCClient, type TRPCLink } from '@trpc/client';
import { observable } from '@trpc/server/observable';
import { describe, expect, it } from 'vitest';

import type { AppRouter } from '@bitemap/server';

import { createAppLinks } from './trpc';

function stubLink(name: string, calls: string[]): TRPCLink<AppRouter> {
  const link = () => (opts: { op: { type: string } }) => {
    calls.push(`${name}:${opts.op.type}`);
    return observable<{ result: { data: unknown } }>((observer) => {
      observer.next({
        result: { data: opts.op.type === 'subscription' ? null : { ok: true } },
      });
      observer.complete();
    });
  };

  return link;
}

describe('createAppLinks', () => {
  it('sends subscriptions to the SSE link and queries to the batch link', async () => {
    const calls: string[] = [];
    const client = createTRPCClient<AppRouter>({
      links: createAppLinks({
        subscription: stubLink('sse', calls),
        batch: stubLink('batch', calls),
      }),
    });

    const subscription = client.events.stream.subscribe({}, { onData: () => {} });
    expect(calls).toEqual(['sse:subscription']);
    subscription.unsubscribe();

    await client.health.ping.query();
    expect(calls).toEqual(['sse:subscription', 'batch:query']);
    expect(calls).not.toContain('sse:query');
  });
});
