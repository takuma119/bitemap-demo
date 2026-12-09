import { OAUTH_STATE_COOKIE } from '@bitemap/shared';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { SESSION_COOKIE } from '../auth/session';
import { insertRow } from '../db/test-fixtures';
import {
  SEC_HOST,
  SEC_ORIGIN,
  closeSecurityRigs,
  createUser,
  insertTestPlace,
  makeOAuthConfig,
  makeSecurityRig,
  makeTinyWebp,
  nextSecId,
  trpcMutate,
  trpcQuery,
} from './security-rig.fixture';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../../../', import.meta.url)));

const tempDirs: string[] = [];

function makeTempSpaDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bitemap-sec-hdr-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body>BiteMap</body></html>');
  tempDirs.push(dir);
  return dir;
}

/** Reads the default tile origin from the web map style module (no hardcoded host). */
function readMapTileOrigin(): string {
  const stylePath = join(REPO_ROOT, 'apps/web/src/map/styles.ts');
  const src = readFileSync(stylePath, 'utf8');
  const match = src.match(/DEFAULT_TILE_SOURCE_URL\s*=[\s\S]*?'(https?:\/\/[^']+)'/);
  if (match?.[1] === undefined) {
    throw new Error(`Could not extract DEFAULT_TILE_SOURCE_URL from ${stylePath}`);
  }
  return new URL(match[1]).origin;
}

function parseCsp(header: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of header.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const directive = tokens[0]?.toLowerCase();
    if (directive === undefined) continue;
    map.set(directive, tokens.slice(1));
  }
  return map;
}

const STRICT_REFERRER_POLICIES = new Set([
  'no-referrer',
  'same-origin',
  'strict-origin',
  'strict-origin-when-cross-origin',
]);

describe('WP6.4 CSP, security headers, cookies and error redaction', () => {
  afterEach(async () => {
    await closeSecurityRigs();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    }
  });

  it('sets a strict Content-Security-Policy on the SPA document', async () => {
    const tileOrigin = readMapTileOrigin();
    const webDist = makeTempSpaDir();
    const rig = makeSecurityRig({ webDist });

    const res = await rig.app.inject({
      method: 'GET',
      url: '/',
      headers: { host: SEC_HOST },
    });
    expect(res.statusCode).toBe(200);

    const rawCsp = res.headers['content-security-policy'];
    expect(typeof rawCsp, 'Content-Security-Policy header must be set on GET /').toBe('string');
    const csp = parseCsp(String(rawCsp ?? ''));

    expect(csp.get('default-src')).toEqual(["'self'"]);

    const scriptSrc = csp.get('script-src') ?? [];
    expect(scriptSrc).toContain("'self'");
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    expect(scriptSrc).not.toContain("'unsafe-eval'");

    const imgSrc = csp.get('img-src') ?? [];
    expect(imgSrc).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:', tileOrigin]));

    const connectSrc = csp.get('connect-src') ?? [];
    expect(connectSrc).toEqual(expect.arrayContaining(["'self'", tileOrigin]));

    const fontSrc = csp.get('font-src') ?? [];
    expect(fontSrc).toContain("'self'");

    const workerSrc = csp.get('worker-src') ?? [];
    expect(workerSrc).toEqual(expect.arrayContaining(["'self'", 'blob:']));

    expect(csp.get('frame-ancestors')).toEqual(["'none'"]);
    expect(csp.get('base-uri')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
    expect(csp.get('form-action')).toEqual(["'self'"]);
  });

  it('sets required security headers on document, API, and media responses (and HSTS only when cookieSecure)', async () => {
    const webDist = makeTempSpaDir();
    const rigInsecure = makeSecurityRig({ webDist, cookieSecure: false });
    const rigSecure = makeSecurityRig({ webDist, cookieSecure: true });

    const setupMedia = async (rig: ReturnType<typeof makeSecurityRig>) => {
      const user = createUser(rig);
      const placeId = insertTestPlace(rig, { createdBy: user.userId });
      const photoId = nextSecId();
      const path = `${photoId}.webp`;
      const webp = await makeTinyWebp();
      await rig.media.put(path, webp);
      insertRow(rig.h.sqlite, 'place_photos', {
        id: photoId,
        place_id: placeId,
        user_id: user.userId,
        source: 'user',
        path,
        width: 16,
        height: 16,
        bytes: webp.length,
        status: 'visible',
        created_at: rig.clock.now(),
      });
      return `/media/${path}`;
    };

    const insecureMedia = await setupMedia(rigInsecure);
    const secureMedia = await setupMedia(rigSecure);

    const checkHeaders = (
      label: string,
      headers: Record<string, string | string[] | number | undefined>,
      expectHsts: boolean,
    ) => {
      expect.soft(headers['x-content-type-options'], `${label} nosniff`).toBe('nosniff');
      expect
        .soft(
          STRICT_REFERRER_POLICIES.has(String(headers['referrer-policy'] ?? '').toLowerCase()),
          `${label} Referrer-Policy (${String(headers['referrer-policy'])})`,
        )
        .toBe(true);
      expect
        .soft(String(headers['x-frame-options'] ?? '').toUpperCase(), `${label} X-Frame-Options`)
        .toBe('DENY');

      const pp = String(headers['permissions-policy'] ?? '');
      expect.soft(pp, `${label} Permissions-Policy geolocation`).toMatch(/geolocation=\(self\)/);
      expect.soft(pp, `${label} Permissions-Policy camera`).toMatch(/camera=\(self\)/);
      expect.soft(pp, `${label} Permissions-Policy microphone`).toMatch(/microphone=\(\)/);
      expect.soft(pp, `${label} Permissions-Policy payment`).toMatch(/payment=\(\)/);

      expect.soft(headers['cross-origin-opener-policy'], `${label} COOP`).toBe('same-origin');

      if (expectHsts) {
        expect
          .soft(String(headers['strict-transport-security'] ?? ''), `${label} HSTS present`)
          .toMatch(/max-age=\d+/);
      } else {
        expect.soft(headers['strict-transport-security'], `${label} HSTS absent`).toBeUndefined();
      }
    };

    for (const [label, rig, mediaPath, expectHsts] of [
      ['insecure', rigInsecure, insecureMedia, false],
      ['secure', rigSecure, secureMedia, true],
    ] as const) {
      const docRes = await rig.app.inject({ method: 'GET', url: '/', headers: { host: SEC_HOST } });
      expect(docRes.statusCode).toBe(200);
      checkHeaders(`${label} doc`, docRes.headers, expectHsts);

      const apiRes = await trpcQuery(rig.app, 'health.ping');
      expect(apiRes.statusCode).toBe(200);
      checkHeaders(`${label} api`, apiRes.headers, expectHsts);

      const mediaRes = await rig.app.inject({
        method: 'GET',
        url: mediaPath,
        headers: { host: SEC_HOST },
      });
      expect(mediaRes.statusCode).toBe(200);
      checkHeaders(`${label} media`, mediaRes.headers, expectHsts);
    }
  });

  it('sets HttpOnly, SameSite=Lax, Path=/, and Secure (when cookieSecure) on the session cookie', async () => {
    for (const cookieSecure of [false, true]) {
      const rig = makeSecurityRig({ cookieSecure });
      const phone = '0912345680';
      await trpcMutate(rig.app, 'auth.requestOtp', { phone });
      const code = rig.sms.lastCodeFor('+886912345680');
      expect(code).not.toBeNull();

      const verifyRes = await trpcMutate(rig.app, 'auth.verifyOtp', {
        phone,
        code: code ?? '000000',
      });
      expect(verifyRes.statusCode).toBe(200);

      const rawSetCookie = verifyRes.headers['set-cookie'];
      const cookies = Array.isArray(rawSetCookie)
        ? rawSetCookie
        : rawSetCookie !== undefined
          ? [rawSetCookie]
          : [];
      const sessionCookie = cookies.find((c) => c.startsWith(`${SESSION_COOKIE}=`));
      expect(sessionCookie, `session cookie (cookieSecure=${cookieSecure})`).toBeDefined();
      const parts = (sessionCookie ?? '').split(';').map((p) => p.trim().toLowerCase());
      expect(parts).toContain('httponly');
      expect(parts).toContain('samesite=lax');
      expect(parts).toContain('path=/');
      if (cookieSecure) {
        expect(parts).toContain('secure');
      } else {
        expect(parts).not.toContain('secure');
      }
    }
  });

  it('sets security headers on OAuth start/callback and hardens bm_oauth when cookieSecure', async () => {
    const rig = makeSecurityRig({ oauth: makeOAuthConfig(), cookieSecure: true });

    const checkHeaders = (
      label: string,
      headers: Record<string, string | string[] | number | undefined>,
    ) => {
      expect.soft(headers['x-content-type-options'], `${label} nosniff`).toBe('nosniff');
      expect
        .soft(String(headers['x-frame-options'] ?? '').toUpperCase(), `${label} X-Frame-Options`)
        .toBe('DENY');
      expect
        .soft(String(headers['content-security-policy'] ?? ''), `${label} CSP`)
        .toContain("default-src 'self'");
    };

    const startRes = await rig.app.inject({
      method: 'GET',
      url: '/api/auth/line/start?mode=login',
      headers: { host: SEC_HOST },
    });
    expect(startRes.statusCode).toBe(302);
    checkHeaders('oauth start', startRes.headers);

    // An invalid state still renders the redirect through the security hooks.
    const callbackRes = await rig.app.inject({
      method: 'GET',
      url: '/api/auth/line/callback?code=the-code&state=not-a-real-state',
      headers: { host: SEC_HOST },
    });
    expect(callbackRes.statusCode).toBe(302);
    checkHeaders('oauth callback', callbackRes.headers);

    const rawSetCookie = startRes.headers['set-cookie'];
    const cookies = Array.isArray(rawSetCookie)
      ? rawSetCookie
      : rawSetCookie !== undefined
        ? [rawSetCookie]
        : [];
    const stateCookie = cookies.find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`));
    expect(stateCookie, 'oauth start must set bm_oauth').toBeDefined();
    const parts = (stateCookie ?? '').split(';').map((p) => p.trim().toLowerCase());
    expect(parts).toContain('httponly');
    expect(parts).toContain('secure');
    expect(parts).toContain('samesite=lax');
    expect(parts).toContain('path=/api/auth');
  });

  it('redacts stack traces, SQL, and file paths from 500 and zod errors in production mode', async () => {
    const rig = makeSecurityRig({
      nodeEnv: 'production',
      otpPepper: 'prod-test-pepper-0123456789abcdef',
      cookieSecure: true,
    });
    const user = createUser(rig);

    // Zod validation error on a tRPC mutation
    const zodRes = await trpcMutate(
      rig.app,
      'places.create',
      { name: '' },
      { cookie: user.cookie, origin: SEC_ORIGIN },
    );
    expect(zodRes.statusCode).toBe(400);
    expect(zodRes.body).not.toMatch(/\/apps\/server\/|at\s+\S+\s+\(|SQLITE_|SELECT\s+/i);

    // Force a 500 by dropping a table the procedure queries
    rig.h.sqlite.exec('DROP TABLE towns');
    const err500 = await trpcQuery(rig.app, 'towns.nearest', { lat: 24.957, lng: 121.24 });
    expect(err500.statusCode).toBe(500);
    expect(err500.body).not.toMatch(
      /\/apps\/server\/|at\s+\S+\s+\(|SQLITE_|SELECT\s+|no such table/i,
    );
  });
});
