/**
 * Cozy procedural Web Audio engine: interface sounds plus a lo-fi BGM loop.
 *
 * Everything is synthesized live (no audio assets). The engine is a module
 * singleton so any screen can fire a sound without prop drilling. It never
 * creates an AudioContext in parity mode (screenshots must stay silent), and
 * every entry point no-ops when Web Audio is unavailable (SSR, jsdom).
 */

export type SfxName =
  | 'tap'
  | 'pop'
  | 'toggleOn'
  | 'toggleOff'
  | 'back'
  | 'sheetOpen'
  | 'diceTick'
  | 'swipeYes'
  | 'swipeNo'
  | 'stamp'
  | 'wave'
  | 'notify'
  | 'send'
  | 'celebrate'
  | 'error';

export interface AudioSettings {
  sfxEnabled: boolean;
  bgmEnabled: boolean;
  /** Master volume, 0..1. Presets: 0.35 (小), 0.65 (中), 1.0 (大). */
  volume: number;
}

const SFX_KEY = 'bm.audio.sfx';
const BGM_KEY = 'bm.audio.bgm';
const VOLUME_KEY = 'bm.audio.volume';

const DEFAULT_VOLUME = 0.65;
const BGM_GAIN = 0.11;
const BGM_STOPPED_GAIN = 0.0001;
const BGM_FILTER_LIGHT = 1450;
const BGM_FILTER_DARK = 950;

/** 74 BPM eighth notes: 60 / 74 / 2 ≈ 0.4054 s per step. */
const STEP_SEC = 60 / 74 / 2;
const SCHEDULER_MS = 120;
const LOOKAHEAD_SEC = 0.3;
const STEPS_PER_BAR = 8;

/** F major café progression, one chord per bar (frequencies in Hz). */
const CHORDS: ReadonlyArray<readonly number[]> = [
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [146.83, 220.0, 261.63, 349.23], // Dm7
  [116.54, 174.61, 220.0, 293.66], // Bbmaj7
  [130.81, 196.0, 220.0, 261.63], // C6
  [110.0, 164.81, 196.0, 261.63], // Am7
  [146.83, 220.0, 261.63, 349.23], // Dm7
  [196.0, 233.08, 293.66, 349.23], // Gm7
  [130.81, 196.0, 233.08, 293.66], // C9
];

/** F major pentatonic for the kalimba melody: F4 G4 A4 C5 D5 F5 G5 A5. */
const PENTATONIC: readonly number[] = [
  349.23, 392.0, 440.0, 523.25, 587.33, 698.46, 783.99, 880.0,
];

/** Melody steps per bar, rotating every loop so the phrase never loops identically. */
const MELODY_STEPS: ReadonlyArray<readonly number[]> = [
  [0, 3, 5, 6],
  [3, 5, 6, 7],
  [0, 2, 5, 6],
];

/* ------------------------------------------------------------ persistence */

function storageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function storageSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Blocked storage (private mode): settings still hold for this session.
  }
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_VOLUME;
  return Math.min(1, Math.max(0, value));
}

function loadSettings(): AudioSettings {
  const sfx = storageGet(SFX_KEY);
  const bgm = storageGet(BGM_KEY);
  const volumeRaw = storageGet(VOLUME_KEY);
  const parsed = volumeRaw === null ? Number.NaN : Number.parseFloat(volumeRaw);
  return {
    sfxEnabled: sfx !== '0',
    bgmEnabled: bgm !== '0',
    volume: Number.isFinite(parsed) ? clampVolume(parsed) : DEFAULT_VOLUME,
  };
}

/* ------------------------------------------------------------------ state */

let settings: AudioSettings = loadSettings();
const listeners = new Set<() => void>();

let ctx: AudioContext | null = null;
let masterGain: GainNode | null = null;
let sfxBus: GainNode | null = null;
let sfxFilter: BiquadFilterNode | null = null;
let bgmFilter: BiquadFilterNode | null = null;
let bgmBus: GainNode | null = null;

let unlocked = false;
let darkTheme = false;
let schedulerId: ReturnType<typeof setInterval> | null = null;
let currentStep = 0;
let nextNoteTime = 0;
let visibilityBound = false;

function isParityMode(): boolean {
  return (
    typeof document !== 'undefined' && document.documentElement.dataset.parity === '1'
  );
}

function isVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function audioContextCtor(): typeof AudioContext | undefined {
  const g = globalThis as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return g.AudioContext ?? g.webkitAudioContext;
}

function resumeCtx(): void {
  if (ctx === null) return;
  try {
    const result: unknown = ctx.resume?.();
    if (result instanceof Promise) result.catch(() => undefined);
  } catch {
    // Resume is best-effort; a later gesture retries.
  }
}

/** Ramp an AudioParam without assuming every method exists on a stub. */
function rampParam(
  param: AudioParam,
  target: number,
  startAt: number,
  endAt: number,
): void {
  try {
    param.cancelScheduledValues?.(startAt);
  } catch {
    // ignore
  }
  try {
    param.setValueAtTime(param.value, startAt);
  } catch {
    // ignore
  }
  if (typeof param.linearRampToValueAtTime === 'function') {
    param.linearRampToValueAtTime(target, endAt);
  } else if (typeof param.exponentialRampToValueAtTime === 'function') {
    param.exponentialRampToValueAtTime(Math.max(target, 0.0001), endAt);
  } else {
    param.value = target;
  }
}

/* -------------------------------------------------------------- the graph */

function ensureCtx(): AudioContext | null {
  if (ctx !== null) return ctx;
  if (isParityMode()) return null;
  const Ctor = audioContextCtor();
  if (Ctor === undefined) return null;
  let created: AudioContext;
  try {
    created = new Ctor();
  } catch {
    return null;
  }
  ctx = created;

  masterGain = created.createGain();
  masterGain.gain.value = settings.volume;
  masterGain.connect(created.destination);

  sfxFilter = created.createBiquadFilter();
  sfxFilter.type = 'lowpass';
  sfxFilter.frequency.value = 4200;

  sfxBus = created.createGain();
  sfxBus.gain.value = 1.0;
  sfxFilter.connect(sfxBus);
  sfxBus.connect(masterGain);

  bgmFilter = created.createBiquadFilter();
  bgmFilter.type = 'lowpass';
  bgmFilter.frequency.value = darkTheme ? BGM_FILTER_DARK : BGM_FILTER_LIGHT;

  bgmBus = created.createGain();
  bgmBus.gain.value = BGM_STOPPED_GAIN;
  bgmFilter.connect(bgmBus);
  bgmBus.connect(masterGain);

  bindVisibility();
  return ctx;
}

function bindVisibility(): void {
  if (visibilityBound || typeof document === 'undefined') return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', onVisibilityChange);
}

function unbindVisibility(): void {
  if (!visibilityBound || typeof document === 'undefined') return;
  visibilityBound = false;
  document.removeEventListener('visibilitychange', onVisibilityChange);
}

function onVisibilityChange(): void {
  if (ctx === null) return;
  if (document.visibilityState === 'hidden') {
    if (bgmBus !== null) {
      const now = ctx.currentTime;
      rampParam(bgmBus.gain, BGM_STOPPED_GAIN, now, now + 0.25);
    }
    pauseScheduler();
    if (ctx.state === 'running') {
      try {
        const result: unknown = ctx.suspend?.();
        if (result instanceof Promise) result.catch(() => undefined);
      } catch {
        // ignore
      }
    }
    return;
  }
  if (settings.bgmEnabled && unlocked) {
    resumeCtx();
    startBgm(0.6);
  }
}

/* ------------------------------------------------------------------- tones */

interface ToneOpts {
  freq: number;
  /** End frequency for a pitch sweep; omit for a fixed pitch. */
  freqEnd?: number;
  type?: OscillatorType;
  /** Seconds after `ctx.currentTime` to start. */
  offset?: number;
  /** Total sounding length in seconds. */
  dur: number;
  /** Attack time in seconds; defaults to a short click-free fade-in. */
  attack?: number;
  peak: number;
  /** BGM voices route through the BGM filter instead of the SFX bus. */
  bgm?: boolean;
}

/**
 * One soft voice: oscillator → exponential envelope → destination filter.
 * The exponential attack/decay keeps every edge click-free.
 */
function tone(opts: ToneOpts): void {
  if (ctx === null) return;
  const dest = opts.bgm ? (bgmFilter ?? bgmBus) : (sfxFilter ?? sfxBus);
  if (dest === null) return;
  const startAt = ctx.currentTime + (opts.offset ?? 0);
  const dur = Math.max(opts.dur, 0.02);
  const attack = opts.attack ?? Math.min(0.012, dur * 0.25);

  const osc = ctx.createOscillator();
  osc.type = opts.type ?? 'sine';
  osc.frequency.setValueAtTime(opts.freq, startAt);
  if (opts.freqEnd !== undefined && opts.freqEnd > 0) {
    osc.frequency.exponentialRampToValueAtTime(opts.freqEnd, startAt + dur);
  }

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(Math.max(opts.peak, 0.0002), startAt + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + dur);

  osc.connect(gain);
  gain.connect(dest);
  osc.start(startAt);
  osc.stop(startAt + dur + 0.05);
}

/** Handcrafted feel: ±1.5 % pitch wobble on the most-tapped sounds. */
function jitter(): number {
  return 1 + (Math.random() - 0.5) * 0.03;
}

/* --------------------------------------------------------------------- SFX */

export function playSfx(name: SfxName): void {
  if (isParityMode()) return;
  if (!settings.sfxEnabled || settings.volume <= 0) return;
  if (ensureCtx() === null || ctx === null) return;
  if (ctx.state === 'suspended') resumeCtx();

  switch (name) {
    case 'tap': {
      const j = jitter();
      tone({ freq: 520 * j, freqEnd: 380 * j, type: 'sine', dur: 0.045, peak: 0.14 });
      tone({
        freq: 520 * j,
        freqEnd: 380 * j,
        type: 'triangle',
        dur: 0.045,
        peak: 0.06,
      });
      break;
    }
    case 'pop': {
      const j = jitter();
      tone({ freq: 280 * j, freqEnd: 640 * j, type: 'sine', dur: 0.065, peak: 0.16 });
      break;
    }
    case 'toggleOn':
      tone({ freq: 440, type: 'sine', dur: 0.035, peak: 0.14 });
      tone({ freq: 660, type: 'sine', offset: 0.035, dur: 0.055, peak: 0.14 });
      break;
    case 'toggleOff':
      tone({ freq: 520, type: 'sine', dur: 0.035, peak: 0.12 });
      tone({ freq: 360, type: 'sine', offset: 0.035, dur: 0.055, peak: 0.12 });
      break;
    case 'back':
      tone({ freq: 390, freqEnd: 250, type: 'sine', dur: 0.085, peak: 0.12 });
      break;
    case 'sheetOpen':
      tone({ freq: 310, freqEnd: 490, type: 'sine', dur: 0.13, peak: 0.1 });
      break;
    case 'diceTick': {
      const j = jitter();
      tone({
        freq: 680 * j,
        freqEnd: 540 * j,
        type: 'triangle',
        dur: 0.032,
        peak: 0.14,
      });
      break;
    }
    case 'swipeYes':
      tone({ freq: 523.25, type: 'sine', dur: 0.11, peak: 0.17 });
      tone({ freq: 659.25, type: 'sine', offset: 0.045, dur: 0.11, peak: 0.17 });
      tone({ freq: 783.99, type: 'sine', offset: 0.09, dur: 0.11, peak: 0.17 });
      break;
    case 'swipeNo':
      tone({ freq: 240, freqEnd: 155, type: 'triangle', dur: 0.08, peak: 0.13 });
      break;
    case 'stamp':
      tone({ freq: 120, freqEnd: 52, type: 'sine', dur: 0.095, peak: 0.25 });
      tone({ freq: 1318.5, type: 'sine', offset: 0.035, dur: 0.21, peak: 0.12 });
      break;
    case 'wave':
      tone({ freq: 659.25, type: 'sine', dur: 0.12, peak: 0.16 });
      tone({ freq: 1318.5, type: 'sine', dur: 0.12, peak: 0.06 });
      tone({ freq: 880, type: 'sine', offset: 0.095, dur: 0.18, peak: 0.16 });
      tone({ freq: 1760, type: 'sine', offset: 0.095, dur: 0.18, peak: 0.06 });
      break;
    case 'notify':
      tone({ freq: 783.99, type: 'sine', dur: 0.16, peak: 0.16 });
      tone({ freq: 587.33, type: 'sine', offset: 0.115, dur: 0.22, peak: 0.16 });
      break;
    case 'send':
      tone({ freq: 420, freqEnd: 740, type: 'sine', dur: 0.07, peak: 0.14 });
      break;
    case 'celebrate': {
      const notes: ReadonlyArray<readonly [number, number]> = [
        [523.25, 0],
        [659.25, 0.07],
        [783.99, 0.14],
        [987.77, 0.21],
        [1046.5, 0.28],
      ];
      for (const [freq, offset] of notes) {
        const last = offset === 0.28;
        tone({
          freq,
          type: 'sine',
          offset,
          dur: last ? 0.36 : 0.18,
          peak: 0.19,
        });
      }
      // Warm final chord under the top note: C5 + G5 (C6 is the melody note).
      tone({ freq: 523.25, type: 'sine', offset: 0.28, dur: 0.36, peak: 0.12 });
      tone({ freq: 783.99, type: 'sine', offset: 0.28, dur: 0.36, peak: 0.12 });
      break;
    }
    case 'error':
      tone({ freq: 220, type: 'triangle', dur: 0.055, peak: 0.13 });
      tone({ freq: 185, type: 'triangle', offset: 0.07, dur: 0.075, peak: 0.13 });
      break;
  }
}

/* --------------------------------------------------------------------- BGM */

function scheduleStep(step: number, when: number): void {
  if (ctx === null) return;
  const offset = Math.max(0, when - ctx.currentTime);
  const bar = Math.floor(step / STEPS_PER_BAR) % CHORDS.length;
  const inBar = step % STEPS_PER_BAR;
  const octave = darkTheme ? 0.5 : 1;

  if (inBar === 0) {
    for (const freq of CHORDS[bar]!) {
      tone({
        freq: freq * octave,
        type: 'sine',
        offset,
        attack: 0.35,
        dur: 0.35 + 2.8,
        peak: 0.07,
        bgm: true,
      });
    }
  }

  const loop = Math.floor(step / (STEPS_PER_BAR * CHORDS.length));
  const melodySteps = MELODY_STEPS[loop % MELODY_STEPS.length]!;
  if (melodySteps.includes(inBar)) {
    const idx = (((step * 7 + bar * 3 + loop * 5) % PENTATONIC.length) + PENTATONIC.length) % PENTATONIC.length;
    const freq = PENTATONIC[idx]! * octave;
    tone({ freq, type: 'triangle', offset, dur: 0.65, peak: 0.11, bgm: true });
    tone({ freq: freq * 2, type: 'sine', offset, dur: 0.65, peak: 0.04, bgm: true });
  }
}

function tick(): void {
  if (ctx === null) return;
  while (nextNoteTime < ctx.currentTime + LOOKAHEAD_SEC) {
    scheduleStep(currentStep, nextNoteTime);
    currentStep += 1;
    nextNoteTime += STEP_SEC;
  }
}

function startBgm(fadeSec: number): void {
  if (isParityMode()) return;
  if (ensureCtx() === null || ctx === null || bgmBus === null) return;
  if (schedulerId !== null) return;
  resumeCtx();
  const now = ctx.currentTime;
  rampParam(bgmBus.gain, BGM_GAIN, now, now + fadeSec);
  currentStep = 0;
  nextNoteTime = ctx.currentTime + 0.08;
  tick();
  schedulerId = setInterval(tick, SCHEDULER_MS);
}

function pauseScheduler(): void {
  if (schedulerId !== null) {
    clearInterval(schedulerId);
    schedulerId = null;
  }
}

function stopBgm(): void {
  pauseScheduler();
  if (ctx !== null && bgmBus !== null) {
    const now = ctx.currentTime;
    rampParam(bgmBus.gain, BGM_STOPPED_GAIN, now, now + 0.3);
  }
}

/* ------------------------------------------------------------- public API */

export function getAudioSettings(): AudioSettings {
  return settings;
}

export function subscribeAudioSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setSfxEnabled(enabled: boolean): void {
  if (settings.sfxEnabled === enabled) return;
  settings = { ...settings, sfxEnabled: enabled };
  storageSet(SFX_KEY, enabled ? '1' : '0');
  notify();
}

export function setBgmEnabled(enabled: boolean): void {
  if (settings.bgmEnabled !== enabled) {
    settings = { ...settings, bgmEnabled: enabled };
    storageSet(BGM_KEY, enabled ? '1' : '0');
    notify();
  }
  if (enabled) {
    if (unlocked && ctx !== null && isVisible()) startBgm(0.6);
  } else {
    stopBgm();
  }
}

export function setAudioVolume(volume: number): void {
  const next = clampVolume(volume);
  if (settings.volume === next) return;
  settings = { ...settings, volume: next };
  storageSet(VOLUME_KEY, String(next));
  if (ctx !== null && masterGain !== null) {
    const now = ctx.currentTime;
    rampParam(masterGain.gain, next, now, now + 0.05);
  }
  notify();
}

/** First-gesture unlock: build the graph, resume, and fade BGM in. */
export function unlockAudio(): void {
  if (isParityMode()) return;
  if (ensureCtx() === null || ctx === null) return;
  unlocked = true;
  if (ctx.state === 'suspended') resumeCtx();
  if (settings.bgmEnabled && isVisible()) startBgm(1.2);
}

export function setAudioDarkTheme(dark: boolean): void {
  darkTheme = dark;
  if (ctx === null || bgmFilter === null) return;
  const now = ctx.currentTime;
  rampParam(bgmFilter.frequency, dark ? BGM_FILTER_DARK : BGM_FILTER_LIGHT, now, now + 0.6);
}

export const setDarkTheme = setAudioDarkTheme;

/** Tear every node and timer down, then reload settings from storage. */
export function resetAudioForTests(): void {
  pauseScheduler();
  unbindVisibility();
  if (ctx !== null) {
    try {
      const result: unknown = ctx.close?.();
      if (result instanceof Promise) result.catch(() => undefined);
    } catch {
      // ignore
    }
  }
  ctx = null;
  masterGain = null;
  sfxBus = null;
  sfxFilter = null;
  bgmFilter = null;
  bgmBus = null;
  unlocked = false;
  darkTheme = false;
  currentStep = 0;
  nextNoteTime = 0;
  settings = loadSettings();
  notify();
}

export function disposeAudio(): void {
  resetAudioForTests();
}

