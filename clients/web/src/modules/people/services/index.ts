import { createServiceAdapter } from '@web/api';
import { createMockPeopleService } from './peopleService.mock';
import { createRealPeopleService } from './peopleService.real';
import type { PeopleService } from './peopleService';

/**
 * Which implementation the app calls, picked by `USE_MOCK_IDENTITY` (ADR-007 §4).
 * A module constant, so every screen shares one mock and its friend-request state.
 */
export const peopleService: PeopleService = createServiceAdapter(
  { mock: () => createMockPeopleService(), real: () => createRealPeopleService() },
  { featureFlagKey: 'USE_MOCK_IDENTITY' },
);

export type { PeopleService } from './peopleService';
export { createMockPeopleService } from './peopleService.mock';
export { createRealPeopleService } from './peopleService.real';
