// @vitest-environment happy-dom
// Run: pnpm exec vitest run clients/web/src/routes/sessionSocket.test.ts --config vitest.unit.config.ts
//
// QA BUG-1: the socket was closed and reopened on client-side navigation. Its
// only consumers were the conversation list and thread pages, so a trip
// through /contacts (no consumer) dropped the refcount to zero for longer than
// the one-tick grace and the next visit to Chats opened a new socket. This
// drives the real router, real shell and real conversation list through
// Chats -> Contacts -> ... -> Chats and counts sockets opened and closed.
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { RouterProvider, Outlet } from '@tanstack/react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);

const sockets = vi.hoisted(() => ({ opened: 0, closed: 0, live: 0, maxLive: 0 }));

vi.mock('@web/modules/chat/services/chatSocket', () => ({
  resolveWsUrl: () => 'ws://test',
  createChatSocket: () => {
    let open = false;
    return {
      connect() {
        if (open) return;
        open = true;
        sockets.opened += 1;
        sockets.live += 1;
        sockets.maxLive = Math.max(sockets.maxLive, sockets.live);
      },
      disconnect() {
        if (!open) return;
        open = false;
        sockets.closed += 1;
        sockets.live -= 1;
      },
      send() {},
    };
  },
}));

vi.mock('@web/configs', () => ({
  getConfig: () => ({
    wsUrl: 'ws://test',
    apiBaseUrl: 'http://test',
    supabaseUrl: 'http://127.0.0.1:54321',
    supabaseAnonKey: 'test-anon-key',
  }),
}));

const signedIn = vi.hoisted(() => ({
  status: 'signedIn' as const,
  user: { id: 'u1', displayName: 'Me', email: 'me@example.com' },
  signOut: async () => {},
}));
vi.mock('@web/modules/auth', () => ({
  useAuthContext: () => signedIn,
  createTokenStorage: () => ({ get: () => 'token' }),
}));

const stableService = vi.hoisted(() => ({ service: {} as object }));
vi.mock('@web/modules/chat/hooks/useChatService', () => ({ useChatService: () => stableService.service }));
vi.mock('@web/modules/chat/hooks/useConversations', () => ({
  useConversations: () => ({ conversations: [], loading: false, error: null }),
}));
vi.mock('@web/modules/chat/hooks/useSync', () => ({ useSync: () => undefined }));
// D-190: the notifier needs a QueryClient and a router; the socket count is what is under test here.
vi.mock('@web/modules/chat/hooks/useBackgroundNotifications', () => ({
  useBackgroundNotifications: () => undefined,
}));
// D-191: Web Push registration needs the auth module's sign-out hook; the socket count is what is under test here.
vi.mock('@web/modules/push/hooks/useWebPushRegistration', () => ({
  useWebPushRegistration: () => undefined,
}));
// FR-3.10: the shell applies presence frames to the query cache; this test has no QueryClient.
vi.mock('@web/modules/chat/hooks/useFriendsOnline', () => ({ useFriendsOnlineFeed: () => undefined }));
vi.mock('@web/modules/profile', () => ({ useProfileQuery: () => ({ data: undefined }) }));
vi.mock('@web/modules/people/hooks/usePeople', () => ({ useFriendRequestsQuery: () => ({ data: [] }) }));

vi.mock('@web/shared/layouts/useVisualViewportHeight', () => ({ useVisualViewportHeight: () => undefined }));

// Pages that are not under test. The conversation list is real on purpose: it
// is what used to own the socket.
const stub = vi.hoisted(() => () => () => null);
vi.mock('@web/modules/chat/pages/ConversationPage', () => ({ ConversationPage: stub() }));
vi.mock('@web/modules/chat/pages/ConversationInfoPage', () => ({ ConversationInfoPage: stub() }));
vi.mock('@web/modules/profile/pages/ProfilePage', () => ({ ProfilePage: stub() }));
vi.mock('@web/modules/contacts/pages/ContactsPage', () => ({ ContactsPage: stub() }));
vi.mock('@web/modules/contacts/components/ContactsLayout', () => ({
  ContactsLayout: () => createElement(Outlet),
}));
vi.mock('@web/modules/analytics/pages/MyActivityPage', () => ({ MyActivityPage: stub() }));
vi.mock('@web/modules/people/pages/PersonProfilePage', () => ({ PersonProfilePage: stub() }));
vi.mock('@web/modules/people/pages/FriendRequestsPage', () => ({ FriendRequestsPage: stub() }));

import { I18nProvider } from '@web/shared/i18n';
import { chatRouter } from './router';

function app() {
  return createElement(I18nProvider, {
    initialLocale: 'en',
    children: createElement(RouterProvider, { router: chatRouter }),
  });
}

async function settle(): Promise<void> {
  // Longer than the shared connection's one-tick teardown grace.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

describe('one realtime socket for the whole signed-in session (BUG-1, D-110)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    sockets.opened = 0;
    sockets.closed = 0;
    sockets.live = 0;
    sockets.maxLive = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await settle();
    container.remove();
  });

  it('survives Chats -> Contacts -> Profile -> Statistics -> Chats without closing or reopening', async () => {
    await act(async () => {
      await chatRouter.navigate({ to: '/' });
    });
    await act(async () => root.render(app()));
    await settle();
    expect(sockets).toMatchObject({ opened: 1, closed: 0, live: 1 });

    for (const to of ['/contacts', '/profile', '/statistics', '/'] as const) {
      await act(async () => {
        await chatRouter.navigate({ to });
      });
      await settle();
    }

    expect(sockets).toMatchObject({ opened: 1, closed: 0, live: 1, maxLive: 1 });
  });

  it('closes it when the signed-in shell goes away', async () => {
    await act(async () => root.render(app()));
    await settle();
    expect(sockets.live).toBe(1);

    await act(async () => root.unmount());
    await settle();
    expect(sockets).toMatchObject({ opened: 1, closed: 1, live: 0 });
    root = createRoot(container);
  });
});
