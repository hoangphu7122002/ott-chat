/**
 * A call length as a clock reads it: `3:12`, `0:07`, and `1:02:03` past an hour
 * (FR-14.2). Whole seconds in, never negative, never `NaN`: the in-call timer
 * and the call-log line both print this, and a stray `-0:01` after a clock
 * adjustment would be a bug on the one screen nobody can refresh.
 */
export function formatCallDuration(totalSeconds: number): string {
  const seconds = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}
