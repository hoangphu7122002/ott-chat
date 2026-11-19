/**
 * Whether a user holds any management role (D-125, D-161), after a change to
 * `identity.account_roles` (D-130). A snapshot: `isAdmin: false` means no role
 * is left. Which role is not said: superadmin powers exist only in identity, so
 * chat and analytics need only "may use admin routes at all".
 */
export interface AdminChangedEvent {
  readonly type: 'AdminChanged';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly userId: string;
  readonly email: string;
  readonly isAdmin: boolean;
}
