import { describe, expect, it } from 'vitest';
import {
  CANCEL_DISTANCE_PX,
  HOLD_START_MS,
  LOCK_DISTANCE_PX,
  TAP_SLOP_PX,
  classifyGesture,
  gestureIntent,
} from './voice-gesture';

const at = (heldMs: number, dx = 0, dy = 0, released = false) =>
  classifyGesture({ heldMs, dx, dy, released });

describe('classifyGesture', () => {
  it('waits while down for less than the hold time', () => {
    expect(at(0)).toBe('pending');
    expect(at(HOLD_START_MS - 1)).toBe('pending');
  });

  it('a short press is a tap', () => {
    expect(at(120, 0, 0, true)).toBe('tap');
    expect(at(HOLD_START_MS - 1, 3, -4, true)).toBe('tap');
  });

  it('a short press that moved is a scroll, not a recording', () => {
    expect(at(100, 0, TAP_SLOP_PX + 1)).toBe('scroll');
    expect(at(100, 0, TAP_SLOP_PX + 1, true)).toBe('scroll');
  });

  it('holding past the threshold is recording; releasing sends', () => {
    expect(at(HOLD_START_MS)).toBe('holding');
    expect(at(2000, -10, -10)).toBe('holding');
    expect(at(2000, -10, -10, true)).toBe('send');
  });

  it('sliding left far enough cancels (also on release)', () => {
    expect(at(1000, -CANCEL_DISTANCE_PX + 1)).toBe('holding');
    expect(at(1000, -CANCEL_DISTANCE_PX)).toBe('cancel');
    expect(at(1000, -CANCEL_DISTANCE_PX, 0, true)).toBe('cancel');
  });

  it('sliding up far enough locks', () => {
    expect(at(1000, 0, -LOCK_DISTANCE_PX + 1)).toBe('holding');
    expect(at(1000, 0, -LOCK_DISTANCE_PX)).toBe('lock');
  });

  it('the larger pull wins when the thumb drifts both ways', () => {
    expect(at(1000, -120, -90)).toBe('cancel');
    expect(at(1000, -90, -120)).toBe('lock');
  });

  it('sliding right or down does nothing', () => {
    expect(at(1000, 200, 200)).toBe('holding');
    expect(at(1000, 200, 200, true)).toBe('send');
  });
});

describe('gestureIntent (the hint under the thumb)', () => {
  it('shows halfway to each threshold', () => {
    expect(gestureIntent(0, 0)).toBe('none');
    expect(gestureIntent(-(CANCEL_DISTANCE_PX / 2), 0)).toBe('cancel');
    expect(gestureIntent(0, -(LOCK_DISTANCE_PX / 2))).toBe('lock');
    expect(gestureIntent(-10, -10)).toBe('none');
  });
});
