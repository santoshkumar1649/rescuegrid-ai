import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  GEMINI_API_KEY: z.string().trim().optional(),
  GOOGLE_ROUTES_API_KEY: z.string().trim().optional(),
  VITE_GOOGLE_MAPS_API_KEY: z.string().trim().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

function nonEmptyKey(value: string | undefined): string | undefined {
  if (!value || value.startsWith('your-')) return undefined;
  return value;
}

export const config = {
  nodeEnv: parsed.data.NODE_ENV,
  port: parsed.data.PORT,
  isProduction: parsed.data.NODE_ENV === 'production',
  geminiApiKey: nonEmptyKey(parsed.data.GEMINI_API_KEY),
  googleRoutesApiKey: nonEmptyKey(parsed.data.GOOGLE_ROUTES_API_KEY),
  mapsBrowserKeyConfigured: Boolean(nonEmptyKey(parsed.data.VITE_GOOGLE_MAPS_API_KEY)),
} as const;
