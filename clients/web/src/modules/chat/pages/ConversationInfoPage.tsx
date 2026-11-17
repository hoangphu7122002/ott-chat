import { useCallback, useEffect, useMemo, useRef } from 'react';
import { getRouteApi, useCanGoBack, useNavigate, useRouter } from '@tanstack/react-router';
import type { MemberDto } from '@chat/contract/api/member';
import { useAuthContext } from '@web/modules/auth';
import { INFO_SECTIONS } from '@web/modules/chat/components/info/infoSections';
import type { InfoSectionContext } from '@web/modules/chat/components/info/infoSections';
import { nameByUserId } from '@web/modules/chat/model/display-name';
import { isGroupOwner } from '@web/modules/chat/model/group-admin';
import { useConversationsStore } from '@web/stores/conversationsStore';
import { useReadStateStore } from '@web/stores/readStateStore';
import { useI18n } from '@web/shared/i18n';

const routeApi = getRouteApi('/c/$conversationId/info');
const EMPTY: readonly MemberDto[] = [];

/**
 * `/c/$conversationId/info`, the conversation info drawer (C1, plan §5).
 *
 * The placement decision: a right-hand drawer, as in Zalo and Messenger web.
 * - At or above `--breakpoint-panes` (768px) it slides over the **thread**
 *   from the right, 360px wide. It is positioned inside `ConversationPage`'s
 *   root, so the list pane beside it is untouched and there is no third pane.
 * - Below 768px it covers the whole thread pane, which is the whole screen
 *   there.
 * - It is a route, so it deep-links, survives a reload and closes with Back.
 *
 * This file is only the frame. What is inside is `INFO_SECTIONS`, an
 * append-only registry that C2 and C4 add to without opening this file.
 *
 * Members come from `readStateStore`. `ConversationPage` underneath is
 * mounted and its `useReadReceipts` has already fetched them. Nothing here
 * fetches anything.
 */
export function ConversationInfoPage() {
  const { t } = useI18n();
  const { conversationId } = routeApi.useParams();
  const auth = useAuthContext();
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();

  const conversation = useConversationsStore((state) =>
    state.conversations.find((candidate) => candidate.id === conversationId),
  );
  // `undefined` = not fetched yet, which is different from an empty group (QA-4).
  const loadedMembers = useReadStateStore((state) => state.membersByConversation[conversationId]);
  const members = loadedMembers ?? EMPTY;
  const formerMembers = useReadStateStore(
    (state) => state.formerMembersByConversation[conversationId] ?? EMPTY,
  );
  const namesByUserId = useMemo(() => nameByUserId(members, formerMembers), [members, formerMembers]);

  const close = useCallback(() => {
    if (canGoBack) router.history.back();
    else void navigate({ to: '/c/$conversationId', params: { conversationId }, replace: true });
  }, [canGoBack, router, navigate, conversationId]);

  // Escape closes it, unless a modal on top of it has the key (a `<dialog>`
  // handles its own Escape and the event does not reach here).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        document.querySelector('dialog[open]') === null
      ) {
        close();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  // Focus moves into the drawer when it opens, so a keyboard or screen-reader
  // user lands on it rather than behind it — and goes back to the control that
  // opened it when it closes (WCAG 2.4.3), instead of falling to the page body.
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    headingRef.current?.focus();
    return () => {
      if (opener?.isConnected === true) opener.focus();
    };
  }, []);

  const me = auth.status === 'signedIn' ? auth.user : null;
  const ctx: InfoSectionContext | null =
    conversation === undefined || me === null
      ? null
      : {
          conversation,
          members,
          membersLoaded: loadedMembers !== undefined,
          formerMembers,
          namesByUserId,
          me: { userId: me.id, displayName: me.displayName },
          isOwner: isGroupOwner(conversation, me.id),
          close,
        };

  return (
    <>
      {/* The scrim: at two-pane widths the thread stays visible behind the
          drawer, and a click on it closes the drawer. */}
      <div
        aria-hidden="true"
        onClick={close}
        className="absolute inset-0 z-30 hidden bg-black/20 panes:block"
      />
      <section
        aria-labelledby="info-drawer-title"
        data-testid="info-drawer"
        className="absolute inset-0 z-40 flex flex-col bg-panel-bg panes:left-auto panes:w-[360px] panes:border-l panes:border-hairline panes:shadow-popover"
      >
        <header className="flex h-header shrink-0 items-center gap-2 border-b border-hairline px-pane-x">
          <button
            type="button"
            onClick={close}
            aria-label={t('group.info.back')}
            className="tap-target -ml-3 flex items-center justify-center rounded-pill text-text-secondary hover:bg-surface-hover"
          >
            <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M15 5l-7 7 7 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <h2
            id="info-drawer-title"
            ref={headingRef}
            tabIndex={-1}
            className="ellipsis text-base font-semibold text-text-primary focus:outline-none"
          >
            {t('group.info.title')}
          </h2>
        </header>

        <div className="scroll-pane flex-1">
          {ctx === null ? (
            <p role="status" className="px-pane-x py-8 text-center text-sm text-text-muted">
              {t('group.info.loading')}
            </p>
          ) : (
            INFO_SECTIONS.map((section, index) => (
              <div
                key={section.id}
                data-info-section={section.id}
                className={index > 0 ? 'border-t-8 border-app-bg empty:hidden' : 'empty:hidden'}
              >
                {section.render(ctx)}
              </div>
            ))
          )}
        </div>
      </section>
    </>
  );
}
