import { Outlet, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { useAuthContext } from '@web/modules/auth';
import { ShellLayout } from '@web/shared/layouts/ShellLayout';
import { ConversationListPage } from '@web/modules/chat/pages/ConversationListPage';
import { ConversationPage } from '@web/modules/chat/pages/ConversationPage';
import { useSync } from '@web/modules/chat/hooks/useSync';
import { ProfilePage } from '@web/modules/profile/pages/ProfilePage';
import { useProfileQuery } from '@web/modules/profile';
import { ContactsPage } from '@web/modules/contacts/pages/ContactsPage';
import { StatisticsPage } from '@web/modules/analytics/pages/StatisticsPage';

/**
 * `/c/:conversationId` is the first URL this app has that names something
 * (ADR-007 §6) — how a conversation is linked to, reopened, and restored after
 * a reload. Code-based routes rather than file-based generation: a handful of
 * routes does not yet need a build-time route tree.
 *
 * `/profile` and `/contacts` were added here by T5 ("wire it together"): T4
 * built the screens but, same as chat, left mounting them to this ticket — one
 * router for the whole signed-in app rather than a second one per module.
 *
 * Whoever mounts this renders `<RouterProvider router={chatRouter} />`
 * (`ChatRouterProvider`, `App.tsx`) and nothing else.
 */

/**
 * `ShellLayout` moved here from `App.tsx` (T5): its nav uses this router's own
 * `Link`, which only resolves for elements rendered inside `<RouterProvider>`.
 * Reading the user from `AuthContext` rather than taking it as a prop is what
 * lets `ShellLayout` sit inside the route tree instead of wrapping it.
 * `App.tsx` only mounts this router once `auth.status === 'signedIn'`, so
 * `auth.user` here is never absent.
 */
function RootLayout() {
  const auth = useAuthContext();
  // FR-1.3: the name is the profile's, which `PATCH /me` edits — not the
  // Supabase `user_metadata` the session carries, which nothing here ever
  // writes. Same query key as the profile screen, so saving there updates
  // this at once; the session's name only covers the first load.
  const profile = useProfileQuery();
  // D-119: one delta sync for the whole signed-in app, whichever screen is open.
  useSync();
  if (auth.status !== 'signedIn') return null;

  const displayName = profile.data?.displayName || auth.user.displayName;

  return (
    <ShellLayout user={{ ...auth.user, displayName }} onSignOut={() => void auth.signOut()}>
      <Outlet />
    </ShellLayout>
  );
}

const rootRoute = createRootRoute({ component: RootLayout });

const conversationListRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: ConversationListPage,
});

const conversationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/c/$conversationId',
  component: ConversationPage,
});

const profileRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/profile',
  component: ProfilePage,
});

const contactsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/contacts',
  component: ContactsPage,
});

// R8 T4 (#61): the first page in this app that is not about a conversation.
const statisticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/statistics',
  component: StatisticsPage,
});

const routeTree = rootRoute.addChildren([
  conversationListRoute,
  conversationRoute,
  profileRoute,
  contactsRoute,
  statisticsRoute,
]);

export const chatRouter = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof chatRouter;
  }
}
