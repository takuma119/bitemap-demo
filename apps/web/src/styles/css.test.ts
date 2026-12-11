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

  it('sets the real safe-area top band and the parity override', () => {
    const tokens = readFileSync('apps/web/src/styles/tokens.css', 'utf8');
    expect(tokens).toContain('--st-h: max(env(safe-area-inset-top, 0px), 12px)');
    expect(tokens).toMatch(/:root\[data-parity\]\s*\{\s*--st-h:\s*50px/);
  });

  it('keeps iOS PWA content below an opaque status bar', () => {
    const html = readFileSync('apps/web/index.html', 'utf8');
    expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="default"');
    expect(html).not.toContain('black-translucent');
    expect(html).toContain('name="theme-color" content="#f2ece2"');
    expect(html).toContain('name="theme-color" content="#192125"');
  });

  it('reserves each device safe area in the shared shell without changing parity geometry', () => {
    const tokens = readFileSync('apps/web/src/styles/tokens.css', 'utf8');
    const base = readFileSync('apps/web/src/styles/base.css', 'utf8');
    const components = readFileSync('apps/web/src/styles/components.css', 'utf8');

    expect(block(components, '.pg {')).toContain('padding-top: var(--st-h)');
    expect(components).toMatch(
      /^\.bm-locate\s*\{[^}]*right:\s*max\(16px, env\(safe-area-inset-right, 0px\)\)/ms,
    );
    expect(components).toMatch(
      /^\.bm-joystick\s*\{[^}]*left:\s*max\(16px, env\(safe-area-inset-left, 0px\)\)/ms,
    );
    expect(block(base, ':root:not([data-parity]) .ph-tabs {')).toContain(
      'max(var(--bm-sab), 14px)',
    );
    expect(base).toMatch(
      /:root:not\(\[data-parity\]\) \.pg:not\(\.has-tab\) > \.pg-foot\s*\{[^}]*padding-bottom:\s*calc\(var\(--pg-foot-bottom, 14px\) \+ var\(--bm-sab\)\)/s,
    );
    expect(block(tokens, ':root {')).toContain('--tab-h: 82px');
    expect(base).toContain(':root:not([data-parity]) .ph-tabs');
  });

  it('adds bottom safe area to tabless onboarding and level-up footers without inline overrides', () => {
    const components = readFileSync('apps/web/src/styles/components.css', 'utf8');
    const base = readFileSync('apps/web/src/styles/base.css', 'utf8');
    const screenFooters = [
      ['apps/web/src/screens/onboarding/OnboardCreatureScreen.tsx', 'onboarding-foot'],
      ['apps/web/src/screens/onboarding/OnboardTasteScreen.tsx', 'onboarding-foot'],
      ['apps/web/src/screens/onboarding/OnboardVisibleScreen.tsx', 'onboarding-foot'],
      ['apps/web/src/screens/me/LevelUpScreen.tsx', 'level-up-foot'],
    ] as const;

    for (const [path, variant] of screenFooters) {
      const source = readFileSync(path, 'utf8');
      expect(source, `${path} must not override the safe-area padding inline`).not.toMatch(
        /style\s*=\s*\{\{\s*paddingBottom\s*:/,
      );
      expect(source, `${path} must use the shared ${variant} footer class`).toContain(
        `className="pg-foot ${variant}"`,
      );
    }

    expect(components).toMatch(/^\.pg-foot\.onboarding-foot\s*\{[^}]*--pg-foot-bottom:\s*36px/ms);
    expect(components).toMatch(/^\.pg-foot\.level-up-foot\s*\{[^}]*--pg-foot-bottom:\s*40px/ms);
    expect(base).toMatch(
      /:root:not\(\[data-parity\]\) \.pg:not\(\.has-tab\) > \.pg-foot\s*\{[^}]*padding-bottom:\s*calc\(var\(--pg-foot-bottom, 14px\) \+ var\(--bm-sab\)\)/s,
    );
  });
});
