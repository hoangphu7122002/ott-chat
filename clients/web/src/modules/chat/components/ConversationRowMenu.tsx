import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import type { ConversationDto, UpdateConversationPreferencesRequest } from '@chat/contract/api/conversation';
import { useI18n } from '@web/shared/i18n';
import { ConfirmDialog } from '@web/shared/feedback/ConfirmDialog';
import { useConversationPreferences } from '@web/modules/chat/hooks/useConversationPreferences';
import { useDeleteConversation } from '@web/modules/chat/hooks/useDeleteConversation';
import { conversationLabel } from '@web/modules/chat/model/conversation-label';
import { isArchived, isMarkedUnread, isMuted, isPinned } from '@web/modules/chat/model/message-actions';

/** A touch has to rest this long on a row to open its menu — the same as the reaction picker's. */
const LONG_PRESS_MS = 450;

/**
 * What opens a conversation row's menu (FR-2.8, D-144): a **right click or the
 * keyboard's menu key** (both arrive as `contextmenu`), a **long press** on
 * touch, and the **… button** the row shows on hover and keyboard focus. The
 * row is a link, so a long press must not also follow it: `onClick` swallows
 * the one click that ends a press that opened the menu.
 *
 * Returns the handlers to spread on the row's link, and the open state.
 */
export function useRowMenuTrigger() {
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fired = useRef(false);

  useEffect(() => () => clearTimeout(timer.current), []);

  const cancel = useCallback(() => clearTimeout(timer.current), []);

  const handlers = {
    onContextMenu: (event: ReactMouseEvent) => {
      event.preventDefault();
      setOpen(true);
    },
    onPointerDown: (event: ReactPointerEvent) => {
      // A mouse has the context menu and the button; only a finger or a pen long-presses.
      if (event.pointerType === 'mouse') return;
      fired.current = false;
      timer.current = setTimeout(() => {
        fired.current = true;
        setOpen(true);
      }, LONG_PRESS_MS);
    },
    onPointerUp: cancel,
    onPointerLeave: cancel,
    onPointerCancel: cancel,
    onClick: (event: ReactMouseEvent) => {
      if (fired.current) {
        fired.current = false;
        event.preventDefault();
      }
    },
  };

  return { open, setOpen, handlers };
}

/**
 * The menu itself: Pin / Unpin, Mute / Unmute and Delete conversation (BUG-010).
 * A `role="menu"` of three buttons, 44px each, the first focused on open; ↑ ↓
 * move, Escape and a press outside close, and a refusal from the server (the
 * pin limit) is shown inside it rather than lost. Delete asks first — it clears
 * the caller's history, which has no undo — in a dialog that lives inside this
 * component, so closing the menu is also what dismisses it. Positioned against
 * the row (`relative` on the wrapper).
 */
export function ConversationRowMenu({
  conversation,
  onClose,
}: {
  readonly conversation: ConversationDto;
  readonly onClose: () => void;
}) {
  const { t, text } = useI18n();
  const { change, pending, error, clearError } = useConversationPreferences();
  const deletion = useDeleteConversation();
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pinned = isPinned(conversation);
  const muted = isMuted(conversation);
  const archived = isArchived(conversation);
  const markedUnread = isMarkedUnread(conversation);

  useEffect(() => {
    rootRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const closeOnOutside = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) onClose();
    };
    document.addEventListener('pointerdown', closeOnOutside);
    return () => document.removeEventListener('pointerdown', closeOnOutside);
  }, [onClose]);

  const choose = async (update: UpdateConversationPreferencesRequest) => {
    clearError();
    if (await change(conversation.id, update)) onClose();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (confirmingDelete) return; // the dialog owns the keyboard while it is open
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = Array.from(rootRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? []);
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
    items[(next + items.length) % items.length]?.focus();
  };

  const item =
    'flex h-tap w-full items-center gap-2 rounded-field px-3 text-left text-sm font-medium text-text-primary hover:bg-surface-hover disabled:opacity-60 panes:h-9';

  return (
    // `contents`: the wrapper only exists so a press inside the dialog still counts as
    // "inside" for the outside-press close; the menu keeps its own absolute box.
    <div ref={rootRef} className="contents">
      <div
        role="menu"
        aria-label={t('row.menu')}
        onKeyDown={onKeyDown}
        className="absolute right-2 top-full z-20 mt-0.5 flex w-56 flex-col rounded-panel bg-panel-bg p-1 shadow-popover ring-1 ring-hairline"
      >
        <button
          type="button"
          role="menuitem"
          disabled={pending !== null}
          onClick={() => void choose({ pinned: !pinned })}
          className={item}
        >
          <PinGlyph className="size-4 shrink-0 text-text-secondary" />
          {pinned ? t('row.unpin') : t('row.pin')}
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={pending !== null}
          onClick={() => void choose({ muted: !muted })}
          className={item}
        >
          <MuteGlyph className="size-4 shrink-0 text-text-secondary" />
          {muted ? t('row.unmute') : t('row.mute')}
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={pending !== null}
          onClick={() => void choose({ markedUnread: !markedUnread })}
          className={item}
          data-testid="row-menu-mark-unread"
        >
          <UnreadGlyph className="size-4 shrink-0 text-text-secondary" />
          {markedUnread ? t('row.markRead') : t('row.markUnread')}
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={pending !== null}
          onClick={() => void choose({ archived: !archived })}
          className={item}
          data-testid="row-menu-archive"
        >
          <ArchiveGlyph className="size-4 shrink-0 text-text-secondary" />
          {archived ? t('row.unarchive') : t('row.archive')}
        </button>
        <button
          type="button"
          role="menuitem"
          disabled={pending !== null}
          onClick={() => {
            clearError();
            deletion.clearError();
            setConfirmingDelete(true);
          }}
          className={`${item} text-danger`}
          data-testid="row-menu-delete"
        >
          <TrashGlyph className="size-4 shrink-0" />
          {t('row.delete')}
        </button>
        {error !== null && (
          <p role="alert" className="px-3 py-1.5 text-xs text-danger">
            {text(error)}
          </p>
        )}
      </div>
      {confirmingDelete && (
        <ConfirmDialog
          title={t('row.delete.confirmTitle', { name: conversationLabel(conversation, t) })}
          body={t('row.delete.confirmBody')}
          confirmLabel={t('row.delete.confirmLabel')}
          cancelLabel={t('group.cancel')}
          pending={deletion.pending}
          error={deletion.error === null ? null : text(deletion.error)}
          testIds={{ confirm: 'row-delete-confirm' }}
          onConfirm={() => {
            void deletion.remove(conversation.id).then((ok) => {
              if (ok) onClose();
            });
          }}
          onCancel={() => setConfirmingDelete(false)}
        />
      )}
    </div>
  );
}

/** The … button: hidden until the row is hovered or something inside it has focus, always reachable by keyboard. */
export function RowMenuButton({
  expanded,
  onOpen,
}: {
  readonly expanded: boolean;
  readonly onOpen: () => void;
}) {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-haspopup="menu"
      aria-expanded={expanded}
      aria-label={t('row.menu')}
      onClick={onOpen}
      // `pointer-events-none` until the row is hovered or focused: an invisible
      // 44px target sitting over a row's time and badge would otherwise eat the
      // tap that is meant to open the conversation, on a touch screen.
      className="tap-target pointer-events-none absolute right-1 top-1/2 flex -translate-y-1/2 items-center justify-center rounded-pill bg-panel-bg/90 text-text-secondary opacity-0 shadow-popover ring-1 ring-hairline hover:bg-surface-hover focus-visible:pointer-events-auto focus-visible:opacity-100 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-focus-within/row:pointer-events-auto group-focus-within/row:opacity-100 aria-expanded:pointer-events-auto aria-expanded:opacity-100"
    >
      <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4" fill="currentColor">
        <circle cx="4.5" cy="10" r="1.5" />
        <circle cx="10" cy="10" r="1.5" />
        <circle cx="15.5" cy="10" r="1.5" />
      </svg>
    </button>
  );
}

/** Row markers (also used in the menu). Inline, because the brief forbids an icon package. */
export function PinGlyph({ className }: { readonly className: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7.5 3h5l-.8 4.2L14.5 10H5.5l2.8-2.8L7.5 3ZM10 10v7" />
    </svg>
  );
}

export function ArchiveGlyph({ className }: { readonly className: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 5h14v3H3zM4.5 8v8h11V8M8 11.5h4" />
    </svg>
  );
}

export function UnreadGlyph({ className }: { readonly className: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 5.5h11M3 5.5v9h12v-5M3 5.5l5.5 4.5 3-2.4" />
      <circle cx="15.5" cy="5" r="2" fill="currentColor" />
    </svg>
  );
}

export function TrashGlyph({ className }: { readonly className: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 6h12M8 6V4h4v2M6 6l.7 10h6.6L14 6M8.5 9v4.5M11.5 9v4.5" />
    </svg>
  );
}

export function MuteGlyph({ className }: { readonly className: string }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M5 8a5 5 0 0 1 8.5-3.5M15 8c0 3 1 4.5 2 5.5H5.5M8.5 16.5a1.6 1.6 0 0 0 3 0M3 3l14 14" />
    </svg>
  );
}
