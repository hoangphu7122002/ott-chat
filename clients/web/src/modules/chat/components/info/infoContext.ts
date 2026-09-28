/**
 * The types of the info drawer's section contract. They live apart from
 * `infoSections.tsx` only so a section can import them without an import
 * cycle (the registry imports every section). The contract itself is
 * documented at the top of `infoSections.tsx`, and that file re-exports these.
 */
import type { ReactNode } from 'react';
import type { ConversationDto } from '@chat/contract/api/conversation';
import type { MemberDto } from '@chat/contract/api/member';

export interface InfoSectionContext {
  readonly conversation: ConversationDto;
  /**
   * `MemberPageDto.items`: who is in it now. `[]` while it loads, so check
   * `membersLoaded` before you count it or reason from it (QA-4).
   */
  readonly members: readonly MemberDto[];
  /** Whether the members page has arrived. Until then `members` being empty means nothing. */
  readonly membersLoaded: boolean;
  /** `MemberPageDto.formerMembers`: names only, never counted. */
  readonly formerMembers: readonly MemberDto[];
  /** `userId -> displayName` over `members` and `formerMembers`. */
  readonly namesByUserId: ReadonlyMap<string, string>;
  /** The signed-in user. */
  readonly me: { readonly userId: string; readonly displayName: string };
  readonly isOwner: boolean;
  /** Close the drawer, back to the thread. */
  readonly close: () => void;
}

export interface InfoSection {
  readonly id: string;
  readonly render: (ctx: InfoSectionContext) => ReactNode;
}
