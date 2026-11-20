import { useEffect } from 'react';
import { Link, getRouteApi, useNavigate } from '@tanstack/react-router';
import { ApiResultError } from '@web/api';
import { useUserByQrQuery } from '@web/modules/people/hooks/usePeople';
import { useI18n } from '@web/shared/i18n';
import { OpenInAppBanner } from '@web/shared/ui/OpenInAppBanner';
import { buttonClass, cardClass } from '@web/shared/ui';

const routeApi = getRouteApi('/add/$token');

/**
 * `/add/<token>` — what a scanned QR or an opened friend link lands on (F1, FR-1.17,
 * D-175). It looks the token up, and on success goes straight to that person's
 * profile **replacing** this entry, so the token is not left in the history; the
 * profile's *Add friend* is the ordinary friend request (block, rate limit and
 * idempotency are that flow's).
 *
 * Every link that cannot be used reads the same: the server answers one 404 for a
 * malformed, unknown or rotated token and for an owner who deleted their account,
 * and this page says one sentence for it.
 */
export function AddByLinkPage() {
  const { t } = useI18n();
  const { token } = routeApi.useParams();
  const navigate = useNavigate();
  const owner = useUserByQrQuery(token);
  const ownerId = owner.data?.id;

  useEffect(() => {
    if (ownerId !== undefined) {
      void navigate({ to: '/u/$userId', params: { userId: ownerId }, replace: true });
    }
  }, [ownerId, navigate]);

  const notFound =
    owner.error instanceof ApiResultError &&
    (owner.error.apiError.status === 404 || owner.error.apiError.status === 400);

  return (
    <div className="mx-auto w-full max-w-md p-pane-x py-8">
      <OpenInAppBanner link={{ kind: 'friend', token }} />
      <section className={`${cardClass} space-y-4 p-6 text-center`}>
        {owner.isError ? (
          <>
            <p role="alert" className="text-sm text-danger">
              {t(notFound ? 'qr.add.invalid' : 'qr.add.failed')}
            </p>
            <Link to="/contacts" className={buttonClass('secondary')}>
              {t('qr.add.back')}
            </Link>
          </>
        ) : (
          <p role="status" className="text-sm text-text-secondary">
            {t('qr.add.checking')}
          </p>
        )}
      </section>
    </div>
  );
}
