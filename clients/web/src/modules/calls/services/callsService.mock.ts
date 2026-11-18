import type { CallLogRequestDto } from '@chat/contract/api/call';
import { DEFAULT_STUN_URLS } from '@web/modules/calls/model/ice-servers';
import type { CallsService } from './callsService';

/**
 * The mock `CallsService` (`USE_MOCK_CHAT`), for building the call screens with
 * no backend: STUN only, and a log that remembers what it was asked to write so
 * a test can read it back. Typed against the same contract the real one is.
 */
export function createMockCallsService(): CallsService & { readonly logged: readonly CallLogRequestDto[] } {
  const logged: CallLogRequestDto[] = [];
  return {
    logged,
    getStatus: async () => ({ ok: true, value: { enabled: true } }),
    getIceServers: async () => ({
      ok: true,
      value: { iceServers: [{ urls: DEFAULT_STUN_URLS }], ttlSec: 0 },
    }),
    logCall: async (request) => {
      if (!logged.some((entry) => entry.callId === request.callId)) logged.push(request);
      return { ok: true, value: undefined };
    },
  };
}
