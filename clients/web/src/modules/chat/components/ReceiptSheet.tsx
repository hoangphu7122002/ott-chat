import type { MemberDto } from '@chat/contract/api/member';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { capped, receiptsFor } from '@web/modules/chat/model/delivery-status';
import { useI18n } from '@web/shared/i18n';
import { Sheet, secondaryButton } from './info/Sheet';

export interface ReceiptSheetProps {
  /** The live roster — `items`, never `formerMembers` (D-163). */
  readonly members: readonly MemberDto[];
  /** The message the sheet is about. */
  readonly seq: number;
  readonly callerId: string;
  readonly onClose: () => void;
}

/**
 * Who has seen, received and not yet received one of your messages (FR-3.7,
 * D-165) — opened by tapping the status line in a group.
 *
 * Three groups of **names, with no times**, and that is a property of the data,
 * not an omission: delivery and read are one cursor per member (D-09), so the
 * app knows *that* a person is past this message and never *when* they got
 * there. WhatsApp's "Message info" shows a time beside each name because it
 * stores a receipt per message per recipient; this app does not. Adding a
 * column of times here would mean inventing them.
 *
 * Every list is capped (`RECEIPT_DETAIL_LIMIT`) so a big group cannot render
 * hundreds of rows in a dialog; the rest is a count. The groups come from
 * `receiptsFor`, the same function the status line is decided by, so the line
 * and the sheet can never disagree.
 */
export function ReceiptSheet({ members, seq, callerId, onClose }: ReceiptSheetProps) {
  const { t } = useI18n();
  const { seen, delivered, pending, hidden } = receiptsFor(members, seq, callerId);
  const total = seen.length + delivered.length + pending.length;
  // "Delivered to N of M" counts everyone whose device has it, readers included:
  // a person who read it has certainly received it.
  const received = seen.length + delivered.length;

  const groups = [
    { key: 'seen', title: t('receipt.group.seen'), people: seen },
    { key: 'delivered', title: t('receipt.group.delivered'), people: delivered },
    { key: 'pending', title: t('receipt.group.pending'), people: pending },
  ] as const;

  return (
    <Sheet
      title={t('receipt.sheetTitle')}
      onClose={onClose}
      footer={
        <button type="button" onClick={onClose} className={secondaryButton}>
          {t('receipt.close')}
        </button>
      }
    >
      <p className="mb-3 text-sm text-text-secondary">
        {t('receipt.deliveredTo', { count: received, total })}
      </p>
      {hidden.length > 0 && (
        <p data-receipt-note="off" className="mb-3 text-xs text-text-muted">
          {t('receipt.offNote', { count: hidden.length })}
        </p>
      )}
      {groups.map(
        (group) =>
          group.people.length > 0 && (
            <section key={group.key} data-receipt-group={group.key} className="mb-4">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-text-muted">
                {group.title} · {group.people.length}
              </h3>
              <ReceiptList people={group.people} />
            </section>
          ),
      )}
    </Sheet>
  );
}

function ReceiptList({ people }: { readonly people: readonly MemberDto[] }) {
  const { t } = useI18n();
  const { shown, hidden } = capped(people);
  return (
    <ul>
      {shown.map((person) => (
        <li key={person.userId} className="ellipsis py-1.5 text-sm text-text-primary">
          {personName(person.displayName, t(UNKNOWN_PERSON_KEY))}
        </li>
      ))}
      {hidden > 0 && (
        <li className="py-1.5 text-sm text-text-muted">{t('receipt.more', { count: hidden })}</li>
      )}
    </ul>
  );
}
