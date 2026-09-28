import { createServiceAdapter } from '@web/api';
import { createMockChatService } from './chatService.mock';
import { createRealChatService } from './chatService.real';
import type { ChatService } from './chatService';

export type { ChatService } from './chatService';

/**
 * Picks the mock or the real `ChatService` behind `USE_MOCK_CHAT` (ADR-007 §4).
 *
 * `currentUserId` is not part of `ChatService` itself — the real service never
 * takes it, the server derives the sender from the bearer token. The mock takes
 * it as a constructor argument purely so its seeded and sent messages render
 * with the correct "is this mine" bubble even though nothing forced it to.
 */
export function createChatService(currentUserId: string): ChatService {
  return createServiceAdapter(
    { mock: () => sharedMock(currentUserId), real: () => createRealChatService(currentUserId) },
    { featureFlagKey: 'USE_MOCK_CHAT' },
  );
}

/**
 * One mock per signed-in user, shared by every hook that asks (T0b). Each
 * `useChatService()` call site builds its own service, so a mock per call
 * would let the group created in one component be missing from the list in
 * another — release #11's screens mutate, and a mock that forgets between
 * components is not one a screen can be built against.
 */
const mocks = new Map<string, ChatService>();
function sharedMock(currentUserId: string): ChatService {
  let mock = mocks.get(currentUserId);
  if (!mock) {
    mock = createMockChatService(currentUserId);
    mocks.set(currentUserId, mock);
  }
  return mock;
}
