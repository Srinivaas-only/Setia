import { z } from 'zod';

/**
 * Environment variable validation (TECH_SPEC §11.8).
 * Server vars are validated lazily via serverEnv() so importing this module
 * client-side with only public vars present does not throw. `publicEnv` is
 * safe to import anywhere.
 *
 * Money rule reminder: this file never handles money. Percentages are bps.
 */

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.string().url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  NEXT_PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),
});

export type PublicEnv = z.infer<typeof publicEnvSchema>;

export function publicEnv(): PublicEnv {
  return publicEnvSchema.parse({
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL ?? 'http://localhost:54321',
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? 'sb_publishable_placeholder',
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000',
  });
}

const serverEnvSchema = z.object({
  // Supabase
  NEXT_PUBLIC_SUPABASE_URL: z.string().url().default('http://localhost:54321'),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(1).default('sb_publishable_placeholder'),
  SUPABASE_SECRET_KEY: z.string().min(1).default('sb_secret_placeholder'),

  // App
  NEXT_PUBLIC_APP_URL: z.string().url().default('http://localhost:3000'),

  // AI providers
  AI_PROVIDER: z.enum(['ilmu', 'openai_compat', 'mock']).default('ilmu'),
  ASR_PROVIDER: z.enum(['ilmu', 'openai_compat', 'mock']).default('ilmu'),
  ILMU_BASE_URL: z.string().url().default('https://api.ilmu.ai/v1'),
  ILMU_API_KEY: z.string().default(''),
  ILMU_LLM_MODEL: z.string().default('ilmu-mini-v3.3'),
  ILMU_ASR_MODEL: z.string().default('ilmu-asr-v4.2'),
  ILMU_VISION_MODEL: z.string().default('ilmu-vision-v1.3'),

  // Fallback provider (optional)
  FALLBACK_BASE_URL: z.string().url().optional(),
  FALLBACK_API_KEY: z.string().optional(),
  FALLBACK_LLM_MODEL: z.string().optional(),
  FALLBACK_ASR_MODEL: z.string().optional(),
  FALLBACK_VISION_MODEL: z.string().optional(),

  // Telegram
  TELEGRAM_BOT_TOKEN: z.string().default(''),
  TELEGRAM_WEBHOOK_SECRET: z.string().default(''),
  TELEGRAM_BOT_USERNAME: z.string().default(''),

  // Secrets
  CRON_SECRET: z.string().default('dev-cron-secret'),
  SANDBOX_SECRET: z.string().default('dev-sandbox-secret'),
  IP_HASH_SALT: z.string().default('dev-ip-hash-salt'),

  // Sandbox limits
  SANDBOX_HOURLY_LIMIT: z.coerce.number().int().positive().default(5),
  SANDBOX_DAILY_LIMIT: z.coerce.number().int().positive().default(20),
  SANDBOX_GLOBAL_DAILY_CAP: z.coerce.number().int().positive().default(500),
  SANDBOX_GLOBAL_PER_MIN: z.coerce.number().int().positive().default(15),

  // Workspace ids
  DEMO_AV_WORKSPACE_ID: z.string().uuid().optional(),
  DEMO_DAPUR_WORKSPACE_ID: z.string().uuid().optional(),
  BUKTI_WORKSPACE_ID: z.string().uuid().optional(),

  // Logging
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedServerEnv: ServerEnv | null = null;

/**
 * Server-side env access. Throws if imported in a browser bundle.
 * Defaults are dev placeholders so the app boots locally without keys;
 * production must set real values (Vercel env vars, per B04).
 */
export function serverEnv(): ServerEnv {
  if (typeof window !== 'undefined') {
    throw new Error('serverEnv() must never be imported client-side (TECH §11.1)');
  }
  if (!cachedServerEnv) {
    // empty strings mean "not set"; a genuinely bad value must fail loudly,
    // never silently replace every setting with placeholders
    const set = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== ''));
    cachedServerEnv = serverEnvSchema.parse(set);
  }
  return cachedServerEnv;
}

/** For tests: reset the cached env. */
export function resetEnvCache(): void {
  cachedServerEnv = null;
}
