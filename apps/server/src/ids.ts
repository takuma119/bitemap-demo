import { createIdFactory, type Clock, type IdFactory } from '@bitemap/shared';
import { randomInt } from 'node:crypto';

/** Uniform number in `[0, 1)` from the OS CSPRNG. */
const cryptoRng = (): number => randomInt(0, 0x1_0000_0000) / 0x1_0000_0000;

/** Runtime UUIDv7 source stamped with `clock`; one factory per owner. */
export function createRuntimeIds(clock: Clock): IdFactory {
  return createIdFactory(clock, cryptoRng);
}
