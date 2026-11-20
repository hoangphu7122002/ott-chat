-- Banned terms match whole words, and the seeds that still flag ordinary phrases go (FR-7.4, D-187).
-- Forward-only data fix: no schema change, no foreign keys, no CHECK constraints (D-104, D-105).
--
-- The first cut matched a substring of the accent-stripped text, so `đồ khốn` ('do khon') blocked
-- "vì lý do không có tiền" and `đụ má` ('du ma') blocked "dù mà tôi bận". Matching is now by whole
-- words in `internal/domain/banned-term.ts`, which fixes the first kind. These seeds stay risky
-- even on word boundaries, because their accent-stripped words are ordinary Vietnamese:
--
--   đụ má / đụ mẹ     'du ma' / 'du me'    "dù mà", "dù mẹ bận"
--   đồ khốn / lũ khốn 'do khon' / 'lu khon' the QA false positives; a bare "do khốn khó" still folds onto them
--   thằng chó         'thang cho'          "mỗi tháng cho tôi 5 triệu"
--   chó chết          'cho chet'           "để cho chết đói"
--   mất dạy           'mat day'            "mắt đầy nước"
--   vô học            'vo hoc'             "vợ học tiếng Anh"
--
-- Only a seed is touched: `created_by is null` marks one (an admin's term always has an author),
-- and `normalized` must still be the seeded spelling, so a seed an admin renamed is left alone.
-- Soft delete, so a removed seed frees its spelling for an admin to add it back on purpose.
update chat.banned_terms
   set deleted_at = now()
 where deleted_at is null
   and created_by is null
   and normalized in (
     'du ma', 'du me', 'do khon', 'lu khon',
     'thang cho', 'cho chet', 'mat day', 'vo hoc'
   );

comment on table chat.banned_terms is
  'FR-7.1, D-187. Matching is by whole words: the words of `term` (or, for two or more words, of `normalized`) must appear consecutively in the message. Soft delete: a removed term frees its folded form for a new row.';
