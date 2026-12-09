import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const phoneCss = readFileSync('design/v5-prototype/css/phone.css', 'utf8');
const portCss = ['tokens.css', 'base.css', 'components.css']
  .map((file) => readFileSync(`apps/web/src/styles/${file}`, 'utf8'))
  .join('\n');

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function block(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) throw new Error(`Missing block ${selector}`);
  const open = css.indexOf('{', start);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

function declarations(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const match of text.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    out.set(match[1]!, match[2]!);
  }
  return out;
}

function classNames(css: string): Set<string> {
  return new Set([...stripComments(css).matchAll(/\.([A-Za-z_][\w-]*)/g)].map((m) => m[1]!));
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(/"/g, "'")
    .replace(/\b0+(?=\.)/g, '')
    .replace(/\.(\d*[1-9])0+\b/g, '.$1')
    .replace(/\s+/g, ' ')
    .trim();
}

describe('phone.css port', () => {
  it('keeps every class selector except the fake status bar and home indicator', () => {
    const source = classNames(phoneCss);
    const port = classNames(portCss);
    const dropped = new Set(['phone', 'ph-status', 'ph-home']);
    const missing = [...source].filter((name) => !dropped.has(name) && !port.has(name));
    expect(missing).toEqual([]);
  });

  it('keeps every token value identical (except --st-h)', () => {
    for (const [sourceSelector, portSelector] of [
      ['.phone {', ':root {'],
      ['.phone.dark {', ':root.dark {'],
    ] as const) {
      const source = declarations(block(phoneCss, sourceSelector));
      const port = declarations(block(portCss, portSelector));
      source.delete('--st-h');
      port.delete('--st-h');
      expect([...port.keys()].sort()).toEqual([...source.keys()].sort());
      for (const [name, value] of source) {
        expect(normalize(port.get(name)!), name).toBe(normalize(value));
      }
    }
  });

  it('floors the standalone top band and frees the status strip on map views', () => {
    const base = readFileSync('apps/web/src/styles/base.css', 'utf8');
    expect(base).toContain('--st-h: max(env(safe-area-inset-top), 54px)');
    expect(base).toMatch(/\.sheet\.half\.bm-half-full\s*\{\s*top:\s*var\(--st-h\)/);
    expect(base).toMatch(/#bm-status-bar-strip\s*\{[^}]*height:\s*var\(--st-h\)/);
    expect(base).toContain(":root[data-map-active='1'] #bm-status-bar-strip");
  });

  it('sets the real safe-area top band and the parity override', () => {
    const tokens = readFileSync('apps/web/src/styles/tokens.css', 'utf8');
    expect(tokens).toContain('--st-h: max(env(safe-area-inset-top), 12px)');
    expect(tokens).toMatch(/:root\[data-parity\]\s*\{\s*--st-h:\s*50px/);
  });
});
