import { RouterProvider } from '@tanstack/react-router';
import { chatRouter } from './router';
import { locationAfterSessionEnd } from './sessionEndLocation';

/**
 * The one thing `App.tsx` needs to render: no props, because the router owns
 * its own route tree. "Mount chat" is one line here, the same rule the
 * dev-server side of T5 holds itself to. The name predates `/profile` and
 * `/contacts` joining the same router — it still mounts the one signed-in app,
 * not chat alone.
 */
export function ChatRouterProvider() {
  return <RouterProvider router={chatRouter} />;
}

/**
 * On a session end in this tab, moves the address bar to `/` (Q-8). A replace,
 * not a push, so Back does not return to the previous user's conversation.
 * Through the router's own history, so the router sees the change when it
 * mounts again for the next user.
 */
export async function leaveEndedSessionLocation(): Promise<void> {
  const next = locationAfterSessionEnd(chatRouter.history.location.href);
  if (next !== null) chatRouter.history.replace(next);
}
