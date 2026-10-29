import { describe, expect, it } from 'vitest';
import { createBlockChecker } from '@chat/adapters/outbound/store/block-checker.js';
import { createCommonGroupsReader } from '@chat/adapters/outbound/store/common-groups-reader.js';
import {
  addTestMember,
  createTestDirectConversation,
  createTestGroupConversation,
  db,
  softDeleteTestConversation,
  softDeleteTestMember,
  sql,
  testUserId,
} from './support.js';

const blocks = createBlockChecker(db);
const common = createCommonGroupsReader(db);

/** chat's copy of identity's blocks (D-129); a test writes it directly, the way a BlockChanged would. */
const block = async (blockerId: string, blockedId: string, deleted = false): Promise<void> => {
  await sql`insert into chat.blocks (blocker_id, blocked_id, deleted_at, source_at)
            values (${blockerId}, ${blockedId}, ${deleted ? new Date().toISOString() : null}, now())`;
};

describe('the block checker: a read of chat.blocks (D-120, D-129)', () => {
  it('sees a block from either side', async () => {
    const [an, binh] = [testUserId(), testUserId()];
    await block(binh, an);

    const ab = await blocks.blockedBetween(an, binh);
    const ba = await blocks.blockedBetween(binh, an);
    expect(ab.ok && ab.value).toBe(true);
    expect(ba.ok && ba.value).toBe(true);
  });

  it('an unblocked (soft-deleted) row is no block; a stranger pair is none', async () => {
    const [an, binh, chi] = [testUserId(), testUserId(), testUserId()];
    await block(an, binh, true);

    const lifted = await blocks.blockedBetween(an, binh);
    const strangers = await blocks.blockedBetween(an, chi);
    expect(lifted.ok && lifted.value).toBe(false);
    expect(strangers.ok && strangers.value).toBe(false);
  });
});

describe('the common groups reader (release #11 B3)', () => {
  it('lists only live groups both are current members of', async () => {
    const [an, binh, chi] = [testUserId(), testUserId(), testUserId()];
    const shared = await createTestGroupConversation({ ownerId: an });
    const onlyMine = await createTestGroupConversation({ ownerId: an });
    const theyLeft = await createTestGroupConversation({ ownerId: an });
    const deleted = await createTestGroupConversation({ ownerId: an });
    const withChi = await createTestGroupConversation({ ownerId: chi });
    const direct = await createTestDirectConversation({ directKey: [an, binh].sort().join(':') });

    for (const g of [shared, theyLeft, deleted]) {
      await addTestMember(g.id, an);
      await addTestMember(g.id, binh);
    }
    await addTestMember(onlyMine.id, an);
    await addTestMember(withChi.id, chi);
    await addTestMember(withChi.id, binh);
    await addTestMember(direct.id, an);
    await addTestMember(direct.id, binh);
    await softDeleteTestMember(theyLeft.id, binh);
    await softDeleteTestConversation(deleted.id);

    const result = await common.groupIdsInCommon(an, binh);
    const reverse = await common.groupIdsInCommon(binh, an);

    expect(result.ok && [...result.value]).toEqual([shared.id]);
    expect(reverse.ok && [...reverse.value]).toEqual([shared.id]);
  });

  it('a caller who left sees nothing in common', async () => {
    const [an, binh] = [testUserId(), testUserId()];
    const g = await createTestGroupConversation({ ownerId: binh });
    await addTestMember(g.id, an);
    await addTestMember(g.id, binh);
    await softDeleteTestMember(g.id, an);

    const result = await common.groupIdsInCommon(an, binh);
    expect(result.ok && [...result.value]).toEqual([]);
  });
});
