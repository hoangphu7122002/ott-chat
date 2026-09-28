import type { ChatMessage } from '@web/modules/chat/model/types';
import { AVATAR_SHAPE_CLASS, PERSON_GLYPH_PATH, personAvatar } from '@web/shared/model/avatar';
import { MessageAttachment } from './MessageAttachment';
import { MessageFooter } from './MessageFooter';

export interface MessageBubbleProps {
  readonly message: ChatMessage;
  /** Whether this bubble is the signed-in user's own message (right-aligned, ⏳ while sending). */
  readonly isMine: boolean;
  /** Set only for a `sending` message this hook already knows failed — lets the composer offer a retry with the same clientMsgId (FR-3.8). */
  readonly failed?: boolean;
  /** Why the send failed — the server's own words when it refused the message (FR-7.2). */
  readonly failedReason?: string;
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
}

/** `14:32`. 24-hour, which is how Vietnamese clocks are read. */
function timeLabel(createdAt: string): string {
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

/**
 * The avatar beside a run. Every part of it — the hash, the palette, the
 * letters, the shape, the silhouette — is `shared/model/avatar.ts`'s (T17); this file
 * used to own a second hash, a second palette and a *first-two-words* initials
 * function, which is why "Nguyễn Thị Hoàng Phương Thảo Linh" was `NT` here and
 * `NL` in her own conversation row, in a different colour again.
 *
 * Seeded on `senderId`, so the same person is the same colour in this thread,
 * in the list, in the header and in your contacts. A sender's own picture is
 * not on the wire — `MemberDto` carries `displayName` and no `avatarUrl` — so
 * this is always the generated fallback; nothing here has to change when it is.
 */
function RunAvatar({ senderId, name }: { readonly senderId: string; readonly name?: string }) {
  const avatar = personAvatar({ userId: senderId, displayName: name ?? null });

  return (
    <span
      aria-hidden="true"
      className={`flex h-avatar w-avatar shrink-0 select-none items-center justify-center text-[11px] font-semibold text-accent-contrast ${AVATAR_SHAPE_CLASS[avatar.shape]}`}
      style={{ backgroundColor: avatar.color }}
    >
      {avatar.initials ?? (
        // Identity has no profile row for this sender (T10's `null`) — a
        // silhouette says "a person we cannot name" where initials would be a
        // guess. It is the fallback now, not the default it used to be.
        <svg viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
          <path d={PERSON_GLYPH_PATH} />
        </svg>
      )}
    </span>
  );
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
}: MessageBubbleProps) {
  const retracted = message.status === 'sent' && message.retractedAt !== undefined;
  const sending = message.status === 'sending';

  // Outer corners stay round; the ones facing the rest of the run tighten.
  const runCorners = isMine
    ? `${startsRun ? '' : 'rounded-tr-bubble-tight'} ${endsRun ? '' : 'rounded-br-bubble-tight'}`
    : `${startsRun ? '' : 'rounded-tl-bubble-tight'} ${endsRun ? '' : 'rounded-bl-bubble-tight'}`;

  const skin = retracted
    ? 'border border-bubble-retracted-border text-bubble-retracted-text'
    : isMine
      ? 'bg-bubble-self-bg text-bubble-self-text'
      : 'bg-bubble-other-bg text-bubble-other-text';

  const metaTone = retracted
    ? 'text-bubble-retracted-text'
    : isMine
      ? 'text-bubble-self-meta'
      : 'text-bubble-other-meta';

  // `#{seq}` used to live here. It was an internal ordering number printed
  // where every messenger prints a time; the seq stays in the model and never
  // reaches the DOM again. The time shows once per run, on its last message.
  // A refused send shows the server's own words rather than a generic line the
  // reader can do nothing with (main, `bb88071`); `failedReason` is absent for
  // an ordinary network failure, where 'Failed to send' is all there is to say.
  const meta = sending
    ? failed
      ? (failedReason ?? 'Failed to send')
      : 'Sending…'
    : endsRun
      ? timeLabel(message.createdAt)
      : '';

  // The time sits at the corner the reaction pills do NOT use: `MessageFooter`
  // tucks them against the bubble's bottom edge on the outgoing side for your
  // own messages and the incoming side for everyone else's, and a right-aligned
  // time under an outgoing bubble disappears underneath them.

  return (
    <div className={`flex items-end gap-1.5 ${isMine ? 'justify-end' : 'justify-start'}`}>
      {!isMine &&
        (endsRun ? (
          <RunAvatar senderId={message.senderId} {...(avatarName !== undefined && { name: avatarName })} />
        ) : (
          // Keeps every bubble in a run on the same left edge without a second
          // avatar being drawn for each one.
          <span aria-hidden="true" className="w-avatar shrink-0" />
        ))}

      <div
        className={`flex min-w-0 max-w-[min(75%,var(--spacing-bubble-max))] flex-col ${isMine ? 'items-end' : 'items-start'}`}
      >
        {senderName !== undefined && startsRun && !isMine && (
          <span className="ellipsis max-w-full px-bubble-x pb-0.5 text-xs text-text-secondary">
            {senderName}
          </span>
        )}

        <div
          className={`min-w-0 max-w-full rounded-bubble px-bubble-x py-bubble-y text-sm leading-bubble break-words ${skin} ${runCorners}`}
        >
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
            <p className="italic">Message retracted</p>
          ) : (
            message.body !== '' && <p className="whitespace-pre-wrap break-words">{message.body}</p>
          )}
          {meta !== '' && (
            <p
              className={`mt-0.5 text-[11px] leading-none ${isMine ? 'text-left' : 'text-right'} ${metaTone}`}
            >
              {meta}
            </p>
          )}
          {failed && onRetry && (
            <button type="button" onClick={onRetry} className="mt-1 text-xs font-medium underline">
              Retry
            </button>
          )}
          <MessageFooter message={message} isMine={isMine} />
        </div>
      </div>
    </div>
  );
}
