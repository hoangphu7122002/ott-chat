import { useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import {
  displayBars,
  formatDuration,
  progressFraction,
  seekFromFraction,
} from '@web/modules/chat/model/voice-media';
import { useI18n } from '@web/shared/i18n';

/** Bars drawn in a bubble. The message carries 40–64; `displayBars` resamples. */
const BUBBLE_BARS = 40;

export interface VoiceWaveformProps {
  readonly peaks: readonly number[] | undefined;
  readonly durationMs: number;
  readonly positionMs: number;
  /** The waveform answers to pointer and keys. `false` for a message still on its way. */
  readonly interactive: boolean;
  /** Tap or drag released at this position. */
  readonly onSeek: (positionMs: number) => void;
  /** Arrow key: -1 back, 1 forward (5 s each). */
  readonly onStep: (direction: -1 | 1) => void;
  /** Space. */
  readonly onToggle: () => void;
}

/**
 * The bars of a voice message, which are also its seek bar: `role="slider"`, so a
 * screen reader hears "Voice message position, 0:12 of 0:34" and a keyboard can
 * drive it (arrows ±5 s, Home/End, Space plays and pauses), and a pointer can tap
 * or drag anywhere on it (the new position is applied on release, so a drag
 * does not stutter the audio).
 *
 * Bars are `currentColor` at two opacities — played and not yet — so the same
 * component reads on a blue sent bubble, a white received one, in both themes.
 * Nothing animates: the played edge moves because the position changed, and
 * `prefers-reduced-motion` has nothing to switch off.
 */
export function VoiceWaveform({
  peaks,
  durationMs,
  positionMs,
  interactive,
  onSeek,
  onStep,
  onToggle,
}: VoiceWaveformProps) {
  const { t } = useI18n();
  const bars = useMemo(() => displayBars(peaks, BUBBLE_BARS), [peaks]);
  // While a finger or mouse is dragging, the bar shows where it WOULD land.
  const [scrubMs, setScrubMsState] = useState<number | null>(null);
  // The same value in a ref: two pointer events can land before React re-renders between them.
  const scrubRef = useRef<number | null>(null);
  const setScrubMs = (value: number | null): void => {
    scrubRef.current = value;
    setScrubMsState(value);
  };
  const shown = scrubMs ?? positionMs;
  const filled = progressFraction(shown, durationMs) * bars.length;

  const at = (event: PointerEvent<HTMLElement>): number => {
    const box = event.currentTarget.getBoundingClientRect();
    return seekFromFraction((event.clientX - box.left) / box.width, durationMs);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (!interactive || durationMs <= 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setScrubMs(at(event));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    if (scrubRef.current !== null) setScrubMs(at(event));
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (scrubRef.current === null) return;
    const target = at(event);
    setScrubMs(null);
    onSeek(target);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!interactive) return;
    switch (event.key) {
      case ' ':
        event.preventDefault();
        onToggle();
        return;
      case 'ArrowLeft':
      case 'ArrowDown':
        event.preventDefault();
        onStep(-1);
        return;
      case 'ArrowRight':
      case 'ArrowUp':
        event.preventDefault();
        onStep(1);
        return;
      case 'Home':
        event.preventDefault();
        onSeek(0);
        return;
      case 'End':
        event.preventDefault();
        onSeek(durationMs);
        return;
      default:
    }
  };

  return (
    <div
      role="slider"
      tabIndex={interactive ? 0 : -1}
      aria-label={t('voice.position')}
      aria-valuemin={0}
      aria-valuemax={Math.round(durationMs / 1000)}
      aria-valuenow={Math.round(shown / 1000)}
      aria-valuetext={t('voice.positionText', {
        current: formatDuration(shown),
        total: formatDuration(durationMs),
      })}
      aria-disabled={!interactive}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => setScrubMs(null)}
      onKeyDown={onKeyDown}
      // `pan-y`: the thread still scrolls vertically over a bubble; a horizontal drag is ours.
      className={`flex h-8 w-40 max-w-full min-w-24 touch-pan-y items-center gap-px rounded-field ${
        interactive ? 'cursor-pointer' : ''
      }`}
    >
      {bars.map((level, index) => (
        <span
          // Index is the identity: the bars never reorder.
          key={index}
          aria-hidden="true"
          className={`block min-h-0.5 flex-1 rounded-pill bg-current ${index < filled ? '' : 'opacity-35'}`}
          style={{ height: `${Math.max(8, Math.round(level * 100))}%` }}
        />
      ))}
    </div>
  );
}
