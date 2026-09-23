import { QueryClient } from '@tanstack/react-query';

/**
 * Server state only — things the app goes and asks for: the profile, the contact
 * list, a page of search results (ADR-007 §5).
 *
 * Conversations and messages are deliberately NOT here. Those arrive because the
 * server pushed them, and a stream has no query key: there is no request to
 * cache, only a list that keeps changing. They live in a Zustand store fed by one
 * pure merge function, so there is exactly one answer to "what is the message
 * list right now".
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // A profile or a contact list does not change while someone reads it, and
      // a refetch on every window focus is a request per tab switch for nothing.
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      retry: 1,
    },
  },
});
