import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const motionCss = readFileSync('apps/web/src/styles/motion.css', 'utf8');
const indexTs = readFileSync('apps/web/src/styles/index.ts', 'utf8');

describe('motion.css', () => {
  it('is imported by styles/index.ts as the last import', () => {
    expect(indexTs).toContain("import './motion.css';");
    expect(indexTs.indexOf("import './motion.css';")).toBeGreaterThan(
      indexTs.indexOf("import './creature.css';"),
    );
  });

  it('disables its animations under parity and prefers-reduced-motion', () => {
    expect(motionCss).toContain(':root[data-parity]');
    expect(motionCss).toContain('prefers-reduced-motion: reduce');
    // Both guards must actually kill the animations, not just restyle.
    const guards = motionCss.split('animation: none !important;');
    expect(guards).toHaveLength(3);
  });

  it('defines the entrance and flourish keyframes', () => {
    const names = ['bm-page-enter', 'bm-modal-up', 'bm-tab-pop', 'bm-item-in', 'bm-stamp-seal'];
    for (const name of names) {
      expect(motionCss, name).toContain(`@keyframes ${name}`);
    }
  });

  it('scopes its motion tokens to .bm-app, never :root', () => {
    expect(motionCss).toContain('--ease-spring: cubic-bezier(0.22, 1.18, 0.36, 1);');
    expect(motionCss).not.toMatch(/:root\s*\{[^}]*--ease-/);
  });

  it('keeps the base view under an overlay still and sheets un-locked after entering', () => {
    expect(motionCss).toContain('.bm-app .ph-base .ph-view');
    expect(motionCss).toContain('animation: bm-sheet-in 260ms var(--ease-out) backwards;');
    expect(motionCss).not.toContain('.sheet:not(.bm-sheet-dragging)');
  });

  it('matches the .modal.mid resting transform (translateY(-50%))', () => {
    expect(motionCss).toContain('transform: translateY(-50%) scale(1);');
  });
});
