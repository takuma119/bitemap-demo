/**
 * tRPC stubs that survive batching: the app's `httpBatchLink` packs several
 * procedures into one URL (`/api/trpc/a.proc,b.proc?batch=1`), so a glob on a
 * single procedure would either miss the request or answer the whole batch
 * with one entry. `stubTrpc` finds its procedure in the batch, lets unrelated
 * requests through and, when the batch has other procedures, forwards the real
 * request and replaces only its own entry.
 */
import type { Page, Route } from '@playwright/test';

const TRPC_URL_PATTERN = '**/api/trpc/**';
const TRPC_PATH = '/api/trpc/';

/** Procedure names in a tRPC URL, in batch order. */
export function proceduresFromUrl(url: string): string[] {
  const { pathname } = new URL(url);
  const start = pathname.indexOf(TRPC_PATH);
  if (start < 0) return [];
  return pathname
    .slice(start + TRPC_PATH.length)
    .split(',')
    .filter((name) => name !== '')
    .map((name) => decodeURIComponent(name));
}

/** tRPC wraps inputs as `{ json: value }` only when a transformer is set. */
function unwrapInput(value: unknown): unknown {
  if (value !== null && typeof value === 'object' && 'json' in value) {
    return value.json;
  }
  return value;
}

/**
 * The input at a procedure's batch index: a `{ "0": …, "1": … }` object when
 * batched, the bare input otherwise.
 */
export function parseTrpcInput(raw: string | null, batched: boolean, index: number): unknown {
  if (raw === null || raw === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
  if (!batched) return unwrapInput(parsed);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  return unwrapInput((parsed as Record<string, unknown>)[String(index)]);
}

/** Copy a batch response, replacing one procedure's entry with `data`. */
export function spliceResult(body: unknown, index: number, data: unknown): unknown[] {
  const entries: unknown[] = Array.isArray(body) ? (body as unknown[]).slice() : [];
  entries[index] = { result: { data } };
  return entries;
}

/** One procedure's `result.data`, from a batched array or a single envelope. */
export function resultDataAt(body: unknown, index: number): unknown {
  const envelope: unknown = Array.isArray(body) ? (body as unknown[])[index] : body;
  if (envelope === null || typeof envelope !== 'object') return undefined;
  return (envelope as { result?: { data?: unknown } }).result?.data;
}

function isBatched(route: Route): boolean {
  return new URL(route.request().url()).searchParams.get('batch') === '1';
}

/** The request's input for one procedure of the batch. */
export function inputForProcedure(route: Route, index: number): unknown {
  const request = route.request();
  const raw =
    request.method() === 'GET'
      ? new URL(request.url()).searchParams.get('input')
      : request.postData();
  return parseTrpcInput(raw, isBatched(route), index);
}

function resolveData(data: unknown, input: unknown): unknown {
  if (typeof data !== 'function') return data;
  return (data as (input: unknown) => unknown)(input);
}

async function fulfillSingle(route: Route, data: unknown): Promise<void> {
  const envelope = { result: { data } };
  await route.fulfill({
    status: 200,
    contentType: 'application/json',
    body: JSON.stringify(isBatched(route) ? [envelope] : envelope),
  });
}

async function fulfillFromBatch(route: Route, index: number, data: unknown): Promise<void> {
  const response = await route.fetch();
  const body: unknown = JSON.parse(await response.text()) as unknown;
  const headers = { ...response.headers() };
  delete headers['content-length'];
  delete headers['content-encoding'];
  await route.fulfill({
    status: response.status(),
    headers,
    body: JSON.stringify(
      spliceResult(body, index, resolveData(data, inputForProcedure(route, index))),
    ),
  });
}

/**
 * Answer `procedure` with `data` (or the output of `data(input)`), whatever
 * else the app batched with it. Requests without the procedure fall through.
 */
export async function stubTrpc(page: Page, procedure: string, data: unknown): Promise<void> {
  await page.route(TRPC_URL_PATTERN, async (route) => {
    const procedures = proceduresFromUrl(route.request().url());
    const index = procedures.indexOf(procedure);
    if (index < 0) {
      await route.fallback();
      return;
    }
    if (procedures.length === 1) {
      const input = inputForProcedure(route, index);
      await fulfillSingle(route, resolveData(data, input));
      return;
    }
    await fulfillFromBatch(route, index, data);
  });
}
