import { useMemo } from 'react';
import { useAuthContext } from '@web/modules/auth';
import { createChatService } from '@web/modules/chat/services';
import type { ChatService } from '@web/modules/chat/services';

/**
 * The chat screens only ever render once `auth.status === 'signedIn'`
 * (`ShellLayout` is what gates that), so `user` is always present here — this
 * throws rather than silently building a service with no user if that
 * invariant is ever broken upstream.
 */
export function useChatService(): ChatService {
  const auth = useAuthContext();
  if (auth.status !== 'signedIn') {
    throw new Error('useChatService must be used inside a signed-in screen');
  }
  const userId = auth.user.id;

  return useMemo(() => createChatService(userId), [userId]);
}
