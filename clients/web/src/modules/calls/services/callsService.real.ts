import { apiCall, httpClient } from '@web/api';
import type { CallLogRequestDto, CallsStatusDto, IceServersDto } from '@chat/contract/api/call';
import { createTokenStorage } from '@web/modules/auth';
import type { CallsService } from './callsService';

/**
 * The real `CallsService`. `httpClient` attaches the token and maps errors (D-97).
 *
 * One exception, and it is deliberate: a call log written **as the tab closes**
 * goes through `fetch` with `keepalive`, because an axios request is cancelled
 * with its page and "tab closing = hang up" would then lose the log of the call
 * that just ended. The token is still read through `TokenStorage` (D-97) — its
 * promise settles in the same microtask checkpoint as the `pagehide` handler.
 */
export function createRealCallsService(): CallsService {
  return {
    getStatus: () => apiCall(() => httpClient.get<CallsStatusDto>('/calls/status')),

    getIceServers: () => apiCall(() => httpClient.get<IceServersDto>('/calls/ice-servers')),

    logCall: async (request, options) => {
      if (options?.keepalive !== true) {
        return apiCall(() => httpClient.post<void>('/calls/log', request satisfies CallLogRequestDto));
      }
      try {
        const token = await createTokenStorage().get();
        await fetch(`${httpClient.defaults.baseURL ?? '/api/v1'}/calls/log`, {
          method: 'POST',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            ...(token === null ? {} : { Authorization: `Bearer ${token}` }),
          },
          body: JSON.stringify(request),
        });
      } catch {
        // Best-effort by nature: the page is going away and nobody is left to tell.
      }
      return { ok: true, value: undefined };
    },
  };
}
