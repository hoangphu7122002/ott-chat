import { assertRoutesAreUnambiguous, type HttpApp, type Route } from '@ott/platform/http';
import { deleteDevice, postDevices } from './handlers.js';
import type { NotificationHttpDeps } from './types.js';

/**
 * notification's HTTP surface (D-189): the devices that may be sent a phone notification.
 * `/api/v1` is the base, and `/devices` the one noun API Gateway routes here
 * (`terraform/live/dev/services.tf`) — the in-app notification list is still read through chat.
 */
const routes: readonly Route<NotificationHttpDeps>[] = [
  { method: 'post', path: '/devices', handler: postDevices },
  { method: 'delete', path: '/devices/:token', handler: deleteDevice },
];

assertRoutesAreUnambiguous(routes);

export const notificationApp: HttpApp<NotificationHttpDeps> = { basePath: '/api/v1', routes };
