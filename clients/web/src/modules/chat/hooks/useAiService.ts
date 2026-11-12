import { useMemo } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { createAiService } from '@web/modules/chat/services';
import type { AiService } from '@web/modules/chat/services';

/**
 * Provides the signed-in caller's `AiService` adapter (`USE_MOCK_AI` vs real HTTP).
 */
export function useAiService(): AiService {
  const auth = useAuthContext();
  if (auth.status !== 'signedIn') {
    throw new Error('useAiService must be used inside a signed-in screen');
  }
  const userId = auth.user.id;

  return useMemo(() => createAiService(userId), [userId]);
}
