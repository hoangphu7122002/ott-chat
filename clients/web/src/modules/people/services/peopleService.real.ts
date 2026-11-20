import { apiCall, httpClient } from '@web/api';
import type {
  BlockedUserDto,
  FriendQrDto,
  FriendRequestDto,
  PersonSuggestionDto,
  SendFriendRequest,
  UserProfileDto,
} from '@web/modules/people/types';
import type { PeopleService } from './peopleService';

/** How many suggestions the friends screen asks for (the server's default, stated so a change here is visible). */
export const SUGGESTIONS_LIMIT = 20;

/**
 * Only what `apiCall` needs from `httpClient`, so a test double is a small
 * fake rather than an axios mock. `httpClient` satisfies this structurally.
 */
interface HttpClientLike {
  get<T>(url: string, config?: { params?: Record<string, string> }): Promise<{ data: T }>;
  post<T>(url: string, body?: unknown): Promise<{ data: T }>;
  put<T>(url: string, body?: unknown): Promise<{ data: T }>;
  delete<T>(url: string): Promise<{ data: T }>;
}

/**
 * Talks to identity's real people routes (D-120). Every call names its
 * response type: axios defaults to `any`, which would let a drifted response
 * compile clean.
 */
export function createRealPeopleService(client: HttpClientLike = httpClient): PeopleService {
  return {
    getUser: (userId) => apiCall(() => client.get<UserProfileDto>(`/users/${userId}`)),

    listFriendRequests: (direction) =>
      apiCall(() => client.get<readonly FriendRequestDto[]>('/friend-requests', { params: { direction } })),

    sendFriendRequest: (userId) =>
      apiCall(() =>
        client.post<FriendRequestDto>('/friend-requests', { userId } satisfies SendFriendRequest),
      ),

    acceptFriendRequest: (requestId) =>
      apiCall(() => client.post<FriendRequestDto>(`/friend-requests/${requestId}/accept`)),

    declineFriendRequest: (requestId) =>
      apiCall(() => client.post<FriendRequestDto>(`/friend-requests/${requestId}/decline`)),

    cancelFriendRequest: (requestId) =>
      apiCall(() => client.post<FriendRequestDto>(`/friend-requests/${requestId}/cancel`)),

    unfriend: (userId) => apiCall(() => client.delete<void>(`/friends/${userId}`)),

    listBlocks: () => apiCall(() => client.get<readonly BlockedUserDto[]>('/blocks')),

    block: (userId) => apiCall(() => client.put<void>(`/blocks/${userId}`)),

    unblock: (userId) => apiCall(() => client.delete<void>(`/blocks/${userId}`)),

    getMyQr: () => apiCall(() => client.get<FriendQrDto>('/me/qr')),

    rotateMyQr: () => apiCall(() => client.post<FriendQrDto>('/me/qr/rotate')),

    // The token is URL-safe by construction, and `encodeURIComponent` keeps a pasted
    // oddity from changing the path; the server answers any bad one with the same 404.
    getUserByQr: (token) =>
      apiCall(() => client.get<UserProfileDto>(`/users/by-qr/${encodeURIComponent(token)}`)),

    listSuggestions: (limit = SUGGESTIONS_LIMIT) =>
      apiCall(() =>
        client.get<readonly PersonSuggestionDto[]>('/people/suggestions', {
          params: { limit: String(limit) },
        }),
      ),
  };
}
