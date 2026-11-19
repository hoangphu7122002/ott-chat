import { useRef, useState } from 'react';
import type { MouseEvent, PointerEvent } from 'react';
import { HOLD_START_MS, classifyGesture, gestureIntent } from '@web/modules/chat/model/voice-gesture';
import type { GestureIntent } from '@web/modules/chat/model/voice-gesture';

export interface HoldToRecordCallbacks {
  /** Pointer nears the button: load the recorder before the tap needs it. */
  onPreload?(): void;
  /** A tap, a click or the keyboard: start a hands-free take. */
  onTap(): void;
  /** Touch held past the threshold: start a take that the release will send. */
  onHoldStart(): void;
  /** Lifted after holding: send. */
  onRelease(): void;
  /** Slid left far enough: delete. */
  onCancel(): void;
  /** Slid up far enough — or the browser took the pointer away: keep recording, hands-free. */
  onLock(): void;
}

/**
 * Press-and-hold on the mic button, touch only (FR-5.14): hold to record, release
 * to send, slide left to cancel, slide up to lock. The thresholds and the
 * decision are `classifyGesture`'s (pure, tested); this is the wiring.
 *
 * Mouse, pen and keyboard never enter it: they click, and a click is a tap. A
 * touch's own synthesized `click` is swallowed — it would start a second take
 * after the gesture already did.
 *
 * **Listeners go on `window`, not the button.** The recording bar replaces the
 * composer row the moment recording starts, taking the button (and any pointer
 * capture on it) with it; the finger is still down, and its release must still
 * arrive. A `pointercancel` while holding — the browser deciding the touch is a
 * scroll, a permission dialog taking focus — **keeps** the take, hands-free,
 * rather than dropping or sending it: nothing is lost by guessing wrong.
 *
 * What no test reaches: how a real thumb, a real WebView and a first-time
 * permission prompt (which interrupts the touch) behave. See the manual checks.
 */
export function useHoldToRecord(callbacks: HoldToRecordCallbacks) {
  const latest = useRef(callbacks);
  latest.current = callbacks;
  const [hold, setHold] = useState<{ readonly intent: GestureIntent } | null>(null);
  const swallowClickUntil = useRef(0);

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>): void => {
    latest.current.onPreload?.();
    if (event.pointerType !== 'touch' || event.button !== 0) return;

    const { pointerId, clientX: startX, clientY: startY } = event;
    const startedAt = performance.now();
    let holding = false;
    let finished = false;

    const timer = setTimeout(() => {
      if (finished) return;
      holding = true;
      setHold({ intent: 'none' });
      latest.current.onHoldStart();
    }, HOLD_START_MS);

    const end = (): void => {
      finished = true;
      clearTimeout(timer);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      setHold(null);
    };

    const read = (ev: globalThis.PointerEvent, released: boolean) =>
      classifyGesture({
        heldMs: performance.now() - startedAt,
        dx: ev.clientX - startX,
        dy: ev.clientY - startY,
        released,
      });

    function onMove(ev: globalThis.PointerEvent): void {
      if (ev.pointerId !== pointerId || finished) return;
      const outcome = read(ev, false);
      if (outcome === 'scroll') {
        end();
        return;
      }
      // A late timer (a busy main thread) can leave the classifier ahead of the recording: ignore until it starts.
      if (!holding && (outcome === 'cancel' || outcome === 'lock')) return;
      if (outcome === 'cancel') {
        end();
        swallowClickUntil.current = performance.now() + 600;
        latest.current.onCancel();
        return;
      }
      if (outcome === 'lock') {
        end();
        swallowClickUntil.current = performance.now() + 600;
        latest.current.onLock();
        return;
      }
      if (outcome === 'holding') {
        setHold({ intent: gestureIntent(ev.clientX - startX, ev.clientY - startY) });
      }
    }

    function onUp(ev: globalThis.PointerEvent): void {
      if (ev.pointerId !== pointerId || finished) return;
      const outcome = read(ev, true);
      end();
      swallowClickUntil.current = performance.now() + 600;
      switch (outcome) {
        case 'tap':
          latest.current.onTap();
          return;
        case 'send':
          // Held long enough but the timer never fired (busy thread): nothing is recording, so it is a tap.
          if (holding) latest.current.onRelease();
          else latest.current.onTap();
          return;
        case 'cancel':
          if (holding) latest.current.onCancel();
          return;
        case 'lock':
          if (holding) latest.current.onLock();
          return;
        default:
      }
    }

    function onCancel(ev: globalThis.PointerEvent): void {
      if (ev.pointerId !== pointerId || finished) return;
      const wasHolding = holding;
      end();
      if (wasHolding) latest.current.onLock();
    }

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  };

  const onClick = (event: MouseEvent<HTMLButtonElement>): void => {
    if (performance.now() < swallowClickUntil.current) {
      event.preventDefault();
      return;
    }
    latest.current.onTap();
  };

  return {
    /** Spread onto the mic `<button>`. */
    bind: {
      onPointerDown,
      onClick,
      onPointerEnter: () => latest.current.onPreload?.(),
      onFocus: () => latest.current.onPreload?.(),
      // A long press on Android raises a context menu over a button; the hold must own it.
      onContextMenu: (event: MouseEvent<HTMLButtonElement>) => event.preventDefault(),
    },
    /** Non-null while a touch is held past the threshold: the hint under the thumb follows `intent`. */
    hold,
  };
}
