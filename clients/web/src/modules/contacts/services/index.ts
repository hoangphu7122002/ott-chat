import { createServiceAdapter } from '@web/api';
import {
  createMockContactsService,
  createRealContactsService,
} from '@web/modules/contacts/services/contactsService';
import type { ContactsService } from '@web/modules/contacts/services/contactsService';

/**
 * Which implementation the app calls, picked by `USE_MOCK_IDENTITY` (ADR-007 §4).
 * Both are built from `@identity/contract/api/{contact,user-search}`, so this is
 * the only place a hook needs to know the flag exists.
 */
export const contactsService: ContactsService = createServiceAdapter(
  { mock: createMockContactsService, real: createRealContactsService },
  { featureFlagKey: 'USE_MOCK_IDENTITY' },
);

export type { ContactsService } from '@web/modules/contacts/services/contactsService';
export {
  createMockContactsService,
  createRealContactsService,
} from '@web/modules/contacts/services/contactsService';
