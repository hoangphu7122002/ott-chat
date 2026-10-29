/**
 * Whether a user is an administrator of the system (D-125), after a change to
 * `identity.admins` (D-130). A snapshot: `isAdmin: false` is a revocation.
 */
export interface AdminChangedEvent {
  readonly type: 'AdminChanged';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly userId: string;
  readonly email: string;
  readonly isAdmin: boolean;
}
