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
    { mock: () => createMockChatService(currentUserId), real: () => createRealChatService() },
    { featureFlagKey: 'USE_MOCK_CHAT' },
  );
}
