import { z } from 'zod';
import type { AppError, Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';
import type { RawDeviceRegistration } from '@notification/domain/device.js';

/**
 * Shape only — is this the JSON `POST /devices` expects at all, for either provider. Whether the
 * token looks like an FCM token, which platforms exist, which hosts a push endpoint may name and
 * how long a version may be are the domain's (`createDeviceRegistration`), so they hold for every
 * caller and not just this route. Strings are capped here so a hostile body is cheap to refuse.
 * Not strict: a browser's `PushSubscription.toJSON()` also carries `expirationTime`, which is ignored.
 */
const registerDeviceBodySchema = z.object({
  provider: z.string().max(20).optional(),
  token: z.string().max(2000).optional(),
  platform: z.string().max(40).optional(),
  appVersion: z.string().max(200).optional(),
  subscription: z
    .object({
      endpoint: z.string().max(4000),
      keys: z.object({ p256dh: z.string().max(1000), auth: z.string().max(1000) }),
    })
    .optional(),
  userAgent: z.string().max(2000).optional(),
});

export const parseRegisterDeviceBody = (body: unknown): Result<RawDeviceRegistration, AppError> =>
  parseWith(registerDeviceBodySchema, body);
