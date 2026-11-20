/**
 * The whole of a profile, as it stands after a change (D-130). Written by the
 * `profiles_outbox` trigger (supabase/migrations/20261029100000_identity_outbox.sql),
 * so sign-up — which happens inside Supabase Auth, not in this service — is
 * covered too.
 *
 * A snapshot, not a diff: a consumer keeps the one with the latest
 * `occurredAt` and ignores older ones, so a duplicate or a late delivery is
 * harmless. Every timestamp is an ISO-8601 string.
 */
export interface ProfileChangedEvent {
  readonly type: 'ProfileChanged';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  readonly createdAt: string;
  /** Set once the account is deleted (NFR-10). The profile is never removed. */
  readonly deletedAt: string | null;
  /** D-173. Optional on the wire: an event from before the toggles reads as true (shown). */
  readonly showReadReceipts?: boolean | undefined;
  /** D-173. As `showReadReceipts`. */
  readonly showLastSeen?: boolean | undefined;
}
