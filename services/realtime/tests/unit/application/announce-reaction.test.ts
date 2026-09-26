import { isErr, isOk } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { announceReaction } from '@realtime/application/announce-reaction.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeMembershipRepository,
  FakeReactionRepository,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

describe('announceReaction', () => {
  it('posts a ReactionFrame carrying the whole summary, never a delta', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-1', connectedAt: NOW },
    ]);
    const reactions = new FakeReactionRepository({
      'msg-1': [
        { userId: 'user-1', code: 'heart' },
        { userId: 'user-2', code: 'heart' },
        { userId: 'user-3', code: 'laugh' },
      ],
    });
    const poster = new FakeConnectionPoster();

    const result = await announceReaction(
      { memberships, connections, reactions, poster },
      { conversationId: 'conv-1', messageId: 'msg-1' },
    );

    expect(isOk(result)).toBe(true);
    expect(poster.posted).toHaveLength(1);
    const frame = poster.posted[0]?.frame;
    expect(frame?.type).toBe('reaction');
    if (frame?.type !== 'reaction') throw new Error('expected a reaction frame');
    expect(frame.conversationId).toBe('conv-1');
    expect(frame.messageId).toBe('msg-1');
    expect(frame.reactions).toEqual(
      expect.arrayContaining([
        { code: 'heart', count: 2, mine: true },
        { code: 'laugh', count: 1, mine: false },
      ]),
    );
  });

  it("`mine` differs per recipient — each connection's own user, not the reactor's", async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    memberships.add('conv-1', 'user-3');
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-1', connectedAt: NOW },
      { userId: 'user-3', connectionId: 'conn-3', connectedAt: NOW },
    ]);
    const reactions = new FakeReactionRepository({
      'msg-1': [{ userId: 'user-1', code: 'heart' }],
    });
    const poster = new FakeConnectionPoster();

    await announceReaction(
      { memberships, connections, reactions, poster },
      { conversationId: 'conv-1', messageId: 'msg-1' },
    );

    const byConnection = new Map(poster.posted.map((p) => [p.connectionId, p.frame]));
    const forUser1 = byConnection.get('conn-1');
    const forUser3 = byConnection.get('conn-3');
    if (forUser1?.type !== 'reaction' || forUser3?.type !== 'reaction')
      throw new Error('expected reaction frames');
    expect(forUser1.reactions).toEqual([{ code: 'heart', count: 1, mine: true }]);
    expect(forUser3.reactions).toEqual([{ code: 'heart', count: 1, mine: false }]);
  });

  it('reaches every connection of every member (FR-9.1 — sender-symmetric, same as announceMessage)', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-phone', connectedAt: NOW },
      { userId: 'user-1', connectionId: 'conn-laptop', connectedAt: NOW },
    ]);
    const reactions = new FakeReactionRepository({ 'msg-1': [{ userId: 'user-1', code: 'heart' }] });
    const poster = new FakeConnectionPoster();

    await announceReaction(
      { memberships, connections, reactions, poster },
      { conversationId: 'conv-1', messageId: 'msg-1' },
    );

    expect(poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-laptop', 'conn-phone']);
  });

  it('a message with no reactions left (all removed) still announces — an empty list, not a skip', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-1', connectedAt: NOW },
    ]);
    const reactions = new FakeReactionRepository();
    const poster = new FakeConnectionPoster();

    await announceReaction(
      { memberships, connections, reactions, poster },
      { conversationId: 'conv-1', messageId: 'msg-1' },
    );

    const frame = poster.posted[0]?.frame;
    if (frame?.type !== 'reaction') throw new Error('expected a reaction frame');
    expect(frame.reactions).toEqual([]);
  });

  it('a failed post is not an error — forgotten, not surfaced (D-110)', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-stale', connectedAt: NOW },
    ]);
    const reactions = new FakeReactionRepository({ 'msg-1': [{ userId: 'user-1', code: 'heart' }] });
    const poster = new FakeConnectionPoster(new Set(['conn-stale']));

    const result = await announceReaction(
      { memberships, connections, reactions, poster },
      { conversationId: 'conv-1', messageId: 'msg-1' },
    );

    expect(isOk(result)).toBe(true);
    expect(connections.forgotten).toEqual(['conn-stale']);
  });

  it('propagates a failure to read who to tell — never a failure reading the reactions themselves', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.fail();
    const connections = new FakeConnectionRepository();
    const reactions = new FakeReactionRepository();
    const poster = new FakeConnectionPoster();

    const result = await announceReaction(
      { memberships, connections, reactions, poster },
      { conversationId: 'conv-1', messageId: 'msg-1' },
    );

    expect(isErr(result)).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });

  it('propagates a failure to read the reactions themselves', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    const connections = new FakeConnectionRepository();
    const reactions = new FakeReactionRepository();
    reactions.fail();
    const poster = new FakeConnectionPoster();

    const result = await announceReaction(
      { memberships, connections, reactions, poster },
      { conversationId: 'conv-1', messageId: 'msg-1' },
    );

    expect(isErr(result)).toBe(true);
  });
});
