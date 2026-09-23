import { createServiceAdapter } from '@web/api';
import {
  createMockProfileService,
  createRealProfileService,
} from '@web/modules/profile/services/profileService';
import type { ProfileService } from '@web/modules/profile/services/profileService';

/**
 * Which implementation the app calls, picked by `USE_MOCK_IDENTITY` (ADR-007 §4).
 * Both are built from `@identity/contract/api/profile`, so this is the only place
 * a hook needs to know the flag exists.
 */
export const profileService: ProfileService = createServiceAdapter(
  { mock: createMockProfileService, real: createRealProfileService },
  { featureFlagKey: 'USE_MOCK_IDENTITY' },
);

export type { ProfileService } from '@web/modules/profile/services/profileService';
export {
  createMockProfileService,
  createRealProfileService,
} from '@web/modules/profile/services/profileService';
