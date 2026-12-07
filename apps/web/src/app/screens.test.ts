import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { createContext, runInContext } from 'node:vm';

import { describe, expect, it } from 'vitest';

import { repoRoot } from '../test/paths';
import { SCREEN_BY_ID, SCREENS } from './screens';

interface ScreenDef {
  id: string;
  zh?: string;
  tab?: string | null;
  base?: string;
  scrimBack?: boolean;
  dark?: boolean;
  backTo?: string;
}

/**
 * Evaluate the prototype's screen files with a Proxy `V5` stub, so the registry
 * is checked against what the prototype actually registers rather than a second
 * hand-copied list. Screen bodies are never executed: the stub records
 * `V5.screen(id, def)` and returns a harmless string for every helper.
 */
function prototypeDefs(): Map<string, ScreenDef> {
  const defs = new Map<string, ScreenDef>();
  const helper = () => '';
  const target: Record<string, unknown> = {};
  const v5 = new Proxy(target, {
    get(_target, prop) {
      if (typeof prop === 'symbol') return undefined;
      if (prop === 'screen') {
        return (id: string, def: Omit<ScreenDef, 'id'>) => {
          defs.set(id, { id, tab: null, ...def });
        };
      }
      if (prop === 'then') return undefined;
      return helper;
    },
  });

  const dir = resolve(repoRoot(), 'design/v5-prototype/js');
  const files = readdirSync(dir)
    .filter((name) => /^s-.*\.js$/.test(name))
    .sort();
  const context = createContext({ window: { V5: v5 } });
  for (const file of files) {
    runInContext(readFileSync(resolve(dir, file), 'utf8'), context, { filename: file });
  }
  return defs;
}

describe('screen registry', () => {
  const prototype = prototypeDefs();
  const appIds = SCREENS.map((screen) => screen.id);

  it('registers the prototype ids except the dev-only colours page', () => {
    expect(new Set(appIds).size).toBe(appIds.length);
    const expected = [...prototype.keys()].filter((id) => id !== 'colours').sort();
    expect([...appIds].sort()).toEqual(expected);
    expect(prototype.has('colours')).toBe(true);
    expect(appIds).toHaveLength(45);
  });

  it.each([...prototype.entries()].filter(([id]) => id !== 'colours'))(
    'matches the prototype metadata for %s',
    (id, def) => {
      const screen = SCREEN_BY_ID.get(id);
      expect(screen).toBeDefined();
      expect(screen?.zh).toBe(def.zh);
      expect(screen?.tab).toBe(def.tab);
      expect(screen?.base).toBe(def.base);
      expect(screen?.scrimBack).toBe(def.scrimBack);
      expect(screen?.dark).toBe(def.dark);
      expect(screen?.backTo).toBe(def.backTo);
      expect(screen?.path).toBe(id === 'map-home' ? '/' : `/${id}`);
    },
  );

  it('registers the ghost report sheet as a map overlay', () => {
    expect(SCREEN_BY_ID.get('ghost-report')).toMatchObject({
      zh: '檢舉與封鎖',
      path: '/ghost-report',
      tab: null,
      base: 'map-home',
      scrimBack: true,
    });
  });
});
