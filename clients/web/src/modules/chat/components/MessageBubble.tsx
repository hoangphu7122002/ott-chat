import { useAiAssistant } from '@web/modules/chat/hooks/useAiAssistant';
import { canAskAi, defaultTargetLang } from '@web/modules/chat/model/ai';
import type { ChatMessage } from '@web/modules/chat/model/types';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';
import { AvatarView } from '@web/shared/components/AvatarView';
import { useAuthContext } from '@web/modules/auth';
import { isEdited } from '@web/modules/chat/model/edit-message';
import { emojiOnlyCount, emojiSizeClass } from '@web/modules/chat/model/emoji';
import { personAvatar } from '@web/shared/model/avatar';
import { useAiResultsStore } from '@web/stores/aiResultsStore';
import { AiAssistantReply } from './AiAssistantReply';
import { MessageAttachment } from './MessageAttachment';
import { MessageBody } from './MessageBody';
import { MessageFooter } from './MessageFooter';
import { LinkPreviewCard } from './LinkPreviewCard';
import { MessageTranslation } from './MessageTranslation';
import { PollMessage } from './PollMessage';
import { ReadIndicator } from './ReadIndicator';
import { ReplyQuote } from './ReplyQuote';
import { SystemLine } from './SystemLine';

export interface MessageBubbleProps {
  readonly message: ChatMessage;
  /** Whether this bubble is the signed-in user's own message (right-aligned, ⏳ while sending). */
  readonly isMine: boolean;
  /** Set only for a `sending` message this hook already knows failed — lets the composer offer a retry with the same clientMsgId (FR-3.8). */
  readonly failed?: boolean;
  /**
   * Why the send failed. A `FailureText`, so the server's own words when it
   * refused the message (FR-7.2) are quoted and this client's own sentence is
   * translated — see `apiErrorText`. The bubble resolves it; it does not decide.
   */
  readonly failedReason?: FailureText;
  /** Absent when retrying cannot help, e.g. the server refused the content. */
  readonly onRetry?: () => void;
  /**
   * Grouping (T3). A "run" is consecutive messages from one sender, close in
   * time. The caller decides where a run starts and ends because only it can
   * see the neighbouring messages; this component only draws the result.
   *
   * The drawing is entirely in the corner radii: the corners facing the rest of
   * the run go to `--radius-bubble-tight`, the outer ones stay at
   * `--radius-bubble`. That contrast *is* the grouping — remove it and tighter
   * spacing alone reads as an accident.
   */
  readonly startsRun?: boolean;
  /** Last message of a run: the one that carries the avatar and the time. */
  readonly endsRun?: boolean;
  /**
   * Shown above the first bubble of an incoming run, in **group** conversations
   * only — a direct conversation has exactly one other person and repeating
   * their name over every run is noise. Omitted when the sender's display name
   * is not known; a UUID is not a name.
   */
  readonly senderName?: string;
  /**
   * The name the run's avatar draws its initials from (T14). Separate from
   * `senderName` because the two answer different questions: a **direct**
   * thread must not label its runs — there are only two people in it and the
   * header already says who — but its avatar should still be initials rather
   * than the "we cannot name this person" silhouette, because by T10 we can.
   *
   * Omitted means the silhouette, even when `senderName` is set: a group run
   * from somebody identity has no profile row for is *labelled* with the one
   * fallback wording, and initials of that wording ("UU") would be a worse lie
   * than the glyph that says "we cannot name this person".
   */
  readonly avatarName?: string;
  /** The sender's uploaded picture, from the members page (QA-1, D-122). Omitted means initials. */
  readonly avatarUrl?: string;
}

/** `14:32`. 24-hour, which is how Vietnamese clocks are read. */
/**
 * `14:32`. `hour12: false` on purpose and in **both** languages: the time under
 * a bubble sits inside the bubble's own width, and `2:32 PM` is a third wider
 * than `14:32` — a 12-hour clock would resize the bubble around it at the
 * narrowest place in the app. Zalo and Messenger both show 24-hour here in
 * Vietnam. The locale is still passed, because it is what decides the
 * separator and the digit shape.
 */
function timeLabel(createdAt: string, locale: string): string {
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
}

/**
 * The avatar beside a run. Every part of it — the hash, the palette, the
 * letters, the shape, the silhouette — is `shared/model/avatar.ts`'s (T17); this file
 * used to own a second hash, a second palette and a *first-two-words* initials
 * function, which is why "Nguyễn Thị Hoàng Phương Thảo Linh" was `NT` here and
 * `NL` in her own conversation row, in a different colour again.
 *
 * Seeded on `senderId`, so the same person is the same colour in this thread,
 * in the list, in the header and in your contacts. The sender's own picture
 * (`MemberDto.avatarUrl`, D-122) is drawn over the fallback when they have one
 * — QA-1: it was on the wire and this still drew initials only.
 */
function RunAvatar({
  senderId,
  name,
  avatarUrl,
}: {
  readonly senderId: string;
  readonly name?: string;
  readonly avatarUrl?: string;
}) {
  const avatar = personAvatar({ userId: senderId, displayName: name ?? null, avatarUrl: avatarUrl ?? null });

  // A sender identity has no profile row for (`initials` is null) gets the
  // silhouette — "a person we cannot name" beats the initials of a fallback wording.
  // A picture that fails to load falls back to the initials, in `AvatarView`.
  return <AvatarView avatar={avatar} size="sm" />;
}

/**
 * Releases #6 and #7 both change what a message looks like — attachments for
 * one, reactions and read state for the other. Rather than have both edit this
 * file, it mounts two components that render nothing today and that each
 * release owns outright: `MessageAttachment` (#6) above the text,
 * `MessageFooter` (#7) below it. Neither release opens this file.
 */
export function MessageBubble({
  message,
  isMine,
  failed = false,
  failedReason,
  onRetry,
  startsRun = true,
  endsRun = true,
  senderName,
  avatarName,
  avatarUrl,
}: MessageBubbleProps) {
  const { t, text, locale } = useI18n();
  const { smartReplyEnabled, requestAsk } = useAiAssistant();
  const askState = useAiResultsStore((state) =>
    message.status === 'sent' ? state.asksByMessage[message.id] : undefined,
  );
  const auth = useAuthContext();
  const selfId = auth.status === 'signedIn' ? auth.user.id : null;
  // D-121, C1: a system message is not a bubble. The thread draws it as a
  // `SystemLine` itself, outside any run (`model/thread-layout.ts`), and this
  // is only the fallback for any other caller (after the hook, never before).
  if (message.kind === 'system') return <SystemLine message={message} />;
  const showQuickAsk = canAskAi(message, smartReplyEnabled) && (askState === undefined || !askState.visible);
  const retracted = message.status === 'sent' && message.retractedAt !== undefined;
  const edited = isEdited(message);
  const sending = message.status === 'sending';

  // 1-3 emoji and nothing else: no bubble, large, like a sticker. Only for a
  // delivered-or-sending text message — a recalled one, a failed send or an
  // attachment keeps its bubble, because the bubble is what carries those states.
  const emojiCount = message.kind === 'text' && !retracted && !failed ? emojiOnlyCount(message.body) : 0;
  const emojiOnly = emojiCount > 0;

  // Outer corners stay round; the ones facing the rest of the run tighten.
  const runCorners = isMine
    ? `${startsRun ? '' : 'rounded-tr-bubble-tight'} ${endsRun ? '' : 'rounded-br-bubble-tight'}`
    : `${startsRun ? '' : 'rounded-tl-bubble-tight'} ${endsRun ? '' : 'rounded-bl-bubble-tight'}`;

  // A message that did not send is drawn **quieter** than one that did, with
  // the red outside the bubble (EVAL D7). It used to be an ordinary accent-blue
  // bubble with the server's reason underneath it in `--color-bubble-self-meta`
  // — pale blue on blue, which reads as metadata, i.e. as if the send had
  // worked. Both reference apps do it this way round: the failed bubble loses
  // its fill, and the marker that says so sits beside it in the danger colour.
  const skin = retracted
    ? 'border border-bubble-retracted-border text-bubble-retracted-text'
    : failed
      ? 'border border-danger/40 bg-bubble-other-bg text-text-secondary'
      : emojiOnly
        ? 'text-text-primary'
        : isMine
          ? 'bg-bubble-self-bg text-bubble-self-text'
          : 'bg-bubble-other-bg text-bubble-other-text shadow-bubble';

  // Over the thread ground (no bubble) the time takes the ground's own muted tone.
  const metaTone =
    retracted || failed
      ? 'text-bubble-retracted-text'
      : emojiOnly
        ? 'text-text-muted'
        : isMine
          ? 'text-bubble-self-meta'
          : 'text-bubble-other-meta';

  // `#{seq}` used to live here. It was an internal ordering number printed
  // where every messenger prints a time; the seq stays in the model and never
  // reaches the DOM again. The time shows once per run, on its last message.
  // A refused send shows the server's own words rather than a generic line the
  // reader can do nothing with (main, `bb88071`); `failedReason` is absent for
  // an ordinary network failure, where 'Failed to send' is all there is to say.
  // The failure reason moved **out** of here and out of the bubble (EVAL D7);
  // what is left inside is the optimistic `Sending…` and the run's time, which
  // is what `bubble(page, body).getByText('Sending…')` in the qa suite reads.
  const meta = sending
    ? failed
      ? ''
      : message.retrying === true
        ? t('bubble.retrying')
        : t('bubble.sending')
    : endsRun
      ? timeLabel(message.createdAt, locale)
      : '';

  // The time sits at the corner the reaction pills do NOT use: `MessageFooter`
  // tucks them against the bubble's bottom edge on the outgoing side for your
  // own messages and the incoming side for everyone else's, and a right-aligned
  // time under an outgoing bubble disappears underneath them.

  return (
    <div
      className={`flex items-end gap-2 ${isMine ? 'justify-end' : 'justify-start'} ${sending ? 'animate-msg-in' : ''}`}
    >
      {!isMine &&
        (endsRun ? (
          <RunAvatar
            senderId={message.senderId}
            {...(avatarName !== undefined && { name: avatarName })}
            {...(avatarUrl !== undefined && { avatarUrl })}
          />
        ) : (
          // Keeps every bubble in a run on the same left edge without a second
          // avatar being drawn for each one.
          <span aria-hidden="true" className="w-avatar shrink-0" />
        ))}

      <div
        className={`flex min-w-0 max-w-[min(70%,var(--spacing-bubble-max))] flex-col ${isMine ? 'items-end' : 'items-start'}`}
      >
        {senderName !== undefined && startsRun && !isMine && (
          <span className="ellipsis max-w-full px-bubble-x pb-0.5 text-xs font-medium text-text-secondary">
            {senderName}
          </span>
        )}

        {/* `relative` is load-bearing: it is the containing block the reaction
            popover is positioned against, so `bottom-full` puts the popover
            above the **bubble** rather than above the footer row inside it —
            which is what had it covering the message it belonged to (D14). */}
        <div
          // No iOS callout (link preview, copy bubble) on a long press: that gesture opens the message menu.
          className={`relative min-w-0 max-w-full break-words [@media(hover:none)]:[-webkit-touch-callout:none] ${
            emojiOnly
              ? `${skin} px-1`
              : `rounded-bubble px-bubble-x py-bubble-y text-base leading-bubble ${skin} ${runCorners}`
          }`}
        >
          {message.status === 'sent' && message.forwarded === true && !retracted && (
            // D-144. Quiet and above the content, the way Zalo and Messenger draw it.
            <p className="mb-0.5 flex items-center gap-1 text-[11px] italic opacity-80">
              <svg
                viewBox="0 0 20 20"
                aria-hidden="true"
                className="size-3 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 4l5 5-5 5M17 9H8a4 4 0 0 0-4 4v2" />
              </svg>
              {t('msg.forwarded')}
            </p>
          )}
          {/* FR-5.7: the quoted original, above whatever this message says. */}
          <ReplyQuote message={message} />
          <MessageAttachment message={message} isMine={isMine} />
          {/*
          FR-5.6: a retracted message "disappears for everyone, **leaving a
          retracted marker**". The marker is the requirement, not a nicety —
          the row keeps its `seq` precisely so history has no hole, and
          rendering nothing would put the hole back in the one place it was
          being avoided.

          The server already sends `body: ''` for a retracted message, so this
          is not what hides the text; it is what stops an empty bubble being
          the only thing the reader gets.
        */}
          {retracted ? (
            <p className="italic">{t('bubble.retracted')}</p>
          ) : message.kind === 'poll' ? (
            <PollMessage message={message} />
          ) : (
            message.body !== '' && (
              <p className={`whitespace-pre-wrap break-words ${emojiOnly ? emojiSizeClass(emojiCount) : ''}`}>
                <MessageBody
                  body={message.body}
                  mentions={message.status === 'sent' ? message.mentions : undefined}
                  isMine={isMine}
                  selfId={selfId}
                />
              </p>
            )
          )}
          {(meta !== '' || edited) && (
            <p
              className={`mt-0.5 flex items-baseline gap-1 text-micro leading-none ${
                isMine ? 'justify-start' : 'justify-end'
              } ${metaTone}`}
            >
              {/* FR-5.12. Shown on every edited message, not only a run's last one:
                  it describes this bubble's words, where the time describes the run. */}
              {edited && message.status === 'sent' && message.editedAt !== undefined && (
                <span
                  data-testid="edited-label"
                  title={t('bubble.editedAt', { time: timeLabel(message.editedAt, locale) })}
                >
                  {t('bubble.edited')}
                </span>
              )}
              {meta !== '' && <span>{meta}</span>}
            </p>
          )}
          <MessageFooter message={message} isMine={isMine} />
        </div>

        {/* FR-5.16: the first link's card, under the bubble. Renders nothing until the server has one. */}
        <LinkPreviewCard message={message} isMine={isMine} />

        {/* OUTSIDE the bubble (EVAL D7): a red marker the reader cannot mistake
            for a timestamp, with the server's own words when it gave any. The
            `Retry` control was an underlined 12px word roughly 34x16 — it is a
            real 44px button now, which is the floor the brief sets. */}
        {failed && (
          <div
            className={`mt-1 flex max-w-full flex-wrap items-center gap-x-2 gap-y-1 ${isMine ? 'justify-end' : 'justify-start'}`}
          >
            <span role="alert" className="flex min-w-0 items-center gap-1 text-micro text-danger">
              <svg viewBox="0 0 16 16" aria-hidden="true" className="size-3.5 shrink-0" fill="currentColor">
                <path d="M8 1.5 15 14H1L8 1.5Zm0 4.2a.75.75 0 0 0-.75.75v2.6a.75.75 0 0 0 1.5 0v-2.6A.75.75 0 0 0 8 5.7Zm0 5.1a.85.85 0 1 0 0 1.7.85.85 0 0 0 0-1.7Z" />
              </svg>
              <span className="min-w-0 break-words">
                {failedReason === undefined ? t('bubble.failed') : text(failedReason)}
              </span>
            </span>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="tap-target inline-flex shrink-0 items-center justify-center rounded-field px-3 text-xs font-semibold text-danger ring-1 ring-danger/40 hover:bg-danger/10"
              >
                {t('bubble.retry')}
              </button>
            )}
          </div>
        )}

        {/* Outside the bubble (E18 FR-10.2 & FR-10.4), above the read receipt: kept out of
            the colored bubble so `bubble()` and `bodiesInThread()` stay anchored to
            the original message paragraph. */}
        <MessageTranslation message={message} isMine={isMine} />
        {showQuickAsk && message.status === 'sent' && (
          <button
            type="button"
            onClick={() => requestAsk(message.id, message.conversationId, defaultTargetLang(locale))}
            className="tap-target mt-1 inline-flex items-center gap-1 rounded-pill border border-hairline bg-panel-bg px-2.5 text-xs font-medium text-accent shadow-panel hover:bg-accent-soft pointer-fine:min-h-7"
          >
            <span>{t('ai.ask.action')}</span>
          </button>
        )}
        <AiAssistantReply message={message} isMine={isMine} />

        {/* Outside the bubble too, and for the same reason (EVAL D9): "Seen by
            Nguyễn Thị Hoàng Phương Thảo Li…" was rendered *inside* it, so the
            bubble was sized by its receipt rather than by its own text and the
            receipt then ellipsised inside the bubble it had widened. It used to
            be `MessageFooter`'s last child; it is a sibling of the bubble now,
            and nothing about when it appears changed. */}
        <ReadIndicator message={message} isMine={isMine} />
      </div>
    </div>
  );
}
