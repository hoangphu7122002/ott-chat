import { ok, type AppError, type Result } from '@ott/kernel';
import { isIpLiteral, isPublicAddress } from '@chat/domain/ip-address.js';
import { parseLinkTarget, type LinkTarget } from '@chat/domain/link-preview.js';
import type { FetchedPage, LinkPageFetcher } from '@chat/application/ports.js';

/**
 * The SSRF-safe page fetcher (FR-5.16, D-178). Everything that decides *whether*
 * a request may be made lives here; the bytes themselves move in `Transport`
 * (`node-transport.ts`), so each rule below is unit-tested with a fake resolver
 * and a fake transport, never a network.
 *
 * ```
 * for each hop (the URL, then each redirect target — at most MAX_REDIRECTS):
 *   1. parseLinkTarget            http(s) only, no credentials, port 80/443
 *   2. resolve the name (once)    every A/AAAA record
 *   3. EVERY address public?      one private record refuses the hop — an attacker
 *                                 who controls DNS can publish a mix
 *   4. connect to THAT address    the transport is handed the validated IP and must
 *                                 not resolve again, so an answer that changes
 *                                 between check and connect (DNS rebinding) is moot
 *   5. 3xx → Location, re-validated from step 1; anything else → read, capped
 * ```
 *
 * **Every failure is `ok(null)`**, not an error: blocked, unresolvable, refused,
 * slow, huge, not HTML. The caller then cannot be used as an oracle to map what
 * the function's network can reach (`contract/api/link-preview.ts`).
 */

export const MAX_REDIRECTS = 3;
export const MAX_BODY_BYTES = 512 * 1024;
export const FETCH_TIMEOUT_MS = 3000;

export interface PinnedRequest {
  readonly target: LinkTarget;
  /** The address to connect to. The transport must connect here and nowhere else. */
  readonly address: string;
  readonly signal: AbortSignal;
  readonly maxBodyBytes: number;
}

/** What came back from one hop. The transport reads a body only for a page it should read. */
export type TransportResponse =
  | { readonly kind: 'redirect'; readonly status: number; readonly location: string | null }
  | { readonly kind: 'page'; readonly status: number; readonly contentType: string; readonly html: string }
  | { readonly kind: 'refused' };

export interface Transport {
  /** Throws or rejects on any network failure; the fetcher turns that into "no preview". */
  request(request: PinnedRequest): Promise<TransportResponse>;
}

export interface SafeFetcherDeps {
  /** Every address a name resolves to (A and AAAA). Called once per hop. */
  readonly resolve: (hostname: string) => Promise<readonly string[]>;
  readonly transport: Transport;
  readonly timeoutMs?: number;
}

const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\s*(;|$)/i;

/** IPv4 first: Lambda has no IPv6 route out, and an IPv6-only name is then simply unreachable. */
const byFamily = (a: string, b: string): number => Number(a.includes(':')) - Number(b.includes(':'));

export const createSafeFetcher = (deps: SafeFetcherDeps): LinkPageFetcher => ({
  async fetchHtml(url: string): Promise<Result<FetchedPage | null, AppError>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? FETCH_TIMEOUT_MS);
    try {
      let current = url;
      for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
        const target = parseLinkTarget(current);
        if (!target.ok) return ok(null);

        const address = await pickAddress(deps, target.value);
        if (address === null) return ok(null);

        const response = await deps.transport.request({
          target: target.value,
          address,
          signal: controller.signal,
          maxBodyBytes: MAX_BODY_BYTES,
        });

        if (response.kind === 'refused') return ok(null);
        if (response.kind === 'redirect') {
          if (response.location === null || response.location === '') return ok(null);
          // Relative `Location`s resolve against the hop that returned them, then go round again.
          try {
            current = new URL(response.location, target.value.href).href;
          } catch {
            return ok(null);
          }
          continue;
        }
        if (response.status < 200 || response.status >= 300) return ok(null);
        if (!HTML_TYPE.test(response.contentType)) return ok(null);
        return ok({ html: response.html, finalUrl: target.value.href });
      }
      return ok(null); // more than MAX_REDIRECTS hops
    } catch {
      return ok(null);
    } finally {
      clearTimeout(timer);
    }
  },
});

/**
 * The one address to connect to, or `null` when the hop is refused. A literal IP
 * is judged as it is; a name is resolved and **every** record must be public.
 */
const pickAddress = async (deps: SafeFetcherDeps, target: LinkTarget): Promise<string | null> => {
  if (isIpLiteral(target.hostname)) {
    const literal = target.hostname.startsWith('[') ? target.hostname.slice(1, -1) : target.hostname;
    return isPublicAddress(literal) ? literal : null;
  }
  let addresses: readonly string[];
  try {
    addresses = await deps.resolve(target.hostname);
  } catch {
    return null;
  }
  if (addresses.length === 0 || !addresses.every(isPublicAddress)) return null;
  return [...addresses].sort(byFamily)[0] ?? null;
};
