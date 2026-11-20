import type { SystemEventDto } from '@chat/contract/api/system-event';
import type { MessageKey, PluralKey, Vars } from '@web/shared/i18n';
import { formatCallDuration } from '@web/shared/model/call-duration';
import { personName } from './display-name';
import { shortTime } from './message-time';

/**
 * A system message (D-121) as one sentence in the reader's language (C1).
 *
 * The server stores ids, never names, and never renders the sentence: the UI
 * is bilingual and a name can change after the fact (FR-1.3). So the client
 * turns `SystemEventDto` into words here, with **current** names, the same
 * way it names the sender of an ordinary message.
 *
 * Pure: the translate functions come in as parameters, so a test runs it
 * against the real `en`/`vi` catalogues with no provider and no DOM.
 */

/** What the sentence needs to name people. */
export interface SystemLineNames {
  /** The signed-in user. They are "You" / "you", never their own name. */
  readonly me: string;
  /**
   * `userId -> displayName` over `items` **and** `formerMembers`
   * (`nameByUserId`). A `member_removed` line is about somebody who is by
   * definition no longer in `items`, so this lookup needs both lists.
   */
  readonly names: ReadonlyMap<string, string>;
  /**
   * What an id the lookup cannot name reads as. Defaults to `person.unknown`,
   * the thread's one fallback. The list row passes `group.someone` instead:
   * it has only the actor's name on the wire, so a target it cannot resolve
   * is "someone" there rather than an alarming "Unknown user".
   */
  readonly unknown?: string;
}

export interface SystemLineTranslate {
  readonly t: (key: MessageKey, vars?: Vars) => string;
  readonly tp: (base: PluralKey, count: number, vars?: Vars) => string;
}

/**
 * How many people `members_added` names before it says "and N others". Two:
 * three or more names in one line wrap at 390px, and "A, B and 1 other" is
 * what Messenger prints.
 */
export const ADDED_NAMES_SHOWN = 2;

/** Who a user id is on screen: "You" as the subject, "you" as the object, else their name. */
export function resolvePerson(
  userId: string,
  role: 'subject' | 'object',
  { me, names, unknown }: SystemLineNames,
  { t }: Pick<SystemLineTranslate, 't'>,
): string {
  if (userId === me) return t(role === 'subject' ? 'group.you' : 'group.youObject');
  return personName(names.get(userId), unknown ?? t('person.unknown'));
}

/**
 * The people a `members_added` line lists, "you" first (it is the one name
 * the reader is looking for). Duplicates are dropped because the wire allows
 * them and a sentence naming somebody twice would be wrong.
 */
export function addedPeopleText(
  userIds: readonly string[],
  names: SystemLineNames,
  translate: SystemLineTranslate,
): string {
  const unique = [...new Set(userIds)];
  const ordered = [...unique.filter((id) => id === names.me), ...unique.filter((id) => id !== names.me)];
  const shown = ordered
    .slice(0, ADDED_NAMES_SHOWN)
    .map((id) => resolvePerson(id, 'object', names, translate));
  const others = ordered.length - shown.length;

  if (others > 0) {
    return translate.tp('group.list.more', others, { a: shown[0] ?? '', b: shown[1] ?? '' });
  }
  if (shown.length === 2) return translate.t('group.list.two', { a: shown[0] ?? '', b: shown[1] ?? '' });
  return shown[0] ?? names.unknown ?? translate.t('person.unknown');
}

/** One person a list row's system line names, as `ConversationDto.lastMessageSystemPeople` carries it (QA-3). */
export interface SystemLinePerson {
  readonly id: string;
  readonly displayName: string | null;
}

/**
 * The names a conversation-list row can resolve for `lastMessageSystem`.
 *
 * - `lastMessageSystemPeople` (QA-3): the server resolves every id the
 *   system line names to a current name, in the same `listForUser`
 *   statement. That includes the object of the line (the removed, added or
 *   new-owner person), who is often not a current member.
 * - The actor's name, `lastMessageSenderDisplayName`. For a system message,
 *   `senderId` is the actor.
 * - Whatever members page this client already holds.
 *
 * Nothing is fetched for a list row. "someone" is left only for an id that
 * none of the three can name.
 */
export function rowSystemNames(
  conversation: {
    readonly lastMessageSenderId: string | null;
    readonly lastMessageSenderDisplayName: string | null;
    readonly lastMessageSystemPeople?: readonly SystemLinePerson[] | undefined;
  },
  known: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const names = new Map(known);
  const put = (id: string | null, displayName: string | null | undefined) => {
    const name = displayName?.trim();
    if (id !== null && name !== undefined && name.length > 0) names.set(id, name);
  };
  put(conversation.lastMessageSenderId, conversation.lastMessageSenderDisplayName);
  // The server's answer is the one taken at the same moment as the row, so it wins.
  for (const person of conversation.lastMessageSystemPeople ?? []) put(person.id, person.displayName);
  return names;
}

/**
 * The names a system line **in the thread** resolves through (QA-5), from
 * weakest to strongest:
 *
 * 1. `senderDisplayName`, the actor's name, which every message carries
 *    (`senderId` is the actor for a system message);
 * 2. the members page this client holds, `items` + `formerMembers`
 *    (`nameByUserId`), which may still be loading on a reload;
 * 3. `systemPeople`, which the server resolves on the message itself to
 *    current names at read time, on history, `/sync` and search.
 *
 * "You" for the signed-in user beats all three (in `resolvePerson`). A
 * later source overwrites an earlier one.
 */
export function threadSystemNames(
  message: {
    readonly senderId: string;
    readonly senderDisplayName?: string | null | undefined;
    readonly systemPeople?: readonly SystemLinePerson[] | undefined;
  },
  known: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const names = new Map<string, string>();
  const put = (id: string, displayName: string | null | undefined) => {
    const name = displayName?.trim();
    if (name !== undefined && name.length > 0) names.set(id, name);
  };
  put(message.senderId, message.senderDisplayName);
  for (const [id, name] of known) names.set(id, name);
  for (const person of message.systemPeople ?? []) put(person.id, person.displayName);
  return names;
}

/** Every user id a system event names: the actor and its object(s). */
export function systemEventPeople(event: SystemEventDto): readonly string[] {
  switch (event.type) {
    // A call log names nobody: it is between the two people the thread is already about.
    case 'call_ended':
      return [];
    case 'members_added':
      return [event.actorId, ...event.userIds];
    case 'member_removed':
    case 'owner_transferred':
      return [event.actorId, event.userId];
    default:
      return [event.actorId];
  }
}

/**
 * The ids a line cannot name yet: not me, and not in `names`. While this is
 * non-empty and the members page is still loading, the thread holds a
 * neutral placeholder rather than painting "Unknown user" and then correcting
 * itself (QA-5).
 */
export function unresolvedPeople(
  event: SystemEventDto,
  names: ReadonlyMap<string, string>,
  me: string,
): readonly string[] {
  return systemEventPeople(event).filter((id) => id !== me && !names.has(id));
}

/**
 * Where and when a system message sits, for the lines that print a time (BUG-003).
 * Optional: a conversation-list row has no use for a clock and passes nothing.
 */
export interface SystemLineWhen {
  /** The message's own `createdAt`: for a call log, the moment the caller's client wrote it, i.e. the call ended. */
  readonly createdAt: string;
  /** The reader's locale as `shortTime` takes it. */
  readonly locale: string;
}

/**
 * When a completed call began, as an ISO instant: the log is written when the
 * call ends (`createdAt`) and carries the length, so the start is that long
 * before. Derived rather than stored: the payload has no `startedAt`, and adding
 * one would need a backend change for a time this already gives to within the
 * seconds the log took to post. Empty for an unreadable `createdAt`.
 */
export function callStartedAt(createdAt: string, durationSec: number): string {
  const ended = new Date(createdAt).getTime();
  if (Number.isNaN(ended)) return '';
  return new Date(ended - Math.max(0, durationSec) * 1000).toISOString();
}

/** The whole sentence for one system event. */
export function systemLineText(
  event: SystemEventDto,
  names: SystemLineNames,
  translate: SystemLineTranslate,
  when?: SystemLineWhen,
): string {
  const { t } = translate;
  const actor = resolvePerson(event.actorId, 'subject', names, translate);

  switch (event.type) {
    case 'group_created':
      return t('group.system.created', { actor, name: event.name });
    case 'members_added':
      return t('group.system.added', { actor, people: addedPeopleText(event.userIds, names, translate) });
    case 'member_removed':
      return t('group.system.removed', {
        actor,
        person: resolvePerson(event.userId, 'object', names, translate),
      });
    case 'member_left':
      return t('group.system.left', { actor });
    case 'member_joined':
      return t('group.system.joinedByLink', { actor });
    case 'renamed':
      return t('group.system.renamed', { actor, name: event.name });
    case 'avatar_changed':
      return t('group.system.avatarChanged', { actor });
    case 'owner_transferred':
      return t('group.system.ownerTransferred', {
        actor,
        person: resolvePerson(event.userId, 'object', names, translate),
      });
    case 'message_pinned':
      return t('group.system.pinned', { actor });
    case 'message_unpinned':
      return t('group.system.unpinned', { actor });
    case 'call_ended':
      return callLogText(event, names.me, t, when);
  }
}

/**
 * The call log (FR-14.2, D-153) as one line: "Voice call, 3:12", "Missed call".
 * `actorId` is the **caller**, so the same event reads differently to each side:
 * the callee *missed* it, the caller merely got no answer. No names: the thread
 * is a conversation between exactly these two people.
 */
function callLogText(
  event: Extract<SystemEventDto, { type: 'call_ended' }>,
  me: string,
  t: SystemLineTranslate['t'],
  when?: SystemLineWhen,
): string {
  const iCalled = event.actorId === me;
  const video = event.media === 'video';
  // A call that never connected has no length to subtract: the log's own time (when the
  // ring ended) is the time shown, so a missed call reads "Missed call · 23:51".
  const withTime = (text: string): string => {
    const time = when === undefined ? '' : shortTime(when.createdAt, when.locale);
    return time === '' ? text : t('call.log.withTime', { text, time });
  };
  switch (event.outcome) {
    case 'completed': {
      const duration = formatCallDuration(event.durationSec);
      // BUG-003: "Video call · 23:52 · 0:19", the start time beside the length.
      const time =
        when === undefined ? '' : shortTime(callStartedAt(when.createdAt, event.durationSec), when.locale);
      if (time === '') return t(video ? 'call.log.completedVideo' : 'call.log.completedVoice', { duration });
      return t(video ? 'call.log.completedVideoAt' : 'call.log.completedVoiceAt', { time, duration });
    }
    case 'declined':
      return withTime(t(iCalled ? 'call.log.declinedOut' : 'call.log.declinedIn'));
    case 'missed':
      return withTime(
        t(iCalled ? 'call.log.noAnswer' : video ? 'call.log.missedVideo' : 'call.log.missedVoice'),
      );
  }
}
