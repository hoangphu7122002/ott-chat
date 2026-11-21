import { Suspense, lazy, useEffect } from 'react';
import {
  Navigate,
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  lazyRouteComponent,
} from '@tanstack/react-router';
import { useAuthContext } from '@web/modules/auth';
import { NoConversationSelected, ShellLayout } from '@web/shared/layouts/ShellLayout';
import { ConversationListPage } from '@web/modules/chat/pages/ConversationListPage';
import { useChatSocket } from '@web/modules/chat/hooks/useChatSocket';
import { useFriendsOnlineFeed } from '@web/modules/chat/hooks/useFriendsOnline';
import { usePresenceHeartbeat } from '@web/modules/chat/hooks/usePresence';
import { useSync } from '@web/modules/chat/hooks/useSync';
import { useBackgroundNotifications } from '@web/modules/chat/hooks/useBackgroundNotifications';
import { useUnreadSignals } from '@web/modules/chat/hooks/useUnreadSignals';
import { useCallSession } from '@web/modules/calls/hooks/useCallSession';
import { useProfileQuery } from '@web/modules/profile';
import { useFriendRequestsQuery } from '@web/modules/people/hooks/usePeople';
import { incomingBadge } from '@web/modules/people/model/people';
import { totalUnread, unreadBadge } from '@web/modules/chat/model/unread';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { guardedImport } from './chunkReload';
import { RoutePending } from './RoutePending';

/**
 * Code splitting. The shell, the conversation list (`listPane`) and the home
 * empty state stay in the main chunk, so the first screen after sign-in needs
 * no second request. Every other screen is its own chunk, fetched when the
 * route is first visited. `guardedImport` handles a chunk that a deploy
 * deleted: one reload, see `chunkReload.ts`.
 *
 * Page modules are imported by path here, never through a module's `index.ts`:
 * a barrel that re-exports a page drags it back into the main chunk.
 */
const loadConversationPage = guardedImport(() => import('@web/modules/chat/pages/ConversationPage'));
const loadCallLayer = guardedImport(() => import('@web/modules/calls/components/CallLayer'));

const ConversationPage = lazyRouteComponent(loadConversationPage, 'ConversationPage');
const ConversationInfoPage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/chat/pages/ConversationInfoPage')),
  'ConversationInfoPage',
);
const ProfilePage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/profile/pages/ProfilePage')),
  'ProfilePage',
);
const ContactsLayout = lazyRouteComponent(
  guardedImport(() => import('@web/modules/contacts/components/ContactsLayout')),
  'ContactsLayout',
);
const ContactsPage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/contacts/pages/ContactsPage')),
  'ContactsPage',
);
const MyActivityPage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/analytics/pages/MyActivityPage')),
  'MyActivityPage',
);
const PersonProfilePage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/people/pages/PersonProfilePage')),
  'PersonProfilePage',
);
const BlockedPage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/people/pages/BlockedPage')),
  'BlockedPage',
);
const QrPage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/people/pages/QrPage')),
  'QrPage',
);
const AddByLinkPage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/people/pages/AddByLinkPage')),
  'AddByLinkPage',
);
const JoinByLinkPage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/chat/pages/JoinByLinkPage')),
  'JoinByLinkPage',
);
const FriendRequestsPage = lazyRouteComponent(
  guardedImport(() => import('@web/modules/people/pages/FriendRequestsPage')),
  'FriendRequestsPage',
);

/**
 * Calls must render on every route (the incoming-call dialog), but the screens
 * are only drawn during a call: a chunk of their own, fetched at idle below so
 * it is there before the first ring. `null` while it loads: nothing is on screen
 * yet either way.
 */
const CallLayer = lazy(async () => {
  const module = await loadCallLayer();
  return { default: module.CallLayer };
});

/**
 * Warms the two chunks a signed-in person is most likely to need next, once the
 * shell has painted and the browser is idle: the thread, and the call screens.
 * Not the rest — Statistics or Blocked are rare, and on mobile data a chunk
 * nobody opens is a cost.
 */
function preloadLikelyChunks(): void {
  const run = () => {
    void loadConversationPage().catch(() => undefined);
    void loadCallLayer().catch(() => undefined);
  };
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 3000 });
  else setTimeout(run, 1000);
}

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
  // D-110: one realtime socket for the whole signed-in session. It is held
  // here, by the shell, and NOT by a page: the conversation list and thread
  // unmount on /contacts, /profile and /statistics, and a page-held socket was
  // closed and reopened on every trip through them.
  useChatSocket();
  // FR-3.4, FR-3.10 (D-10, D-181): the presence beat for the whole session, so a person on any page
  // stays "online" to their friends, and the `presence` frames patch the friends-online list
  // whichever screen is open. Both were per-page before presence reached the friends screen.
  usePresenceHeartbeat(auth.status === 'signedIn');
  useFriendsOnlineFeed();
  // FR-14, D-153: calls ride the same socket, and the screens must exist on every route.
  useCallSession();
  // Release #11 C3: the incoming friend-request count, badged on Contacts.
  const incomingRequests = useFriendRequestsQuery('incoming');
  // BUG-018: unread across all conversations, live from the store the socket feeds.
  const unreadTotal = useConversationsStore((state) => totalUnread(state.conversations));
  // D-190: that same total also drives the tab title and the installed app's icon badge, and a
  // live message while the app is in the background becomes an OS notification (opt-in).
  useUnreadSignals(unreadTotal);
  useBackgroundNotifications(auth.status === 'signedIn' ? auth.user.id : null);
  useEffect(preloadLikelyChunks, []);
  if (auth.status !== 'signedIn') return null;

  const displayName = profile.data?.displayName || auth.user.displayName;

  return (
    <>
      <ShellLayout
        user={{ ...auth.user, displayName }}
        onSignOut={() => void auth.signOut()}
        listPane={<ConversationListPage />}
        chatsBadge={unreadBadge(unreadTotal)}
        contactsBadge={incomingBadge(incomingRequests.data?.length ?? 0)}
      >
        <Outlet />
      </ShellLayout>
      <Suspense fallback={null}>
        <CallLayer />
      </Suspense>
    </>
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

/**
 * Contacts, the friend-request inbox and a person's profile share one frame
 * (`ContactsLayout`: the list on the left, the selection on the right). It is a
 * pathless layout route, so no URL changes — `/contacts`, `/friend-requests`
 * and `/u/:userId` keep their paths — but the list stays mounted, with its
 * search text and scroll position, while the selection beside it changes.
 */
const contactsLayoutRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: 'contacts-layout',
  component: ContactsLayout,
});

const contactsRoute = createRoute({
  getParentRoute: () => contactsLayoutRoute,
  path: '/contacts',
  component: ContactsPage,
});

// D-124, D-125: the caller's own activity is the only figures the user web
// shows; the system-wide ones live in the admin app.
const statisticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/statistics',
  component: MyActivityPage,
});

// Old links to the former "Mine" tab keep working: replace, so Back does not
// bounce off this redirect.
const myActivityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/statistics/me',
  component: () => <Navigate to="/statistics" replace />,
});

// Release #11 C3 (D-120): another person's profile, and the friend-request inbox.
const personRoute = createRoute({
  getParentRoute: () => contactsLayoutRoute,
  path: '/u/$userId',
  component: PersonProfilePage,
});

const friendRequestsRoute = createRoute({
  getParentRoute: () => contactsLayoutRoute,
  path: '/friend-requests',
  component: FriendRequestsPage,
});

// The same inbox under the Contacts section's own path, for a link that reads
// `/contacts/requests`.
const contactsRequestsRoute = createRoute({
  getParentRoute: () => contactsLayoutRoute,
  path: '/contacts/requests',
  component: FriendRequestsPage,
});

// FR-1.14: who the caller blocked, with Unblock — a menu entry of the contacts frame.
const contactsBlockedRoute = createRoute({
  getParentRoute: () => contactsLayoutRoute,
  path: '/contacts/blocked',
  component: BlockedPage,
});

// F1 (FR-1.17, D-175): my QR, and scan or paste someone else's — a menu entry of the contacts frame.
const contactsQrRoute = createRoute({
  getParentRoute: () => contactsLayoutRoute,
  path: '/contacts/qr',
  component: QrPage,
});

// F1, F2: what a scanned QR or an opened link lands on. `/add/<token>` resolves a person and
// opens their profile; `/join/<token>` asks before joining a group (D-175, D-176).
const addByLinkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/add/$token',
  component: AddByLinkPage,
});

const joinByLinkRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/join/$token',
  component: JoinByLinkPage,
});

const routeTree = rootRoute.addChildren([
  homeRoute,
  conversationRoute.addChildren([conversationInfoRoute]),
  profileRoute,
  contactsLayoutRoute.addChildren([
    contactsRoute,
    contactsRequestsRoute,
    contactsBlockedRoute,
    contactsQrRoute,
    personRoute,
    friendRequestsRoute,
  ]),
  addByLinkRoute,
  joinByLinkRoute,
  statisticsRoute,
  myActivityRoute,
]);

export const chatRouter = createRouter({
  routeTree,
  // A lazy route shows `RoutePending` only after 300 ms, then for at least
  // 400 ms: a chunk that arrives in time never flashes it, and one that does not
  // never blinks it on and off.
  defaultPendingComponent: RoutePending,
  defaultPendingMs: 300,
  defaultPendingMinMs: 400,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof chatRouter;
  }
}
