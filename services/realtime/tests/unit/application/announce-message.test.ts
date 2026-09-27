import type { MessageDto } from '@chat/contract/api/message.js';
import { isErr, isOk } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { announceMessage } from '@realtime/application/announce-message.js';
import {
  FakeConnectionPoster,
  FakeConnectionRepository,
  FakeMembershipRepository,
} from '@realtime/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const message: MessageDto = {
  id: 'msg-1',
  conversationId: 'conv-1',
  senderId: 'user-1',
  senderDisplayName: 'Nguyễn Hoàng Phú',
  kind: 'text',
  body: 'hi',
  clientMsgId: 'client-1',
  seq: 5,
  createdAt: NOW.toISOString(),
};

describe('announceMessage', () => {
  it('reaches a member who joined after this message — membership is read fresh, not filtered by seq', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'late-joiner');
    const connections = new FakeConnectionRepository([
      { userId: 'late-joiner', connectionId: 'conn-late', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster();

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isOk(result)).toBe(true);
    expect(poster.posted.map((p) => p.connectionId)).toContain('conn-late');
  });

  it('a removed member receives nothing (FR-2.4)', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'removed-user');
    memberships.remove('conv-1', 'removed-user');
    const connections = new FakeConnectionRepository([
      { userId: 'removed-user', connectionId: 'conn-removed', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster();

    await announceMessage({ memberships, connections, poster }, { conversationId: 'conv-1', message });

    expect(poster.posted).toHaveLength(0);
  });

  it("the sender's other devices receive it too (FR-9.1)", async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-phone', connectedAt: NOW },
      { userId: 'user-1', connectionId: 'conn-laptop', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster();

    await announceMessage({ memberships, connections, poster }, { conversationId: 'conv-1', message });

    const posted = poster.posted.map((p) => p.connectionId).sort();
    expect(posted).toEqual(['conn-laptop', 'conn-phone']);
  });

  it('a failed post is not an error — the stale connection is forgotten, and posting to everyone else still happens', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    memberships.add('conv-1', 'user-2');
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-stale', connectedAt: NOW },
      { userId: 'user-2', connectionId: 'conn-live', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster(new Set(['conn-stale']));

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isOk(result)).toBe(true);
    expect(connections.forgotten).toEqual(['conn-stale']);
    expect(poster.posted.map((p) => p.connectionId)).toContain('conn-live');
  });

  it('a poster that throws is treated the same as a failed post — forgotten, not surfaced', async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    const connections = new FakeConnectionRepository([
      { userId: 'user-1', connectionId: 'conn-broken', connectedAt: NOW },
    ]);
    const poster = new FakeConnectionPoster(new Set(), new Set(['conn-broken']));

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isOk(result)).toBe(true);
    expect(connections.forgotten).toEqual(['conn-broken']);
  });

  it("propagates a failure to read who to tell — this function's own Result never masks a membership lookup failure", async () => {
    const memberships = new FakeMembershipRepository();
    memberships.fail();
    const connections = new FakeConnectionRepository();
    const poster = new FakeConnectionPoster();

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isErr(result)).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });

  it("propagates a failure to read who to tell — this function's own Result never masks a connection lookup failure", async () => {
    const memberships = new FakeMembershipRepository();
    memberships.add('conv-1', 'user-1');
    const connections = new FakeConnectionRepository();
    connections.fail();
    const poster = new FakeConnectionPoster();

    const result = await announceMessage(
      { memberships, connections, poster },
      { conversationId: 'conv-1', message },
    );

    expect(isErr(result)).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });
});
