/**
 * Re-exported, never redeclared (AGENTS rule 14, ADR-007 §4): a hand-written copy of
 * the response shape is a second definition of the contract, free to drift silently
 * until the mock meets the real service.
 */
export type {
  DailyCountDto,
  MessagesPerDayDto,
  DauDto,
  ContentKindDto,
  ContentKindCountDto,
  ByKindDto,
  ReactionCountDto,
  ReactionsDto,
  TopGroupDto,
  TopGroupsDto,
  RegistrationsPerDayDto,
  StatisticsRangeQuery,
  MyActivityDto,
  MyTopConversationDto,
} from '@analytics/contract/api/statistics';
