import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createGroup } from '@chat/application/create-group.js';
import { groupChangePorts, systemMessages } from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const buildPorts = () => groupChangePorts({}, NOW);

describe('createGroup', () => {
  it('creates a group owned by the caller', async () => {
    const ports = buildPorts();
    const result = await createGroup(ports, { ownerId: 'owner-1', name: 'Book club' });

    expect(isOk(result)).toBe(true);
    if (!result.ok) return;
    expect(result.value.kind.value).toBe('group');
    expect(result.value.ownerId).toBe('owner-1');
    expect(result.value.groupName?.value).toBe('Book club');
  });

  it('makes the creator a member with role owner', async () => {
    const ports = buildPorts();
    const result = await createGroup(ports, { ownerId: 'owner-1', name: 'Book club' });
    if (!result.ok) throw new Error('expected ok');

    const membership = await ports.memberships.find(result.value.id, 'owner-1');
    expect(membership.ok && membership.value?.role.value).toBe('owner');
  });

  it('rejects a name that fails validation', async () => {
    const ports = buildPorts();
    const result = await createGroup(ports, { ownerId: 'owner-1', name: '' });
    expect(isErr(result)).toBe(true);
  });

  it('adds memberIds as members, ignoring the owner and repeats (UC-05)', async () => {
    const ports = buildPorts();
    const result = await createGroup(ports, {
      ownerId: 'owner-1',
      name: 'Book club',
      memberIds: ['member-1', 'member-1', 'owner-1', 'member-2'],
    });
    if (!result.ok) throw new Error('expected ok');

    const listed = await ports.memberships.listMembers(result.value.id);
    if (!listed.ok) throw new Error('expected ok');
    const roles = Object.fromEntries(listed.value.map((m) => [m.userId, m.role.value]));
    expect(roles).toEqual({ 'owner-1': 'owner', 'member-1': 'member', 'member-2': 'member' });
  });

  it('D-121 — writes one group_created system message, in the same transaction, and publishes it', async () => {
    const ports = buildPorts();
    const result = await createGroup(ports, {
      ownerId: 'owner-1',
      name: 'Book club',
      memberIds: ['member-1'],
    });
    if (!result.ok) throw new Error('expected ok');

    const lines = systemMessages(ports.messages);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.conversationId).toBe(result.value.id);
    expect(lines[0]?.senderId).toBe('owner-1');
    expect(lines[0]?.body).toBe('');
    expect(lines[0]?.system).toEqual({ type: 'group_created', actorId: 'owner-1', name: 'Book club' });
    expect(ports.transaction.committed).toBe(1);

    expect(ports.events.published).toEqual([
      expect.objectContaining({ type: 'MessageSent', messageId: lines[0]?.id, kind: 'system', preview: '' }),
    ]);
  });

  it('D-121 — every founder sees group_created: its seq is above their joinedAtSeq', async () => {
    const ports = buildPorts();
    const result = await createGroup(ports, {
      ownerId: 'owner-1',
      name: 'Book club',
      memberIds: ['member-1'],
    });
    if (!result.ok) throw new Error('expected ok');

    const [line] = systemMessages(ports.messages);
    for (const userId of ['owner-1', 'member-1']) {
      const membership = await ports.memberships.find(result.value.id, userId);
      if (!membership.ok || membership.value === null) throw new Error('expected a member');
      expect(line?.seq).toBeGreaterThan(membership.value.joinedAtSeq);
    }
  });

  it('D-121 — an invalid name writes nothing and publishes nothing', async () => {
    const ports = buildPorts();
    await createGroup(ports, { ownerId: 'owner-1', name: '' });
    expect(systemMessages(ports.messages)).toHaveLength(0);
    expect(ports.events.published).toHaveLength(0);
  });
});
