import { describe, expect, it } from 'vitest';

import {
  ROULETTE_LANDING_INDEX,
  ROULETTE_STRIP_ITEMS,
  SPIN_DURATION_MS,
  SPIN_RESULT_DELAY_MS,
  SPIN_START_DELAY_MS,
} from '../constants';
import { mulberry32, type Rng } from '../ids';
import {
  estimateClockOffset,
  rouletteFrame,
  rouletteLandingX,
  roulettePointerIndex,
  rouletteStrip,
  spinTimeline,
  type ClockSample,
} from './roulette';

const DECIDED_AT = 1_800_000_123_456;
const START = DECIDED_AT + SPIN_START_DELAY_MS;
const END = START + SPIN_DURATION_MS;
const RESULT = END + SPIN_RESULT_DELAY_MS;

const WINDOW_WIDTHS = [343, 360, 390];

describe('rouletteStrip', () => {
  it('puts the winner at index 15 and cycles the tied set for every n and winner', () => {
    for (let n = 1; n <= 6; n += 1) {
      const tied = Array.from({ length: n }, (_, i) => `c${i}`);
      for (let winnerIndex = 0; winnerIndex < n; winnerIndex += 1) {
        const strip = rouletteStrip(tied, winnerIndex);
        expect(strip).toHaveLength(ROULETTE_STRIP_ITEMS);
        expect(strip[ROULETTE_LANDING_INDEX]).toBe(tied[winnerIndex]);

        // strip[i] = tied[(i + k) mod n] for one fixed k.
        const k = tied.indexOf(strip[0]!);
        expect(k).toBeGreaterThanOrEqual(0);
        for (let i = 0; i < ROULETTE_STRIP_ITEMS; i += 1) {
          expect(strip[i]).toBe(tied[(i + k) % n]);
        }
      }
    }
  });
});

describe('spinTimeline', () => {
  it('derives the three timings from the constants', () => {
    expect(spinTimeline(DECIDED_AT)).toEqual({
      spinStartAt: DECIDED_AT + SPIN_START_DELAY_MS,
      spinEndAt: DECIDED_AT + SPIN_START_DELAY_MS + SPIN_DURATION_MS,
      resultAt: DECIDED_AT + SPIN_START_DELAY_MS + SPIN_DURATION_MS + SPIN_RESULT_DELAY_MS,
    });
  });
});

describe('rouletteFrame', () => {
  it('switches phases exactly at the L7 boundaries', () => {
    const phaseAt = (now: number): string => rouletteFrame(now, DECIDED_AT, 360).phase;
    expect(phaseAt(START - 1)).toBe('countdown');
    expect(phaseAt(START)).toBe('spinning');
    expect(phaseAt(END - 1)).toBe('spinning');
    expect(phaseAt(END)).toBe('landed');
    expect(phaseAt(RESULT - 1)).toBe('landed');
    expect(phaseAt(RESULT)).toBe('result');
  });

  it('counts down 3, 2, 1 and clamps', () => {
    const countdownAt = (now: number): number => rouletteFrame(now, DECIDED_AT, 360).countdown;
    expect(countdownAt(DECIDED_AT - 5_000)).toBe(3);
    expect(countdownAt(DECIDED_AT)).toBe(3);
    expect(countdownAt(DECIDED_AT + 1_000)).toBe(2);
    expect(countdownAt(DECIDED_AT + 2_000)).toBe(1);
    expect(countdownAt(START - 1)).toBe(1);
    expect(countdownAt(START)).toBe(0);
    expect(countdownAt(RESULT)).toBe(0);
  });

  it('eases from 0 to the landing offset over the spin', () => {
    expect(rouletteFrame(START, DECIDED_AT, 360).progress).toBe(0);
    expect(rouletteFrame(START + SPIN_DURATION_MS / 2, DECIDED_AT, 360).progress).toBeCloseTo(
      0.5,
      12,
    );
    expect(rouletteFrame(END, DECIDED_AT, 360).progress).toBe(1);
    expect(rouletteFrame(RESULT, DECIDED_AT, 360).progress).toBe(1);

    for (const win of WINDOW_WIDTHS) {
      const landing = rouletteLandingX(win);
      expect(rouletteFrame(START, DECIDED_AT, win).translateX).toBeCloseTo(0, 12);
      expect(rouletteFrame(END, DECIDED_AT, win).translateX).toBeCloseTo(landing, 9);
      expect(roulettePointerIndex(rouletteLandingX(win), win)).toBe(ROULETTE_LANDING_INDEX);

      // A client opening after the spin is already on the result phase.
      const late = rouletteFrame(DECIDED_AT + 60_000, DECIDED_AT, win);
      expect(late.phase).toBe('result');
      expect(late.translateX).toBeCloseTo(landing, 9);
    }
  });

  it('never moves the strip backwards during the spin', () => {
    for (const win of WINDOW_WIDTHS) {
      let previous = Infinity;
      for (let now = START; now <= END; now += 16) {
        const { translateX } = rouletteFrame(now, DECIDED_AT, win);
        expect(translateX).toBeLessThanOrEqual(previous + 1e-9);
        previous = translateX;
      }
    }
  });
});

describe('clock skew', () => {
  function samplesFor(rng: Rng, skew: number): ClockSample[] {
    const samples: ClockSample[] = [];
    for (let i = 0; i < 5; i += 1) {
      const outbound = 20 + rng() * 100;
      const inbound = 20 + rng() * 100;
      const sentAt = 1_000 + i * 500;
      // local = server + skew, so the server sees `sentAt - skew`.
      samples.push({
        sentAt,
        receivedAt: sentAt + outbound + inbound,
        serverNow: sentAt - skew + outbound,
      });
    }
    return samples;
  }

  /**
   * Steps a client's local clock in 16 ms frames and returns the estimated
   * server time and strip winner of the first `result` frame.
   */
  function firstResultFrame(
    offset: number,
    windowWidth: number,
    strip: readonly string[],
  ): { end: number; winner: string } {
    for (let local = 0; local <= 30_000; local += 16) {
      const serverNow = local + offset;
      const frame = rouletteFrame(serverNow, 0, windowWidth);
      if (frame.phase === 'result') {
        const index = roulettePointerIndex(frame.translateX, windowWidth);
        return { end: serverNow, winner: strip[index]! };
      }
    }
    throw new Error('client never reached the result phase');
  }

  it('lets two clients 400 ms apart agree on the winner and finish within the skew', () => {
    const tied = ['a', 'b', 'c', 'd', 'e', 'f'];
    for (let seed = 0; seed < 200; seed += 1) {
      const rng = mulberry32(0x51ab_3f07 + seed * 7_919);
      const windowWidth = WINDOW_WIDTHS[seed % WINDOW_WIDTHS.length]!;
      const winnerIndex = seed % tied.length;
      const strip = rouletteStrip(tied, winnerIndex);

      const offsetA = estimateClockOffset(samplesFor(rng, 0));
      const offsetB = estimateClockOffset(samplesFor(rng, 400));
      const a = firstResultFrame(offsetA, windowWidth, strip);
      const b = firstResultFrame(offsetB, windowWidth, strip);

      expect(a.winner).toBe(tied[winnerIndex]);
      expect(b.winner).toBe(tied[winnerIndex]);
      expect(Math.abs(a.end - b.end)).toBeLessThanOrEqual(400);
    }
  });

  it('throws when there are no samples', () => {
    expect(() => estimateClockOffset([])).toThrow();
  });
});
