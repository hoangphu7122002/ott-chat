import type { AccountDeletedEvent } from './account-deleted.js';
import type { AdminChangedEvent } from './admin-changed.js';
import type { BlockChangedEvent } from './block-changed.js';
import type { FriendshipChangedEvent } from './friendship-changed.js';
import type { ProfileChangedEvent } from './profile-changed.js';

/** Everything identity publishes. Published from `identity.outbox` (D-130). */
export type IdentityEvent =
  ProfileChangedEvent | AdminChangedEvent | BlockChangedEvent | FriendshipChangedEvent | AccountDeletedEvent;
