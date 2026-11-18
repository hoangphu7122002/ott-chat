import { useEffect, useId, useRef, useState } from 'react';
import { getCallController } from '@web/modules/calls/hooks/useCallSession';
import { usePeerLabel } from '@web/modules/calls/hooks/usePeerLabel';
import { isCallProblem } from '@web/modules/calls/model/call-machine';
import type { CallState } from '@web/modules/calls/model/call-machine';
import { callStatusKey } from '@web/modules/calls/model/call-status';
import { AvatarView } from '@web/shared/components/AvatarView';
import { useI18n } from '@web/shared/i18n';
import { formatCallDuration } from '@web/shared/model/call-duration';
import { HangupIcon, MicIcon, MicOffIcon, VideoIcon, VideoOffIcon } from './CallIcons';
import { MediaView } from './MediaView';

/** Seconds since `connectedAtMs`, re-read once a second while connected. */
function useElapsedSeconds(connectedAtMs: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (connectedAtMs === null) return;
    setNow(Date.now());
    const handle = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(handle);
  }, [connectedAtMs]);
  return connectedAtMs === null ? null : Math.max(0, Math.floor((now - connectedAtMs) / 1000));
}

/**
 * The in-call screen (FR-14.1): the other person, your own camera, mute, camera
 * on/off, hang up, the timer, and what the connection is doing — from "Calling…"
 * through "Reconnecting…" to why it ended.
 *
 * ### Layout
 * A full-viewport modal `<dialog>`, so the browser traps focus and the page behind
 * is inert; the stage fills it, the self-view is a corner picture-in-picture, and
 * the controls sit at the bottom inside the safe area, thumb-reachable on a phone.
 * `h-dvh` rather than `vh` so the mobile address bar does not push the controls
 * off screen. Every colour is a token, so dark mode is the theme's, not this file's.
 *
 * ### Accessibility
 * - the dialog is named after the call (`aria-labelledby`); Escape is swallowed — a
 *   call is ended on purpose, with the End button;
 * - one visually hidden `role="status"` region **inside** the dialog (a live region
 *   outside an inert page is not announced) says each change once: "Ringing…",
 *   "Connected", "Reconnecting…", "Call ended";
 * - the timer is `role="timer"` and *not* live, or it would be read every second;
 * - Mute and Camera are toggle buttons (`aria-pressed`) with a name that names the
 *   action, not the state.
 *
 * Initial focus is the End button, so a keyboard user can hang up at once and a
 * stray key cannot toggle anything.
 */
export function CallScreen({
  state,
  localStream,
  remoteStream,
}: {
  readonly state: CallState;
  readonly localStream: MediaStream | null;
  readonly remoteStream: MediaStream | null;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const hangup = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const peer = usePeerLabel(state.conversationId);
  const elapsed = useElapsedSeconds(
    state.phase === 'connected' || state.phase === 'reconnecting' ? state.connectedAtMs : null,
  );

  useEffect(() => {
    const element = dialog.current;
    if (element === null) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!element.open) {
      if (typeof element.showModal === 'function') element.showModal();
      else element.setAttribute('open', '');
    }
    hangup.current?.focus();
    return () => {
      if (element.open) {
        if (typeof element.close === 'function') element.close();
        else element.removeAttribute('open');
      }
      if (opener?.isConnected === true) opener.focus();
    };
  }, []);

  const ended = state.phase === 'ended';
  const wantsVideo = state.media === 'video';
  const remoteHasVideo = wantsVideo && (remoteStream?.getVideoTracks().length ?? 0) > 0;
  const status = t(callStatusKey(state));
  const problem = ended && isCallProblem(state.endReason);
  const controller = getCallController();

  const toggle =
    'flex size-14 items-center justify-center rounded-pill border border-hairline text-text-primary hover:bg-surface-hover aria-pressed:bg-accent aria-pressed:text-accent-contrast';

  return (
    <dialog
      ref={dialog}
      role="dialog"
      tabIndex={-1}
      data-testid="call-screen"
      data-phase={state.phase}
      aria-labelledby={titleId}
      onCancel={(event) => event.preventDefault()}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none border-0 bg-thread-bg p-0 text-text-primary outline-none"
    >
      <h2 id={titleId} className="sr-only">
        {t('call.screen.label', { name: peer.name })}
      </h2>
      <div role="status" aria-live="polite" className="sr-only" data-testid="call-live-status">
        {status}
      </div>

      <div className="relative flex h-full flex-col">
        {/* Stage: the other person's picture, or their avatar when there is none to show. */}
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          {remoteHasVideo && !ended ? (
            <MediaView
              stream={remoteStream}
              kind="video"
              muted
              label={t('call.video.remote', { name: peer.name })}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex flex-col items-center gap-3 px-6 text-center">
              <span className={state.phase === 'outgoing' ? 'animate-pulse' : ''}>
                <AvatarView avatar={peer.avatar} size="xl" />
              </span>
              <p aria-hidden="true" className="break-words text-xl font-bold">
                {peer.name}
              </p>
            </div>
          )}
          {/* The remote sound. Always mounted, so a voice call and a video call play the same way. */}
          <MediaView stream={remoteStream} kind="audio" />

          {/* Status, top-left over the stage, with a panel behind it so it reads on any picture. */}
          <div className="absolute left-3 top-[max(0.75rem,env(safe-area-inset-top))] max-w-[calc(100%-1.5rem)] rounded-panel bg-panel-bg/85 px-3 py-1.5 text-sm">
            {remoteHasVideo && !ended && <span className="mr-2 font-bold">{peer.name}</span>}
            <span
              data-testid="call-status"
              className={problem ? 'font-semibold text-danger' : 'text-text-secondary'}
            >
              {status}
            </span>
            {elapsed !== null && (
              <span
                role="timer"
                aria-live="off"
                aria-label={t('call.timer', { time: formatCallDuration(elapsed) })}
                data-testid="call-timer"
                className="ml-2 font-semibold tabular-nums"
              >
                {formatCallDuration(elapsed)}
              </span>
            )}
          </div>

          {/* Self-view: only when there is a camera to show, and never on an ended call. */}
          {wantsVideo && state.cameraOn && !ended && localStream !== null && (
            <MediaView
              stream={localStream}
              kind="video"
              muted
              mirrored
              label={t('call.video.local')}
              className="absolute bottom-3 right-3 h-36 w-24 rounded-panel border border-hairline bg-panel-bg object-cover shadow-popover panes:h-44 panes:w-32"
            />
          )}
        </div>

        {state.cameraUnavailable && !ended && (
          <p role="note" className="bg-panel-bg px-4 py-2 text-center text-sm text-text-secondary">
            {t('call.noCamera')}
          </p>
        )}

        <div
          role="group"
          aria-label={t('call.control.group')}
          className="flex shrink-0 items-center justify-center gap-5 border-t border-hairline bg-panel-bg px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          {ended ? (
            <button
              ref={hangup}
              type="button"
              onClick={() => controller?.dismiss()}
              data-testid="call-close"
              className="tap-target rounded-field bg-accent px-6 text-sm font-semibold text-accent-contrast hover:bg-accent-strong"
            >
              {t('call.control.close')}
            </button>
          ) : (
            <>
              <button
                type="button"
                data-testid="call-mic"
                aria-pressed={state.micMuted}
                aria-label={t(state.micMuted ? 'call.control.unmute' : 'call.control.mute')}
                title={t(state.micMuted ? 'call.control.unmute' : 'call.control.mute')}
                onClick={() => controller?.toggleMic()}
                className={toggle}
              >
                {state.micMuted ? <MicOffIcon /> : <MicIcon />}
              </button>
              {wantsVideo && (
                <button
                  type="button"
                  data-testid="call-camera"
                  aria-pressed={!state.cameraOn}
                  aria-disabled={state.cameraUnavailable}
                  aria-label={t(state.cameraOn ? 'call.control.cameraOff' : 'call.control.cameraOn')}
                  title={t(state.cameraOn ? 'call.control.cameraOff' : 'call.control.cameraOn')}
                  onClick={() => controller?.toggleCamera()}
                  className={`${toggle} aria-disabled:opacity-40`}
                >
                  {state.cameraOn ? <VideoIcon /> : <VideoOffIcon />}
                </button>
              )}
              <button
                ref={hangup}
                type="button"
                data-testid="call-hangup"
                aria-label={t('call.control.hangup')}
                title={t('call.control.hangup')}
                onClick={() => controller?.hangup()}
                className="flex size-14 items-center justify-center rounded-pill bg-danger-solid text-accent-contrast hover:opacity-90"
              >
                <HangupIcon />
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
