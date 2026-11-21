import type { Clock } from '@ott/kernel';
import type { HttpHandler, VerifyAccessToken } from '@ott/platform/http';
import type { DeviceRepository, PreferenceRepository } from '@notification/application/ports.js';

/** What every notification HTTP handler needs. The router and responders come from `@ott/platform/http`. */
export interface NotificationHttpDeps {
  readonly devices: DeviceRepository;
  /** D-193 — what the caller wants a phone notification for. */
  readonly preferences: PreferenceRepository;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type NotificationHttpHandler = HttpHandler<NotificationHttpDeps>;
