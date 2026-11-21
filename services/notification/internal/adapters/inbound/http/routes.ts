import { assertRoutesAreUnambiguous, type HttpApp, type Route } from '@ott/platform/http';
import { deleteDevice, getPreferences, postDevices, putPreferences } from './handlers.js';
import type { NotificationHttpDeps } from './types.js';

/**
 * notification's HTTP surface (D-189, D-193): the devices that may be sent a phone notification, and
 * what the person wants one for. `/api/v1` is the base, and `/devices` and `/notification-preferences`
 * the nouns API Gateway routes here (`terraform/live/dev/services.tf`) — the in-app notification list is still read through chat.
 */
const routes: readonly Route<NotificationHttpDeps>[] = [
  { method: 'post', path: '/devices', handler: postDevices },
  { method: 'delete', path: '/devices/:token', handler: deleteDevice },
  // D-193 — what the caller wants a phone notification for.
  { method: 'get', path: '/notification-preferences', handler: getPreferences },
  { method: 'put', path: '/notification-preferences', handler: putPreferences },
];

assertRoutesAreUnambiguous(routes);

export const notificationApp: HttpApp<NotificationHttpDeps> = { basePath: '/api/v1', routes };
