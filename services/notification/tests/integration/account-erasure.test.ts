import { uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createAccountErasure } from '@notification/adapters/outbound/store/account-erasure.js';
import { db, sql } from './support.js';

const erasure = createAccountErasure(db);
const NOW = new Date('2026-11-18T10:00:00.000Z');

const must = (result: { ok: boolean }): void => {
  if (!result.ok) throw new Error('erasure failed');
};

const notify = async (recipientId: string, actorId: string): Promise<string> => {
  const id = uuidv7();
  await sql`insert into notification.notifications (id, recipient_id, type, conversation_id, message_id, actor_id, preview)
            values (${id}, ${recipientId}, 'message', ${uuidv7()}, ${uuidv7()}, ${actorId}, 'hi')`;
  return id;
};

const deletedAt = async (id: string): Promise<Date | null> => {
  const [row] = await sql<{ deleted_at: Date | null }[]>`
    select deleted_at from notification.notifications where id = ${id}`;
  return row?.deleted_at ? new Date(row.deleted_at) : null;
};

describe('AccountErasure over notification (FR-1.12, D-147)', () => {
  it('soft-deletes everything addressed to the user, and only that', async () => {
    const gone = uuidv7();
    const other = uuidv7();
    const mine1 = await notify(gone, other);
    const mine2 = await notify(gone, other);
    const theirs = await notify(other, gone); // someone else's inbox, about the user

    must(await erasure.eraseFor(gone, NOW));

    expect(await deletedAt(mine1)).toEqual(NOW);
    expect(await deletedAt(mine2)).toEqual(NOW);
    expect(await deletedAt(theirs)).toBeNull();
  });

  it('also retires the user’s registered devices (D-189), and only theirs', async () => {
    const gone = uuidv7();
    const other = uuidv7();
    const goneToken = `gone-token-${uuidv7()}`;
    const otherToken = `other-token-${uuidv7()}`;
    await sql`insert into notification.devices (id, user_id, token, platform) values (${uuidv7()}, ${gone}, ${goneToken}, 'android'), (${uuidv7()}, ${other}, ${otherToken}, 'android')`;

    must(await erasure.eraseFor(gone, NOW));

    const rows = await sql<{ token: string; deleted_at: Date | null }[]>`
      select token, deleted_at from notification.devices where token in (${goneToken}, ${otherToken})`;
    const byToken = new Map(rows.map((row) => [row.token, row.deleted_at]));
    expect(byToken.get(goneToken)).not.toBeNull();
    expect(byToken.get(otherToken)).toBeNull();
  });

  it('is idempotent: a second run keeps the first deletion time and succeeds', async () => {
    const gone = uuidv7();
    const id = await notify(gone, uuidv7());
    must(await erasure.eraseFor(gone, NOW));

    must(await erasure.eraseFor(gone, new Date('2027-01-01T00:00:00.000Z')));

    expect(await deletedAt(id)).toEqual(NOW);
  });

  it('a user with no notifications is a no-op that succeeds', async () => {
    must(await erasure.eraseFor(uuidv7(), NOW));
  });

  it('nothing is listed for the user afterwards — every read filters deleted_at (NFR-10)', async () => {
    const gone = uuidv7();
    await notify(gone, uuidv7());
    must(await erasure.eraseFor(gone, NOW));

    const live =
      await sql`select 1 from notification.notifications where recipient_id = ${gone} and deleted_at is null`;
    expect(live).toHaveLength(0);
  });
});
