import { GetParameterCommand, type SSMClient } from '@aws-sdk/client-ssm';

/**
 * Reads one SSM parameter (decrypted) by name, and remembers the answer.
 * No business meaning — which parameter, and what to do when it cannot be read,
 * is the caller's rule. Rejects with an `Error` whose message is the parameter
 * *name* and the failure's class, never a value: a caller may log it.
 */
export type ParameterReader = (name: string) => Promise<string>;

export interface ParameterReaderOptions {
  /** How long a value is trusted. Default 5 minutes: a rotated secret reaches a warm container within that. */
  readonly ttlMs?: number;
  /** Injected for tests. */
  readonly now?: () => number;
}

const DEFAULT_TTL_MS = 5 * 60_000;

/**
 * A successful read is cached for `ttlMs`, so a request path that needs a secret
 * costs one SSM call per container per TTL, not one per request. Concurrent
 * readers of one name share one call. A failure is never cached: the next
 * caller tries again, and a parameter written after a cold start is found.
 *
 * Takes the client as an argument (rule 8: built once at module top level).
 */
export const createParameterReader = (
  client: Pick<SSMClient, 'send'>,
  options: ParameterReaderOptions = {},
): ParameterReader => {
  const ttlMs = options.ttlMs ?? DEFAULT_TTL_MS;
  const now = options.now ?? Date.now;
  const cache = new Map<string, { readonly value: string; readonly expiresAt: number }>();
  const inflight = new Map<string, Promise<string>>();

  const fetchOne = async (name: string): Promise<string> => {
    try {
      const response = await client.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
      const value = response.Parameter?.Value;
      if (value === undefined || value === '') throw new Error('empty');
      cache.set(name, { value, expiresAt: now() + ttlMs });
      return value;
    } catch (cause) {
      throw new Error(`ssm parameter ${name} unreadable: ${cause instanceof Error ? cause.name : 'unknown'}`);
    }
  };

  return (name) => {
    const hit = cache.get(name);
    if (hit !== undefined && hit.expiresAt > now()) return Promise.resolve(hit.value);
    const pending = inflight.get(name);
    if (pending !== undefined) return pending;
    const started = fetchOne(name).finally(() => inflight.delete(name));
    inflight.set(name, started);
    return started;
  };
};
