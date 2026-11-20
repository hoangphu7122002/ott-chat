import { describe, expect, it } from 'vitest';
import type { ReplyOriginalDto } from '@chat/contract/api/message';
import { buildQuote, canReplyTo, clampPreview, pointerTo, QUOTE_PREVIEW_MAX_CHARS } from './reply-quote';
import type { SentMessage } from './types';

const sent = (overrides: Partial<SentMessage> = {}): SentMessage => ({
  status: 'sent',
  id: 'm1',
  conversationId: 'c1',
  senderId: 'u2',
  senderDisplayName: 'An',
  kind: 'text',
  body: 'hello there',
  clientMsgId: 'cm1',
  seq: 7,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const snapshot = (overrides: Partial<ReplyOriginalDto> = {}): ReplyOriginalDto => ({
  seq: 3,
  senderId: 'u3',
  senderDisplayName: 'Bình',
  kind: 'text',
  preview: 'from the server',
  retracted: false,
  ...overrides,
});

describe('clampPreview', () => {
  it('flattens newlines and runs of spaces into one line', () => {
    expect(clampPreview('a\n\n  b\tc')).toBe('a b c');
  });

  it('cuts a long text with an ellipsis and leaves a short one alone', () => {
    const long = 'x'.repeat(QUOTE_PREVIEW_MAX_CHARS + 20);
    expect(clampPreview(long)).toBe(`${'x'.repeat(QUOTE_PREVIEW_MAX_CHARS)}…`);
    expect(clampPreview('short')).toBe('short');
  });

  it('counts characters, not UTF-16 units, so an emoji is never split in half', () => {
    const text = '😀'.repeat(QUOTE_PREVIEW_MAX_CHARS + 1);
    expect(clampPreview(text)).toBe(`${'😀'.repeat(QUOTE_PREVIEW_MAX_CHARS)}…`);
  });
});

describe('buildQuote', () => {
  it('quotes a loaded text original live, with its sender and seq', () => {
    const quote = buildQuote({ messageId: 'm1', original: null }, [sent()]);
    expect(quote).toEqual({
      messageId: 'm1',
      seq: 7,
      senderId: 'u2',
      senderName: 'An',
      body: { kind: 'text', text: 'hello there' },
      jumpable: true,
    });
  });

  it('prefers the loaded original to the server snapshot, so a retraction shows at once', () => {
    const retracted = sent({ retractedAt: '2026-01-02T00:00:00.000Z', body: '' });
    const quote = buildQuote({ messageId: 'm1', original: snapshot({ preview: 'stale text' }) }, [retracted]);
    expect(quote.body).toEqual({ kind: 'retracted' });
    expect(quote.jumpable).toBe(true);
  });

  it('labels media by kind instead of showing a body', () => {
    for (const media of ['image', 'video', 'document'] as const) {
      const quote = buildQuote({ messageId: 'm1', original: null }, [sent({ kind: media, body: '' })]);
      expect(quote.body).toEqual({ kind: 'media', media });
    }
  });

  it('falls back to the snapshot when the original is not loaded (older than the page)', () => {
    const quote = buildQuote({ messageId: 'far', original: snapshot() }, [sent()]);
    expect(quote).toEqual({
      messageId: 'far',
      seq: 3,
      senderId: 'u3',
      senderName: 'Bình',
      body: { kind: 'text', text: 'from the server' },
      jumpable: true,
    });
  });

  it('reads a retracted snapshot as retracted, whatever preview it carries', () => {
    const quote = buildQuote(
      { messageId: 'far', original: snapshot({ retracted: true, preview: 'leak' }) },
      [],
    );
    expect(quote.body).toEqual({ kind: 'retracted' });
  });

  it('is unavailable, and not clickable, with neither a loaded original nor a snapshot', () => {
    const quote = buildQuote({ messageId: 'gone', original: null }, [sent()]);
    expect(quote.body).toEqual({ kind: 'unavailable' });
    expect(quote.jumpable).toBe(false);
    expect(quote.seq).toBeNull();
  });

  it('never quotes a system line as text', () => {
    const quote = buildQuote({ messageId: 'm1', original: null }, [sent({ kind: 'system', body: '' })]);
    expect(quote.body).toEqual({ kind: 'unavailable' });
  });

  it('keeps a null sender name null — the caller owns the one fallback wording', () => {
    const quote = buildQuote({ messageId: 'm1', original: null }, [sent({ senderDisplayName: null })]);
    expect(quote.senderName).toBeNull();
  });
});

describe('pointerTo', () => {
  it('is a pointer with nothing resolved', () => {
    expect(pointerTo('m9')).toEqual({ messageId: 'm9', original: null });
  });
});

describe('canReplyTo', () => {
  it('offers Reply on a sent text or media message', () => {
    expect(canReplyTo(sent())).toBe(true);
    expect(canReplyTo(sent({ kind: 'image', body: '' }))).toBe(true);
  });

  it('does not on a retracted message, a system line, or one still sending', () => {
    expect(canReplyTo(sent({ retractedAt: '2026-01-02T00:00:00.000Z' }))).toBe(false);
    expect(canReplyTo(sent({ kind: 'system', body: '' }))).toBe(false);
    expect(
      canReplyTo({
        status: 'sending',
        clientMsgId: 'x',
        conversationId: 'c1',
        senderId: 'u1',
        kind: 'text',
        body: 'hi',
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    ).toBe(false);
  });
});

describe('buildQuote for a voice message (FR-5.14)', () => {
  const voiceMedia = { key: 'k', contentType: 'audio/webm', sizeBytes: 100, durationMs: 34_000 };

  it('a snapshot has no length: it quotes as plain "voice message"', () => {
    const quote = buildQuote({ messageId: 'm9', original: snapshot({ kind: 'audio', preview: '' }) }, []);
    expect(quote.body).toEqual({ kind: 'media', media: 'audio' });
    const withLength = buildQuote(
      { messageId: 'm9', original: snapshot({ kind: 'audio', preview: '', durationMs: 34_000 }) },
      [],
    );
    expect(withLength.body).toEqual({ kind: 'media', media: 'audio', durationMs: 34_000 });
    expect(quote.jumpable).toBe(true);
  });

  it('a loaded original knows its length, so the quote can say m:ss', () => {
    const quote = buildQuote({ messageId: 'm1', original: null }, [
      sent({ id: 'm1', kind: 'audio', body: '', media: voiceMedia }),
    ]);
    expect(quote.body).toEqual({ kind: 'media', media: 'audio', durationMs: 34_000 });
  });

  it('a retracted voice message quotes as retracted, never as audio', () => {
    expect(
      buildQuote({ messageId: 'm9', original: snapshot({ kind: 'audio', retracted: true }) }, []).body,
    ).toEqual({ kind: 'retracted' });
    const live = sent({
      id: 'm1',
      kind: 'audio',
      body: '',
      media: voiceMedia,
      retractedAt: '2026-01-02T00:00:00.000Z',
    });
    expect(buildQuote({ messageId: 'm1', original: null }, [live]).body).toEqual({ kind: 'retracted' });
  });
});

describe('quoting a poll (FR-5.17)', () => {
  it('quotes the question, from the loaded original or the snapshot', () => {
    const live = sent({ kind: 'poll', body: 'Lunch?' });
    expect(buildQuote({ messageId: 'm1', original: null }, [live]).body).toEqual({
      kind: 'poll',
      text: 'Lunch?',
    });
    expect(
      buildQuote({ messageId: 'x', original: snapshot({ kind: 'poll', preview: 'Dinner?' }) }, []).body,
    ).toEqual({ kind: 'poll', text: 'Dinner?' });
  });

  it('says retracted once the poll is', () => {
    const live = sent({ kind: 'poll', body: '', retractedAt: '2026-01-02T00:00:00.000Z' });
    expect(buildQuote({ messageId: 'm1', original: null }, [live]).body).toEqual({ kind: 'retracted' });
  });
});
