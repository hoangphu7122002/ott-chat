import type { SystemEventDto } from '@chat/contract/api/system-event';
import type { MessageKey, PluralKey, Vars } from '@web/shared/i18n';
import { personName } from './display-name';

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

/**
 * The names a conversation-list row can resolve for `lastMessageSystem`. The
 * row carries the actor's name (`lastMessageSenderDisplayName`, and
 * `senderId` is the actor for a system message), plus whatever members page
 * this client already holds for the conversation. Nothing is fetched for a
 * list row.
 */
export function rowSystemNames(
  conversation: {
    readonly lastMessageSenderId: string | null;
    readonly lastMessageSenderDisplayName: string | null;
  },
  known: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const names = new Map(known);
  const actorName = conversation.lastMessageSenderDisplayName?.trim();
  if (conversation.lastMessageSenderId !== null && actorName !== undefined && actorName.length > 0) {
    names.set(conversation.lastMessageSenderId, actorName);
  }
  return names;
}

/** The whole sentence for one system event. */
export function systemLineText(
  event: SystemEventDto,
  names: SystemLineNames,
  translate: SystemLineTranslate,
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
    case 'renamed':
      return t('group.system.renamed', { actor, name: event.name });
    case 'avatar_changed':
      return t('group.system.avatarChanged', { actor });
    case 'owner_transferred':
      return t('group.system.ownerTransferred', {
        actor,
        person: resolvePerson(event.userId, 'object', names, translate),
      });
  }
}
