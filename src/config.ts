import { z } from 'zod';

const envSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    WEBHOOK_SECRET: z.string().min(16, 'WEBHOOK_SECRET must be at least 16 characters'),
    TENANT_API_KEYS: z.string().min(1),
    STORAGE: z.enum(['memory', 'postgres']).default('memory'),
    DATABASE_URL: z.string().optional(),
    EXTRACTOR: z.enum(['rules', 'anthropic']).default('rules'),
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_MODEL: z.string().optional(),
    TENANT_WEBHOOK_URLS: z.string().optional(),
    OUTBOUND_WEBHOOK_SECRET: z.string().optional(),
    WEB_DIST_DIR: z.string().default('web/dist'),
  })
  .superRefine((env, ctx) => {
    if (env.STORAGE === 'postgres' && !env.DATABASE_URL) {
      ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'Required when STORAGE=postgres' });
    }
    if (env.EXTRACTOR === 'anthropic' && (!env.ANTHROPIC_API_KEY || !env.ANTHROPIC_MODEL)) {
      ctx.addIssue({
        code: 'custom',
        path: ['ANTHROPIC_API_KEY'],
        message: 'ANTHROPIC_API_KEY and ANTHROPIC_MODEL are required when EXTRACTOR=anthropic',
      });
    }
    if (env.TENANT_WEBHOOK_URLS && (!env.OUTBOUND_WEBHOOK_SECRET || env.OUTBOUND_WEBHOOK_SECRET.length < 16)) {
      ctx.addIssue({
        code: 'custom',
        path: ['OUTBOUND_WEBHOOK_SECRET'],
        message: 'A secret of at least 16 characters is required when TENANT_WEBHOOK_URLS is set',
      });
    }
  });

export type Config = z.infer<typeof envSchema>;

/** Parses and validates environment variables once at startup, failing fast on bad config. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const details = result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${details}`);
  }
  return result.data;
}
