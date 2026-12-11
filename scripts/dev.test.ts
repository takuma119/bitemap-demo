import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { buildDevEnv, expandHome, resolveDevDbPath } from './dev.mjs';

const HOME = '/home/dev';

describe('expandHome', () => {
  it('expands a bare ~ and a ~/ prefix against the injected home', () => {
    expect(expandHome('~', HOME)).toBe(HOME);
    expect(expandHome('~/.bitemap-data', HOME)).toBe(join(HOME, '.bitemap-data'));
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
});
