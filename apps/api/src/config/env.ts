import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().positive().default(3000),
    DATABASE_URL: z.string().url(),
    /** HS256 signing key: at least 32 bytes. */
    JWT_ACCESS_SECRET: z
      .string()
      .refine(
        (v) => Buffer.byteLength(v, 'utf8') >= 32,
        'must be at least 32 bytes',
      ),
    ACCESS_TOKEN_TTL: z.string().default('15m'),
    REFRESH_TOKEN_TTL: z.string().default('30d'),
    REFRESH_TOKEN_ABSOLUTE_TTL: z.string().default('90d'),
    /**
     * Express `trust proxy` (app.setup.ts). Unset = none. Behind a reverse proxy on the same host use
     * `loopback`; or a hop count / comma-separated CIDRs. `true` is refused: it would let any client
     * choose its own IP (and rate-limit bucket) with X-Forwarded-For.
     */
    TRUST_PROXY: z
      .string()
      .trim()
      .refine((v) => v !== 'true', 'must name the proxy, not "true"')
      .optional(),
    /**
     * Browser origins allowed to call the API with credentials (the owner web app), comma-separated,
     * e.g. "https://app.example.pk,http://localhost:5173". Empty: no browser origin is allowed.
     */
    WEB_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      )
      .pipe(
        z.array(
          z
            .string()
            .regex(
              /^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i,
              'each origin must look like https://host[:port], no path and no wildcard',
            ),
        ),
      ),
  })
  .refine(
    (env) =>
      env.NODE_ENV !== 'production' ||
      !env.JWT_ACCESS_SECRET.startsWith('replace-me'),
    {
      path: ['JWT_ACCESS_SECRET'],
      message: 'is still the .env.example placeholder',
    },
  );

export type Env = z.infer<typeof envSchema>;

/** Used by ConfigModule: fails startup with a readable message when configuration is wrong. */
export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}
