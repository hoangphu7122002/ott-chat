import { useEffect, useMemo, useRef } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import type { MediaDto } from '@chat/contract/api/message';
import { usePrefersReducedMotion } from '@web/modules/chat/hooks/usePrefersReducedMotion';
import { useVoiceRecorder } from '@web/modules/chat/hooks/useVoiceRecorder';
import type { AttachMediaDeps } from '@web/modules/chat/media/attachMedia';
import type { VoiceCapture } from '@web/modules/chat/media/voiceCapture';
import { LIVE_BAR_COUNT } from '@web/modules/chat/media/voiceRecorderController';
import type { VoiceTrack } from '@web/modules/chat/media/voicePlayer';
import type { GestureIntent } from '@web/modules/chat/model/voice-gesture';
import { formatDuration } from '@web/modules/chat/model/voice-media';
import {
  ANNOUNCEMENT_KEYS,
  BLOCKED_MESSAGE_KEYS,
  isCapWarning,
  secondsToCap,
} from '@web/modules/chat/model/voice-recorder';
import { useI18n } from '@web/shared/i18n';
import { VoicePlayer } from './VoicePlayer';
import { VoiceWaveform } from './VoiceWaveform';

/** What the composer may do to a take it did not start itself — the press-and-hold gesture drives these. */
export interface VoiceCommands {
  send(): void;
  cancel(): void;
}

export interface VoiceRecorderPanelProps {
  readonly conversationId: string;
  /** The recording is uploaded; the caller sends the message (`kind: 'audio'`, empty body). */
  readonly onDeliver: (media: MediaDto) => void;
  /** The take is over — sent, cancelled, discarded or dismissed. `announcement` is what to say. */
  readonly onClose: (announcement: string | null) => void;
  /** The commands, once the panel has mounted. */
  readonly onReady?: (commands: VoiceCommands) => void;
  /** Press-and-hold in progress: the hint under the bar follows the thumb. */
  readonly hold?: { readonly intent: GestureIntent } | null;
  /** Tests: a fake microphone and a fake upload. */
  readonly capture?: VoiceCapture;
  readonly uploadDeps?: AttachMediaDeps;
}

const INTERACTIVE = 'button, a, input, textarea, select, [role="slider"]';

/**
 * The recording bar (FR-5.14, D-166): it replaces the composer row from the first
 * mic tap until the voice message is sent or dropped, and it is the only thing
 * that loads the recorder — `Composer` imports it lazily, so none of this is in
 * the thread's first paint.
 *
 * ```
 * recording   ● 0:07  ▁▃▆▃▁▂▅   [🗑]  [⏸]  [■]  [➤]
 * paused      ○ 0:07  ▶ ▁▃▆▃▁   [🗑]  [🎤]  [➤]
 * draft       ▶ ▁▃▆▃▁▂▅ 0:07    [🗑]  [➤]
 * uploading   ▁▃▆▃▁▂▅  ━━━━ 42%
 * failed      Upload failed…    [Retry] [🗑]
 * ```
 *
 * - **Every control is a button** (≥ 44 px, named): the press-and-hold gestures are
 *   a shortcut, never the only way (WCAG 2.5.1, 2.5.7).
 * - **Keys** (while the bar itself has focus, not a button or the seek bar inside it):
 *   Esc deletes, Enter sends, Space pauses/resumes. Nothing is bound outside the bar.
 * - **Announcements** (one polite live region): started, paused, resumed, deleted,
 *   stopped, sent. Never the running clock — that is a `timer`, which is silent.
 * - **Reduced motion**: the level bars stop moving and draw one resting row, and the
 *   red dot stops pulsing.
 *
 * Which phase the recorder is in is `model/voice-recorder.ts`'s; this only draws it.
 */
export function VoiceRecorderPanel({
  conversationId,
  onDeliver,
  onClose,
  onReady,
  hold = null,
  capture,
  uploadDeps,
}: VoiceRecorderPanelProps) {
  const { t, text } = useI18n();
  const reducedMotion = usePrefersReducedMotion();
  const { snapshot, controller } = useVoiceRecorder({
    conversationId,
    onDeliver,
    ...(capture === undefined ? {} : { capture }),
    ...(uploadDeps === undefined ? {} : { uploadDeps }),
  });
  const { state } = snapshot;
  const rootRef = useRef<HTMLDivElement>(null);

  // The mic tap that mounted this is the one that starts the take — here, once.
  // (StrictMode's second effect run in development asks again; the first stream is released.)
  useEffect(() => {
    controller.start();
    rootRef.current?.focus();
  }, [controller]);

  useEffect(() => {
    onReady?.({ send: () => controller.send(), cancel: () => controller.cancel() });
  }, [controller, onReady]);

  // Close once the take has come back to idle after having been something else. What the live region
  // here already said is not repeated by the caller's: only an announcement that arrived WITH the
  // close ("Voice message sent", "Recording cancelled") is handed on — a silent discard hands on nothing.
  const leftIdle = useRef(false);
  const spokenSeq = useRef(0);
  const announcement = state.announcement;
  const announcementText = announcement === null ? null : t(ANNOUNCEMENT_KEYS[announcement.key]);
  useEffect(() => {
    if (state.phase !== 'idle') {
      leftIdle.current = true;
      spokenSeq.current = announcement?.seq ?? spokenSeq.current;
      return;
    }
    if (leftIdle.current) {
      onClose(announcement !== null && announcement.seq > spokenSeq.current ? announcementText : null);
    }
  }, [state.phase, announcement, announcementText, onClose]);

  const keyHandler = (event: KeyboardEvent<HTMLDivElement>): void => {
    // A focused button keeps its own Enter/Space; the seek bar keeps its arrows and Space.
    if (event.target instanceof Element && event.target.closest(INTERACTIVE) !== null) return;
    if (event.nativeEvent.isComposing) return;
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        controller.cancel();
        return;
      case 'Enter':
        event.preventDefault();
        controller.send();
        return;
      case ' ':
        event.preventDefault();
        if (state.phase === 'recording') controller.pause();
        else if (state.phase === 'paused') controller.resume();
        return;
      default:
    }
  };

  const phase = state.phase;
  const elapsed = snapshot.elapsedMs;
  const warning = phase === 'recording' && isCapWarning(elapsed);
  const peaks = snapshot.peaks ?? undefined;
  // A paused take has no final length yet: what has been banked so far is what the preview holds.
  const previewDuration = phase === 'draft' ? state.durationMs : state.bankedMs;
  const preview = useMemo<VoiceTrack | null>(() => {
    const url = snapshot.previewUrl;
    if (url === null) return null;
    return {
      id: 'draft-preview',
      durationMs: previewDuration,
      title: t('voice.title'),
      url,
      markPlayed: false,
      getUrl: () => Promise.resolve(url),
    };
  }, [snapshot.previewUrl, previewDuration, t]);

  let body: ReactNode;
  if (phase === 'blocked' && state.blocked !== null) {
    body = (
      <>
        <p role="alert" className="min-w-0 flex-1 text-sm text-danger">
          {t(BLOCKED_MESSAGE_KEYS[state.blocked])}
        </p>
        <IconButton label={t('voice.dismiss')} onClick={() => controller.dismiss()}>
          <path strokeLinecap="round" d="M5 5l10 10M15 5 5 15" />
        </IconButton>
      </>
    );
  } else if (phase === 'requesting-permission') {
    body = (
      <>
        <p role="status" className="min-w-0 flex-1 text-sm text-text-secondary">
          {t('voice.requesting')}
        </p>
        <TrashButton label={t('voice.cancel')} onClick={() => controller.cancel()} />
      </>
    );
  } else if (phase === 'uploading' || phase === 'failed') {
    const failed = phase === 'failed';
    body = (
      <>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex items-center gap-2 text-text-secondary">
            <VoiceWaveform
              peaks={peaks}
              durationMs={state.durationMs}
              positionMs={0}
              interactive={false}
              onSeek={noop}
              onStep={noop}
              onToggle={noop}
            />
            <span className="text-xs tabular-nums">{formatDuration(state.durationMs)}</span>
          </div>
          {failed ? (
            <p role="alert" className="text-xs text-danger">
              {snapshot.failure === null ? t('voice.announce.failed') : text(snapshot.failure)}
            </p>
          ) : (
            <div className="flex items-center gap-2">
              <span
                role="progressbar"
                aria-label={
                  state.uploadPercent === null
                    ? t('voice.uploadStarting')
                    : t('voice.uploading', { percent: state.uploadPercent })
                }
                aria-valuemin={0}
                aria-valuemax={100}
                {...(state.uploadPercent !== null && { 'aria-valuenow': state.uploadPercent })}
                className="h-1 w-24 shrink-0 overflow-hidden rounded-pill bg-hairline"
              >
                <span
                  className="block h-full rounded-pill bg-accent"
                  style={{ width: state.uploadPercent === null ? '10%' : `${state.uploadPercent}%` }}
                />
              </span>
              <span className="text-xs tabular-nums text-text-secondary">
                {state.uploadPercent === null ? t('voice.uploadStarting') : `${state.uploadPercent}%`}
              </span>
            </div>
          )}
        </div>
        {failed && (
          <>
            <button
              type="button"
              onClick={() => controller.retry()}
              className="tap-target inline-flex shrink-0 items-center justify-center rounded-field px-3 text-xs font-semibold text-danger ring-1 ring-danger/40 hover:bg-danger/10"
            >
              {t('voice.retry')}
            </button>
            <TrashButton label={t('voice.cancel')} onClick={() => controller.cancel()} />
          </>
        )}
      </>
    );
  } else {
    // recording · paused · draft
    const live = phase === 'recording';
    const showPlayer = (phase === 'paused' || phase === 'draft') && preview !== null;
    body = (
      <>
        <TrashButton label={t('voice.cancel')} onClick={() => controller.cancel()} />

        <div className="flex min-w-0 flex-1 items-center gap-2">
          {phase !== 'draft' && (
            <span
              aria-hidden="true"
              className={`size-2.5 shrink-0 rounded-pill ${
                live ? 'bg-danger-solid motion-safe:animate-pulse' : 'bg-text-muted'
              }`}
            />
          )}
          <span role="timer" aria-live="off" className="shrink-0 text-sm tabular-nums text-text-primary">
            {formatDuration(elapsed)}
          </span>
          {phase !== 'draft' && (
            <span className="sr-only">
              {phase === 'recording' ? t('voice.recording') : t('voice.paused')}
            </span>
          )}
          {showPlayer ? (
            <div className="min-w-0 text-text-primary" aria-label={t('voice.draft.label')} role="group">
              <VoicePlayer track={preview} peaks={peaks} />
            </div>
          ) : phase === 'draft' ? (
            <VoiceWaveform
              peaks={peaks}
              durationMs={state.durationMs}
              positionMs={0}
              interactive={false}
              onSeek={noop}
              onStep={noop}
              onToggle={noop}
            />
          ) : (
            <LevelBars levels={snapshot.liveLevels} still={reducedMotion || !live} />
          )}
        </div>

        {warning && (
          <span className="shrink-0 text-xs font-semibold text-danger tabular-nums">
            {t('voice.capWarning', { seconds: secondsToCap(elapsed) })}
          </span>
        )}

        {phase === 'recording' && (
          <>
            <IconButton label={t('voice.pause')} onClick={() => controller.pause()}>
              <path strokeLinecap="round" d="M7 4v12M13 4v12" />
            </IconButton>
            <IconButton label={t('voice.stop')} onClick={() => controller.stop()}>
              <rect x="5" y="5" width="10" height="10" rx="1.5" />
            </IconButton>
          </>
        )}
        {phase === 'paused' && (
          <IconButton label={t('voice.resume')} onClick={() => controller.resume()}>
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              d="M10 3a2.5 2.5 0 0 0-2.5 2.5v4a2.5 2.5 0 0 0 5 0v-4A2.5 2.5 0 0 0 10 3ZM5 9.5a5 5 0 0 0 10 0M10 14.5V17"
            />
          </IconButton>
        )}
        <button
          type="button"
          onClick={() => controller.send()}
          aria-label={t('voice.send')}
          title={t('voice.send')}
          className="tap-target flex shrink-0 items-center justify-center rounded-pill bg-accent text-accent-contrast hover:bg-accent-strong"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 fill-current">
            <path d="M3.4 20.4 21 12 3.4 3.6a.6.6 0 0 0-.85.72L4.6 10.6a.6.6 0 0 0 .48.42l8 1.1-8 1.1a.6.6 0 0 0-.48.42l-2.05 6.04a.6.6 0 0 0 .85.72Z" />
          </svg>
        </button>
      </>
    );
  }

  const holdHint =
    hold === null
      ? null
      : hold.intent === 'cancel'
        ? t('voice.hint.cancel')
        : hold.intent === 'lock'
          ? t('voice.hint.lock')
          : t('voice.hint.hold');

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={t('voice.bar.label')}
      tabIndex={-1}
      onKeyDown={keyHandler}
      data-testid="voice-recorder"
      className="outline-none"
    >
      <div className="flex min-h-header items-center gap-2 px-pane-x py-2">{body}</div>
      {phase === 'draft' && state.capped && (
        <p className="px-pane-x pb-2 text-xs text-text-secondary">{t('voice.capped')}</p>
      )}
      {holdHint !== null && (
        <p aria-hidden="true" className="px-pane-x pb-2 text-xs text-text-secondary">
          {holdHint}
        </p>
      )}
      {/* The one polite live region: what happened, never the clock. `key` re-mounts it so the same sentence twice is heard twice. */}
      <p key={announcement?.seq ?? 0} role="status" aria-live="polite" className="sr-only">
        {announcementText}
      </p>
    </div>
  );
}

const noop = (): void => undefined;

/** The live level bars: the newest `LIVE_BAR_COUNT` samples, oldest at the left. Still = one resting row. */
function LevelBars({ levels, still }: { readonly levels: readonly number[]; readonly still: boolean }) {
  const bars = Array.from({ length: LIVE_BAR_COUNT }, (_, index) => {
    if (still) return 0.3;
    const value = levels[levels.length - LIVE_BAR_COUNT + index];
    return value === undefined ? 0 : value;
  });
  return (
    <div
      aria-hidden="true"
      data-testid="voice-levels"
      className="flex h-8 w-40 max-w-full min-w-16 items-center gap-px text-accent-fg"
    >
      {bars.map((level, index) => (
        <span
          key={index}
          className="block min-h-0.5 flex-1 rounded-pill bg-current"
          style={{ height: `${Math.max(8, Math.round(level * 100))}%` }}
        />
      ))}
    </div>
  );
}

function IconButton({
  label,
  onClick,
  children,
}: {
  readonly label: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      className="tap-target flex shrink-0 items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover hover:text-text-primary"
    >
      <svg viewBox="0 0 20 20" aria-hidden="true" className="size-5 fill-none stroke-current stroke-2">
        {children}
      </svg>
    </button>
  );
}

function TrashButton({ label, onClick }: { readonly label: string; readonly onClick: () => void }) {
  return (
    <IconButton label={label} onClick={onClick}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M4 6h12M8 6V4h4v2m-6 0 .6 10h6.8L14 6M8.5 9v4.5M11.5 9v4.5"
      />
    </IconButton>
  );
}
