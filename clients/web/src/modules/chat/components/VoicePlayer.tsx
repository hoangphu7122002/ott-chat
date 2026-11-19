import { useEffect, useSyncExternalStore } from 'react';
import { playedStore } from '@web/modules/chat/media/playedStore';
import { getVoicePlayer } from '@web/modules/chat/media/voicePlayer';
import type { VoiceTrack } from '@web/modules/chat/media/voicePlayer';
import { formatDuration, remainingMs, speedLabel } from '@web/modules/chat/model/voice-media';
import { useI18n } from '@web/shared/i18n';
import { VoiceWaveform } from './VoiceWaveform';

export interface VoicePlayerProps {
  readonly track: VoiceTrack;
  readonly peaks: readonly number[] | undefined;
  /** The dot beside the time: a received message nobody has played yet. */
  readonly showUnplayedDot?: boolean;
  /** A message still on its way: drawn, not playable. */
  readonly disabled?: boolean;
  /** What a screen reader hears on the disabled button; "sending" unless the send has failed. */
  readonly disabledLabel?: string;
}

/**
 * One voice message's player (FR-5.14, D-166): play/pause, the waveform that is
 * also the seek bar, the time, the speed chip, the unplayed dot. It owns no audio
 * — every bubble talks to the app's one `VoicePlayer` (`media/voicePlayer.ts`),
 * which is what makes "starting one pauses the other" true by construction.
 *
 * - **Time**: the total while idle, what is left while it plays or is paused
 *   part-way. Always from `track.durationMs`, never the element's `duration`.
 * - **Speed chip**: only after the first play (this session, or any earlier one on
 *   this device), as WhatsApp does. One speed for the whole player.
 * - **Unmount releases**: if the bubble that is playing leaves the screen, the
 *   audio stops with it.
 */
export function VoicePlayer({
  track,
  peaks,
  showUnplayedDot = false,
  disabled = false,
  disabledLabel,
}: VoicePlayerProps) {
  const { t } = useI18n();
  const player = getVoicePlayer();
  const view = useSyncExternalStore(player.subscribe, () => player.getView(track.id));
  const played = useSyncExternalStore(
    playedStore.subscribe,
    () => playedStore.has(track.id),
    () => false,
  );

  const id = track.id;
  useEffect(() => () => player.release(id), [player, id]);

  const active = view.status !== 'idle';
  const playing = view.status === 'playing' || view.status === 'loading';
  const timeText = formatDuration(active ? remainingMs(view.positionMs, track.durationMs) : track.durationMs);
  const playLabel = playing
    ? t('voice.playback.pause')
    : t('voice.play', { duration: formatDuration(track.durationMs) });

  return (
    <div className="flex items-center gap-2" data-testid="voice-player">
      <button
        type="button"
        disabled={disabled}
        aria-label={disabled ? (disabledLabel ?? t('voice.pending')) : playLabel}
        aria-pressed={playing}
        onClick={() => player.toggle(track)}
        className="tap-target flex shrink-0 items-center justify-center rounded-pill bg-current/15 disabled:opacity-50"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="size-5 fill-current">
          {playing ? (
            <path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" />
          ) : (
            <path d="M8 5.5v13a.6.6 0 0 0 .92.5l10-6.5a.6.6 0 0 0 0-1l-10-6.5a.6.6 0 0 0-.92.5Z" />
          )}
        </svg>
      </button>

      <div className="flex min-w-0 flex-col gap-0.5">
        <VoiceWaveform
          peaks={peaks}
          durationMs={track.durationMs}
          positionMs={view.positionMs}
          interactive={!disabled && track.durationMs > 0}
          onSeek={(positionMs) => player.seek(track, positionMs)}
          onStep={(direction) => player.step(track, direction)}
          onToggle={() => player.toggle(track)}
        />
        <div className="flex items-center gap-2 text-micro leading-none tabular-nums">
          <span data-testid="voice-time">{timeText}</span>
          {showUnplayedDot && (
            <span className="flex items-center" data-testid="voice-unplayed">
              <span aria-hidden="true" className="size-2 rounded-pill bg-accent" />
              <span className="sr-only">{t('voice.unplayed')}</span>
            </span>
          )}
        </div>
      </div>

      {(played || active) && !disabled && (
        <button
          type="button"
          onClick={() => player.cycleSpeed()}
          aria-label={t('voice.speed', { speed: speedLabel(view.speed) })}
          className="tap-target flex shrink-0 items-center justify-center rounded-pill bg-current/15 px-2 text-xs font-semibold tabular-nums"
        >
          {speedLabel(view.speed)}
        </button>
      )}

      {view.status === 'error' && (
        <span role="status" className="text-micro text-danger">
          {t('voice.playError')}
        </span>
      )}
    </div>
  );
}
