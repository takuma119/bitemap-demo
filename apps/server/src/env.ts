import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().min(1).default('127.0.0.1'),
    PORT: z.coerce.number().int().min(1).max(65535).default(5181),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DEV_AUTH: z.enum(['0', '1']).default('0'),
    /** Optional override; defaults to true iff NODE_ENV is production. */
    COOKIE_SECURE: z.enum(['0', '1']).optional(),
    /** Built SPA directory; defaults to `apps/web/dist` when it exists. */
    WEB_DIST: z.string().min(1).optional(),
  })
  .transform((value) => ({
    NODE_ENV: value.NODE_ENV,
    HOST: value.HOST,
    PORT: value.PORT,
    LOG_LEVEL: value.LOG_LEVEL,
    DEV_AUTH: value.DEV_AUTH === '1',
    COOKIE_SECURE:
      value.COOKIE_SECURE === undefined
        ? value.NODE_ENV === 'production'
        : value.COOKIE_SECURE === '1',
    WEB_DIST: value.WEB_DIST,
  }));

export type Env = z.infer<typeof envSchema>;

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  return envSchema.parse(source);
}
