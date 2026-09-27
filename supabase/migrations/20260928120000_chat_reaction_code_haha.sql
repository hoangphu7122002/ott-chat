-- FR-5.5, FR-6.5 — the laughing reaction's code is `haha`, as the requirement
-- names it and as the web client has always sent it. The domain list said
-- `laugh`, so the server refused every 😂 tap; the list is fixed in
-- `services/chat/internal/domain/reaction-code.ts`. Any `laugh` row written
-- through the API before that is renamed here so it keeps rendering and is
-- counted with the rest. Forward-only (D-93).
--
-- No conflict is possible on either primary key: no `haha` row could have
-- been written while the server rejected it.

update chat.reactions
   set reaction = 'haha', updated_at = now()
 where reaction = 'laugh';

update analytics.daily_reactions
   set reaction = 'haha', updated_at = now()
 where reaction = 'laugh';
