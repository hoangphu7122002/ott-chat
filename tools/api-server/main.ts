import { identityApp } from '@identity/adapters/inbound/http/routes.js';
import { createIdentityDeps } from '@identity/entrypoints/http/deps.js';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';
import { createChatDeps } from '@chat/entrypoints/http/deps.js';
import { analyticsApp } from '@analytics/adapters/inbound/http/routes.js';
import { createAnalyticsDeps } from '@analytics/entrypoints/http/deps.js';
import { openDatabase } from '@ott/platform/postgres';
import { createApiServer, serviceMount } from './server.js';

/**
 * The HTTP services as one long-lived process (Stage 6, D-164): identity, chat and
 * analytics behind one port, for ECS Fargate. It is `tools/dev-server`'s mount list
 * without the dev-only parts (LocalStack fallbacks, the in-process outbox relay, the
 * dev socket); the wiring of each service is the same `createXDeps` its Lambda uses.
 *
 * Each service keeps its own database (D-129): `IDENTITY_DATABASE_URL` (falls back to
 * `DATABASE_URL`), `CHAT_DATABASE_URL`, `ANALYTICS_DATABASE_URL`. The ai service is
 * not mounted: its routes stay on its Lambda.
 *
 * Pools are SMALL and short-lived on purpose. A Neon free project suspends its compute
 * after five idle minutes, and a connection held open keeps it awake and spends the
 * 100 CU-hours a month. `API_DB_POOL_MAX` (default 3) caps each pool, and an idle
 * connection closes after `DB_IDLE_TIMEOUT_SEC` (platform default 15, never above 30 here).
 */

const MAX_IDLE_TIMEOUT_SEC = 30;
const DEFAULT_POOL_MAX = 3;
const SHUTDOWN_DEADLINE_MS = 25_000;

function required(name: string, ...fallbacks: readonly string[]): string {
  for (const key of [name, ...fallbacks]) {
    const value = process.env[key];
    if (value !== undefined && value.length > 0) return value;
  }
  throw new Error(`${name} is required`);
}

function poolMax(): number {
  const n = Number(process.env['API_DB_POOL_MAX'] ?? DEFAULT_POOL_MAX);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_POOL_MAX;
}

/** A long idle timeout is the one setting that can keep Neon awake; refuse it rather than trust it. */
function clampIdleTimeout(): void {
  const raw = Number(process.env['DB_IDLE_TIMEOUT_SEC']);
  if (Number.isFinite(raw) && raw > MAX_IDLE_TIMEOUT_SEC) {
    console.warn(
      `[api-server] DB_IDLE_TIMEOUT_SEC=${raw} would keep Neon awake; using ${MAX_IDLE_TIMEOUT_SEC}.`,
    );
    process.env['DB_IDLE_TIMEOUT_SEC'] = String(MAX_IDLE_TIMEOUT_SEC);
  }
}

/**
 * Identity and chat each wake their own outbox relay, and both read the same variable name
 * (`OUTBOX_RELAY_FUNCTION_NAME`) in their Lambdas. One container has one environment, so the
 * task carries `IDENTITY_OUTBOX_RELAY_FUNCTION_NAME` and `CHAT_OUTBOX_RELAY_FUNCTION_NAME`
 * and each service is handed its own copy of the environment.
 */
function serviceEnv(prefix: string): Record<string, string | undefined> {
  return { ...process.env, OUTBOX_RELAY_FUNCTION_NAME: process.env[`${prefix}_OUTBOX_RELAY_FUNCTION_NAME`] };
}

const onUnexpected = (cause: unknown): void => {
  console.error('[api-server] unhandled error', cause);
};

/**
 * Lambda carries the CloudFront signing key as base64 in an environment variable
 * (`MEDIA_CF_PRIVATE_KEY_B64`, for the newline reason in chat's `deps.ts`). ECS injects an
 * SSM parameter as-is, and the stored key is the raw PEM, so the container accepts that form
 * and does the encoding the Lambda's Terraform does with `base64encode`.
 */
function adaptMediaKey(): void {
  const raw = process.env['MEDIA_CF_PRIVATE_KEY'];
  if (raw !== undefined && raw.length > 0 && process.env['MEDIA_CF_PRIVATE_KEY_B64'] === undefined) {
    process.env['MEDIA_CF_PRIVATE_KEY_B64'] = Buffer.from(raw, 'utf8').toString('base64');
  }
}

async function main(): Promise<void> {
  clampIdleTimeout();
  adaptMediaKey();
  const port = Number(process.env['PORT'] ?? 8080);
  const max = poolMax();

  const identity = openDatabase(required('IDENTITY_DATABASE_URL', 'DATABASE_URL'), { max });
  const chat = openDatabase(required('CHAT_DATABASE_URL'), { max });
  const analytics = openDatabase(required('ANALYTICS_DATABASE_URL'), { max });

  const { server, drain } = createApiServer({
    mounts: [
      serviceMount(identityApp, createIdentityDeps(identity.db, serviceEnv('IDENTITY')), onUnexpected),
      serviceMount(chatApp, createChatDeps(chat.db, serviceEnv('CHAT')), onUnexpected),
      serviceMount(analyticsApp, createAnalyticsDeps(analytics.db), onUnexpected),
    ],
    onUnexpected,
  });

  server.listen(port, () => {
    console.warn(`[api-server] listening on :${port}, pool max ${max} per service`);
  });

  let stopping = false;
  const stop = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    console.warn(`[api-server] ${signal}: draining`);
    // ECS sends SIGKILL after `stopTimeout` (30 s); leave it nothing to do.
    setTimeout(() => process.exit(1), SHUTDOWN_DEADLINE_MS).unref();
    void drain()
      .then(() =>
        Promise.all([
          identity.sql.end({ timeout: 5 }),
          chat.sql.end({ timeout: 5 }),
          analytics.sql.end({ timeout: 5 }),
        ]),
      )
      .then(() => process.exit(0))
      .catch((cause: unknown) => {
        console.error('[api-server] shutdown failed', cause);
        process.exit(1);
      });
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('unhandledRejection', onUnexpected);
}

main().catch((cause: unknown) => {
  console.error('[api-server] failed to start', cause);
  process.exitCode = 1;
});
