import type { ApiError, ApiResult } from '@web/api';
import { BLOCKED_REASON } from '@web/modules/people/types';
import type {
  BlockedUserDto,
  FriendQrDto,
  FriendRequestDto,
  FriendshipState,
  PersonSuggestionDto,
  UserProfileDto,
} from '@web/modules/people/types';
import type { PeopleService } from './peopleService';

/**
 * The people the mock knows. The same ids as the chat mock's `MOCK_PEOPLE`
 * (`chatService.mock.ts`), so a profile opened from a group member resolves.
 */
const SEED_PEOPLE: Readonly<Record<string, string>> = {
  'seed-alice': 'Nguyễn Hoàng An',
  'seed-departed': 'Trần Thị Bình',
  'seed-cuong': 'Lê Văn Cường',
  'seed-dung': 'Phạm Thị Dung',
  'seed-em': 'Võ Minh Em',
};

const refuse = (code: string, message: string): { ok: false; error: ApiError } => ({
  ok: false,
  error: { code, message },
});

/** The server's block refusal, detail and all, so a screen built on the mock branches the same way (C3). */
const refuseBlocked = (): { ok: false; error: ApiError } => ({
  ok: false,
  error: { code: 'FORBIDDEN', message: 'blocked', status: 403, detail: { reason: BLOCKED_REASON } },
});

/**
 * In-memory `PeopleService` (ADR-007 §4) with the server's friend-request
 * state machine (D-120), so the C3 screens can be built against
 * `USE_MOCK_IDENTITY`:
 *
 * - seeded: An is a friend, Cường has asked me, I have asked Em, Dung is nobody yet;
 * - send is idempotent per pair, and sending to someone who already asked me
 *   accepts their request;
 * - accept/decline are the recipient's, cancel is the sender's; anything but
 *   `pending` cannot move;
 * - a block ends friendship and pending requests, refuses a request either
 *   way round (403 BLOCKED), and unblocking does not restore the friendship.
 */
export function createMockPeopleService(currentUserId = 'mock-user-1'): PeopleService {
  const friends = new Set<string>(['seed-alice']);
  const blocks = new Map<string, string>();
  let nextId = 1;
  const requests: FriendRequestDto[] = [];

  const person = (userId: string) => ({
    id: userId,
    displayName: SEED_PEOPLE[userId] ?? userId,
    avatarUrl: null,
    coverUrl: null,
  });
  const addRequest = (fromUserId: string, toUserId: string): FriendRequestDto => {
    const request: FriendRequestDto = {
      id: `mock-fr-${nextId++}`,
      fromUserId,
      toUserId,
      status: 'pending',
      createdAt: new Date().toISOString(),
      other: person(fromUserId === currentUserId ? toUserId : fromUserId),
    };
    requests.push(request);
    return request;
  };
  const pendingBetween = (userId: string) =>
    requests.find(
      (r) =>
        r.status === 'pending' &&
        ((r.fromUserId === currentUserId && r.toUserId === userId) ||
          (r.fromUserId === userId && r.toUserId === currentUserId)),
    );
  const setStatus = (id: string, status: FriendRequestDto['status']): FriendRequestDto => {
    const index = requests.findIndex((r) => r.id === id);
    const updated = { ...requests[index]!, status };
    requests[index] = updated;
    return updated;
  };
  const friendshipWith = (userId: string): FriendshipState => {
    if (blocks.has(userId)) return 'blocked_by_me';
    if (friends.has(userId)) return 'friends';
    const pending = pendingBetween(userId);
    if (!pending) return 'none';
    return pending.fromUserId === currentUserId ? 'outgoing' : 'incoming';
  };
  /** Accept / decline / cancel share the same checks: it exists, it is pending, and it is yours to move. */
  const answer = (
    requestId: string,
    role: 'recipient' | 'sender',
    status: 'accepted' | 'declined' | 'cancelled',
  ): ApiResult<FriendRequestDto> => {
    const request = requests.find((r) => r.id === requestId);
    if (!request) return refuse('NOT_FOUND', 'friend request not found');
    const mine = role === 'recipient' ? request.toUserId : request.fromUserId;
    if (mine !== currentUserId) return refuse('FORBIDDEN', `only the ${role} may do this`);
    if (request.status !== 'pending') return refuse('CONFLICT', `request is already ${request.status}`);
    if (status === 'accepted') friends.add(request.fromUserId);
    return { ok: true, value: setStatus(requestId, status) };
  };

  // D-175: every seeded person has a QR; mine is minted on first use and rotates.
  const qrTokens = new Map<string, string>();
  const mintToken = (): string => {
    const bytes = new Uint8Array(24);
    globalThis.crypto.getRandomValues(bytes);
    return btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
  };
  const qrOwner = (token: string): string | undefined =>
    [...qrTokens.entries()].find(([, current]) => current === token)?.[0];
  for (const userId of Object.keys(SEED_PEOPLE)) qrTokens.set(userId, `seed-qr-${userId}`.padEnd(32, '0'));

  addRequest('seed-cuong', currentUserId);
  addRequest(currentUserId, 'seed-em');

  return {
    getUser: async (userId) => {
      if (userId !== currentUserId && !(userId in SEED_PEOPLE)) return refuse('NOT_FOUND', 'user not found');
      const profile: UserProfileDto = { ...person(userId), friendship: friendshipWith(userId) };
      return { ok: true, value: profile };
    },

    getMyQr: async () => {
      if (!qrTokens.has(currentUserId)) qrTokens.set(currentUserId, mintToken());
      const value: FriendQrDto = { token: qrTokens.get(currentUserId)! };
      return { ok: true, value };
    },

    rotateMyQr: async () => {
      const value: FriendQrDto = { token: mintToken() };
      qrTokens.set(currentUserId, value.token);
      return { ok: true, value };
    },

    getUserByQr: async (token) => {
      const owner = qrOwner(token);
      if (owner === undefined) return refuse('NOT_FOUND', 'profile not found');
      return { ok: true, value: { ...person(owner), friendship: friendshipWith(owner) } };
    },

    listFriendRequests: async (direction) => ({
      ok: true,
      value: requests.filter(
        (r) =>
          r.status === 'pending' &&
          (direction === 'incoming' ? r.toUserId === currentUserId : r.fromUserId === currentUserId),
      ),
    }),

    sendFriendRequest: async (userId) => {
      if (userId === currentUserId) return refuse('INVALID', 'cannot befriend yourself');
      // The same answer either way round, so nobody learns they were blocked.
      if (blocks.has(userId)) return refuseBlocked();
      const pending = pendingBetween(userId);
      if (pending?.fromUserId === currentUserId) return { ok: true, value: pending };
      if (pending) return answer(pending.id, 'recipient', 'accepted');
      if (friends.has(userId)) {
        const accepted = requests.find(
          (r) => r.status === 'accepted' && (r.fromUserId === userId || r.toUserId === userId),
        );
        return { ok: true, value: accepted ?? setStatus(addRequest(currentUserId, userId).id, 'accepted') };
      }
      return { ok: true, value: addRequest(currentUserId, userId) };
    },

    acceptFriendRequest: async (requestId) => answer(requestId, 'recipient', 'accepted'),
    declineFriendRequest: async (requestId) => answer(requestId, 'recipient', 'declined'),
    cancelFriendRequest: async (requestId) => answer(requestId, 'sender', 'cancelled'),

    unfriend: async (userId) => {
      friends.delete(userId);
      return { ok: true, value: undefined };
    },

    listBlocks: async () => ({
      ok: true,
      value: [...blocks.entries()].map(([userId, blockedAt]): BlockedUserDto => ({
        userId,
        displayName: person(userId).displayName,
        blockedAt,
      })),
    }),

    block: async (userId) => {
      if (userId === currentUserId) return refuse('INVALID', 'cannot block yourself');
      if (!blocks.has(userId)) blocks.set(userId, new Date().toISOString());
      friends.delete(userId);
      const pending = pendingBetween(userId);
      if (pending) setStatus(pending.id, pending.fromUserId === currentUserId ? 'cancelled' : 'declined');
      return { ok: true, value: undefined };
    },

    unblock: async (userId) => {
      blocks.delete(userId);
      return { ok: true, value: undefined };
    },

    // Mutual friends are not modelled in the mock (it has one friend), so each
    // stranger who is no friend, request or block gets a fixed count — enough for
    // the screen's states: a row, Add, Request sent, and gone once blocked.
    listSuggestions: async (limit = 20) => {
      const MUTUAL: Readonly<Record<string, number>> = { 'seed-dung': 3, 'seed-departed': 1 };
      const value = Object.entries(MUTUAL)
        .filter(([userId]) => friendshipWith(userId) === 'none')
        .sort(([, a], [, b]) => b - a)
        .slice(0, limit)
        .map(([userId, mutualCount]): PersonSuggestionDto => ({ ...person(userId), mutualCount }));
      return { ok: true, value };
    },
  };
}
