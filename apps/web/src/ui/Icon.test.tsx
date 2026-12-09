import { readFileSync } from 'node:fs';

import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { Icon } from './Icon';
import { ICON_PATHS, type IconName } from './icons';

const kitSource = readFileSync('design/v5-prototype/js/kit.js', 'utf8');

function prototypePaths(): Map<string, string> {
  const start = kitSource.indexOf('const P = {');
  const end = kitSource.indexOf('\n};', start);
  const block = kitSource.slice(start, end);
  const entries = new Map<string, string>();
  for (const match of block.matchAll(/^\s{2}([A-Za-z]+):\s*'([^']*)'/gm)) {
    entries.set(match[1]!, match[2]!);
  }
  return entries;
}

function serialize(markup: string): string {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.innerHTML = markup;
  return svg.innerHTML;
}

describe('Icon', () => {
  it('copies every path from kit.js verbatim', () => {
    const expected = prototypePaths();
    // App-only additions (audio) have no kit.js source; every kit.js path
    // must still be present verbatim and no other prototype path may drift.
    const appOnly = ['music', 'volume', 'volumeOff'];
    expect(Object.keys(ICON_PATHS).sort()).toEqual(
      [...expected.keys(), ...appOnly].sort(),
    );
    for (const [name, path] of expected) {
      expect(ICON_PATHS[name as IconName]).toBe(path);
    }
  });

  it('renders the parsed kit.js paths (not a hand copy)', () => {
    const expected = prototypePaths();
    for (const name of ['map', 'users', 'logout'] as const) {
      const { container } = render(<Icon name={name} />);
      expect(container.querySelector('svg')!.innerHTML).toBe(serialize(expected.get(name)!));
    }
  });
});
