import { PHOTO_MAX_BYTES } from '@bitemap/shared';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import { buildApp } from '../app';
import { insertRow } from '../db/test-fixtures';
import {
  SEC_HOST,
  SEC_ORIGIN,
  closeSecurityRigs,
  createUser,
  insertTestPlace,
  makeSecurityRig,
  makeTinyJpeg,
  makeTinyWebp,
  nextSecId,
} from './security-rig.fixture';

const tempDirs: string[] = [];

function makeTempSpaDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bitemap-sec-spa-'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><html><body>SPA</body></html>');
  tempDirs.push(dir);
  return dir;
}

/** Extracts all `/api/dev/*` method+path pairs from a Fastify route tree. */
function collectDevRoutes(routeTree: string): Array<{ method: 'GET' | 'POST'; path: string }> {
  const routes: Array<{ method: 'GET' | 'POST'; path: string }> = [];
  const matches = routeTree.matchAll(/(\/api\/dev\/[^\s(]+)\s+\(([^)]+)\)/g);
  for (const m of matches) {
    const path = m[1];
    const methods = m[2];
    if (path === undefined || methods === undefined) continue;
    for (const method of methods.split(',').map((s) => s.trim())) {
      if (method === 'GET' || method === 'POST') {
        routes.push({ method, path });
      }
    }
  }
  return routes;
}

describe('WP6.4 HTTP endpoint gates', () => {
  afterEach(async () => {
    await closeSecurityRigs();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns 404 for every /api/dev/* route when devAuth is false', async () => {
    const devRig = makeSecurityRig({ devAuth: true });
    await devRig.app.ready();
    const devRoutes = collectDevRoutes(devRig.app.printRoutes({ commonPrefix: false }));
    expect(devRoutes.length).toBeGreaterThan(0);

    const prodLikeRig = makeSecurityRig({ devAuth: false });
    await prodLikeRig.app.ready();

    for (const { method, path } of devRoutes) {
      const res = await prodLikeRig.app.inject({
        method,
        url: path,
        headers: { host: SEC_HOST, origin: SEC_ORIGIN, 'content-type': 'application/json' },
        payload: method === 'POST' ? {} : undefined,
      });
      expect.soft(res.statusCode, `${method} ${path} with devAuth=false`).toBe(404);
    }
  });

  it('refuses to build with devAuth: true in production', () => {
    expect(() => buildApp({ devAuth: true, nodeEnv: 'production' })).toThrow();
  });

  it('gates GET /api/me/export behind authentication', async () => {
    const rig = makeSecurityRig();
    const res = await rig.app.inject({
      method: 'GET',
      url: '/api/me/export',
      headers: { host: SEC_HOST },
    });
    expect(res.statusCode).toBe(401);
  });

  it('gates POST /api/places/:id/photos for auth, Origin, and size limit', async () => {
    const rig = makeSecurityRig();
    const user = createUser(rig);
    const placeId = insertTestPlace(rig, { createdBy: user.userId });
    const jpeg = await makeTinyJpeg();

    // Anonymous → 401
    const anonRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: { host: SEC_HOST, origin: SEC_ORIGIN, 'content-type': 'image/jpeg' },
      payload: jpeg,
    });
    expect(anonRes.statusCode).toBe(401);

    // Cross-origin Origin → 403
    const crossOriginRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: {
        host: SEC_HOST,
        origin: 'https://evil.example',
        cookie: user.cookie,
        'content-type': 'image/jpeg',
      },
      payload: jpeg,
    });
    expect(crossOriginRes.statusCode).toBe(403);

    // Oversized body → 413
    const oversized = Buffer.alloc(PHOTO_MAX_BYTES + 1, 0x41);
    const bigRes = await rig.app.inject({
      method: 'POST',
      url: `/api/places/${placeId}/photos`,
      headers: {
        host: SEC_HOST,
        origin: SEC_ORIGIN,
        cookie: user.cookie,
        'content-type': 'image/jpeg',
      },
      payload: oversized,
    });
    expect(bigRes.statusCode).toBe(413);
  });

  it('enforces /media/* path hygiene, visibility, and headers', async () => {
    const rig = makeSecurityRig();
    const user = createUser(rig);
    const placeId = insertTestPlace(rig, { createdBy: user.userId });
    const webp = await makeTinyWebp();
    const now = rig.clock.now();

    const visibleId = nextSecId();
    const hiddenId = nextSecId();
    const deletedId = nextSecId();

    for (const [id, status] of [
      [visibleId, 'visible'],
      [hiddenId, 'hidden'],
      [deletedId, 'deleted'],
    ] as const) {
      const path = `${id}.webp`;
      await rig.media.put(path, webp);
      insertRow(rig.h.sqlite, 'place_photos', {
        id,
        place_id: placeId,
        user_id: user.userId,
        source: 'user',
        path,
        width: 16,
        height: 16,
        bytes: webp.length,
        status,
        created_at: now,
      });
    }

    const badPaths = [
      '/media/..%2fsecret.webp',
      '/media/../secret.webp',
      `/media/${visibleId}%00.webp`,
      '/media/not-a-uuid.webp',
      `/media/${visibleId}.png`,
      `/media/${hiddenId}.webp`,
      `/media/${deletedId}.webp`,
    ];
    for (const url of badPaths) {
      const res = await rig.app.inject({ method: 'GET', url, headers: { host: SEC_HOST } });
      expect.soft(res.statusCode, `GET ${url}`).toBe(404);
    }

    const okRes = await rig.app.inject({
      method: 'GET',
      url: `/media/${visibleId}.webp`,
      headers: { host: SEC_HOST },
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.headers['content-type']).toBe('image/webp');
    expect(okRes.headers['x-content-type-options']).toBe('nosniff');
    expect(String(okRes.headers['cache-control'] ?? '')).toContain('immutable');
  });

  it('rejects POST /api/trpc/* without Origin or with foreign Origin (single and batched)', async () => {
    const rig = makeSecurityRig();
    const targets = ['/api/trpc/auth.requestOtp', '/api/trpc/auth.requestOtp,auth.logout?batch=1'];
    for (const url of targets) {
      const missingOrigin = await rig.app.inject({
        method: 'POST',
        url,
        headers: { host: SEC_HOST, 'content-type': 'application/json' },
        payload: {},
      });
      expect.soft(missingOrigin.statusCode, `missing Origin on ${url}`).toBe(403);

      const foreignOrigin = await rig.app.inject({
        method: 'POST',
        url,
        headers: {
          host: SEC_HOST,
          origin: 'https://attacker.example',
          'content-type': 'application/json',
        },
        payload: {},
      });
      expect.soft(foreignOrigin.statusCode, `foreign Origin on ${url}`).toBe(403);
    }
  });

  it('SPA fallback never serves index.html for unknown /api/* or /media/* paths', async () => {
    const webDist = makeTempSpaDir();
    const rig = makeSecurityRig({ webDist });

    // Sanity: normal client route gets SPA HTML
    const spaRes = await rig.app.inject({
      method: 'GET',
      url: '/some-client-route',
      headers: { host: SEC_HOST },
    });
    expect(spaRes.statusCode).toBe(200);
    expect(spaRes.headers['content-type']).toContain('text/html');

    for (const url of ['/api/does-not-exist', '/api/trpc/no.such.proc', '/media/does/not/exist']) {
      const res = await rig.app.inject({
        method: 'GET',
        url,
        headers: { host: SEC_HOST },
      });
      expect.soft(res.statusCode, `GET ${url}`).toBe(404);
      expect
        .soft(String(res.headers['content-type'] ?? ''), `content-type on ${url}`)
        .toContain('application/json');
      expect.soft(res.body, `body on ${url}`).not.toContain('<!doctype html>');
    }
  });
});
