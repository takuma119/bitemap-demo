import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import * as dev from './dev.mjs';

// dev.d.mts does not declare taipei4pmMs yet, so bind it through a typed
// cast until the declaration is updated.
const taipei4pmMs = (dev as unknown as { taipei4pmMs: (referenceNowMs?: number) => number })
  .taipei4pmMs;
const { buildDevEnv, expandHome, resolveDevDbPath } = dev;
// dev.d.mts does not declare isDirectEntry yet, so bind it the same way.
const isDirectEntry = (
  dev as unknown as {
    isDirectEntry: (metaUrl: string, argv1?: string, platform?: string) => boolean;
  }
).isDirectEntry;

const HOME = '/home/dev';

describe('isDirectEntry', () => {
  it('matches case-insensitively on win32 across drive-letter casing', () => {
    expect(
      isDirectEntry('file:///C:/repo/scripts/dev.mjs', 'c:\\repo\\scripts\\dev.mjs', 'win32'),
    ).toBe(true);
    expect(
      isDirectEntry('file:///c:/repo/scripts/dev.mjs', 'C:\\Repo\\Scripts\\Dev.mjs', 'win32'),
    ).toBe(true);
  });

  it('does not match a different file on win32', () => {
    expect(
      isDirectEntry('file:///C:/repo/scripts/dev.mjs', 'c:\\repo\\scripts\\other.mjs', 'win32'),
    ).toBe(false);
  });

  it('matches case-sensitively on linux', () => {
    expect(isDirectEntry('file:///repo/scripts/dev.mjs', '/repo/scripts/dev.mjs', 'linux')).toBe(
      true,
    );
    expect(isDirectEntry('file:///repo/Scripts/Dev.mjs', '/repo/scripts/dev.mjs', 'linux')).toBe(
      false,
    );
    expect(
      isDirectEntry('file:///C:/repo/scripts/dev.mjs', 'c:\\repo\\scripts\\dev.mjs', 'linux'),
    ).toBe(false);
  });

  it('returns false without an argv entry', () => {
    expect(isDirectEntry('file:///repo/scripts/dev.mjs', undefined, 'win32')).toBe(false);
    expect(isDirectEntry('file:///repo/scripts/dev.mjs', undefined, 'linux')).toBe(false);
  });
});

describe('expandHome', () => {
  it('expands a bare ~ and a ~/ prefix against the injected home', () => {
    expect(expandHome('~', HOME)).toBe(HOME);
    expect(expandHome('~/.bitemap-data', HOME)).toBe(join(HOME, '.bitemap-data'));
  });

  it('expands a backslash (Windows) ~\\ prefix against the injected home', () => {
    expect(expandHome('~\\.bitemap-data', HOME)).toBe(join(HOME, '.bitemap-data'));
    expect(expandHome('~\\custom', HOME)).toBe(join(HOME, 'custom'));
  });

  it('leaves absolute and relative paths untouched', () => {
    expect(expandHome('/var/data', HOME)).toBe('/var/data');
    expect(expandHome('relative/data', HOME)).toBe('relative/data');
    expect(expandHome('~other/data', HOME)).toBe('~other/data');
  });
});

describe('resolveDevDbPath', () => {
  it('defaults to ~/.bitemap-data/bitemap.db under the injected home', () => {
    expect(resolveDevDbPath({}, HOME)).toBe(join(HOME, '.bitemap-data', 'bitemap.db'));
  });

  it('uses DATA_DIR (with ~ expansion) when DB_PATH is unset', () => {
    expect(resolveDevDbPath({ DATA_DIR: '~/custom' }, HOME)).toBe(
      join(HOME, 'custom', 'bitemap.db'),
    );
    expect(resolveDevDbPath({ DATA_DIR: '/var/bitemap' }, HOME)).toBe(
      join('/var/bitemap', 'bitemap.db'),
    );
    expect(resolveDevDbPath({ DATA_DIR: 'relative/data' }, HOME)).toBe(
      join('relative/data', 'bitemap.db'),
    );
  });

  it('treats a blank DATA_DIR as unset', () => {
    expect(resolveDevDbPath({ DATA_DIR: '   ' }, HOME)).toBe(
      join(HOME, '.bitemap-data', 'bitemap.db'),
    );
  });

  it('lets an absolute DB_PATH win over DATA_DIR', () => {
    expect(resolveDevDbPath({ DB_PATH: '/tmp/explicit.db', DATA_DIR: '/var/bitemap' }, HOME)).toBe(
      '/tmp/explicit.db',
    );
  });

  it('trims DB_PATH and expands a leading ~', () => {
    expect(resolveDevDbPath({ DB_PATH: '  ~/db.sqlite  ' }, HOME)).toBe(join(HOME, 'db.sqlite'));
  });

  it('treats a blank DB_PATH as unset', () => {
    expect(resolveDevDbPath({ DB_PATH: '   ', DATA_DIR: '/var/bitemap' }, HOME)).toBe(
      join('/var/bitemap', 'bitemap.db'),
    );
  });

  it('resolves a relative DB_PATH against the working directory', () => {
    expect(resolveDevDbPath({ DB_PATH: 'db.sqlite' }, HOME)).toBe(join(process.cwd(), 'db.sqlite'));
  });
});

describe('taipei4pmMs', () => {
  it('returns 16:00 Asia/Taipei (08:00 UTC) on the same Taipei date', () => {
    const ref = Date.UTC(2026, 11, 11, 0, 0, 0, 0); // 08:00 Taipei, same date
    expect(taipei4pmMs(ref)).toBe(Date.UTC(2026, 11, 11, 8, 0, 0, 0));
    const result = new Date(taipei4pmMs(ref) + 8 * 60 * 60 * 1000);
    expect(result.getUTCHours()).toBe(16);
    expect(result.getUTCMinutes()).toBe(0);
    expect(result.getUTCSeconds()).toBe(0);
    expect(result.getUTCMilliseconds()).toBe(0);
  });

  it('rolls to the next Taipei date after Taipei midnight', () => {
    // 2026-12-11T17:00:00Z is 2026-12-12 01:00 Asia/Taipei.
    const ref = Date.UTC(2026, 11, 11, 17, 0, 0, 0);
    expect(taipei4pmMs(ref)).toBe(Date.UTC(2026, 11, 12, 8, 0, 0, 0));
  });

  it('handles the boundary either side of Taipei midnight', () => {
    // 15:59:59Z is 23:59:59 Taipei on Dec 11; 16:00:00Z is 00:00 Taipei on Dec 12.
    expect(taipei4pmMs(Date.UTC(2026, 11, 11, 15, 59, 59, 0))).toBe(
      Date.UTC(2026, 11, 11, 8, 0, 0, 0),
    );
    expect(taipei4pmMs(Date.UTC(2026, 11, 11, 16, 0, 0, 0))).toBe(
      Date.UTC(2026, 11, 12, 8, 0, 0, 0),
    );
  });

  it('rolls across month and year boundaries', () => {
    // 2026-12-31T16:00:00Z is 2027-01-01 00:00 Asia/Taipei.
    expect(taipei4pmMs(Date.UTC(2026, 11, 31, 16, 0, 0, 0))).toBe(Date.UTC(2027, 0, 1, 8, 0, 0, 0));
  });
});

describe('buildDevEnv', () => {
  it('defaults OTP_FIXED_CODE to 123456 when unset', () => {
    expect(buildDevEnv({}).OTP_FIXED_CODE).toBe('123456');
    expect(buildDevEnv({ OTP_FIXED_CODE: undefined }).OTP_FIXED_CODE).toBe('123456');
  });

  it('preserves an explicit OTP_FIXED_CODE, even an empty one', () => {
    expect(buildDevEnv({ OTP_FIXED_CODE: '999999' }).OTP_FIXED_CODE).toBe('999999');
    expect(buildDevEnv({ OTP_FIXED_CODE: '' }).OTP_FIXED_CODE).toBe('');
  });

  it('copies defined entries, drops undefined ones, and does not mutate input', () => {
    const input: Record<string, string | undefined> = {
      WEB_PORT: '5190',
      UNUSED: undefined,
    };
    const out = buildDevEnv(input);
    expect(out.WEB_PORT).toBe('5190');
    expect('UNUSED' in out).toBe(false);
    expect(input.OTP_FIXED_CODE).toBeUndefined();
    expect(out.OTP_FIXED_CODE).toBe('123456');
  });

  it('defaults FIXED_NOW_MS to 16:00 Asia/Taipei and DEV_AUTH to 1 when unset', () => {
    const ref = Date.UTC(2026, 11, 11, 17, 0, 0, 0); // Dec 12 in Taipei
    const expected = String(Date.UTC(2026, 11, 12, 8, 0, 0, 0));
    expect(buildDevEnv({}, ref).FIXED_NOW_MS).toBe(expected);
    expect(buildDevEnv({}, ref).DEV_AUTH).toBe('1');
    expect(buildDevEnv({ FIXED_NOW_MS: undefined }, ref).FIXED_NOW_MS).toBe(expected);
    expect(buildDevEnv({ FIXED_NOW_MS: undefined }, ref).DEV_AUTH).toBe('1');
    expect(buildDevEnv({ DEV_AUTH: undefined }, ref).DEV_AUTH).toBe('1');
  });

  it('preserves an explicit DEV_AUTH when defaulting FIXED_NOW_MS', () => {
    const ref = Date.UTC(2026, 11, 11, 0, 0, 0, 0);
    const out = buildDevEnv({ DEV_AUTH: '0' }, ref);
    expect(out.FIXED_NOW_MS).toBe(String(Date.UTC(2026, 11, 11, 8, 0, 0, 0)));
    expect(out.DEV_AUTH).toBe('0');
  });

  it('preserves an explicit FIXED_NOW_MS and does not force DEV_AUTH', () => {
    const ref = Date.UTC(2026, 11, 11, 17, 0, 0, 0);
    const out = buildDevEnv({ FIXED_NOW_MS: '1234567890' }, ref);
    expect(out.FIXED_NOW_MS).toBe('1234567890');
    expect('DEV_AUTH' in out).toBe(false);
    expect(buildDevEnv({ FIXED_NOW_MS: '1', DEV_AUTH: '0' }, ref).DEV_AUTH).toBe('0');
  });

  it('preserves an empty FIXED_NOW_MS and does not force DEV_AUTH', () => {
    const ref = Date.UTC(2026, 11, 11, 17, 0, 0, 0);
    const out = buildDevEnv({ FIXED_NOW_MS: '' }, ref);
    expect(out.FIXED_NOW_MS).toBe('');
    expect('FIXED_NOW_MS' in out).toBe(true);
    expect('DEV_AUTH' in out).toBe(false);
  });

  it('syncs VITE_FIXED_NOW_MS from FIXED_NOW_MS and preserves an explicit VITE_FIXED_NOW_MS', () => {
    const out = buildDevEnv({});
    expect(out.VITE_FIXED_NOW_MS).toBe(out.FIXED_NOW_MS);
    expect(buildDevEnv({ VITE_FIXED_NOW_MS: '1234567890' }).VITE_FIXED_NOW_MS).toBe('1234567890');
    expect(buildDevEnv({ VITE_FIXED_NOW_MS: '' }).VITE_FIXED_NOW_MS).toBe('');
  });
});
