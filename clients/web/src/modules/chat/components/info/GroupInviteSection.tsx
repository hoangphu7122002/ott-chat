import { useState } from 'react';
import { ApiResultError, apiErrorText } from '@web/api';
import { getConfig } from '@web/configs';
import type { CreateGroupInviteRequest } from '@chat/contract/api/group-invite';
import {
  useCreateGroupInvite,
  useGroupInviteQuery,
  useRevokeGroupInvite,
} from '@web/modules/chat/hooks/useGroupInvite';
import { ConfirmDialog } from '@web/shared/feedback';
import { LazyQrCode } from '@web/shared/components/LazyQrCode';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';
import { buildInviteLink, publicWebOrigin } from '@web/shared/model/invite-link';
import { Button } from '@web/shared/ui';
import type { InfoSectionContext } from './infoContext';

const EXPIRY_CHOICES = ['7', '1', '30', 'never'] as const;
const USES_CHOICES = ['any', '10', '50', '100'] as const;
type ExpiryChoice = (typeof EXPIRY_CHOICES)[number];
type UsesChoice = (typeof USES_CHOICES)[number];

/** The form's two selects as the request the server takes: 7 days and unlimited when left alone. */
function requestFrom(expiry: ExpiryChoice, uses: UsesChoice): CreateGroupInviteRequest {
  return {
    expiresInDays: expiry === 'never' ? null : Number(expiry),
    maxUses: uses === 'any' ? null : Number(uses),
  };
}

const selectClass =
  'tap-target w-full rounded-field border border-hairline bg-panel-bg px-3 text-sm text-text-primary';

/**
 * The group's invite link, owner only (F2, FR-2.12, D-176): create it with an
 * expiry and a limit, show it, regenerate it, revoke it.
 *
 * **The link is shown once.** The server keeps only a hash, so after the call that
 * made it the token exists only in this component's state: close the drawer and it
 * is gone, and the owner regenerates to get another. That is said on screen, next to
 * the link, not left as a surprise. Regenerating and revoking each ask first, and
 * each says what it does not do: nobody who joined is removed.
 */
export function GroupInviteSection({ ctx }: { readonly ctx: InfoSectionContext }) {
  const { conversation, isOwner } = ctx;
  const visible = conversation.kind === 'group' && conversation.left !== true && isOwner;
  const { t, text, locale } = useI18n();
  const state = useGroupInviteQuery(conversation.id, visible);
  const create = useCreateGroupInvite(conversation.id);
  const revoke = useRevokeGroupInvite(conversation.id);

  const [expiry, setExpiry] = useState<ExpiryChoice>('7');
  const [uses, setUses] = useState<UsesChoice>('any');
  // The token of the link made in this visit — never fetched, never cached, never persisted.
  const [token, setToken] = useState<string | null>(null);
  const [asking, setAsking] = useState<'regenerate' | 'revoke' | null>(null);
  const [failure, setFailure] = useState<FailureText | null>(null);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  if (!visible) return null;

  const invite = state.data?.invite ?? null;
  const link =
    token === null
      ? null
      : buildInviteLink(publicWebOrigin(getConfig().publicWebUrl, window.location.origin), {
          kind: 'group',
          token,
        });

  const fail = (error: unknown) =>
    setFailure(error instanceof ApiResultError ? apiErrorText(error.apiError) : { key: 'error.unknown' });

  const make = (onDone?: () => void) => {
    setFailure(null);
    create.mutate(requestFrom(expiry, uses), {
      onSuccess: (created) => {
        setToken(created.token);
        setCopied(null);
        onDone?.();
      },
      onError: fail,
    });
  };

  const copy = async () => {
    if (link === null) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied('yes');
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard refused: the link is on screen to select.
      setCopied('no');
    }
  };

  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

  return (
    <section aria-labelledby="info-invite-title" className="flex flex-col gap-3 px-pane-x py-3">
      <div>
        <h3 id="info-invite-title" className="text-sm font-semibold text-text-primary">
          {t('invite.title')}
        </h3>
        <p className="mt-0.5 text-xs leading-vn text-text-secondary">{t('invite.hint')}</p>
      </div>

      {state.isPending && (
        <p role="status" className="text-sm text-text-muted">
          {t('invite.loading')}
        </p>
      )}

      {link !== null && (
        <div className="flex flex-col items-center gap-3 rounded-panel border border-hairline p-3">
          <LazyQrCode value={link} label={t('invite.linkLabel')} />
          <p aria-label={t('invite.linkLabel')} className="max-w-full text-xs break-all text-text-primary">
            {link}
          </p>
          <Button variant="primary" onClick={() => void copy()}>
            {t('invite.copy')}
          </Button>
          <p role="status" className="min-h-5 text-center text-xs text-text-secondary">
            {copied === 'yes' ? t('invite.copied') : copied === 'no' ? t('invite.copyFailed') : ''}
          </p>
          <p className="text-center text-xs text-text-secondary">{t('invite.shownOnce')}</p>
        </div>
      )}

      {state.isSuccess && invite === null && (
        <>
          <p className="text-sm text-text-muted">{t('invite.none')}</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-xs text-text-secondary">
              {t('invite.expires')}
              <select
                value={expiry}
                onChange={(event) => setExpiry(event.target.value as ExpiryChoice)}
                className={selectClass}
              >
                {EXPIRY_CHOICES.map((choice) => (
                  <option key={choice} value={choice}>
                    {t(`invite.expires.${choice}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-text-secondary">
              {t('invite.maxUses')}
              <select
                value={uses}
                onChange={(event) => setUses(event.target.value as UsesChoice)}
                className={selectClass}
              >
                {USES_CHOICES.map((choice) => (
                  <option key={choice} value={choice}>
                    {t(`invite.maxUses.${choice}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div>
            <Button variant="primary" loading={create.isPending} onClick={() => make()}>
              {t('invite.create')}
            </Button>
          </div>
        </>
      )}

      {state.isSuccess && invite !== null && (
        <>
          <ul className="flex flex-col gap-0.5 text-sm text-text-secondary">
            <li className="font-medium text-text-primary">{t('invite.active')}</li>
            <li>
              {invite.expiresAt === null
                ? t('invite.neverExpires')
                : t('invite.expiresAt', { date: when(invite.expiresAt) })}
            </li>
            <li>
              {invite.maxUses === null
                ? t('invite.used', { count: invite.useCount })
                : t('invite.usedOf', { count: invite.useCount, max: invite.maxUses })}
            </li>
          </ul>
          {!invite.usable && <p className="text-xs text-danger">{t('invite.unusable')}</p>}
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-xs text-text-secondary">
              {t('invite.expires')}
              <select
                value={expiry}
                onChange={(event) => setExpiry(event.target.value as ExpiryChoice)}
                className={selectClass}
              >
                {EXPIRY_CHOICES.map((choice) => (
                  <option key={choice} value={choice}>
                    {t(`invite.expires.${choice}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-text-secondary">
              {t('invite.maxUses')}
              <select
                value={uses}
                onChange={(event) => setUses(event.target.value as UsesChoice)}
                className={selectClass}
              >
                {USES_CHOICES.map((choice) => (
                  <option key={choice} value={choice}>
                    {t(`invite.maxUses.${choice}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setAsking('regenerate')}>
              {t('invite.regenerate')}
            </Button>
            <Button variant="danger-text" onClick={() => setAsking('revoke')}>
              {t('invite.revoke')}
            </Button>
          </div>
        </>
      )}

      {state.isError && (
        <p role="alert" className="text-sm text-danger">
          {t('invite.failed', { reason: text({ key: 'error.unknown' }) })}
        </p>
      )}
      {failure !== null && asking === null && (
        <p role="alert" className="text-sm text-danger">
          {t('invite.failed', { reason: text(failure) })}
        </p>
      )}

      {asking !== null && (
        <ConfirmDialog
          title={t(asking === 'regenerate' ? 'invite.regenerateTitle' : 'invite.revokeTitle')}
          body={t(asking === 'regenerate' ? 'invite.regenerateBody' : 'invite.revokeBody')}
          confirmLabel={t(asking === 'regenerate' ? 'invite.regenerate' : 'invite.revoke')}
          cancelLabel={t('group.cancel')}
          tone={asking === 'revoke' ? 'danger' : 'primary'}
          pending={create.isPending || revoke.isPending}
          error={failure === null ? null : t('invite.failed', { reason: text(failure) })}
          onConfirm={() => {
            if (asking === 'regenerate') {
              make(() => setAsking(null));
              return;
            }
            setFailure(null);
            revoke.mutate(undefined, {
              onSuccess: () => {
                setToken(null);
                setAsking(null);
              },
              onError: fail,
            });
          }}
          onCancel={() => {
            setFailure(null);
            setAsking(null);
          }}
        />
      )}
    </section>
  );
}
