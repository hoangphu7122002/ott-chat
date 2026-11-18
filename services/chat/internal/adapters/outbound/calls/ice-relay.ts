import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import type { IceRelayCredentials, IceRelayProvider } from '@chat/application/ports.js';

/**
 * TURN for 1-1 calls (FR-14.3, D-153) behind `IceRelayProvider`. Three
 * adapters, chosen by environment, and the choice is the whole of the
 * configuration — nothing here creates an account or holds a secret of its own:
 *
 * | environment | adapter |
 * |---|---|
 * | `CALL_CF_TURN_KEY_ID` + `CALL_CF_TURN_API_TOKEN` | Cloudflare Realtime TURN: a credential minted per request, valid `CALL_TURN_TTL_SEC` (default 1 h) |
 * | `CALL_TURN_URLS` + `CALL_TURN_USERNAME` + `CALL_TURN_CREDENTIAL` | a TURN server you run (coturn): the static pair, as configured |
 * | neither | no relay: STUN only (`createNoRelay`) |
 *
 * The static pair is not short-lived — that is coturn's `lt-cred-mech` account,
 * and rotating it is an SSM write. Prefer Cloudflare where an account exists.
 */

const DEFAULT_TTL_SEC = 3600;
const CLOUDFLARE_TURN_API = 'https://rtc.live.cloudflare.com/v1/turn/keys';

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export const createNoRelay = (): IceRelayProvider => ({ mint: () => Promise.resolve(ok(null)) });

export const createStaticRelay = (config: {
  readonly urls: readonly string[];
  readonly username: string;
  readonly credential: string;
  readonly ttlSec?: number;
}): IceRelayProvider => ({
  mint: () =>
    Promise.resolve(
      ok({
        servers: [{ urls: config.urls, username: config.username, credential: config.credential }],
        ttlSec: config.ttlSec ?? DEFAULT_TTL_SEC,
      }),
    ),
});

export const createCloudflareRelay = (
  config: { readonly keyId: string; readonly apiToken: string; readonly ttlSec?: number },
  fetchImpl: FetchLike = fetch,
): IceRelayProvider => ({
  async mint(): Promise<Result<IceRelayCredentials | null, AppError>> {
    const ttlSec = config.ttlSec ?? DEFAULT_TTL_SEC;
    try {
      const response = await fetchImpl(
        `${CLOUDFLARE_TURN_API}/${encodeURIComponent(config.keyId)}/credentials/generate`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.apiToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ttl: ttlSec }),
          signal: AbortSignal.timeout(3000),
        },
      );
      // Never log the response body or the token: both can carry a credential.
      if (!response.ok) {
        return err(appError(ErrorCode.Internal, `turn mint failed with status ${response.status}`));
      }
      const servers = parseCloudflareServers(await response.json());
      return servers === null
        ? err(appError(ErrorCode.Internal, 'turn mint answered an unexpected shape'))
        : ok({ servers, ttlSec });
    } catch (cause) {
      return err(
        appError(ErrorCode.Internal, `turn mint failed: ${cause instanceof Error ? cause.name : 'unknown'}`),
      );
    }
  },
});

/** `{ iceServers: {urls, username, credential} }` (one object) or `{ iceServers: [...] }`; STUN-only entries are dropped (STUN is ours). */
export const parseCloudflareServers = (body: unknown): IceRelayCredentials['servers'] | null => {
  if (typeof body !== 'object' || body === null) return null;
  const raw = (body as { iceServers?: unknown }).iceServers;
  const list: unknown[] = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw];
  const servers: { urls: string[]; username?: string; credential?: string }[] = [];
  for (const item of list) {
    if (typeof item !== 'object' || item === null) return null;
    const { urls, username, credential } = item as Record<string, unknown>;
    const urlList: unknown[] | null = typeof urls === 'string' ? [urls] : Array.isArray(urls) ? urls : null;
    if (urlList === null || !urlList.every((u): u is string => typeof u === 'string')) return null;
    const relays = urlList.filter((u: string) => /^turns?:/i.test(u));
    if (relays.length === 0) continue;
    if (typeof username !== 'string' || typeof credential !== 'string') return null;
    servers.push({ urls: relays, username, credential });
  }
  return servers.length === 0 ? null : servers;
};

/** Picks the adapter the environment asks for. Pure apart from reading `env`; `fetchImpl` is for tests. */
export const createIceRelayFromEnv = (
  env: Readonly<Record<string, string | undefined>>,
  fetchImpl?: FetchLike,
): IceRelayProvider => {
  const ttlRaw = Number(env['CALL_TURN_TTL_SEC']);
  const ttl = Number.isFinite(ttlRaw) && ttlRaw >= 60 ? { ttlSec: Math.floor(ttlRaw) } : {};

  const keyId = env['CALL_CF_TURN_KEY_ID'];
  const apiToken = env['CALL_CF_TURN_API_TOKEN'];
  if (keyId !== undefined && keyId !== '' && apiToken !== undefined && apiToken !== '') {
    return createCloudflareRelay({ keyId, apiToken, ...ttl }, fetchImpl);
  }

  const urls = (env['CALL_TURN_URLS'] ?? '')
    .split(',')
    .map((u) => u.trim())
    .filter((u) => u !== '');
  const username = env['CALL_TURN_USERNAME'];
  const credential = env['CALL_TURN_CREDENTIAL'];
  if (
    urls.length > 0 &&
    username !== undefined &&
    username !== '' &&
    credential !== undefined &&
    credential !== ''
  ) {
    return createStaticRelay({ urls, username, credential, ...ttl });
  }

  return createNoRelay();
};
