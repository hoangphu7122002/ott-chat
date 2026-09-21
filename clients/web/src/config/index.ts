import { readConfig } from './env';
import type { AppConfig } from './env';

export type { AppConfig } from './env';

let cached: AppConfig | undefined;

/** Reads `import.meta.env` once and caches the result — the values don't change at runtime. */
export function getConfig(): AppConfig {
  cached ??= readConfig(import.meta.env);
  return cached;
}
