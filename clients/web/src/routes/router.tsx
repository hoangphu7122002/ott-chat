import { Outlet, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { useAuthContext } from '@web/modules/auth';
import { NoConversationSelected, ShellLayout } from '@web/shared/layouts/ShellLayout';
import { ConversationListPage } from '@web/modules/chat/pages/ConversationListPage';
import { ConversationPage } from '@web/modules/chat/pages/ConversationPage';
import { ConversationInfoPage } from '@web/modules/chat/pages/ConversationInfoPage';
import { useSync } from '@web/modules/chat/hooks/useSync';
import { ProfilePage } from '@web/modules/profile/pages/ProfilePage';
import { useProfileQuery } from '@web/modules/profile';
import { ContactsPage } from '@web/modules/contacts/pages/ContactsPage';
import { StatisticsPage } from '@web/modules/analytics/pages/StatisticsPage';
import { MyActivityPage } from '@web/modules/analytics/pages/MyActivityPage';
import { PersonProfilePage } from '@web/modules/people/pages/PersonProfilePage';
import { FriendRequestsPage } from '@web/modules/people/pages/FriendRequestsPage';
import { useFriendRequestsQuery } from '@web/modules/people/hooks/usePeople';
import { incomingBadge } from '@web/modules/people/model/people';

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
 *
 * The UI redesign (T1) made the shell two-paned at >=768px, and a pane that
 * outlives the route it started on cannot be the route's own component: at
 * `/c/:conversationId` the conversation list must still be on screen, beside
 * the thread. So the list is handed to `ShellLayout` as `listPane` and the
 * `<Outlet />` is only ever the thread (or a non-chat screen). Mounting it here
 * rather than importing it inside `ShellLayout` keeps `shared/` from depending
 * on `modules/chat` — this file is already the one place that knows both.
 *
 * Nothing about the URLs changed: the same five paths, no route added.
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
  // Release #11 C3: the incoming friend-request count, badged on Contacts.
  const incomingRequests = useFriendRequestsQuery('incoming');
  if (auth.status !== 'signedIn') return null;

  const displayName = profile.data?.displayName || auth.user.displayName;

  return (
    <ShellLayout
      user={{ ...auth.user, displayName }}
      onSignOut={() => void auth.signOut()}
      listPane={<ConversationListPage />}
      contactsBadge={incomingBadge(incomingRequests.data?.length ?? 0)}
      myAvatarUrl={profile.data?.avatarUrl ?? null}
    >
      <Outlet />
    </ShellLayout>
  );
}

const rootRoute = createRootRoute({ component: RootLayout });

/**
 * `/` is still the conversation list — but the list is now the shell's left
 * pane at every width, so what this route contributes is the *other* pane:
 * below 768px nothing (the thread pane is hidden until a conversation is
 * opened), at 768px and up the "pick a conversation" empty state.
 */
const homeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: NoConversationSelected,
});

const conversationRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/c/$conversationId',
  component: ConversationPage,
});

/**
 * C1, plan §5: the conversation info drawer is a route, so it deep-links,
 * survives a reload and closes with Back. It is a CHILD of the conversation
 * route: `ConversationPage` renders its `<Outlet />`, so the thread stays
 * mounted under the drawer, and the shell still counts this as "in a thread"
 * (`/c/` prefix), so on a phone the drawer is the whole screen.
 */
const conversationInfoRoute = createRoute({
  getParentRoute: () => conversationRoute,
  path: 'info',
  component: ConversationInfoPage,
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

// D-124, release #12 W1: the caller's own activity, beside the system-wide
// page above. A sibling route rather than a child of `statisticsRoute` — the
// two pages share no outlet, only the `StatisticsTabs` link row each renders
// for itself — so `/statistics/me` deep-links, reloads and Backs like any
// other route here.
const myActivityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/statistics/me',
  component: MyActivityPage,
});

// Release #11 C3 (D-120): another person's profile, and the friend-request inbox.
const personRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/u/$userId',
  component: PersonProfilePage,
});

const friendRequestsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/friend-requests',
  component: FriendRequestsPage,
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  conversationRoute.addChildren([conversationInfoRoute]),
  profileRoute,
  contactsRoute,
  statisticsRoute,
  myActivityRoute,
  personRoute,
  friendRequestsRoute,
]);

export const chatRouter = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof chatRouter;
  }
}
