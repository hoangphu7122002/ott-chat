import { idSchema, parseWith } from '@ott/platform/http';
import type { AppError, Result } from '@ott/kernel';
import { z } from 'zod';
import { COMMON_WITH_QUERY_PARAM } from '@chat/contract/api/conversation-browse.js';

/**
 * `GET /conversations[?commonWith=<userId>]` — shape only (release #11 B3).
 * Its own file so the shared `request.ts` is not edited by every release.
 */
const conversationsQuerySchema = z.object({ [COMMON_WITH_QUERY_PARAM]: idSchema.optional() });

export const parseConversationsQuery = (
  query: unknown,
): Result<{ commonWith?: string | undefined }, AppError> => parseWith(conversationsQuerySchema, query);
