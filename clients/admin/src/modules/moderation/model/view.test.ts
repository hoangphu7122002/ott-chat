import { describe, expect, it } from 'vitest';
import type { ModerationEntryDto } from '@chat/contract/api/admin';
import type { ReviewMap } from './triage';
import { hasModerationFilters, parseModerationView, reasonsOf, sameSenderEntries, viewEntries } from './view';

const entry = (
  messageId: string,
  senderId: string,
  reason: string,
  retractedAt: string,
  body: string | null = null,
): ModerationEntryDto => ({
  messageId,
  conversationId: 'c1',
  conversationName: messageId === 'm3' ? null : 'Study group',
  senderId,
  senderName: `Sender ${senderId}`,
  body,
  reason,
  sentAt: retractedAt,
  retractedAt,
  review: null,
});

const ROWS = [
  entry('m1', 'u1', 'Spam', '2026-11-18T10:00:00.000Z', 'Buy followers'),
  entry('m2', 'u2', 'Harassment', '2026-11-18T09:00:00.000Z', 'Idiots'),
  entry('m3', 'u1', 'Spam', '2026-11-18T11:00:00.000Z'),
];
const REVIEWS: ReviewMap = { m2: { decision: 'approved', at: 't', restored: false } };
const view = (query: string) => parseModerationView(new URLSearchParams(query));
const ids = (rows: readonly ModerationEntryDto[]) => rows.map((r) => r.messageId);

describe('parseModerationView', () => {
  it('reads q, reason, review and sort', () => {
    const parsed = view('q=spam&reason=Spam&review=pending&sort=time:desc');
    expect(parsed).toEqual({
      q: 'spam',
      reason: 'Spam',
      review: 'pending',
      sort: { key: 'time', dir: 'desc' },
    });
    expect(hasModerationFilters(parsed)).toBe(true);
  });

  it('ignores an unknown review state or sort', () => {
    const parsed = view('review=done&sort=body:asc');
    expect(parsed.review).toBeUndefined();
    expect(parsed.sort).toBeNull();
    expect(hasModerationFilters(parsed)).toBe(false);
  });
});

describe('viewEntries', () => {
  it('keeps the server order by default', () => {
    expect(ids(viewEntries(ROWS, view(''), REVIEWS))).toEqual(['m1', 'm2', 'm3']);
  });

  it('filters by reason and by review state', () => {
    expect(ids(viewEntries(ROWS, view('reason=Spam'), REVIEWS))).toEqual(['m1', 'm3']);
    expect(ids(viewEntries(ROWS, view('review=approved'), REVIEWS))).toEqual(['m2']);
    expect(ids(viewEntries(ROWS, view('review=pending'), REVIEWS))).toEqual(['m1', 'm3']);
  });

  it('searches sender, conversation, reason and body, accent-insensitively', () => {
    expect(ids(viewEntries(ROWS, view('q=followers'), REVIEWS))).toEqual(['m1']);
    expect(ids(viewEntries(ROWS, view('q=harass'), REVIEWS))).toEqual(['m2']);
    expect(ids(viewEntries(ROWS, view('q=study'), REVIEWS))).toEqual(['m1', 'm2']);
  });

  it('sorts by time, newest first on the first click', () => {
    expect(ids(viewEntries(ROWS, view('sort=time:desc'), REVIEWS))).toEqual(['m3', 'm1', 'm2']);
    expect(ids(viewEntries(ROWS, view('sort=time:asc'), REVIEWS))).toEqual(['m2', 'm1', 'm3']);
  });

  it('sorts by review state: pending first', () => {
    expect(ids(viewEntries(ROWS, view('sort=review:asc'), REVIEWS))).toEqual(['m1', 'm3', 'm2']);
  });

  it('a decided entry leaves a "pending" view at once', () => {
    const after: ReviewMap = {
      ...REVIEWS,
      m1: { decision: 'rejected', reason: 'other', at: 't', restored: false },
    };
    expect(ids(viewEntries(ROWS, view('review=pending'), after))).toEqual(['m3']);
  });
});

describe('reasonsOf', () => {
  it('lists each reason once, alphabetically', () => {
    expect(reasonsOf(ROWS)).toEqual(['Harassment', 'Spam']);
  });
});

describe('sameSenderEntries', () => {
  it("lists the sender's other removed messages, newest first", () => {
    expect(ids(sameSenderEntries(ROWS, ROWS[0]!))).toEqual(['m3']);
    expect(sameSenderEntries(ROWS, ROWS[1]!)).toEqual([]);
  });
});
