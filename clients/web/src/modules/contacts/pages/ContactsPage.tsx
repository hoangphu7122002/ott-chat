import { useI18n } from '@web/shared/i18n';
import { EmptyState } from '@web/shared/ui';

/**
 * `/contacts` — what the right-hand pane says when nobody is selected.
 *
 * Thin view (ADR-007 §1): the list itself — the contact query, search, adding
 * and the menu — lives in `ContactsLayout`, because it must stay mounted (with
 * its search text and scroll position) while the route beside it changes from
 * nothing to a person to the friend-request inbox. Below 48rem of pane the
 * layout hides this pane at `/contacts`, so on a phone the list is the page.
 */
export function ContactsPage() {
  const { t } = useI18n();

  return (
    <div className="my-auto">
      <EmptyState
        illustration="contacts"
        message={t('contacts.selectPrompt')}
        hint={t('contacts.selectHint')}
      />
    </div>
  );
}
