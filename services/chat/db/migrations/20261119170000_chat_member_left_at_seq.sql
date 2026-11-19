-- BUG-015, D-163: someone who left (or was removed from) a group keeps reading
-- what was said while they were in it. `deleted_at` already says they are out;
-- this says where their reading stops. Forward-only, additive, no foreign key,
-- no CHECK constraint (D-104, D-105).
alter table chat.conversation_members
  add column left_at_seq bigint;   -- the conversation head at the moment they left; null while they are in

comment on column chat.conversation_members.left_at_seq is
  'Set in the same statement that sets deleted_at: the conversation''s last_message_seq at that moment. A former member reads seq > greatest(joined_at_seq, cleared_before_seq) and seq <= left_at_seq, read-only. Cleared when they are added back (the stay continues on the original joined_at_seq). Null on a row that is out with no value (an erased account) reads nothing.';

-- Rows that left before this column existed: the newest message at or before the
-- moment they left, so they read what they could always read, and nothing newer.
update chat.conversation_members cm
   set left_at_seq = coalesce(
         (select max(m.seq)
            from chat.messages m
           where m.conversation_id = cm.conversation_id
             and m.created_at <= cm.deleted_at),
         0)
 where cm.deleted_at is not null
   and cm.left_at_seq is null;

-- The conversation list reads "threads I am out of" for one user.
create index conversation_members_former_user_idx
  on chat.conversation_members (user_id)
  where deleted_at is not null and left_at_seq is not null;
