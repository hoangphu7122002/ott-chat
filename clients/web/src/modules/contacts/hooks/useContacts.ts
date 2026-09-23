import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiError } from '@web/api';
import { contactsService } from '@web/modules/contacts/services';

/** Server state the app goes and asks for (ADR-007 §5). */
export const contactsQueryKey = ['contacts'] as const;

/**
 * `ApiResult` (`httpClient.ts`) is the honest shape for a service call — a failure
 * is a value, not an exception. TanStack Query's model is the opposite: it wants a
 * query/mutation function to throw so `isError`/`error` populate. This is the one
 * place that bridges the two, so a hook consumer gets ordinary Query ergonomics.
 */
function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: ApiError }): T {
  if (!result.ok) throw result.error;
  return result.value;
}

export function useContactsQuery() {
  return useQuery({
    queryKey: contactsQueryKey,
    queryFn: () => contactsService.getContacts().then(unwrap),
  });
}

export function useAddContactMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (contactId: string) => contactsService.addContact({ contactId }).then(unwrap),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: contactsQueryKey });
    },
  });
}

export function useRemoveContactMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (contactId: string) => contactsService.removeContact(contactId).then(unwrap),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: contactsQueryKey });
    },
  });
}

/** Empty query = no request — there is nothing to search for yet, not an error state. */
export function useUserSearchQuery(query: string) {
  const trimmed = query.trim();

  return useQuery({
    queryKey: ['users', 'search', trimmed] as const,
    queryFn: () => contactsService.searchUsers(trimmed).then(unwrap),
    enabled: trimmed.length > 0,
  });
}
