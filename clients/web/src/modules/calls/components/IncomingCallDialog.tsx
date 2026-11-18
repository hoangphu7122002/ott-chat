import { useEffect, useId, useRef } from 'react';
import { getCallController } from '@web/modules/calls/hooks/useCallSession';
import { usePeerLabel } from '@web/modules/calls/hooks/usePeerLabel';
import type { CallState } from '@web/modules/calls/model/call-machine';
import { useI18n } from '@web/shared/i18n';
import { AvatarView } from '@web/shared/components/AvatarView';
import { HangupIcon, PhoneIcon } from './CallIcons';

/**
 * Somebody is calling (FR-14.1): who, voice or video, Accept and Decline.
 *
 * ### Accessibility
 * A native `<dialog>` opened with `showModal()` and `role="alertdialog"`, as
 * `ConfirmDialog` is, so the browser supplies the **focus trap** and makes the
 * page behind inert, and a screen reader announces it on open.
 * - **Initial focus is the dialog itself, not a button.** A call arrives
 *   unannounced, usually while the person is typing; focusing Accept would let a
 *   stray Enter or Space answer it. Tab reaches Decline, then Accept.
 * - **Escape does nothing.** A call is answered or declined on purpose.
 * - Focus returns to what had it before, so the person lands back in the composer.
 *
 * ### The ringtone may be blocked
 * Browsers refuse sound before a user gesture. When that happens
 * (`soundBlocked`), the ring is still **visible** — the avatar pulses — and a
 * button says so and turns the sound on; the same tap is the gesture.
 */
export function IncomingCallDialog({
  state,
  soundBlocked,
  onEnableSound,
}: {
  readonly state: CallState;
  readonly soundBlocked: boolean;
  readonly onEnableSound: () => void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const peer = usePeerLabel(state.conversationId);

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!element.open) {
      if (typeof element.showModal === 'function') element.showModal();
      else element.setAttribute('open', '');
    }
    element.focus();
    return () => {
      if (element.open) {
        if (typeof element.close === 'function') element.close();
        else element.removeAttribute('open');
      }
      if (opener?.isConnected === true) opener.focus();
    };
  }, []);

  const video = state.media === 'video';
  const title = t(video ? 'call.incoming.video' : 'call.incoming.voice', { name: peer.name });

  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      tabIndex={-1}
      data-testid="incoming-call"
      aria-labelledby={titleId}
      onCancel={(event) => event.preventDefault()}
      className="m-auto w-[min(24rem,calc(100%-2rem))] max-w-none rounded-panel bg-panel-bg p-0 text-text-primary shadow-popover outline-none backdrop:bg-black/50"
    >
      <div className="flex flex-col items-center gap-4 p-6 text-center">
        <span className={soundBlocked ? 'animate-pulse rounded-pill ring-4 ring-accent' : ''}>
          <AvatarView avatar={peer.avatar} size="xl" />
        </span>
        <h2 id={titleId} className="break-words text-lg font-bold">
          {title}
        </h2>
        <p className="text-sm text-text-secondary">{t('call.status.incomingRinging')}</p>

        {soundBlocked && (
          <button
            type="button"
            onClick={onEnableSound}
            data-testid="incoming-call-sound"
            className="rounded-field border border-hairline px-3 py-2 text-sm font-semibold text-accent-fg hover:bg-surface-hover"
          >
            {t('call.incoming.soundOff')}
          </button>
        )}

        <div className="mt-2 flex w-full justify-center gap-6">
          <button
            type="button"
            data-testid="incoming-call-decline"
            onClick={() => getCallController()?.decline()}
            className="flex min-w-24 flex-col items-center gap-2 text-sm font-semibold text-text-primary"
          >
            <span className="flex size-14 items-center justify-center rounded-pill bg-danger-solid text-accent-contrast">
              <HangupIcon />
            </span>
            {t('call.incoming.decline')}
          </button>
          <button
            type="button"
            data-testid="incoming-call-accept"
            onClick={() => getCallController()?.accept()}
            className="flex min-w-24 flex-col items-center gap-2 text-sm font-semibold text-text-primary"
          >
            <span className="flex size-14 items-center justify-center rounded-pill bg-accent text-accent-contrast">
              <PhoneIcon />
            </span>
            {t('call.incoming.accept')}
          </button>
        </div>
      </div>
    </dialog>
  );
}
