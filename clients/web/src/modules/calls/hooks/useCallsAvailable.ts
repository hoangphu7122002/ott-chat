import { useQuery } from '@tanstack/react-query';
import { useAuthContext } from '@web/modules/auth';
import { callsAvailability } from '@web/modules/calls/model/calls-availability';
import { createCallsService } from '@web/modules/calls/services';

/**
 * Whether to draw the call buttons at all (D-153, the kill switch): `true` only once the server has said
 * calls are on. Hidden while the answer is loading and when it is "off" or unknown — a call button that
 * might do nothing is worse than none. Asked once per session (`staleTime`), not per thread; Data the app
 * goes and asks for is TanStack Query's (ADR-007), and the query is not in `PERSISTED_QUERY_ROOTS`, so a
 * switch flipped on the server shows on the next load, never from a stale cache.
 *
 * "Unknown" (the request itself failed) throws, so the query retries once and, failing that, tries again
 * on the next focus; "off" is a **successful** answer and is cached for the session.
 */
export function useCallsAvailable(): boolean {
  const auth = useAuthContext();
  const userId = auth.status === 'signedIn' ? auth.user.id : null;

  const query = useQuery<boolean>({
    queryKey: ['calls', 'status', userId ?? ''],
    enabled: userId !== null,
    staleTime: 5 * 60_000,
    retry: 1,
    queryFn: async () => {
      const availability = callsAvailability(await createCallsService().getStatus());
      if (availability === 'unknown') throw new Error('calls status could not be read');
      return availability === 'on';
    },
  });

  return query.data === true;
}
