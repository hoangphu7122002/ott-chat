import type { AppError, Result } from '@ott/kernel';
import {
  authenticate,
  errorResponse,
  okResponse,
  type HttpRequest,
  type HttpResponse,
  type VerifiedCaller,
} from '@ott/platform/http';
import type { RegisterDeviceResponse } from '@notification/contract/api/device.js';
import { registerDevice } from '@notification/application/register-device.js';
import { unregisterDevice } from '@notification/application/unregister-device.js';
import { getPushPreferences, updatePushPreferences } from '@notification/application/push-preferences.js';
import { parsePushPreferencesPatch } from '@notification/domain/push-preferences.js';
import type { NotificationPreferencesDto } from '@notification/contract/api/preferences.js';
import { parseRegisterDeviceBody } from './translate/request.js';
import type { NotificationHttpDeps } from './types.js';

/** Verify the caller, then run. Copied from the other services rather than shared (D-86). */
async function withCaller(
  deps: NotificationHttpDeps,
  request: HttpRequest,
  run: (caller: VerifiedCaller) => Promise<HttpResponse>,
): Promise<HttpResponse> {
  const caller = await authenticate(request, deps.verifyAccessToken);
  if (!caller.ok) return errorResponse(caller.error);
  return run(caller.value);
}

function respondFrom<T>(result: Result<T, AppError>, onOk: (value: T) => HttpResponse): HttpResponse {
  return result.ok ? onOk(result.value) : errorResponse(result.error);
}

/** `POST /devices` (FR-8.5, D-189) — register or refresh the caller's device. 201, idempotent. */
export async function postDevices(deps: NotificationHttpDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const parsed = parseRegisterDeviceBody(request.body);
    if (!parsed.ok) return errorResponse(parsed.error);

    const result = await registerDevice(
      { devices: deps.devices, clock: deps.clock },
      { userId: caller.userId, ...parsed.value },
    );
    return respondFrom(result, () => okResponse({ registered: true } satisfies RegisterDeviceResponse, 201));
  });
}

/**
 * `DELETE /devices/:token` (FR-8.5, D-189) — the caller retires their own device, on sign-out.
 * 204 whether or not it existed: signing out must never fail on this.
 */
export async function deleteDevice(deps: NotificationHttpDeps, request: HttpRequest): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const result = await unregisterDevice(
      { devices: deps.devices, clock: deps.clock },
      { userId: caller.userId, token: request.params['token'] ?? '' },
    );
    return respondFrom(result, () => ({ status: 204 }));
  });
}

/** `GET /notification-preferences` (FR-8.7, D-193) — the caller's settings; the defaults when they never chose. */
export async function getPreferences(
  deps: NotificationHttpDeps,
  request: HttpRequest,
): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) =>
    respondFrom(await getPushPreferences(deps, caller.userId), (value) =>
      okResponse(value satisfies NotificationPreferencesDto),
    ),
  );
}

/**
 * `PUT /notification-preferences` (FR-8.7, D-193) — save the switches the body names (any of
 * `message`, `mention`, `social`, `reaction`, `hideContent`), keep the others, answer with the full
 * set. 400 for an empty body, an unknown key or a non-boolean value.
 */
export async function putPreferences(
  deps: NotificationHttpDeps,
  request: HttpRequest,
): Promise<HttpResponse> {
  return withCaller(deps, request, async (caller) => {
    const patch = parsePushPreferencesPatch(request.body);
    if (!patch.ok) return errorResponse(patch.error);
    return respondFrom(await updatePushPreferences(deps, caller.userId, patch.value), (value) =>
      okResponse(value satisfies NotificationPreferencesDto),
    );
  });
}
