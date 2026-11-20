import { uuidv7 } from '@ott/kernel';
import { openDatabase } from '@ott/platform/postgres';

/**
 * chat's own database (D-129) — the local stand-in from docker-compose.yml,
 * direct rather than pooled so a failing test's statement is the one reported.
 * Not `@ott/platform/postgres`'s `db`, which is the Supabase database.
 */
const CHAT_LOCAL_URL = 'postgresql://chat_owner:local@127.0.0.1:54432/chat';
export const chatDatabaseUrl = process.env['CHAT_DATABASE_URL'] ?? CHAT_LOCAL_URL;
export const { db, sql } = openDatabase(chatDatabaseUrl);

/**
 * `chat.*` has no foreign key to `chat.users` (D-104), so a test never needs a
 * real user row — a fresh id is a valid "user" as far as this schema is
 * concerned. Each call is random (D-90): every assertion filters by the id
 * this returns, so tests run safely in parallel.
 */
export const testUserId = (): string => uuidv7();

/**
 * A `chat.users` row — chat's copy of a profile (D-129), what a ProfileChanged
 * would have written. A test only needs this when it is about the name.
 */
export const createTestProfile = async (
  overrides: { readonly displayName?: string } = {},
): Promise<{ readonly id: string; readonly displayName: string }> => {
  const id = uuidv7();
  const displayName = overrides.displayName ?? `Người dùng ${id.slice(0, 8)}`;
  await sql`insert into chat.users (id, display_name, profile_at) values (${id}, ${displayName}, now())`;
  return { id, displayName };
};

/**
 * What a profile's soft delete looks like in chat's copy: nothing visible.
 * `chat.users` has no `deleted_at` — the row stays so a departed person keeps
 * their name on messages they sent (AGENTS rule 6, NFR-10); ProfileChanged just
 * carries a newer snapshot. This bumps `profile_at` to model that arrival.
 */
export const softDeleteTestProfile = async (id: string): Promise<void> => {
  await sql`update chat.users set profile_at = now() where id = ${id}`;
};

/** Sets a user's avatar URL in chat's copy, as a ProfileChanged would. */
export const setTestAvatar = async (id: string, url: string): Promise<void> => {
  await sql`update chat.users set avatar_url = ${url}, profile_at = now() where id = ${id}`;
};

/** D-173 — turns the two privacy flags off in chat's copy, as a ProfileChanged would. */
export const setTestPrivacy = async (
  id: string,
  flags: { readonly showReadReceipts?: boolean; readonly showLastSeen?: boolean },
): Promise<void> => {
  await sql`
    update chat.users
       set show_read_receipts = ${flags.showReadReceipts ?? true},
           show_last_seen = ${flags.showLastSeen ?? true},
           profile_at = now()
     where id = ${id}`;
};

/** Sets a user's display name in chat's copy, as a ProfileChanged would. */
export const setTestDisplayName = async (id: string, name: string): Promise<void> => {
  await sql`update chat.users set display_name = ${name}, profile_at = now() where id = ${id}`;
};

/** Inserts a direct conversation row directly, bypassing the repository under test. */
export const createTestDirectConversation = async (
  overrides: { readonly directKey?: string } = {},
): Promise<{ readonly id: string; readonly directKey: string }> => {
  const id = uuidv7();
  const directKey = overrides.directKey ?? `${id}:direct`;
  await sql`
    insert into chat.conversations (id, kind, direct_key)
    values (${id}, 'direct', ${directKey})`;
  return { id, directKey };
};

/** Inserts a group conversation row directly, bypassing the repository under test. */
export const createTestGroupConversation = async (
  overrides: { readonly name?: string; readonly ownerId?: string } = {},
): Promise<{ readonly id: string; readonly name: string; readonly ownerId: string }> => {
  const id = uuidv7();
  const name = overrides.name ?? `Group-${id}`;
  const ownerId = overrides.ownerId ?? testUserId();
  await sql`
    insert into chat.conversations (id, kind, name, owner_id)
    values (${id}, 'group', ${name}, ${ownerId})`;
  return { id, name, ownerId };
};

/** Inserts a membership row directly, bypassing the repository under test. */
export const addTestMember = async (
  conversationId: string,
  userId: string,
  overrides: { readonly role?: string; readonly joinedAtSeq?: number } = {},
): Promise<void> => {
  await sql`
    insert into chat.conversation_members (conversation_id, user_id, role, joined_at_seq)
    values (${conversationId}, ${userId}, ${overrides.role ?? 'member'}, ${overrides.joinedAtSeq ?? 0})`;
};

/** Soft-deletes a membership row directly, bypassing the repository under test. */
export const softDeleteTestMember = async (conversationId: string, userId: string): Promise<void> => {
  await sql`
    update chat.conversation_members set deleted_at = now()
     where conversation_id = ${conversationId} and user_id = ${userId}`;
};

/** Inserts a message row directly, bypassing the repository under test. Returns the assigned `seq`. */
export const createTestMessage = async (
  conversationId: string,
  overrides: { readonly senderId?: string; readonly clientMsgId?: string; readonly body?: string } = {},
): Promise<{ readonly id: string; readonly seq: number; readonly clientMsgId: string }> => {
  const id = uuidv7();
  const senderId = overrides.senderId ?? testUserId();
  const clientMsgId = overrides.clientMsgId ?? uuidv7();
  const body = overrides.body ?? `body-${id}`;
  const rows = await sql<{ seq: string }[]>`
    insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id)
    values (${id}, ${conversationId}, ${senderId}, 'text', ${body}, ${clientMsgId})
    returning seq`;
  const seq = rows[0]?.seq;
  if (seq === undefined) throw new Error(`message ${id} was not assigned a seq`);
  return { id, seq: Number(seq), clientMsgId };
};

/** Soft-deletes a conversation row directly, bypassing the repository under test. */
export const softDeleteTestConversation = async (id: string): Promise<void> => {
  await sql`update chat.conversations set deleted_at = now() where id = ${id}`;
};
