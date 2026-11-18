/**
 * The two clock strings a message has: the short `14:32` a screen reader and
 * the hover chip read, and the full date and time a tooltip carries. Pure.
 *
 * 24-hour in both languages for the reason `MessageBubble.timeLabel` gives:
 * a 12-hour clock is a third wider in the narrowest place in the app.
 */
export function shortTime(createdAt: string, locale: string): string {
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function fullTime(createdAt: string, locale: string): string {
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return '';
  return at.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'medium', hour12: false });
}
