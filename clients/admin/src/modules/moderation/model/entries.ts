import type { ModerationEntryDto, ModerationPageDto } from '@chat/contract/api/admin';

/** First occurrence wins, as for the accounts list. */
export function flattenModerationPages(pages: readonly ModerationPageDto[]): readonly ModerationEntryDto[] {
  const seen = new Set<string>();
  const rows: ModerationEntryDto[] = [];
  for (const page of pages) {
    for (const item of page.items) {
      if (seen.has(item.messageId)) continue;
      seen.add(item.messageId);
      rows.push(item);
    }
  }
  return rows;
}

/** Longer than this (or with more than three lines) the text is clamped until expanded. */
export const CLAMP_CHARS = 160;
const CLAMP_LINES = 3;

export function isLongText(body: string | null): boolean {
  if (body === null) return false;
  return body.length > CLAMP_CHARS || body.split('\n').length > CLAMP_LINES;
}

/** The group's name, or `null` for a direct conversation (the caller supplies the words). */
export function conversationLabel(entry: Pick<ModerationEntryDto, 'conversationName'>): string | null {
  const name = entry.conversationName?.trim() ?? '';
  return name.length > 0 ? name : null;
}
