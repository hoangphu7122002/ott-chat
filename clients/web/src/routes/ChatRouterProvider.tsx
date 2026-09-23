import { RouterProvider } from '@tanstack/react-router';
import { chatRouter } from './router';

/**
 * The one thing whoever wires this in (T5) needs to render: no props, because
 * the router owns its own route tree. "Mount chat" should be one line, the
 * same rule the dev-server side of T5 already holds itself to.
 */
export function ChatRouterProvider() {
  return <RouterProvider router={chatRouter} />;
}
