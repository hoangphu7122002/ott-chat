import type { Clock } from '@ott/kernel';
import type { HttpHandler, VerifyAccessToken } from '@ott/platform/http';
import type { DeviceRepository } from '@notification/application/ports.js';

/** What every notification HTTP handler needs. The router and responders come from `@ott/platform/http`. */
export interface NotificationHttpDeps {
  readonly devices: DeviceRepository;
  readonly clock: Clock;
  readonly verifyAccessToken: VerifyAccessToken;
}

export type NotificationHttpHandler = HttpHandler<NotificationHttpDeps>;
