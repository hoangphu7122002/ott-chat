import { useCallback, useEffect, useRef } from 'react';
import { Link } from '@tanstack/react-router';
import type { ConversationDto } from '@chat/contract/api/conversation';
import { AvatarView } from '@web/shared/components/AvatarView';
import { conversationAvatar } from '@web/modules/chat/model/avatar';
import { UNKNOWN_PERSON_KEY, personName } from '@web/modules/chat/model/display-name';
import { oneLinePreview } from '@web/modules/chat/model/preview';
import { rowSystemNames, systemLineText } from '@web/modules/chat/model/system-line';
import { badgeIsLoud, isMarkedUnread, isMuted, isPinned } from '@web/modules/chat/model/message-actions';
import {
  ConversationRowMenu,
  MuteGlyph,
  PinGlyph,
  RowMenuButton,
  useRowMenuTrigger,
} from './ConversationRowMenu';
import { nameByUserId } from '@web/modules/chat/model/display-name';
import { useReadStateStore } from '@web/stores/readStateStore';
import { useI18n } from '@web/shared/i18n';
import type { I18n } from '@web/shared/i18n';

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
function labelFor(conversation: ConversationDto, t: I18n['t']): string {
  if (conversation.kind === 'group') {
    const name = conversation.name?.trim();
    return name !== undefined && name.length > 0 ? name : t('row.unnamedGroup');
  }
  if (conversation.peerUserId === null) return t('row.directMessage');
  return personName(conversation.peerDisplayName, t(UNKNOWN_PERSON_KEY));
}

/**
 * The avatar is `shared/model/avatar.ts`'s answer and nothing else (T17): one hash,
 * one palette, one seed and one shape for the whole client. A **direct** row is
 * an avatar of its *peer* — seeded on `peerUserId`, not on `conversation.id` —
 * which is what makes this row the same colour and the same two letters as the
 * same person's messages, her thread header and her contact row.
 */

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

const DAY_MS = 86_400_000;

/**
 * The short form a conversation list uses: `14:32` today, *Yesterday* /
 * `Hôm qua` yesterday, `12/09` before that.
 *
 * **The numbers are still formatted by hand, and only the word is translated
 * (T22).** The original comment here said "so the row reads the same whatever
 * locale the browser happens to be set to", and that reasoning survives a
 * second language intact — it is about *layout*, not about language:
 *
 * - This column sits opposite a title that ellipsises, in a row that is tight
 *   at 390px. `Intl.DateTimeFormat` at `en-US` gives `2:32 PM` and `9/12/2025`
 *   where `vi-VN` gives `14:32` and `12/09/2025` — different widths, a 12-hour
 *   clock on one side only, and a day/month order that *swaps*. A date that
 *   reads `09/12` in English and `12/09` in Vietnamese for the same day is not
 *   a translation, it is two different dates.
 * - `HH:mm` and `dd/MM` are what both Zalo and Messenger show in Vietnam, and
 *   they are unambiguous to an English reader in a row this narrow.
 *
 * So the format is a layout decision and stays here; `Hôm qua` was a *language*
 * decision sitting in the middle of it, and that one moved to the catalogue.
 * `Intl` does the work where the answer really is locale-shaped — the numbers
 * on the statistics screen, which have room to be long.
 */
export function formatRowTime(iso: string, now: Date, yesterday: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';

  const today = startOfDay(now);
  const day = startOfDay(at);

  if (day === today) {
    return `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  }
  if (day === today - DAY_MS) return yesterday;
  return `${String(at.getDate()).padStart(2, '0')}/${String(at.getMonth() + 1).padStart(2, '0')}`;
}

/** Three digits would widen the badge past the avatar it sits opposite. */
function formatUnread(count: number): string {
  return count > 99 ? '99+' : String(count);
}

export function ConversationListItem({ conversation, currentUserId, now }: ConversationListItemProps) {
  const { t, tp } = useI18n();
  const label = labelFor(conversation, t);
  // D-121, C1: a group change as the newest message is formatted here, with
  // the reader's strings and whatever names this client already holds. No
  // request per row. The members page is only there once the thread has been
  // opened, and the actor's name is always on the row.
  const knownMembers = useReadStateStore((state) => state.membersByConversation[conversation.id]);
  const knownFormer = useReadStateStore((state) => state.formerMembersByConversation[conversation.id]);
  const isGroup = conversation.kind === 'group';
  const avatar = conversationAvatar(conversation);

  // `lastMessageAt`, `lastMessagePreview` and `lastMessageSenderId` are null
  // together, exactly when the caller can see no live message — so one branch
  // decides the whole second line.
  const lastMessageAt = conversation.lastMessageAt;
  const hasActivity = lastMessageAt !== null;
  const time = hasActivity ? formatRowTime(lastMessageAt, now ?? new Date(), t('row.yesterday')) : '';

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
  //
  // The prefix and the body are one catalogue string rather than a prefix glued
  // to a preview: "You: " with its trailing space was a fragment of a sentence,
  // and a language that puts the colon elsewhere had nowhere to say so.
  const previewText = conversation.lastMessagePreview ?? '';
  const system = conversation.lastMessageSystem;
  // A system line is a sentence about the group, so it takes no
  // "<sender>:" / "You:" prefix (D-121). It already names the actor.
  const rawPreview = !hasActivity
    ? t('row.noMessages')
    : system !== undefined
      ? systemLineText(
          system,
          {
            me: currentUserId ?? '',
            names: rowSystemNames(conversation, nameByUserId(knownMembers ?? [], knownFormer ?? [])),
            unknown: t('group.someone'),
          },
          { t, tp },
        )
      : sentByMe
        ? t('row.previewFromYou', { text: previewText })
        : isGroup && conversation.lastMessageSenderId !== null
          ? t('row.previewFromSender', {
              name: personName(conversation.lastMessageSenderDisplayName, t(UNKNOWN_PERSON_KEY)),
              text: previewText,
            })
          : previewText;
  // One line, always: collapses stray newlines and bounds the string (the CSS
  // ellipsis only hides the overflow, it does not shorten the text).
  const preview = oneLinePreview(rawPreview);

  const unread = conversation.unreadCount;
  // FR-2.11: a manual flag reads as unread (bold) until the thread is opened.
  const markedUnread = isMarkedUnread(conversation);
  const isUnread = unread > 0 || markedUnread;
  // FR-5.13: the server derives this from the unread messages, so it clears when they are read.
  const mentioned = conversation.hasUnreadMention === true;
  // Chat extras (D-144). A muted row keeps its exact count and shows it quietly.
  const pinned = isPinned(conversation);
  const muted = isMuted(conversation);
  const loud = badgeIsLoud(conversation);

  const { open: menuOpen, setOpen: setMenuOpen, handlers: menuTrigger } = useRowMenuTrigger();
  const closeMenu = useCallback(() => setMenuOpen(false), [setMenuOpen]);
  const rowRef = useRef<HTMLDivElement | null>(null);
  const menuWasOpen = useRef(false);
  // Closing the menu puts the keyboard back on the row it came from.
  useEffect(() => {
    if (menuWasOpen.current && !menuOpen) rowRef.current?.querySelector('a')?.focus();
    menuWasOpen.current = menuOpen;
  }, [menuOpen]);

  return (
    <div ref={rowRef} className="group/row relative">
      <Link
        to="/c/$conversationId"
        params={{ conversationId: conversation.id }}
        // `min-h-row` is the 72px (Compact: 64px) row of one continuous list; it is
        // also what keeps the touch target above 44px if an avatar fails to paint.
        className="flex min-h-row items-center gap-3 px-pane-x py-2 hover:bg-surface-hover"
        // Selected state only where the list stays on screen beside the thread —
        // below --breakpoint-panes the list is replaced by the thread, so a
        // highlighted row would only ever be seen flashing on the way out.
        activeProps={{ className: 'panes:bg-surface-selected' }}
        {...menuTrigger}
      >
        {/* A group is a soft square, a direct chat a circle: the shape carries what
            the literal word "group" used to, without shipping a database field to
            the user. The picture hides itself on error and the initials come back. */}
        <AvatarView avatar={avatar} size="lg" />

        <span className="flex min-w-0 flex-1 flex-col justify-center">
          <span className="flex items-baseline gap-2">
            {/* `ellipsis` carries the min-width:0 that makes "Nguyễn Hoàng Phú"
                truncate instead of pushing the time off the row. */}
            {/* Bold only when there is something unread, so weight carries the
                state next to the badge's number (never colour alone). */}
            <span
              className={`ellipsis flex-1 text-base text-text-primary ${isUnread ? 'font-bold' : 'font-medium'}`}
              title={label}
            >
              {label}
            </span>
            {pinned && (
              <span className="shrink-0 self-center text-text-muted">
                <PinGlyph className="size-3.5" />
                <span className="sr-only">{t('row.pinned')}</span>
              </span>
            )}
            {conversation.left === true && (
              // D-163: read-only thread of a group the caller is out of.
              <span className="shrink-0 self-center text-xs text-text-muted">{t('row.left')}</span>
            )}
            {muted && (
              <span className="shrink-0 self-center text-text-muted">
                <MuteGlyph className="size-3.5" />
                <span className="sr-only">{t('row.muted')}</span>
              </span>
            )}
            {time ? (
              <time
                dateTime={lastMessageAt ?? undefined}
                className={`shrink-0 text-xs ${isUnread ? 'font-semibold text-accent-fg' : 'text-text-secondary'}`}
              >
                {time}
              </time>
            ) : null}
          </span>

          <span className="flex items-center gap-2">
            <span
              className={[
                'ellipsis flex-1 text-sm leading-snug',
                // Unread pulls the name to bold and the preview up to
                // full-strength text — the weight difference is what makes the
                // badge legible at a glance rather than something to hunt for.
                isUnread
                  ? 'font-medium text-text-primary'
                  : hasActivity
                    ? 'text-text-secondary'
                    : 'text-text-muted italic',
              ].join(' ')}
            >
              {preview}
            </span>
            {mentioned ? (
              // FR-5.13. Always the loud style, muted or not: being named is the one thing mute
              // should not hide. A glyph in the accent fill — a different shape and colour from
              // the red count beside it, so the two never read as one number.
              <span
                className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-pill bg-accent px-1.5 text-micro leading-none font-bold text-accent-contrast"
                role="img"
                aria-label={t('row.mention')}
                title={t('row.mention')}
                data-testid="mention-badge"
              >
                @
              </span>
            ) : null}
            {markedUnread && unread === 0 ? (
              <span
                role="img"
                aria-label={t('row.markedUnread')}
                title={t('row.markedUnread')}
                className="size-2.5 shrink-0 rounded-pill bg-accent"
                data-testid="marked-unread-dot"
              />
            ) : null}
            {unread > 0 ? (
              <span
                className={`flex h-5 min-w-5 shrink-0 items-center justify-center rounded-pill px-1.5 text-micro leading-none font-semibold tabular-nums ${
                  loud ? 'bg-badge-bg text-badge-text' : 'bg-surface-hover text-text-secondary'
                }`}
                aria-label={t('row.unread', { count: unread })}
                data-testid="unread-badge"
              >
                {formatUnread(unread)}
              </span>
            ) : null}
          </span>
        </span>
      </Link>
      <RowMenuButton expanded={menuOpen} onOpen={() => setMenuOpen(true)} />
      {menuOpen && <ConversationRowMenu conversation={conversation} onClose={closeMenu} />}
    </div>
  );
}
