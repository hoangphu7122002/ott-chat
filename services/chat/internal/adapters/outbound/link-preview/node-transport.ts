import { lookup as dnsLookup } from 'node:dns/promises';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import { isPublicAddress } from '@chat/domain/ip-address.js';
import type { PinnedRequest, Transport, TransportResponse } from './safe-fetcher.js';

/**
 * Every A and AAAA record of a name, in the order the resolver gave them. The
 * fetcher refuses the hop if any of them is not public.
 */
export const resolveAll = async (hostname: string): Promise<readonly string[]> =>
  (await dnsLookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address);

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/**
 * The real transport: `node:http` / `node:https` to **one pinned address**.
 *
 * - **No second resolution.** `lookup` is overridden to answer the address the
 *   fetcher validated, whatever name is asked. The URL keeps its host name, so the
 *   `Host` header, TLS SNI and certificate check are all for the real site — only
 *   the route there is fixed. A DNS answer that changes after the check cannot
 *   steer the connection.
 * - **Defence in depth:** once the socket connects, its remote address is checked
 *   again, and a non-public one destroys the request.
 * - **No credentials, no connection reuse** (`agent: false`), no proxy (Node reads
 *   none from the environment), and `Accept-Encoding: identity` so a hostile page
 *   cannot send a small compressed body that inflates past the cap.
 * - A redirect is reported, never followed here, and its body is never read.
 * - A page is read only if its type says HTML, at most `maxBodyBytes`, and the read
 *   stops at `</head>`. A longer page is **truncated, not refused**: a card needs
 *   only the head, and the head is at the front.
 */
export const createNodeTransport = (
  /** Replaceable only so a test can reach a server on loopback; production passes nothing. */
  isAllowedRemote: (address: string) => boolean = isPublicAddress,
): Transport => ({
  request: (request) => requestPinned(request, isAllowedRemote),
});

const pinnedLookup =
  (address: string): LookupFunction =>
  (_hostname, options, callback) => {
    const family = address.includes(':') ? 6 : 4;
    if (options.all === true) {
      (callback as unknown as (error: null, addresses: { address: string; family: number }[]) => void)(null, [
        { address, family },
      ]);
    } else {
      callback(null, address, family);
    }
  };

const requestPinned = (
  request: PinnedRequest,
  isAllowedRemote: (address: string) => boolean,
): Promise<TransportResponse> =>
  new Promise<TransportResponse>((resolve, reject) => {
    const { target, address, signal, maxBodyBytes } = request;
    const client = target.protocol === 'https:' ? https : http;

    const req = client.request(
      target.href,
      {
        method: 'GET',
        agent: false,
        lookup: pinnedLookup(address),
        signal,
        timeout: 3000,
        headers: {
          'user-agent': 'OttChatLinkPreview/1.0 (+link preview for a chat message)',
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
          'accept-encoding': 'identity',
        },
      },
      (response: IncomingMessage) => {
        const status = response.statusCode ?? 0;

        if (REDIRECT_STATUSES.has(status)) {
          response.destroy();
          const location = response.headers.location;
          resolve({ kind: 'redirect', status, location: typeof location === 'string' ? location : null });
          return;
        }

        const contentType = String(response.headers['content-type'] ?? '');
        const encoding = String(response.headers['content-encoding'] ?? 'identity').toLowerCase();
        if (
          status < 200 ||
          status >= 300 ||
          encoding !== 'identity' ||
          !/^(text\/html|application\/xhtml\+xml)\b/i.test(contentType)
        ) {
          response.destroy();
          resolve({ kind: 'refused' });
          return;
        }

        const chunks: Buffer[] = [];
        let received = 0;
        const finish = (): void => {
          response.destroy();
          resolve({
            kind: 'page',
            status,
            contentType,
            html: decode(Buffer.concat(chunks), contentType),
          });
        };
        response.on('data', (chunk: Buffer) => {
          const room = maxBodyBytes - received;
          chunks.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
          received += Math.min(chunk.length, room);
          if (received >= maxBodyBytes || chunk.includes('</head>') || chunk.includes('</HEAD>')) finish();
        });
        response.on('end', finish);
        response.on('error', reject);
      },
    );

    req.on('socket', (socket) => {
      socket.once('connect', () => {
        const remote = socket.remoteAddress;
        if (remote === undefined || !isAllowedRemote(remote))
          req.destroy(new Error('connected to a non-public address'));
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });

/** The charset the page states in its header or first bytes; UTF-8 otherwise. Never throws. */
const decode = (body: Buffer, contentType: string): string => {
  const declared =
    /charset\s*=\s*["']?([\w.:-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset\s*=\s*["']?([\w.:-]+)/i.exec(body.subarray(0, 2048).toString('latin1'))?.[1] ??
    'utf-8';
  try {
    return new TextDecoder(declared, { fatal: false }).decode(body);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(body);
  }
};
