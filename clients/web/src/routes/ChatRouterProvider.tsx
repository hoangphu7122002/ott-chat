import { RouterProvider } from '@tanstack/react-router';
import { chatRouter } from './router';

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
