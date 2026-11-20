import { useId, useState } from 'react';
import { POLL_LIMITS } from '@chat/contract/api/poll';
import type { SendMessageRequest } from '@chat/contract/api/message';
import { buildPollMessage, checkPollForm } from '@web/modules/chat/model/poll';
import { useI18n } from '@web/shared/i18n';
import { Sheet, primaryButton, secondaryButton } from './info/Sheet';

const FIELD =
  'min-h-tap w-full rounded-field border border-hairline bg-surface-hover px-3 text-sm text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:outline-2 focus-visible:outline-accent';

/**
 * The create-poll form (FR-5.17), opened from the composer. The rules are
 * `model/poll.ts`'s; this draws the fields and hands a valid request to `onCreate`,
 * which is the composer's ordinary send — so optimistic draw, retry and
 * `clientMsgId` behave as for any message.
 */
export function CreatePollDialog({
  onCreate,
  onClose,
}: {
  readonly onCreate: (request: SendMessageRequest) => void;
  readonly onClose: () => void;
}) {
  const { t } = useI18n();
  const ids = useId();
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<readonly string[]>(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [closesAtLocal, setClosesAtLocal] = useState('');

  const values = { question, options, multiple, anonymous, closesAtLocal };
  const check = checkPollForm(values, Date.now());
  // "Nothing typed yet" is obvious from the disabled button; the rest explains why it is.
  const shown = check.issues.filter((issue) => issue !== 'question.empty' && issue !== 'options.tooFew');

  const submit = () => {
    // Re-checked at the click: a close time that was a minute ahead when typed may have passed.
    if (!checkPollForm(values, Date.now()).valid) return;
    onCreate(buildPollMessage(values, crypto.randomUUID()));
    onClose();
  };

  const setOption = (index: number, value: string) =>
    setOptions((current) => current.map((option, at) => (at === index ? value : option)));

  return (
    <Sheet
      title={t('poll.dialog.title')}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={secondaryButton}>
            {t('poll.cancel')}
          </button>
          <button type="button" onClick={submit} disabled={!check.valid} className={primaryButton}>
            {t('poll.create')}
          </button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-q`} className="text-xs font-semibold text-text-secondary">
            {t('poll.question')}
          </label>
          <input
            id={`${ids}-q`}
            value={question}
            maxLength={POLL_LIMITS.maxQuestionChars}
            placeholder={t('poll.question.placeholder')}
            onChange={(event) => setQuestion(event.target.value)}
            className={FIELD}
          />
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-xs font-semibold text-text-secondary">{t('poll.options')}</legend>
          {options.map((option, index) => (
            <div key={index} className="flex items-center gap-2">
              <input
                aria-label={t('poll.option.label', { number: index + 1 })}
                value={option}
                maxLength={POLL_LIMITS.maxOptionChars}
                placeholder={t('poll.option.placeholder', { number: index + 1 })}
                onChange={(event) => setOption(index, event.target.value)}
                className={FIELD}
              />
              {options.length > POLL_LIMITS.minOptions && (
                <button
                  type="button"
                  aria-label={t('poll.option.remove', { number: index + 1 })}
                  title={t('poll.option.remove', { number: index + 1 })}
                  onClick={() => setOptions((current) => current.filter((_, at) => at !== index))}
                  className="tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover"
                >
                  <svg
                    viewBox="0 0 20 20"
                    aria-hidden="true"
                    className="size-4 fill-none stroke-current stroke-2"
                  >
                    <path strokeLinecap="round" d="M5 5l10 10M15 5L5 15" />
                  </svg>
                </button>
              )}
            </div>
          ))}
          {options.length < POLL_LIMITS.maxOptions && (
            <button
              type="button"
              onClick={() => setOptions((current) => [...current, ''])}
              className="min-h-tap self-start rounded-field px-2 text-sm font-semibold text-accent-fg hover:bg-surface-hover"
            >
              + {t('poll.option.add')}
            </button>
          )}
        </fieldset>

        <label className="flex min-h-tap items-center gap-3 text-sm text-text-primary">
          <input type="checkbox" checked={multiple} onChange={(event) => setMultiple(event.target.checked)} />
          {t('poll.multiple')}
        </label>
        <label className="flex min-h-tap items-center gap-3 text-sm text-text-primary">
          <input
            type="checkbox"
            checked={anonymous}
            onChange={(event) => setAnonymous(event.target.checked)}
          />
          {t('poll.anonymous')}
        </label>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${ids}-t`} className="text-xs font-semibold text-text-secondary">
            {t('poll.closesAt')}
          </label>
          <input
            id={`${ids}-t`}
            type="datetime-local"
            value={closesAtLocal}
            onChange={(event) => setClosesAtLocal(event.target.value)}
            aria-describedby={`${ids}-th`}
            className={FIELD}
          />
          <p id={`${ids}-th`} className="text-xs text-text-muted">
            {t('poll.closesAt.hint')}
          </p>
        </div>

        {shown.length > 0 && (
          <ul role="alert" className="flex flex-col gap-0.5 text-xs text-danger">
            {shown.map((issue) => (
              <li key={issue}>{t(`poll.issue.${issue}`)}</li>
            ))}
          </ul>
        )}
        {/* Enter in a text field submits; the footer's button is outside the form. */}
        <button type="submit" hidden />
      </form>
    </Sheet>
  );
}
