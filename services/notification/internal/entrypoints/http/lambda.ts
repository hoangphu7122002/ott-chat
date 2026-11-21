import { systemClock } from '@ott/kernel';
import { verifyAccessToken } from '@ott/platform';
import { db } from '@ott/platform/postgres';
import { createDeviceRepository } from '@notification/adapters/outbound/store/device-repository.js';
import { createPreferenceRepository } from '@notification/adapters/outbound/store/preference-repository.js';
import { createHandler } from './main.js';

/**
 * What AWS actually invokes for `/api/v1/devices` (D-189) and `/api/v1/notification-preferences` (D-193). Separate from `main.ts` so the
 * handler factory stays unit-testable with fakes: importing this module opens a database
 * connection and reads the JWT settings, and a test should not have to.
 *
 * Built once per container, at module load (AGENTS rule 8).
 */
export const handler = createHandler({
  devices: createDeviceRepository(db),
  preferences: createPreferenceRepository(db),
  clock: systemClock,
  verifyAccessToken,
});
