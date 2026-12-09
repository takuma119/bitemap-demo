import { DEV_SMS_MAX_RECORDS, type Clock } from '@bitemap/shared';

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
  private readonly nodeEnv: 'development' | 'test' | 'production';

  constructor(opts: {
    clock: Clock;
    log?: (line: string) => void;
    nodeEnv?: 'development' | 'test' | 'production';
  }) {
    this.clock = opts.clock;
    this.log = opts.log ?? (() => undefined);
    this.nodeEnv = opts.nodeEnv ?? 'development';
  }

  sendOtp(toE164: string, code: string): Promise<void> {
    this.sent.push({ to: toE164, code, at: this.clock.now() });
    if (this.sent.length > DEV_SMS_MAX_RECORDS) this.sent.shift();
    if (this.nodeEnv === 'production') {
      this.log(`[sms:dev] OTP sent to ${maskPhone(toE164)}`);
    } else {
      this.log(`[sms:dev] OTP for ${maskPhone(toE164)} is ${code}`);
    }
    return Promise.resolve();
  }

  lastCodeFor(toE164: string): string | null {
    for (let index = this.sent.length - 1; index >= 0; index -= 1) {
      const record = this.sent[index];
      if (record?.to === toE164) return record.code;
    }
    return null;
  }
}

/** `+886 9•• ••• 678`: enough to recognise the line, not the full number. */
function maskPhone(e164: string): string {
  const national = e164.startsWith('+886') ? e164.slice(4) : e164;
  if (/^9\d{8}$/.test(national)) {
    return `+886 ${national.slice(0, 1)}•• ••• ${national.slice(-3)}`;
  }
  return `${e164.slice(0, e164.length - 3)}•••`;
}
