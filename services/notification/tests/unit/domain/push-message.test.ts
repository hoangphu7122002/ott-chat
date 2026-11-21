import { describe, expect, it } from 'vitest';
import {
  buildFriendRequestPush,
  buildGroupAddedPush,
  buildMessagePush,
  buildReactionPush,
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
      channel: 'messages',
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

// D-193, FR-8.7 — the other kinds, each on its own channel and with its own collapse tag.
describe('buildMessagePush as a mention', () => {
  const mention = buildMessagePush({ ...facts, kind: 'mention' });

  it('says who mentioned you, on the mentions channel, under a tag of its own', () => {
    expect(mention).toEqual({
      type: 'mention',
      channel: 'mentions',
      title: 'An Nguyen mentioned you',
      body: 'hello there',
      tag: 'mention:c1',
      data: { type: 'mention', conversationId: 'c1', messageId: 'm1' },
    });
    // A later plain message in the thread (tag `c1`) must not replace "you were mentioned".
    expect(mention.tag).not.toBe(buildMessagePush(facts).tag);
  });

  it('hides the text like a message does', () => {
    const hidden = buildMessagePush({ ...facts, kind: 'mention', showPreview: false });
    expect(hidden.body).toBe(HIDDEN_BODY);
    expect(JSON.stringify(hidden)).not.toContain('hello there');
  });

  it('has a title with no name', () => {
    expect(buildMessagePush({ ...facts, kind: 'mention', senderName: null }).title).toBe(
      'Someone mentioned you',
    );
  });
});

describe('buildReactionPush', () => {
  const facts = { reactorName: 'Rae', reaction: 'heart', conversationId: 'c1', messageId: 'm1' };

  it('names the reactor and the reaction, never the message, one tag per message', () => {
    expect(buildReactionPush(facts)).toEqual({
      type: 'reaction',
      channel: 'reactions',
      title: 'Rae',
      body: 'Reacted ❤️ to your message',
      tag: 'reaction:m1',
      data: { type: 'reaction', conversationId: 'c1', messageId: 'm1' },
    });
  });

  it('copes with a code it does not know and a reactor with no name', () => {
    const push = buildReactionPush({ ...facts, reactorName: null, reaction: 'confetti' });
    expect(push.title).toBe(FALLBACK_TITLE);
    expect(push.body).toBe('Reacted to your message');
  });
});

describe('buildFriendRequestPush', () => {
  it('names the requester, on the social channel, and carries what a tap needs', () => {
    expect(buildFriendRequestPush({ fromName: 'Ada', requestId: 'r1', fromUserId: 'u1' })).toEqual({
      type: 'friend_request',
      channel: 'social',
      title: 'New friend request',
      body: 'Ada sent you a friend request',
      tag: 'friend-request:r1',
      data: { type: 'friend_request', requestId: 'r1', userId: 'u1' },
    });
  });

  it('says "Someone" for a snapshot written before the name was carried', () => {
    expect(buildFriendRequestPush({ fromName: undefined, requestId: 'r1', fromUserId: 'u1' }).body).toBe(
      'Someone sent you a friend request',
    );
  });
});

describe('buildGroupAddedPush', () => {
  it('titles with the group, says who added you, opens the group', () => {
    expect(buildGroupAddedPush({ actorName: 'Ada', groupName: 'Team', conversationId: 'c1' })).toEqual({
      type: 'group_added',
      channel: 'social',
      title: 'Team',
      body: 'Ada added you to the group',
      tag: 'group:c1',
      data: { type: 'group_added', conversationId: 'c1' },
    });
  });

  it('copes with no names', () => {
    const push = buildGroupAddedPush({ actorName: null, groupName: null, conversationId: 'c1' });
    expect(push.title).toBe('Added to a group');
    expect(push.body).toBe('Someone added you to a group');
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
