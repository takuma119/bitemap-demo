import { describe, expect, it } from 'vitest';

import { parseTrpcInput, proceduresFromUrl, resultDataAt, spliceResult } from './trpc-stub';

describe('proceduresFromUrl', () => {
  it('reads a single procedure', () => {
    expect(
      proceduresFromUrl('http://127.0.0.1:5180/api/trpc/demo.get?batch=1&input=%7B%7D'),
    ).toEqual(['demo.get']);
  });

  it('reads a batch in order', () => {
    expect(
      proceduresFromUrl('http://127.0.0.1:5180/api/trpc/places.dice,places.nearby,me.get?batch=1'),
    ).toEqual(['places.dice', 'places.nearby', 'me.get']);
  });
});

describe('parseTrpcInput', () => {
  const single = JSON.stringify({ lat: 24.9, lng: 121.2 });

  it('reads a single request body', () => {
    expect(parseTrpcInput(single, false, 0)).toEqual({ lat: 24.9, lng: 121.2 });
  });

  it('reads the first entry of a batch', () => {
    const body = JSON.stringify({ '0': { lat: 1 }, '1': { exclude: ['x'] } });
    expect(parseTrpcInput(body, true, 0)).toEqual({ lat: 1 });
  });

  it('reads a middle entry of a batch', () => {
    const body = JSON.stringify({ '0': { lat: 1 }, '1': { exclude: ['x'] }, '2': null });
    expect(parseTrpcInput(body, true, 1)).toEqual({ exclude: ['x'] });
  });

  it('reads a batched POST body', () => {
    const body = JSON.stringify({ '0': { mode: 'anon' } });
    expect(parseTrpcInput(body, true, 0)).toEqual({ mode: 'anon' });
  });

  it('unwraps a superjson input and tolerates missing input', () => {
    expect(parseTrpcInput(JSON.stringify({ json: { a: 1 } }), false, 0)).toEqual({ a: 1 });
    expect(parseTrpcInput(null, true, 0)).toBeUndefined();
    expect(parseTrpcInput('not json', true, 0)).toBeUndefined();
  });
});

describe('spliceResult', () => {
  it('replaces only the procedure entry and leaves the body untouched', () => {
    const body = [{ result: { data: 'a' } }, { result: { data: 'b' } }, { result: { data: 'c' } }];
    const next = spliceResult(body, 1, 'stub');
    expect(next).toEqual([
      { result: { data: 'a' } },
      { result: { data: 'stub' } },
      { result: { data: 'c' } },
    ]);
    expect(body[1]).toEqual({ result: { data: 'b' } });
  });
});

describe('resultDataAt', () => {
  it('reads the indexed entry of a batch or a single envelope', () => {
    const body = [{ result: { data: 'a' } }, { result: { data: 'b' } }];
    expect(resultDataAt(body, 1)).toBe('b');
    expect(resultDataAt({ result: { data: 'only' } }, 0)).toBe('only');
  });
});
