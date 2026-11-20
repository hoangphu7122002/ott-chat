import { useState } from 'react';
import { Link, getRouteApi, useNavigate } from '@tanstack/react-router';
import { apiErrorText } from '@web/api';
import { useChatService } from '@web/modules/chat/hooks/useChatService';
import { useRefreshGroup } from '@web/modules/chat/hooks/useGroupAdmin';
import { REMOVED_FROM_GROUP_REASON } from '@chat/contract/api/group-invite';
import { useI18n } from '@web/shared/i18n';
import type { MessageKey } from '@web/shared/i18n';
import { OpenInAppBanner } from '@web/shared/ui/OpenInAppBanner';
import { Button, buttonClass, cardClass } from '@web/shared/ui';

const routeApi = getRouteApi('/join/$token');

/**
 * `/join/<token>` — what an opened group invite link lands on (F2, FR-2.12, D-176).
 *
 * Joining is a button, never automatic: opening a link must not put anybody in a
 * group. On success the conversation list is refreshed and the thread opens,
 * replacing this entry so the token is not left in the history. One sentence for
 * every link that cannot be used (the server's single 404), one for being removed.
 */
export function JoinByLinkPage() {
  const { t, text } = useI18n();
  const { token } = routeApi.useParams();
  const navigate = useNavigate();
  const chatService = useChatService();
  const refresh = useRefreshGroup();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<MessageKey | { readonly reason: string } | null>(null);

  const join = async () => {
    setPending(true);
    setFailure(null);
    const result = await chatService.joinGroupByInvite(token);
    if (!result.ok) {
      setPending(false);
      const reason = result.error.detail?.['reason'];
      if (result.error.status === 404 || result.error.status === 400) setFailure('invite.join.invalid');
      else if (reason === REMOVED_FROM_GROUP_REASON) setFailure('invite.join.removed');
      else setFailure({ reason: text(apiErrorText(result.error)) });
      return;
    }
    await refresh(result.value.conversationId);
    void navigate({
      to: '/c/$conversationId',
      params: { conversationId: result.value.conversationId },
      replace: true,
    });
  };

  const failureText =
    failure === null
      ? null
      : typeof failure === 'string'
        ? t(failure)
        : t('invite.join.failed', { reason: failure.reason });
  // The link itself is dead: joining again cannot help, so the button goes.
  const dead = failure === 'invite.join.invalid' || failure === 'invite.join.removed';

  return (
    <div className="mx-auto w-full max-w-md p-pane-x py-8">
      <OpenInAppBanner link={{ kind: 'group', token }} />
      <section aria-labelledby="join-title" className={`${cardClass} space-y-4 p-6 text-center`}>
        <h2 id="join-title" className="text-lg font-semibold text-text-primary">
          {t('invite.join.title')}
        </h2>
        <p className="text-sm text-text-secondary">{t('invite.join.body')}</p>
        {failureText !== null && (
          <p role="alert" className="text-sm text-danger">
            {failureText}
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          {!dead && (
            <Button variant="primary" size="lg" loading={pending} onClick={() => void join()}>
              {t(pending ? 'invite.join.checking' : 'invite.join.action')}
            </Button>
          )}
          <Link to="/" className={buttonClass('secondary', 'lg')}>
            {t('invite.join.back')}
          </Link>
        </div>
      </section>
    </div>
  );
}
