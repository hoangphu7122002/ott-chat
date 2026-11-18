import type { CallLogRequestDto, IceServersDto } from '@chat/contract/api/call';
import type { ApiResult } from '@web/api';

/**
 * What the call screens ask the server for over HTTP (FR-14, ADR-007 §4). Built
 * from `@chat/contract/api/call` types, never hand-shaped. Signalling is not
 * here: it travels over the chat socket (`useChatSocket`), not request/response.
 */
export interface CallsService {
  /** `GET /api/v1/calls/ice-servers` — STUN, plus TURN with a short-lived credential when the environment has one (FR-14.3). */
  getIceServers(): Promise<ApiResult<IceServersDto>>;

  /**
   * `POST /api/v1/calls/log` — the caller writes the call log once, when the call ends (FR-14.2).
   * Idempotent on `callId`. `keepalive` is for a tab that is closing: the request must outlive the page.
   */
  logCall(request: CallLogRequestDto, options?: { readonly keepalive?: boolean }): Promise<ApiResult<void>>;
}
