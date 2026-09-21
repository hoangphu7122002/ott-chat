import { z } from 'zod';

/**
 * Environment variables, validated once here at module load. Reading an absent or
 * malformed variable must fail at container start, not on the first request
 * (AGENTS.md — logging, config, JWT ticket).
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  SUPABASE_URL: z.string().min(1, 'SUPABASE_URL is required'),
  SUPABASE_JWT_ISSUER: z.string().min(1, 'SUPABASE_JWT_ISSUER is required'),
  SUPABASE_JWT_SECRET: z.string().min(1, 'SUPABASE_JWT_SECRET is required'),
  AWS_REGION: z.string().min(1, 'AWS_REGION is required'),
  LOG_LEVEL: z.string().min(1).default('info'),
});

export type Config = Readonly<z.infer<typeof schema>>;

function loadConfig(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((issue) => issue.path.join('.')).join(', ');
    throw new Error(`Invalid environment configuration — missing or malformed: ${missing}`);
  }
  return Object.freeze(parsed.data);
}

export const config: Config = loadConfig();
