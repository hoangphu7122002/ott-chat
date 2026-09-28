import { describe, expect, it } from 'vitest';
import { systemClock } from '@ott/kernel';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import { createGroup } from '@chat/application/create-group.js';
import { leaveGroup } from '@chat/application/leave-group.js';
import { removeMember } from '@chat/application/remove-member.js';
import { transferOwnership } from '@chat/application/transfer-ownership.js';
import type { MessageDto } from '@chat/contract/api/message.js';
import type { Message } from '@chat/domain/message.js';
import { createTestProfile, db, sql } from './support.js';

/**
 * QA-5 — a system line carries the current names of the people it is about
 * (`MessageDto.systemPeople`) on every read path, so a thread paints names on
 * first paint, before members load. The QA-5 story end to end: Oli creates a
 * group with Ada and Bo, removes Ada, makes Bo owner, leaves.
 */
const ports = { transaction: createTransactionRunner(db), clock: systemClock };
const messages = createMessageRepository(db);

const names = (dto: MessageDto) =>
  Object.fromEntries((dto.systemPeople ?? []).map((p) => [p.id, p.displayName]));

const story = async () => {
  const oli = await createTestProfile({ displayName: 'Oli' });
  const ada = await createTestProfile({ displayName: 'Ada' });
  const bo = await createTestProfile({ displayName: 'Bo' });
  const created = await createGroup(ports, { ownerId: oli.id, name: 'Trip', memberIds: [ada.id, bo.id] });
  if (!created.ok) throw new Error(created.error.message);
  const id = created.value.id;
  expect((await removeMember(ports, { conversationId: id, callerId: oli.id, targetUserId: ada.id })).ok).toBe(
    true,
  );
  expect(
    (await transferOwnership(ports, { conversationId: id, callerId: oli.id, newOwnerId: bo.id })).ok,
  ).toBe(true);
  expect((await leaveGroup(ports, { conversationId: id, userId: oli.id })).ok).toBe(true);
  // Renamed after every line was written: the names must be today's (FR-1.3).
  await sql`update identity.profiles set display_name = 'Ada Renamed' where id = ${ada.id}`;
  return { id, oli: oli.id, ada: ada.id, bo: bo.id };
};

/** The four lines as DTOs, oldest first, keyed by event type. */
const byType = (items: readonly Message[]) =>
  Object.fromEntries(
    items
      .filter((m) => m.kind.value === 'system')
      .map((m) => {
        const dto = toMessageDto(m);
        return [dto.system?.type, dto] as const;
      }),
  );

const expectStory = (lines: Record<string, MessageDto>, who: Awaited<ReturnType<typeof story>>) => {
  expect(names(lines['group_created'] as MessageDto)).toEqual({ [who.oli]: 'Oli' });
  // The removed user, by her current name.
  expect(names(lines['member_removed'] as MessageDto)).toEqual({
    [who.oli]: 'Oli',
    [who.ada]: 'Ada Renamed',
  });
  expect(names(lines['owner_transferred'] as MessageDto)).toEqual({ [who.oli]: 'Oli', [who.bo]: 'Bo' });
  // The user who left, still named.
  expect(names(lines['member_left'] as MessageDto)).toEqual({ [who.oli]: 'Oli' });
};

describe('MessageDto.systemPeople (QA-5)', () => {
  it('history: every system line names its people, including the removed, the left, and the renamed', async () => {
    const who = await story();
    const page = await messages.historyBefore(who.id, null, 0, 50);
    if (!page.ok) throw new Error(page.error.message);
    expectStory(byType(page.value), who);
  });

  it('/sync: the same names, for the member who is still there', async () => {
    const who = await story();
    const delta = await createSyncReader(db).messagesSince(who.bo, 0, 1000);
    if (!delta.ok) throw new Error(delta.error.message);
    expectStory(
      byType(delta.value.filter((e) => e.message.conversationId === who.id).map((e) => e.message)),
      who,
    );
  });

  it('findById and the appendSystem echo carry it too', async () => {
    const who = await story();
    const written = await messages.appendSystem(
      who.id,
      { type: 'renamed', actorId: who.bo, name: 'Trip 2' },
      new Date(),
    );
    if (!written.ok) throw new Error(written.error.message);
    expect(names(toMessageDto(written.value))).toEqual({ [who.bo]: 'Bo' });

    const found = await messages.findById(written.value.id);
    if (!found.ok) throw new Error(found.error.message);
    expect(names(toMessageDto(found.value))).toEqual({ [who.bo]: 'Bo' });
  });

  it('is absent on a message a user sent', async () => {
    const who = await story();
    const sent = await messages.send(
      who.id,
      who.bo,
      { value: 'text' },
      'hi',
      crypto.randomUUID(),
      new Date(),
    );
    if (!sent.ok) throw new Error(sent.error.message);
    expect(toMessageDto(sent.value)).not.toHaveProperty('systemPeople');

    const page = await messages.historyBefore(who.id, null, 0, 1);
    if (!page.ok) throw new Error(page.error.message);
    expect(toMessageDto(page.value[0] as Message)).not.toHaveProperty('systemPeople');
  });
});
