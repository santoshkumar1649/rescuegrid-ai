import 'dotenv/config';
import { z } from 'zod';

export const environmentSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  GEMINI_API_KEY: z.string().trim().optional(),
  GOOGLE_ROUTES_API_KEY: z.string().trim().optional(),
  VITE_GOOGLE_MAPS_API_KEY: z.string().trim().optional(),
  OPERATOR_PASSWORD: z.string().trim().optional(),
}).superRefine((env, context) => {
  if (env.OPERATOR_PASSWORD && env.OPERATOR_PASSWORD.length > 256) {
    context.addIssue({
      code: 'custom',
      path: ['OPERATOR_PASSWORD'],
      message: 'OPERATOR_PASSWORD cannot exceed 256 characters.',
    });
  }
  if (
    env.NODE_ENV === 'production' &&
    (!env.OPERATOR_PASSWORD ||
      env.OPERATOR_PASSWORD.length < 16 ||
      env.OPERATOR_PASSWORD.startsWith('your-'))
  ) {
    context.addIssue({
      code: 'custom',
      path: ['OPERATOR_PASSWORD'],
      message:
        'OPERATOR_PASSWORD is required in production and must be a non-placeholder value of at least 16 characters.',
    });
  }
});

const parsed = environmentSchema.safeParse(process.env);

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
  operatorPassword: nonEmptyKey(parsed.data.OPERATOR_PASSWORD),
} as const;
