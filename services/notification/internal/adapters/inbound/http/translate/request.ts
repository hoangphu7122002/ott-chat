import { z } from 'zod';
import type { AppError, Result } from '@ott/kernel';
import { parseWith } from '@ott/platform/http';

/**
 * Shape only — is this the JSON `POST /devices` expects at all. Whether the token looks like
 * an FCM token, which platforms exist and how long a version may be are the domain's
 * (`createDeviceRegistration`), so they hold for every caller and not just this route.
 */
const registerDeviceBodySchema = z.object({
  token: z.string(),
  platform: z.string(),
  appVersion: z.string().optional(),
});

export const parseRegisterDeviceBody = (
  body: unknown,
): Result<{ token: string; platform: string; appVersion?: string | undefined }, AppError> =>
  parseWith(registerDeviceBodySchema, body);
