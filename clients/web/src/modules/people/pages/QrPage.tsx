import { Suspense, lazy, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { ApiResultError, apiErrorText } from '@web/api';
import { getConfig } from '@web/configs';
import { useAuthContext } from '@web/modules/auth';
import { useMyQrQuery, useRotateMyQr } from '@web/modules/people/hooks/usePeople';
import { ConfirmDialog } from '@web/shared/feedback';
import { LazyQrCode } from '@web/shared/components/LazyQrCode';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';
import { buildInviteLink, parseInviteLink, publicWebOrigin } from '@web/shared/model/invite-link';
import { Button, Input, cardClass } from '@web/shared/ui';

/**
 * The camera, and jsQR behind it, are a chunk of their own: fetched when a person
 * taps "Scan with camera", not when this page opens.
 */
const QrScanner = lazy(async () => {
  const module = await import('@web/shared/scan/QrScanner');
  return { default: module.QrScanner };
});

/**
 * `/contacts/qr` — add friends the Zalo way (F1, FR-1.17, D-175): show my QR, scan
 * or paste someone else's. Both end in the same place: `/add/<token>` opens the
 * person's profile, and the profile's *Add friend* is the ordinary friend request.
 */
export function QrPage() {
  const { t } = useI18n();
  return (
    <div className="w-full space-y-6">
      <h2 className="sr-only">{t('qr.pageTitle')}</h2>
      <MyQrCard />
      <ScanCard />
    </div>
  );
}

function MyQrCard() {
  const { t, text } = useI18n();
  const auth = useAuthContext();
  const name = auth.status === 'signedIn' ? auth.user.displayName : '';
  const qr = useMyQrQuery();
  const rotate = useRotateMyQr();
  const [confirming, setConfirming] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const [failure, setFailure] = useState<FailureText | null>(null);

  const link =
    qr.data === undefined
      ? null
      : buildInviteLink(publicWebOrigin(getConfig().publicWebUrl, window.location.origin), {
          kind: 'friend',
          token: qr.data.token,
        });

  const copy = async () => {
    if (link === null) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied('yes');
      window.setTimeout(() => setCopied(null), 2000);
    } catch {
      // Clipboard refused (insecure context, permissions): the link is on screen to select.
      setCopied('no');
    }
  };

  return (
    <section aria-labelledby="my-qr-title" className={`${cardClass} p-5 text-center`}>
      <h3 id="my-qr-title" className="text-base font-semibold text-text-primary">
        {t('qr.my.title')}
      </h3>
      <p className="mt-1 text-sm text-text-secondary">{t('qr.my.hint')}</p>

      <div className="mt-4 flex flex-col items-center gap-4">
        {qr.isPending && (
          <p role="status" className="py-16 text-sm text-text-secondary">
            {t('qr.my.loading')}
          </p>
        )}
        {qr.isError && (
          <p role="alert" className="py-8 text-sm text-danger">
            {t('qr.my.loadFailed')}
          </p>
        )}
        {link !== null && (
          <>
            <LazyQrCode value={link} label={t('qr.my.label', { name })} />
            <p className="max-w-full text-xs break-all text-text-muted" aria-label={t('qr.my.link')}>
              {link}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="primary" onClick={() => void copy()}>
                {t('qr.my.copy')}
              </Button>
              <Button variant="secondary" onClick={() => setConfirming(true)} disabled={rotate.isPending}>
                {t('qr.my.regenerate')}
              </Button>
            </div>
            <p role="status" className="min-h-5 text-sm text-text-secondary">
              {copied === 'yes' ? t('qr.my.copied') : copied === 'no' ? t('qr.my.copyFailed') : ''}
            </p>
          </>
        )}
      </div>

      {confirming && (
        <ConfirmDialog
          title={t('qr.my.regenerateTitle')}
          body={t('qr.my.regenerateBody')}
          confirmLabel={t('qr.my.regenerateConfirm')}
          cancelLabel={t('group.cancel')}
          pending={rotate.isPending}
          error={failure === null ? null : t('qr.my.regenerateFailed', { reason: text(failure) })}
          onConfirm={() => {
            setFailure(null);
            rotate.mutate(undefined, {
              onSuccess: () => {
                setConfirming(false);
                setCopied(null);
              },
              onError: (error) =>
                setFailure(
                  error instanceof ApiResultError ? apiErrorText(error.apiError) : { key: 'error.unknown' },
                ),
            });
          }}
          onCancel={() => {
            setFailure(null);
            setConfirming(false);
          }}
        />
      )}
    </section>
  );
}

function ScanCard() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [scanning, setScanning] = useState(false);
  const [pasted, setPasted] = useState('');
  const [problem, setProblem] = useState<'invalid' | 'notOurs' | null>(null);

  /** One path for the scanner and the paste box: read the link, then go where it says. */
  const open = (input: string, source: 'scan' | 'paste') => {
    const link = parseInviteLink(input);
    if (link === null) {
      setProblem(source === 'scan' ? 'notOurs' : 'invalid');
      return;
    }
    setProblem(null);
    void navigate(
      link.kind === 'friend'
        ? { to: '/add/$token', params: { token: link.token } }
        : { to: '/join/$token', params: { token: link.token } },
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    open(pasted, 'paste');
  };

  return (
    <section aria-labelledby="scan-title" className={`${cardClass} space-y-4 p-5`}>
      <div className="text-center">
        <h3 id="scan-title" className="text-base font-semibold text-text-primary">
          {t('qr.scan.title')}
        </h3>
        <p className="mt-1 text-sm text-text-secondary">{t('qr.scan.hint')}</p>
      </div>

      {scanning ? (
        <div className="space-y-3">
          <Suspense
            fallback={
              <p role="status" className="py-10 text-center text-sm text-text-secondary">
                {t('qr.scan.starting')}
              </p>
            }
          >
            <QrScanner
              onResult={(value) => {
                // A QR that is not ours ends the scan with a message: the camera stays off until asked again.
                setScanning(false);
                open(value, 'scan');
              }}
            />
          </Suspense>
          <div className="flex justify-center">
            <Button variant="secondary" onClick={() => setScanning(false)}>
              {t('qr.scan.stop')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex justify-center">
          <Button
            variant="primary"
            size="lg"
            onClick={() => {
              setProblem(null);
              setScanning(true);
            }}
          >
            {t('qr.scan.start')}
          </Button>
        </div>
      )}

      <form onSubmit={submit} className="space-y-2">
        <label htmlFor="qr-paste" className="block text-sm font-medium text-text-primary">
          {t('qr.paste.label')}
        </label>
        <div className="flex gap-2">
          <Input
            id="qr-paste"
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={pasted}
            onChange={(event) => {
              setPasted(event.target.value);
              setProblem(null);
            }}
            placeholder={t('qr.paste.placeholder')}
            aria-invalid={problem === 'invalid'}
          />
          <Button type="submit" variant="primary" disabled={pasted.trim().length === 0}>
            {t('qr.paste.open')}
          </Button>
        </div>
      </form>

      {problem !== null && (
        <p role="alert" className="text-sm text-danger">
          {t(problem === 'invalid' ? 'qr.paste.invalid' : 'qr.scan.notOurs')}
        </p>
      )}
    </section>
  );
}
