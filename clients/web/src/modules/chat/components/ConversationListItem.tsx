import { Link } from '@tanstack/react-router';
import type { ConversationDto } from '@chat/contract/api/conversation';
import { initialsOf, personName } from '@web/modules/chat/model/display-name';

export interface ConversationListItemProps {
  readonly conversation: ConversationDto;
  /** The signed-in user, so a preview they sent can read `You: …`. `null` while unknown. */
  readonly currentUserId?: string | null;
  /** "Now" is injected so every row in one render agrees on what "today" is. */
  readonly now?: Date;
}

/**
 * A direct conversation has no name (GLOSSARY.md "Direct conversation") — it is
 * "named by whoever the other person is", which T10 made renderable as
 * `peerDisplayName`. Three cases, in the order they are tested:
 *
 * - a group: its `name`, or `Unnamed group` when it has none;
 * - a direct conversation with a peer: that peer's name, falling back to the
 *   one `UNKNOWN_PERSON` wording when identity has no profile row for them;
 * - a direct conversation with **no peer at all** (`peerUserId === null`
 *   — nobody else has joined yet): `Direct message`, because there is no person
 *   to be unnamed. This is the only surviving use of the old literal.
 */
function labelFor(conversation: ConversationDto): string {
  if (conversation.kind === 'group') {
    const name = conversation.name?.trim();
    return name !== undefined && name.length > 0 ? name : 'Unnamed group';
  }
  if (conversation.peerUserId === null) return 'Direct message';
  return personName(conversation.peerDisplayName);
}

/**
 * Whether the avatar can take initials. A group always can — `Unnamed group`
 * is still a label, and it is the same two letters for every unnamed group,
 * which is fine because the shape already says "group". A direct row can only
 * when identity gave the peer a name; without one there is nobody to initial
 * and the glyph is the honest answer.
 */
function hasInitials(conversation: ConversationDto): boolean {
  if (conversation.kind === 'group') return true;
  const peer = conversation.peerDisplayName?.trim();
  return peer !== undefined && peer.length > 0;
}

/**
 * Avatar tones. There are no avatar images anywhere in this system, so the
 * colour has to come from the data: same conversation, same colour, forever,
 * on every device — hence a hash of the id rather than an index in the list,
 * which would reshuffle whenever the list is reordered (and it now reorders on
 * every message, since the API sorts by last activity).
 *
 * Written out as whole class strings because Tailwind scans source text: a
 * composed `bg-${hue}-500` would never be generated.
 */
const AVATAR_TONES = [
  'bg-rose-500',
  'bg-orange-500',
  'bg-amber-500',
  'bg-emerald-500',
  'bg-teal-500',
  'bg-sky-500',
  'bg-indigo-500',
  'bg-fuchsia-500',
] as const;

function toneFor(id: string): string {
  // FNV-1a with a final xor-fold. A plain sum-of-char-codes would hand every
  // UUIDv7 in one seeded batch the same tone or two adjacent ones, because they
  // differ only in their last character.
  let hash = 0x811c9dc5;
  for (let index = 0; index < id.length; index += 1) {
    hash = Math.imul(hash ^ id.charCodeAt(index), 0x01000193);
  }
  hash = (hash ^ (hash >>> 15)) >>> 0;
  const tone = AVATAR_TONES[hash % AVATAR_TONES.length];
  return tone ?? AVATAR_TONES[0];
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

const DAY_MS = 86_400_000;

/**
 * The short form a conversation list uses: `14:32` today, `Hôm qua` yesterday,
 * `12/09` before that. Formatted by hand rather than through `Intl`, so the row
 * reads the same whatever locale the browser happens to be set to.
 */
export function formatRowTime(iso: string, now: Date): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';

  const today = startOfDay(now);
  const day = startOfDay(at);

  if (day === today) {
    return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  }
  if (day === today - DAY_MS) return 'Hôm qua';
  return `${String(at.getDate()).padStart(2, '0')}/${String(at.getMonth() + 1).padStart(2, '0')}`;
}

/** Three digits would widen the badge past the avatar it sits opposite. */
function formatUnread(count: number): string {
  return count > 99 ? '99+' : String(count);
}

/** Stands in for a face where there is no name to take initials from at all. */
function PersonGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="h-6 w-6 fill-current">
      <path d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0 2c-4.42 0-8 2.24-8 5v1h16v-1c0-2.76-3.58-5-8-5Z" />
    </svg>
  );
}

export function ConversationListItem({ conversation, currentUserId, now }: ConversationListItemProps) {
  const label = labelFor(conversation);
  const isGroup = conversation.kind === 'group';
  // The glyph exists because a direct row used to have no name to take initials
  // from. It has one now, so it takes initials like a group does and the glyph
  // falls back to what it was built for: nobody we can name.
  const named = hasInitials(conversation);

  // `lastMessageAt`, `lastMessagePreview` and `lastMessageSenderId` are null
  // together, exactly when the caller can see no live message — so one branch
  // decides the whole second line.
  const lastMessageAt = conversation.lastMessageAt;
  const hasActivity = lastMessageAt !== null;
  const time = hasActivity ? formatRowTime(lastMessageAt, now ?? new Date()) : '';

  // The preview arrives ready to render: whitespace collapsed, capped at 120
  // characters, a retracted message already reduced to the same wording
  // `MessageBubble` shows. Nothing here reaches into the body.
  const sentByMe =
    currentUserId !== null &&
    currentUserId !== undefined &&
    conversation.lastMessageSenderId === currentUserId;
  //
  // A group's second line names the sender — `Bình: đã gửi ảnh` — because a
  // group row otherwise gives no clue who is talking. A **direct** row gets no
  // prefix: there are only two people in it and the title already says which.
  // `You: ` wins over both whenever the caller sent it.
  const senderPrefix = sentByMe
    ? 'You: '
    : isGroup && conversation.lastMessageSenderId !== null
      ? `${personName(conversation.lastMessageSenderDisplayName)}: `
      : '';
  const preview = hasActivity ? `${senderPrefix}${conversation.lastMessagePreview ?? ''}` : 'No messages yet';

  const unread = conversation.unreadCount;
  const isUnread = unread > 0;

  return (
    <Link
      to="/c/$conversationId"
      params={{ conversationId: conversation.id }}
      // min-h-tap is the 44px floor from T0; the 48px avatar plus padding puts a
      // real row well above it, but an avatar that fails to paint must not take
      // the touch target down with it.
      className="flex min-h-tap items-center gap-3 px-pane-x py-2.5 hover:bg-surface-hover"
      // Selected state only where the list stays on screen beside the thread —
      // below --breakpoint-panes the list is replaced by the thread, so a
      // highlighted row would only ever be seen flashing on the way out.
      activeProps={{ className: 'panes:bg-surface-selected' }}
    >
      <span
        aria-hidden="true"
        className={[
          'flex h-avatar-lg w-avatar-lg shrink-0 items-center justify-center',
          'text-base font-semibold text-white select-none',
          // A group is a soft square, a direct chat a circle: the shape carries
          // what the literal word "group" used to, without shipping a database
          // field to the user.
          isGroup ? 'rounded-panel' : 'rounded-pill',
          toneFor(conversation.id),
        ].join(' ')}
      >
        {named ? initialsOf(label) : <PersonGlyph />}
      </span>

      <span className="flex min-w-0 flex-1 flex-col justify-center">
        <span className="flex items-baseline gap-2">
          {/* `ellipsis` carries the min-width:0 that makes "Nguyễn Hoàng Phú"
              truncate instead of pushing the time off the row. */}
          <span className="ellipsis flex-1 text-[15px] font-semibold text-text-primary" title={label}>
            {label}
          </span>
          {time ? (
            <time
              dateTime={lastMessageAt ?? undefined}
              className={`shrink-0 text-xs ${isUnread ? 'font-semibold text-accent' : 'text-text-secondary'}`}
            >
              {time}
            </time>
          ) : null}
        </span>

        <span className="flex items-center gap-2">
          <span
            className={[
              'ellipsis flex-1 text-[13px] leading-snug',
              // Unread pulls the preview up to full-strength text — the weight
              // difference is what makes the badge legible at a glance rather
              // than something you have to hunt for.
              isUnread
                ? 'font-semibold text-text-primary'
                : hasActivity
                  ? 'text-text-secondary'
                  : 'text-text-muted italic',
            ].join(' ')}
          >
            {preview}
          </span>
          {isUnread ? (
            <span
              className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-pill bg-badge-bg px-1.5 text-[11px] leading-none font-semibold text-badge-text tabular-nums"
              aria-label={`${unread} unread`}
              data-testid="unread-badge"
            >
              {formatUnread(unread)}
            </span>
          ) : null}
        </span>
      </span>
    </Link>
  );
}
