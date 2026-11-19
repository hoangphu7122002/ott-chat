import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { unwrapApiResult } from '@web/api';
import { LIVE_QUERY_OPTIONS } from '@web/configs/tanstack-query.config';
import { contactsService } from '@web/modules/contacts/services';

/** Server state the app goes and asks for (ADR-007 §5). */
export const contactsQueryKey = ['contacts'] as const;

export function useContactsQuery() {
  return useQuery({
    ...LIVE_QUERY_OPTIONS,
    queryKey: contactsQueryKey,
    queryFn: () => contactsService.getContacts().then(unwrapApiResult),
  });
}

export function useAddContactMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (contactId: string) => contactsService.addContact({ contactId }).then(unwrapApiResult),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: contactsQueryKey });
    },
  });
}

export function useRemoveContactMutation() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (contactId: string) => contactsService.removeContact(contactId).then(unwrapApiResult),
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
    queryFn: () => contactsService.searchUsers(trimmed).then(unwrapApiResult),
    enabled: trimmed.length > 0,
  });
}
