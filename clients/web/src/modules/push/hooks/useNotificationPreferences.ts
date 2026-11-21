import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrapApiResult } from '@web/api';
import { applyPreferencesPatch } from '@web/modules/push/model/notificationPreferences';
import { preferencesService } from '@web/modules/push/services/preferencesService';
import type {
  NotificationPreferencesDto,
  UpdateNotificationPreferencesRequest,
} from '@web/modules/push/types';

/** Server state the app goes and asks for (ADR-007 §5): one key, this section's whole cache. */
export const notificationPreferencesKey = ['notification', 'preferences'] as const;

export function useNotificationPreferencesQuery() {
  return useQuery({
    queryKey: notificationPreferencesKey,
    queryFn: () => preferencesService.get().then(unwrapApiResult),
  });
}

/**
 * FR-8.7, D-193 — one tap on a switch. Optimistic: the switch moves at once and goes back, with an
 * error line, if the server refuses (a toggle that lags the tap reads as broken). Only the changed
 * field is sent, so two quick taps on different switches both stick on the server; the answer (the full
 * set) is what the cache ends up holding.
 */
export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: UpdateNotificationPreferencesRequest) =>
      preferencesService.update(patch).then(unwrapApiResult),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: notificationPreferencesKey });
      const previous = queryClient.getQueryData<NotificationPreferencesDto>(notificationPreferencesKey);
      queryClient.setQueryData<NotificationPreferencesDto>(notificationPreferencesKey, (current) =>
        current ? applyPreferencesPatch(current, patch) : current,
      );
      return { previous };
    },
    onError: (_error, _patch, context) => {
      if (context?.previous) queryClient.setQueryData(notificationPreferencesKey, context.previous);
    },
  });
}
