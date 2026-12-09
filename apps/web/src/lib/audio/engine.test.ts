import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getAudioSettings,
  playSfx,
  resetAudioForTests,
  setAudioDarkTheme,
  setAudioVolume,
  setBgmEnabled,
  setSfxEnabled,
  subscribeAudioSettings,
  unlockAudio,
} from './engine';
import type { SfxName } from './engine';

class MockParam {
  value = 0;
  setValueAtTime = vi.fn((v: number) => {
    this.value = v;
    return this;
  });
  exponentialRampToValueAtTime = vi.fn((v: number) => {
    this.value = v;
    return this;
  });
  linearRampToValueAtTime = vi.fn((v: number) => {
    this.value = v;
    return this;
  });
  setTargetAtTime = vi.fn((v: number) => {
    this.value = v;
    return this;
  });
  cancelScheduledValues = vi.fn();
}

class MockOscillator {
  type = 'sine';
  frequency = new MockParam();
  connect = vi.fn();
  start = vi.fn();
  stop = vi.fn();
}

class MockGain {
  gain = new MockParam();
  connect = vi.fn();
}

class MockFilter {
  type = 'lowpass';
  frequency = new MockParam();
  connect = vi.fn();
}

class MockAudioContext {
  static instances: MockAudioContext[] = [];
  oscillators: MockOscillator[] = [];
  gains: MockGain[] = [];
  filters: MockFilter[] = [];
  destination = {};
  currentTime = 0;
  state: AudioContextState = 'running';
  resume = vi.fn(() => {
    this.state = 'running';
    return Promise.resolve();
  });
  suspend = vi.fn(() => {
    this.state = 'suspended';
    return Promise.resolve();
  });
  close = vi.fn(() => Promise.resolve());

  constructor() {
    MockAudioContext.instances.push(this);
  }

  createOscillator(): OscillatorNode {
    const osc = new MockOscillator();
    this.oscillators.push(osc);
    return osc as unknown as OscillatorNode;
  }

  createGain(): GainNode {
    const gain = new MockGain();
    this.gains.push(gain);
    return gain as unknown as GainNode;
  }

  createBiquadFilter(): BiquadFilterNode {
    const filter = new MockFilter();
    this.filters.push(filter);
    return filter as unknown as BiquadFilterNode;
  }
}

function lastCtx(): MockAudioContext {
  const ctx = MockAudioContext.instances[MockAudioContext.instances.length - 1];
  if (ctx === undefined) throw new Error('no AudioContext was created');
  return ctx;
}

/** Frequencies each oscillator was started at (first setValueAtTime call). */
function oscFreqs(ctx: MockAudioContext): number[] {
  return ctx.oscillators.map((osc) => osc.frequency.setValueAtTime.mock.calls[0]?.[0] ?? 0);
}

/** Move the mock audio clock and the fake timers together. */
function advance(ctx: MockAudioContext, ms: number): void {
  ctx.currentTime += ms / 1000;
  vi.advanceTimersByTime(ms);
}

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', {
    value: state,
    configurable: true,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  MockAudioContext.instances.length = 0;
  vi.stubGlobal('AudioContext', MockAudioContext);
  vi.stubGlobal('webkitAudioContext', undefined);
  localStorage.clear();
  delete document.documentElement.dataset.parity;
  setVisibility('visible');
  resetAudioForTests();
});

afterEach(() => {
  resetAudioForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.parity;
  Object.defineProperty(document, 'visibilityState', {
    value: 'visible',
    configurable: true,
  });
});

describe('audio settings', () => {
  it('defaults to sfx on, bgm on, volume 0.65', () => {
    expect(getAudioSettings()).toEqual({
      sfxEnabled: true,
      bgmEnabled: true,
      volume: 0.65,
    });
  });

  it('persists every change to localStorage and reloads it', () => {
    setSfxEnabled(false);
    setBgmEnabled(false);
    setAudioVolume(0.35);
    expect(localStorage.getItem('bm.audio.sfx')).toBe('0');
    expect(localStorage.getItem('bm.audio.bgm')).toBe('0');
    expect(localStorage.getItem('bm.audio.volume')).toBe('0.35');

    resetAudioForTests();
    expect(getAudioSettings()).toEqual({
      sfxEnabled: false,
      bgmEnabled: false,
      volume: 0.35,
    });
  });

  it('loads pre-seeded storage, clamps volume, and falls back on garbage', () => {
    localStorage.setItem('bm.audio.sfx', '0');
    localStorage.setItem('bm.audio.volume', '7');
    resetAudioForTests();
    expect(getAudioSettings().sfxEnabled).toBe(false);
    expect(getAudioSettings().volume).toBe(1);

    localStorage.setItem('bm.audio.volume', 'not-a-number');
    resetAudioForTests();
    expect(getAudioSettings().volume).toBe(0.65);

    setAudioVolume(-2);
    expect(getAudioSettings().volume).toBe(0);
    setAudioVolume(2);
    expect(getAudioSettings().volume).toBe(1);
  });

  it('notifies subscribers and keeps a stable snapshot between changes', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAudioSettings(listener);
    const before = getAudioSettings();
    expect(getAudioSettings()).toBe(before);

    setSfxEnabled(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getAudioSettings()).not.toBe(before);

    unsubscribe();
    setSfxEnabled(true);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('environment safety', () => {
  it('never creates an AudioContext in parity mode', () => {
    document.documentElement.dataset.parity = '1';
    unlockAudio();
    playSfx('tap');
    playSfx('celebrate');
    setBgmEnabled(true);
    expect(MockAudioContext.instances).toHaveLength(0);
  });

  it('no-ops without throwing when AudioContext is undefined', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    expect(() => {
      unlockAudio();
      playSfx('tap');
      playSfx('stamp');
      setBgmEnabled(true);
      setAudioDarkTheme(true);
    }).not.toThrow();
    expect(MockAudioContext.instances).toHaveLength(0);
    expect(getAudioSettings().bgmEnabled).toBe(true);
  });
});

describe('playSfx', () => {
  it('tap creates a sine + triangle sweep around 520 Hz', () => {
    playSfx('tap');
    const ctx = lastCtx();
    expect(ctx.oscillators).toHaveLength(2);
    expect(ctx.oscillators.map((osc) => osc.type)).toEqual(['sine', 'triangle']);
    const freq = oscFreqs(ctx)[0]!;
    expect(freq).toBeGreaterThan(520 * 0.98);
    expect(freq).toBeLessThan(520 * 1.02);
    expect(ctx.gains.length).toBeGreaterThan(2);
    for (const osc of ctx.oscillators) expect(osc.start).toHaveBeenCalled();
  });

  it('celebrate plays the pentatonic fanfare plus the final chord', () => {
    playSfx('celebrate');
    const freqs = oscFreqs(lastCtx());
    expect(freqs.length).toBeGreaterThanOrEqual(5);
    for (const expected of [523.25, 659.25, 783.99, 987.77, 1046.5]) {
      expect(freqs).toContain(expected);
    }
  });

  it('stamp pairs the low thump with the seal sparkle', () => {
    playSfx('stamp');
    expect(oscFreqs(lastCtx())).toEqual([120, 1318.5]);
  });

  it('every sound creates at least one oscillator', () => {
    const names: SfxName[] = [
      'tap',
      'pop',
      'toggleOn',
      'toggleOff',
      'back',
      'sheetOpen',
      'diceTick',
      'swipeYes',
      'swipeNo',
      'stamp',
      'wave',
      'notify',
      'send',
      'celebrate',
      'error',
    ];
    playSfx('tap'); // build the graph once
    const ctx = lastCtx();
    for (const name of names) {
      const before = ctx.oscillators.length;
      playSfx(name);
      expect(ctx.oscillators.length).toBeGreaterThan(before);
    }
  });

  it('respects sfxEnabled = false without creating a context', () => {
    setSfxEnabled(false);
    playSfx('tap');
    expect(MockAudioContext.instances).toHaveLength(0);
  });

  it('respects volume 0', () => {
    setAudioVolume(0);
    playSfx('pop');
    expect(MockAudioContext.instances).toHaveLength(0);
  });
});

describe('BGM scheduler', () => {
  it('unlockAudio starts BGM when bgm is enabled', () => {
    unlockAudio();
    const ctx = lastCtx();
    advance(ctx, 1200);
    expect(ctx.oscillators.length).toBeGreaterThan(0);
  });

  it('does not start before unlock, then toggling on starts it', () => {
    setBgmEnabled(false);
    unlockAudio();
    const ctx = lastCtx();
    advance(ctx, 1000);
    expect(ctx.oscillators).toHaveLength(0);

    setBgmEnabled(true);
    expect(ctx.oscillators.length).toBeGreaterThan(0);
    const scheduled = ctx.oscillators.length;
    advance(ctx, 1000);
    expect(ctx.oscillators.length).toBeGreaterThan(scheduled);
  });

  it('setBgmEnabled(false) stops the scheduler cleanly', () => {
    unlockAudio();
    const ctx = lastCtx();
    advance(ctx, 1000);
    expect(ctx.oscillators.length).toBeGreaterThan(0);

    setBgmEnabled(false);
    const settled = ctx.oscillators.length;
    advance(ctx, 2000);
    expect(ctx.oscillators).toHaveLength(settled);
  });

  it('visibilitychange pauses BGM when hidden and resumes when visible', () => {
    unlockAudio();
    const ctx = lastCtx();
    advance(ctx, 1000);
    expect(ctx.oscillators.length).toBeGreaterThan(0);

    setVisibility('hidden');
    expect(ctx.suspend).toHaveBeenCalled();
    const whileHidden = ctx.oscillators.length;
    advance(ctx, 2000);
    expect(ctx.oscillators).toHaveLength(whileHidden);

    const resumes = ctx.resume.mock.calls.length;
    setVisibility('visible');
    expect(ctx.resume.mock.calls.length).toBeGreaterThan(resumes);
    advance(ctx, 1000);
    expect(ctx.oscillators.length).toBeGreaterThan(whileHidden);
  });

  it('dark theme ramps the BGM filter down to 950 Hz and back', () => {
    unlockAudio();
    const ctx = lastCtx();
    const bgmFilter = ctx.filters[1]!;
    setAudioDarkTheme(true);
    expect(bgmFilter.frequency.linearRampToValueAtTime).toHaveBeenCalledWith(
      950,
      expect.any(Number),
    );
    setAudioDarkTheme(false);
    expect(bgmFilter.frequency.linearRampToValueAtTime).toHaveBeenCalledWith(
      1450,
      expect.any(Number),
    );
  });
});
