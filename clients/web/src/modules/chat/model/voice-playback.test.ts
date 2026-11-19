import { describe, expect, it } from 'vitest';
import type { ChatMessage, SentMessage } from './types';
import {
  PLAYED_MAX_ENTRIES,
  markPlayed,
  nextUnplayedFromSameSender,
  parsePlayed,
  serializePlayed,
  showUnplayedDot,
} from './voice-playback';

const AN = 'u-an';
const BINH = 'u-binh';

let seq = 0;
const base = (over: Partial<SentMessage>): SentMessage => {
  seq += 1;
  return {
    status: 'sent',
    id: `m${seq}`,
    conversationId: 'c1',
    senderId: AN,
    senderDisplayName: 'An',
    kind: 'text',
    body: 'hi',
    clientMsgId: `x${seq}`,
    seq,
    createdAt: '2026-11-19T10:00:00.000Z',
    ...over,
  };
};
const voice = (id: string, over: Partial<SentMessage> = {}): SentMessage =>
  base({
    id,
    kind: 'audio',
    body: '',
    media: { key: `k-${id}`, contentType: 'audio/webm', sizeBytes: 1000, durationMs: 5000 },
    ...over,
  });

describe('played set', () => {
  it('round-trips through storage text', () => {
    const set = markPlayed(markPlayed(new Set(), 'a'), 'b');
    expect([...parsePlayed(serializePlayed(set))]).toEqual(['a', 'b']);
  });

  it('survives garbage in storage', () => {
    expect(parsePlayed(null).size).toBe(0);
    expect(parsePlayed('not json').size).toBe(0);
    expect(parsePlayed('{"a":1}').size).toBe(0);
    expect([...parsePlayed('["a",3,null,"b"]')]).toEqual(['a', 'b']);
  });

  it('returns the same set when nothing changes', () => {
    const set = markPlayed(new Set(), 'a');
    expect(markPlayed(set, 'a')).toBe(set);
  });

  it('forgets the oldest first past the cap', () => {
    let set: ReadonlySet<string> = new Set();
    for (let index = 0; index < PLAYED_MAX_ENTRIES + 5; index += 1) set = markPlayed(set, `id${index}`);
    expect(set.size).toBe(PLAYED_MAX_ENTRIES);
    expect(set.has('id0')).toBe(false);
    expect(set.has(`id${PLAYED_MAX_ENTRIES + 4}`)).toBe(true);
  });
});

describe('the unplayed dot', () => {
  it('shows on a received, unplayed voice message only', () => {
    expect(showUnplayedDot(voice('v'), 'u-me', new Set())).toBe(true);
    expect(showUnplayedDot(voice('v'), 'u-me', new Set(['v']))).toBe(false);
    expect(showUnplayedDot(voice('v', { senderId: 'u-me' }), 'u-me', new Set())).toBe(false);
    expect(showUnplayedDot(voice('v', { retractedAt: '2026-11-19T11:00:00.000Z' }), 'u-me', new Set())).toBe(
      false,
    );
    expect(showUnplayedDot(base({}), 'u-me', new Set())).toBe(false);
  });
});

describe('nextUnplayedFromSameSender (the autoplay chain)', () => {
  const played = new Set<string>();

  it('continues to the next unplayed voice message from the same sender', () => {
    const thread: ChatMessage[] = [voice('a'), voice('b'), voice('c')];
    expect(nextUnplayedFromSameSender(thread, 'a', played)?.id).toBe('b');
    expect(nextUnplayedFromSameSender(thread, 'b', played)?.id).toBe('c');
  });

  it('ends at the end of the thread and for an unknown id', () => {
    const thread: ChatMessage[] = [voice('a'), voice('b')];
    expect(nextUnplayedFromSameSender(thread, 'b', played)).toBeNull();
    expect(nextUnplayedFromSameSender(thread, 'nope', played)).toBeNull();
  });

  it('ends at a non-audio message', () => {
    expect(nextUnplayedFromSameSender([voice('a'), base({ id: 't' }), voice('c')], 'a', played)).toBeNull();
  });

  it('ends at another sender, even if their message is an unplayed voice message', () => {
    expect(nextUnplayedFromSameSender([voice('a'), voice('b', { senderId: BINH })], 'a', played)).toBeNull();
  });

  it('ends at a message already played', () => {
    expect(nextUnplayedFromSameSender([voice('a'), voice('b')], 'a', new Set(['b']))).toBeNull();
  });

  it('ends at a retracted voice message and at a system line', () => {
    const retracted = voice('b', { retractedAt: '2026-11-19T11:00:00.000Z' });
    expect(nextUnplayedFromSameSender([voice('a'), retracted], 'a', played)).toBeNull();
    expect(
      nextUnplayedFromSameSender([voice('a'), base({ id: 's', kind: 'system', body: '' })], 'a', played),
    ).toBeNull();
  });

  it('ends at one still sending or without media', () => {
    const sending: ChatMessage = {
      status: 'sending',
      clientMsgId: 'z',
      conversationId: 'c1',
      senderId: AN,
      kind: 'audio',
      body: '',
      createdAt: '2026-11-19T10:00:00.000Z',
    };
    expect(nextUnplayedFromSameSender([voice('a'), sending], 'a', played)).toBeNull();
    const { media: _media, ...noMedia } = voice('b');
    void _media;
    expect(nextUnplayedFromSameSender([voice('a'), noMedia as SentMessage], 'a', played)).toBeNull();
  });
});
