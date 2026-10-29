/**
 * One user's block of another, after a change (D-120, D-130). A snapshot of the
 * pair: `deletedAt` null means the block is in force, set means it was lifted.
 * `chat` keeps a copy to refuse direct conversations and messages across it.
 */
export interface BlockChangedEvent {
  readonly type: 'BlockChanged';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly blockerId: string;
  readonly blockedId: string;
  readonly deletedAt: string | null;
}
