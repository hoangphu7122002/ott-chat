import { useMemo } from 'react';
import { isPollClosed } from '@chat/contract/api/poll';
import type { PollDto } from '@chat/contract/api/poll';
import { usePollActions, usePollNow } from '@web/modules/chat/hooks/usePollActions';
import { nameByUserId, personName, UNKNOWN_PERSON_KEY } from '@web/modules/chat/model/display-name';
import { canClosePoll, optionPercent, pollFromRequest } from '@web/modules/chat/model/poll';
import type { ChatMessage, SentMessage } from '@web/modules/chat/model/types';
import { useI18n } from '@web/shared/i18n';
import { useReadStateStore } from '@web/stores/readStateStore';

/**
 * A poll inside its bubble (FR-5.17, D-179): the question, then one button per
 * option with its count and a share bar. The buttons sit on the panel surface
 * whatever the bubble's colour, so their text keeps its contrast in both themes.
 *
 * Who voted is drawn only when the poll carries `voterIds` (a non-anonymous
 * poll), as the option's tooltip. A message still `sending` shows its options
 * and offers no vote; a retracted poll never reaches here (the bubble shows the
 * retracted placeholder).
 */
export function PollMessage({ message }: { readonly message: ChatMessage; readonly isMine?: boolean }) {
  if (message.status === 'sending') {
    return message.poll === undefined ? (
      <Question text={message.body} />
    ) : (
      <PollView question={message.body} poll={pollFromRequest(message.poll)} interactive={false} />
    );
  }
  if (message.poll === undefined) return <Question text={message.body} />;
  return <SentPoll message={message} poll={message.poll} />;
}

function Question({ text }: { readonly text: string }) {
  return <p className="whitespace-pre-wrap break-words font-semibold">{text}</p>;
}

function SentPoll({ message, poll }: { readonly message: SentMessage; readonly poll: PollDto }) {
  const { vote, close, busy, closing, error, viewerId } = usePollActions(message);
  return (
    <PollView
      question={message.body}
      poll={poll}
      interactive
      conversationId={message.conversationId}
      busy={busy}
      onVote={(optionId) => void vote(optionId)}
      {...(canClosePoll(message, viewerId, false) ? { onClose: () => void close(), closing } : {})}
      error={error}
    />
  );
}

interface PollViewProps {
  readonly question: string;
  readonly poll: PollDto;
  readonly interactive: boolean;
  readonly conversationId?: string;
  readonly busy?: boolean;
  readonly onVote?: (optionId: string) => void;
  readonly onClose?: () => void;
  readonly closing?: boolean;
  readonly error?: ReturnType<typeof usePollActions>['error'];
}

function PollView({
  question,
  poll,
  interactive,
  conversationId,
  busy = false,
  onVote,
  onClose,
  closing = false,
  error = null,
}: PollViewProps) {
  const { t, tp, text, locale } = useI18n();
  const now = usePollNow(poll.closesAt);
  const closed = isPollClosed(poll, now);
  const members = useReadStateStore((state) =>
    conversationId === undefined ? undefined : state.membersByConversation[conversationId],
  );
  const former = useReadStateStore((state) =>
    conversationId === undefined ? undefined : state.formerMembersByConversation[conversationId],
  );
  const names = useMemo(() => nameByUserId(members ?? [], former ?? []), [members, former]);
  const unknown = t(UNKNOWN_PERSON_KEY);
  const canVote = interactive && !closed && !busy;

  return (
    <div className="flex min-w-56 flex-col gap-2" data-testid="poll">
      <p className="whitespace-pre-wrap break-words font-semibold">{question}</p>
      <div
        role="group"
        aria-label={t(poll.multiple ? 'poll.group.multiple' : 'poll.group.single', { question })}
        className="flex flex-col gap-1.5"
      >
        {poll.options.map((option) => {
          const percent = optionPercent(option.count, poll.voterCount);
          const voters =
            option.voterIds === undefined || option.voterIds.length === 0
              ? undefined
              : t('poll.voters', {
                  names: option.voterIds.map((id) => personName(names.get(id), unknown)).join(', '),
                });
          return (
            <div key={option.id} className="flex flex-col gap-0.5">
              <button
                type="button"
                aria-pressed={option.mine}
                disabled={!canVote}
                onClick={() => onVote?.(option.id)}
                title={voters}
                aria-label={`${option.text}. ${t('poll.optionCount', { count: option.count, percent })}${
                  voters === undefined ? '' : `. ${voters}`
                }`}
                className={`relative flex min-h-tap w-full items-center justify-between gap-3 overflow-hidden rounded-field border bg-panel-bg px-3 py-1.5 text-left text-sm text-text-primary disabled:cursor-default ${
                  option.mine ? 'border-accent' : 'border-hairline'
                } ${canVote ? 'hover:bg-surface-hover' : ''}`}
              >
                <span
                  aria-hidden="true"
                  className="absolute inset-y-0 left-0 bg-accent-soft"
                  style={{ width: `${percent}%` }}
                />
                <span className="relative flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`flex size-4 shrink-0 items-center justify-center border text-[11px] leading-none ${
                      poll.multiple ? 'rounded-sm' : 'rounded-pill'
                    } ${option.mine ? 'border-accent bg-accent text-accent-contrast' : 'border-hairline'}`}
                  >
                    {option.mine ? '✓' : ''}
                  </span>
                  <span className="break-words">{option.text}</span>
                </span>
                <span className="relative shrink-0 text-xs text-text-secondary">
                  {option.count}
                  {interactive || poll.voterCount > 0 ? ` · ${percent}%` : ''}
                </span>
              </button>
              {voters !== undefined && (
                <p className="px-1 text-micro text-text-secondary" data-testid="poll-voters">
                  {voters}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-micro opacity-90">
        <span>{tp('poll.votes', poll.voterCount)}</span>
        {poll.multiple && <span>· {t('poll.badge.multiple')}</span>}
        {poll.anonymous && <span data-testid="poll-anonymous">· {t('poll.badge.anonymous')}</span>}
        {closed ? (
          <span data-testid="poll-closed">· {t('poll.badge.closed')}</span>
        ) : (
          poll.closesAt !== undefined && (
            <span>
              ·{' '}
              {t('poll.closesAtLabel', {
                time: new Date(poll.closesAt).toLocaleString(locale, {
                  dateStyle: 'short',
                  timeStyle: 'short',
                }),
              })}
            </span>
          )
        )}
      </div>

      {!interactive && <p className="text-micro opacity-90">{t('poll.sendingHint')}</p>}

      {!closed && onClose !== undefined && (
        <button
          type="button"
          onClick={onClose}
          disabled={closing}
          className="min-h-tap self-start rounded-field border border-hairline bg-panel-bg px-3 text-xs font-semibold text-text-secondary hover:bg-surface-hover disabled:opacity-60"
        >
          {closing ? t('poll.closing') : t('poll.close')}
        </button>
      )}

      {error !== null && (
        <p role="alert" className="rounded-field bg-panel-bg px-2 py-1 text-xs text-danger">
          {text(error)}
        </p>
      )}
    </div>
  );
}
