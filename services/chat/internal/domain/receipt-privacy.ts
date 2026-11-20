/**
 * FR-3.9, D-173 — who may see whose read receipts. Pure rules over the two
 * `show_read_receipts` flags; chat's stores still **record** every cursor, these
 * only decide what is shown (D-173).
 *
 * WhatsApp's reciprocity: a read position travels between two people only when
 * **both** share receipts. Turning yours off hides your reads *and* hides
 * everyone else's from you.
 */

/** One member's share flag. A user chat has no row for counts as sharing (the default). */
export interface ReceiptSetting {
  readonly userId: string;
  readonly showReadReceipts: boolean;
}

/** May `viewer` see `subject`'s read position? Both share, or no. */
export const mayShowRead = (viewerShows: boolean, subjectShows: boolean): boolean =>
  viewerShows && subjectShows;

/**
 * Who gets the frame for `readerId`'s read position moving: the reader's own
 * devices always (their unread badge), and — only when the reader shares —
 * every other member who also shares.
 *
 * Delivery (`Delivered`) is **not** filtered anywhere: "you still see Sent and
 * Delivered" is the point of the reciprocity rule (D-173).
 */
export const readAudience = (readerId: string, members: readonly ReceiptSetting[]): string[] => {
  const reader = members.find((member) => member.userId === readerId);
  const readerShares = reader?.showReadReceipts ?? true;
  return members
    .filter((member) =>
      member.userId === readerId ? true : mayShowRead(readerShares, member.showReadReceipts),
    )
    .map((member) => member.userId);
};

/** Online / last seen: shown only when **both** people share it (D-173). */
export const mayShowPresence = (viewerShows: boolean, subjectShows: boolean): boolean =>
  viewerShows && subjectShows;
