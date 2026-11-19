import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Link } from '@tanstack/react-router';
import { ApiResultError } from '@web/api';
import { useBlock, useUnfriend } from '@web/modules/people/hooks/usePeople';
import { peopleActionErrorText } from '@web/modules/people/model/people';
import { ConfirmDialog } from '@web/shared/feedback';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';

type Confirming = 'unfriend' | 'block';

/**
 * The `…` on a friend's row (FR-1.14): View profile, Message, Unfriend, Block.
 * The two that end something ask first, naming the person — a block cannot be
 * undone into a friendship, and unfriending is one tap from a list the person
 * is scrolling. A `role="menu"` like the conversation row's: the first item is
 * focused on open, ↑ ↓ move, Escape and a press outside close and Escape hands
 * focus back to the button. A refusal is shown inside the dialog that caused it.
 *
 * `onMessage` is the list's own, so one conversation-opening hook (and its one
 * error line) serves every row.
 */
export function FriendRowMenu({
  userId,
  name,
  onMessage,
  messageBusy,
}: {
  readonly userId: string;
  readonly name: string;
  readonly onMessage: (userId: string) => void;
  readonly messageBusy: boolean;
}) {
  const { t, text } = useI18n();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [failure, setFailure] = useState<FailureText | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const unfriend = useUnfriend();
  const block = useBlock();

  useEffect(() => {
    if (!open) return;
    rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const closeOnOutside = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && event.target instanceof Node && !root.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOnOutside);
    return () => document.removeEventListener('pointerdown', closeOnOutside);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (confirming !== null) return; // the dialog owns the keyboard while it is open
    if (event.key === 'Escape') {
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const items = [...(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? at + 1 : at - 1;
    items[(next + items.length) % items.length]?.focus();
  };

  const confirm = () => {
    if (confirming === null) return;
    setFailure(null);
    const mutation = confirming === 'unfriend' ? unfriend : block;
    mutation.mutate(userId, {
      onSuccess: () => {
        setConfirming(null);
        setOpen(false);
      },
      onError: (error) =>
        setFailure(
          error instanceof ApiResultError
            ? peopleActionErrorText(error.apiError)
            : { key: 'people.actionFailed' },
        ),
    });
  };

  const item =
    'flex h-tap w-full items-center rounded-field px-3 text-left text-sm font-medium text-text-primary hover:bg-surface-hover disabled:opacity-60 panes:h-9';

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('contacts.rowMenu', { name })}
        onClick={() => setOpen((current) => !current)}
        className="tap-target flex items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover aria-expanded:bg-surface-hover"
      >
        <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4" fill="currentColor">
          <circle cx="4.5" cy="10" r="1.5" />
          <circle cx="10" cy="10" r="1.5" />
          <circle cx="15.5" cy="10" r="1.5" />
        </svg>
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t('contacts.rowMenuLabel')}
          onKeyDown={onKeyDown}
          className="absolute right-0 top-full z-20 mt-0.5 flex w-56 flex-col rounded-panel bg-panel-bg p-1 shadow-popover ring-1 ring-hairline"
        >
          <Link to="/u/$userId" params={{ userId }} role="menuitem" className={item}>
            {t('contacts.viewProfileItem')}
          </Link>
          <button
            type="button"
            role="menuitem"
            disabled={messageBusy}
            onClick={() => {
              setOpen(false);
              onMessage(userId);
            }}
            className={item}
          >
            {t('people.message')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setFailure(null);
              setConfirming('unfriend');
            }}
            className={`${item} text-danger`}
          >
            {t('people.unfriend')}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setFailure(null);
              setConfirming('block');
            }}
            className={`${item} text-danger`}
          >
            {t('people.block')}
          </button>
        </div>
      )}

      {confirming !== null && (
        <ConfirmDialog
          title={t(confirming === 'unfriend' ? 'people.unfriendConfirmTitle' : 'people.blockConfirmTitle', {
            name,
          })}
          body={t(confirming === 'unfriend' ? 'people.unfriendConfirmBody' : 'people.blockConfirmBody')}
          confirmLabel={t(
            confirming === 'unfriend' ? 'people.unfriendConfirmLabel' : 'people.blockConfirmLabel',
            { name },
          )}
          cancelLabel={t('people.dialogCancel')}
          fallbackFocus={() => document.getElementById('friends-filter')}
          pending={unfriend.isPending || block.isPending}
          error={failure === null ? null : text(failure)}
          onConfirm={confirm}
          onCancel={() => {
            setFailure(null);
            setConfirming(null);
          }}
        />
      )}
    </div>
  );
}
