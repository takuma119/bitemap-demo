/**
 * Clock-offset samples for the synced roulette (WP4.4): every `meals.get` and
 * `meals.deck` response read by the deck screens records `sentAt`,
 * `receivedAt` and the server's `serverNow`. `estimateClockOffset` then picks
 * the lowest-round-trip sample, so the spin starts on the same instant on
 * every phone even when one request was slow.
 */
import { estimateClockOffset, type ClockSample } from '@bitemap/shared';

const MAX_SAMPLES = 8;

let samples: ClockSample[] = [];

/** Keeps one response sample (the newest `MAX_SAMPLES` only). */
export function recordClockSample(sample: ClockSample): void {
  samples.push(sample);
  if (samples.length > MAX_SAMPLES) samples = samples.slice(samples.length - MAX_SAMPLES);
}

/** Forgets every sample (tests and a fresh sign-in). */
export function clearClockSamples(): void {
  samples = [];
}

/** The samples seen so far, oldest first. */
export function clockSamples(): readonly ClockSample[] {
  return samples;
}

/** Server time minus local time; 0 before the first sample arrives. */
export function serverClockOffset(): number {
  return samples.length === 0 ? 0 : estimateClockOffset(samples);
}

/** The server's clock at a local instant (default: now). */
export function serverNow(localNow: number = Date.now()): number {
  return localNow + serverClockOffset();
}
