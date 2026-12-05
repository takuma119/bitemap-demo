import type { Clock } from '@bitemap/shared';

/** The SMS provider behind auth (`architecture.md` §5). */
export interface SmsAdapter {
  readonly name: string;
  sendOtp(toE164: string, code: string): Promise<void>;
}

/** One recorded dev send. */
export interface DevSmsRecord {
  to: string;
  code: string;
  at: number;
}

/**
 * D4 dev adapter: records every send and logs one line with the code (phone
 * masked). Never used in production.
 */
export class DevSmsAdapter implements SmsAdapter {
  readonly name = 'dev' as const;
  readonly sent: DevSmsRecord[] = [];
  private readonly clock: Clock;
  private readonly log: (line: string) => void;

  constructor(opts: { clock: Clock; log?: (line: string) => void }) {
    this.clock = opts.clock;
    this.log = opts.log ?? (() => undefined);
  }

  sendOtp(toE164: string, code: string): Promise<void> {
    void toE164;
    void code;
    void this.clock;
    void this.log;
    throw new Error('not implemented');
  }

  lastCodeFor(toE164: string): string | null {
    void toE164;
    throw new Error('not implemented');
  }
}
