import { type AppError, type RateLimiter, type Result, ok } from '@ott/kernel';
import type { IceServersDto } from '@chat/contract/api/call.js';
import { DEFAULT_STUN_URLS } from '@chat/domain/call.js';
import { ChatRate, takeRate } from './rate-rules.js';
import type { IceRelayProvider } from './ports.js';

/**
 * FR-14.3, D-153 — the ICE servers one call should use: public STUN always, and a
 * TURN relay with **short-lived credentials** when this environment has one.
 *
 * STUN is a constant, not configuration: it needs no account and no secret. TURN
 * is the only part that costs anything (Cloudflare's free tier is shared and
 * metered), so it is minted **per request** — never baked into the page, where a
 * leaked credential would relay anyone's traffic on the project's bill — and the
 * request is rate-limited per user (D-148, `chat.callIceServers`).
 *
 * A relay that cannot be minted degrades to STUN-only: the call still connects
 * for the large majority of pairs, and "cannot call" is a worse failure than
 * "cannot call from behind a strict NAT". The failure is **not silent**: it is passed to
 * `warn` (the handler wires `console.warn`), so a wrong token or a vendor outage shows up in
 * the logs rather than as an unexplained 15 % of calls that never connect. The message is
 * the adapter's already-scrubbed `AppError.message` — a status or an error name, never the
 * response body or the token.
 */
export const getIceServers = async (
  ports: {
    readonly relay?: IceRelayProvider | undefined;
    readonly limiter?: RateLimiter | undefined;
    /** Where a failed mint is reported. Optional: unit tests of other rules need not supply one. */
    readonly warn?: ((message: string) => void) | undefined;
  },
  input: { readonly userId: string },
): Promise<Result<IceServersDto, AppError>> => {
  const limited = await takeRate(ports.limiter, ChatRate.callIceServers, input.userId);
  if (!limited.ok) return limited;

  const stun = { urls: DEFAULT_STUN_URLS };
  const minted = ports.relay === undefined ? ok(null) : await ports.relay.mint(input.userId);
  if (!minted.ok)
    ports.warn?.(`calls: TURN credential not minted, answering STUN only (${minted.error.message})`);
  if (!minted.ok || minted.value === null) return ok({ iceServers: [stun], ttlSec: 0 });

  return ok({ iceServers: [stun, ...minted.value.servers], ttlSec: minted.value.ttlSec });
};
