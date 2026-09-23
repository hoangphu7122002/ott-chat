import { Outlet, createRootRoute, createRoute, createRouter } from '@tanstack/react-router';
import { ConversationListPage } from '@web/modules/chat/pages/ConversationListPage';
import { ConversationPage } from '@web/modules/chat/pages/ConversationPage';

/**
 * `/c/:conversationId` is the first URL this app has that names something
 * (ADR-007 §6) — how a conversation is linked to, reopened, and restored after
 * a reload. Code-based routes rather than file-based generation: two routes
 * does not yet need a build-time route tree.
 *
 * Deliberately self-contained: nothing here reaches into `App.tsx` (out of
 * this ticket's file scope — T4 needs it too, so wiring it is T5's job, the
 * same seam discipline as the backend waves). Whoever mounts this renders
 * `<RouterProvider router={chatRouter} />` and nothing else.
 */
const rootRoute = createRootRoute({ component: Outlet });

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

const routeTree = rootRoute.addChildren([conversationListRoute, conversationRoute]);

export const chatRouter = createRouter({ routeTree });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof chatRouter;
  }
}
