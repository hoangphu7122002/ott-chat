import { describe, expect, it } from 'vitest';
import {
  buildMessagePush,
  FALLBACK_TITLE,
  HIDDEN_BODY,
  PUSH_BODY_MAX_CHARS,
  truncateBody,
} from '@notification/domain/push-message.js';

const facts = {
  senderName: 'An Nguyen',
  preview: 'hello there',
  conversationId: 'c1',
  messageId: 'm1',
  showPreview: true,
};

describe('buildMessagePush', () => {
  it('titles with the sender, bodies with the preview, tags with the conversation, and carries the deep-link data', () => {
    expect(buildMessagePush(facts)).toEqual({
      type: 'message',
      title: 'An Nguyen',
      body: 'hello there',
      tag: 'c1',
      data: { type: 'message', conversationId: 'c1', messageId: 'm1' },
    });
  });

  it('says "New message" when the preview is off — the text must not reach the lock screen', () => {
    const push = buildMessagePush({ ...facts, showPreview: false });
    expect(push.body).toBe(HIDDEN_BODY);
    expect(JSON.stringify(push)).not.toContain('hello there');
  });

  it('says "New message" for a message with nothing to show', () => {
    expect(buildMessagePush({ ...facts, preview: '   ' }).body).toBe(HIDDEN_BODY);
  });

  it('titles with the fallback when chat has no name for the sender', () => {
    expect(buildMessagePush({ ...facts, senderName: null }).title).toBe(FALLBACK_TITLE);
    expect(buildMessagePush({ ...facts, senderName: undefined }).title).toBe(FALLBACK_TITLE);
  });

  it('keeps a label preview for media ("Photo") as the body', () => {
    expect(buildMessagePush({ ...facts, preview: 'Photo' }).body).toBe('Photo');
  });
});

describe('truncateBody', () => {
  it('leaves a short text alone and flattens newlines', () => {
    expect(truncateBody('a\n\nb  c')).toBe('a b c');
  });

  it('cuts at the limit with an ellipsis', () => {
    const out = truncateBody('x'.repeat(PUSH_BODY_MAX_CHARS + 50));
    expect(Array.from(out)).toHaveLength(PUSH_BODY_MAX_CHARS + 1);
    expect(out.endsWith('…')).toBe(true);
  });

  it('counts code points, so an emoji at the cut is never split in half', () => {
    const out = truncateBody('😀'.repeat(PUSH_BODY_MAX_CHARS + 1));
    expect(out).toBe(`${'😀'.repeat(PUSH_BODY_MAX_CHARS)}…`);
  });

  it('does not add an ellipsis at exactly the limit', () => {
    const text = 'y'.repeat(PUSH_BODY_MAX_CHARS);
    expect(truncateBody(text)).toBe(text);
  });
});
