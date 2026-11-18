import type { IceServerDto } from '@chat/contract/api/call';

/**
 * Public STUN: the answer when `GET /calls/ice-servers` cannot be reached
 * (FR-14.3). A call that cannot ask the server for TURN can still connect
 * directly for most pairs, and a call that refuses to start because a side
 * request failed is the worse outcome. Mirrors the server's own default.
 */
export const DEFAULT_STUN_URLS: readonly string[] = ['stun:stun.l.google.com:19302'];

export const FALLBACK_ICE_SERVERS: readonly IceServerDto[] = [{ urls: DEFAULT_STUN_URLS }];

/** The browser's `RTCIceServer[]` from the contract's: same fields, mutable arrays. */
export function toRtcIceServers(servers: readonly IceServerDto[]): RTCIceServer[] {
  return servers.map((server) => ({
    urls: [...server.urls],
    ...(server.username === undefined ? {} : { username: server.username }),
    ...(server.credential === undefined ? {} : { credential: server.credential }),
  }));
}
