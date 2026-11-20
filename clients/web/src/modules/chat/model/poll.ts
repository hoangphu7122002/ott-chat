import type { SendMessageRequest } from '@chat/contract/api/message';
import { POLL_LIMITS } from '@chat/contract/api/poll';
import type { CreatePollRequest, PollDto } from '@chat/contract/api/poll';
import type { ChatMessage, SentMessage } from './types';

/**
 * Client-side rules for polls (FR-5.17, D-179): what the create form may submit,
 * what a tap on an option asks for, and what the poll looks like before the
 * server has answered. Pure — the dialog and the bubble only draw the result.
 */

/** A form field's problem, as a catalogue key suffix the dialog translates. */
export type PollFormIssue =
  | 'question.empty'
  | 'question.tooLong'
  | 'options.tooFew'
  | 'options.tooLong'
  | 'options.duplicate'
  | 'closesAt.invalid'
  | 'closesAt.past'
  | 'closesAt.tooFar';

export interface PollFormValues {
  readonly question: string;
  readonly options: readonly string[];
  readonly multiple: boolean;
  readonly anonymous: boolean;
  /** A `datetime-local` value (`2026-11-21T09:30`, the reader's own zone), or `''` for none. */
  readonly closesAtLocal: string;
}

export interface PollFormCheck {
  readonly valid: boolean;
  readonly issues: readonly PollFormIssue[];
}

/** The options that count: blank rows are ignored, the rest are trimmed. */
export const filledOptions = (options: readonly string[]): string[] =>
  options.map((option) => option.trim()).filter((option) => option.length > 0);

/** `datetime-local` text → epoch ms, `null` when it is not a time. */
export function parseLocalDateTime(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

export function checkPollForm(values: PollFormValues, nowMs: number): PollFormCheck {
  const issues: PollFormIssue[] = [];
  const question = values.question.trim();
  if (question.length === 0) issues.push('question.empty');
  else if (question.length > POLL_LIMITS.maxQuestionChars) issues.push('question.tooLong');

  const options = filledOptions(values.options);
  if (options.length < POLL_LIMITS.minOptions) issues.push('options.tooFew');
  if (options.some((option) => option.length > POLL_LIMITS.maxOptionChars)) issues.push('options.tooLong');
  const distinct = new Set(options.map((option) => option.toLowerCase()));
  if (distinct.size !== options.length) issues.push('options.duplicate');

  if (values.closesAtLocal !== '') {
    const closesAt = parseLocalDateTime(values.closesAtLocal);
    if (closesAt === null) issues.push('closesAt.invalid');
    else if (closesAt <= nowMs) issues.push('closesAt.past');
    else if (closesAt - nowMs > POLL_LIMITS.maxOpenMs) issues.push('closesAt.tooFar');
  }
  return { valid: issues.length === 0, issues };
}

/** The send request for a valid form: the question is the `body`. Same path as any send, so `clientMsgId` rules apply. */
export function buildPollMessage(values: PollFormValues, clientMsgId: string): SendMessageRequest {
  const closesAt = values.closesAtLocal === '' ? null : parseLocalDateTime(values.closesAtLocal);
  const poll: CreatePollRequest = {
    options: filledOptions(values.options),
    ...(values.multiple ? { multiple: true } : {}),
    ...(values.anonymous ? { anonymous: true } : {}),
    ...(closesAt === null ? {} : { closesAt: new Date(closesAt).toISOString() }),
  };
  return { kind: 'poll', body: values.question.trim(), clientMsgId, poll };
}

/** What a poll looks like before the server has answered: the request's options, nobody has voted. */
export function pollFromRequest(request: CreatePollRequest): PollDto {
  return {
    multiple: request.multiple === true,
    anonymous: request.anonymous === true,
    ...(request.closesAt === undefined ? {} : { closesAt: request.closesAt }),
    options: request.options.map((text, index) => ({
      id: `o${index + 1}`,
      text,
      count: 0,
      mine: false,
    })),
    voterCount: 0,
  };
}

/** The option ids the reader currently has chosen. */
export const myChoice = (poll: PollDto): string[] =>
  poll.options.filter((option) => option.mine).map((option) => option.id);

/**
 * The complete choice after the reader taps `optionId`. The server replaces the
 * whole choice, so this is the whole new set: single choice swaps (or withdraws
 * on a second tap of the same option), multiple toggles inside the set.
 */
export function nextChoice(poll: PollDto, optionId: string): string[] {
  const current = myChoice(poll);
  if (poll.multiple) {
    return current.includes(optionId) ? current.filter((id) => id !== optionId) : [...current, optionId];
  }
  return current.length === 1 && current[0] === optionId ? [] : [optionId];
}

/** `poll` as it will look once `optionIds` is the reader's choice — the optimistic view of a vote. */
export function withMyChoice(poll: PollDto, optionIds: readonly string[], viewerId: string): PollDto {
  const hadVoted = poll.options.some((option) => option.mine);
  const votes = optionIds.length > 0;
  return {
    ...poll,
    voterCount: Math.max(0, poll.voterCount + (votes ? 1 : 0) - (hadVoted ? 1 : 0)),
    options: poll.options.map((option) => {
      const now = optionIds.includes(option.id);
      const voterIds =
        option.voterIds === undefined
          ? undefined
          : now
            ? option.voterIds.includes(viewerId)
              ? option.voterIds
              : [...option.voterIds, viewerId]
            : option.voterIds.filter((id) => id !== viewerId);
      return {
        id: option.id,
        text: option.text,
        count: Math.max(0, option.count + (now ? 1 : 0) - (option.mine ? 1 : 0)),
        mine: now,
        ...(voterIds === undefined ? {} : { voterIds }),
      };
    }),
  };
}

/** Share of voters who chose an option, a whole percent. */
export const optionPercent = (count: number, voterCount: number): number =>
  voterCount <= 0 ? 0 : Math.min(100, Math.round((count / voterCount) * 100));

/**
 * The thread's copy of `messageId` with its poll replaced by `poll` (a socket
 * frame or a vote's answer), or `undefined` when the message is not loaded —
 * there is no stub to insert, as with `reactionPatch`.
 */
export function pollPatch(
  current: readonly ChatMessage[],
  update: { readonly messageId: string; readonly poll: PollDto },
): SentMessage | undefined {
  const existing = current.find(
    (message): message is SentMessage => message.status === 'sent' && message.id === update.messageId,
  );
  if (existing === undefined || existing.retractedAt !== undefined) return undefined;
  return { ...existing, poll: update.poll };
}

/** Only the sender may close a poll, and only while it is open. */
export const canClosePoll = (message: SentMessage, viewerId: string | null, closed: boolean): boolean =>
  viewerId !== null && message.senderId === viewerId && !closed && message.retractedAt === undefined;
