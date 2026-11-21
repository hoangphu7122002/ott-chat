import { useId, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import {
  OtpCodeInput,
  PasswordField,
  ResendCodeButton,
  changePasswordFieldFor,
  maskEmail,
  validateNewPasswordForm,
  validateReauthCodeForm,
} from '@web/modules/auth';
import type { ChangePasswordField, SetPasswordOutcome } from '@web/modules/auth';
import { useI18n } from '@web/shared/i18n';
import type { FailureText } from '@web/shared/i18n';

export interface SetPasswordSectionProps {
  readonly email: string;
  /** First password on an account that has none; `code` is the emailed one when Supabase asked for it. */
  setPassword(newPassword: string, code?: string): Promise<SetPasswordOutcome>;
  /** Emails the code that confirms it is you. `null` when sent. */
  requestCode(): Promise<FailureText | null>;
  /** The password is set: the page turns this block into the change-password form. */
  onSet(): void;
  /** The one save-button weight the settings page uses. */
  readonly buttonClass: string;
}

/**
 * FR-1.4 — "Set a password" for an account that signed in with Google or an
 * emailed code and has none. No current password is asked (there is none); the
 * person stays signed in and Google / email-code sign-in keep working.
 *
 * Two steps. `form`: new password + confirmation, each with its own Show/Hide.
 * If Supabase's "Secure password change" is on and the session is not recent it
 * answers `reauthentication_needed`: `code` emails a code and asks for it, then
 * the same request is sent again with the code as its nonce.
 */
export function SetPasswordSection({
  email,
  setPassword,
  requestCode,
  onSet,
  buttonClass,
}: SetPasswordSectionProps) {
  const { t, text } = useI18n();
  const ids = useId();
  const [step, setStep] = useState<'form' | 'code'>('form');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState('');
  const [codeSentAt, setCodeSentAt] = useState(0);
  const [error, setError] = useState<FailureText | null>(null);
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const codeInput = useRef<HTMLInputElement>(null);

  const fieldId = (field: ChangePasswordField) => `${ids}-${field}`;
  const failedField = error !== null && 'key' in error ? changePasswordFieldFor(error.key) : null;
  const fieldError = (field: ChangePasswordField) =>
    error !== null && failedField === field ? text(error) : undefined;
  const edited = () => {
    if (error !== null) setError(null);
  };
  const fail = (failure: FailureText) => {
    setError(failure);
    const field = 'key' in failure ? changePasswordFieldFor(failure.key) : null;
    if (field !== null) document.getElementById(fieldId(field))?.focus();
  };

  /** One request at a time: a second Enter or tap while it runs is dropped. */
  const run = (work: { (): Promise<void> }) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    void work().finally(() => {
      inFlight.current = false;
      setSaving(false);
    });
  };

  const sendCode = async (): Promise<boolean> => {
    const failure = await requestCode();
    if (failure !== null) {
      fail(failure);
      return false;
    }
    setCodeSentAt(Date.now());
    return true;
  };

  const handleOutcome = async (outcome: SetPasswordOutcome) => {
    if (outcome.kind === 'done') {
      onSet();
    } else if (outcome.kind === 'needsCode') {
      if (await sendCode()) {
        setCode('');
        setStep('code');
        // The block re-renders into the code step first; focus the field once it exists.
        window.setTimeout(() => codeInput.current?.focus(), 0);
      }
    } else {
      fail(outcome.failure);
    }
  };

  const submitPassword = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (inFlight.current) return;
    const check = validateNewPasswordForm(newPassword, confirmPassword);
    if (!check.ok) {
      fail({ key: check.errorKey });
      return;
    }
    setError(null);
    run(async () => handleOutcome(await setPassword(check.newPassword)));
  };

  const submitCode = (typed: string) => {
    if (inFlight.current) return;
    const check = validateReauthCodeForm(typed);
    if (!check.ok) {
      setError({ key: check.errorKey });
      codeInput.current?.focus();
      return;
    }
    setError(null);
    run(async () => handleOutcome(await setPassword(newPassword, check.code)));
  };

  const resend = () => {
    if (inFlight.current) return;
    setError(null);
    run(async () => {
      if (await sendCode()) {
        setCode('');
        codeInput.current?.focus();
      }
    });
  };

  const alert = error !== null && failedField === null && (
    <p role="alert" className="text-sm font-medium text-danger">
      {text(error)}
    </p>
  );

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold text-text-primary">{t('profile.setPasswordSection')}</h3>
      <p className="text-sm text-text-secondary">
        <span className="font-medium text-text-primary">{t('profile.passwordStatusLabel')}: </span>
        {t('profile.passwordStatusNotSet')}
      </p>
      <p className="text-sm text-text-secondary">{t('profile.setPasswordHint')}</p>

      {step === 'form' ? (
        <form noValidate onSubmit={submitPassword} className="space-y-4">
          <PasswordField
            id={fieldId('newPassword')}
            label={t('profile.newPassword')}
            required
            autoComplete="new-password"
            hint={t('auth.passwordHint')}
            value={newPassword}
            onChange={(event) => {
              setNewPassword(event.target.value);
              edited();
            }}
            error={fieldError('newPassword')}
          />
          <PasswordField
            id={fieldId('confirmPassword')}
            label={t('profile.confirmPassword')}
            required
            autoComplete="new-password"
            value={confirmPassword}
            onChange={(event) => {
              setConfirmPassword(event.target.value);
              edited();
            }}
            error={fieldError('confirmPassword')}
          />
          {alert}
          <button type="submit" aria-disabled={saving} aria-busy={saving} className={`${buttonClass} w-full`}>
            {saving ? t('profile.settingPassword') : t('profile.setPassword')}
          </button>
        </form>
      ) : (
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            submitCode(code);
          }}
          className="space-y-4"
        >
          <p role="status" className="text-sm text-text-primary">
            {t('profile.passwordCodeSent', { email: maskEmail(email) })}
          </p>
          <OtpCodeInput
            id={`${ids}-code`}
            label={t('auth.otpCode')}
            hint={t('auth.codeHint')}
            value={code}
            onChange={(next) => {
              setCode(next);
              edited();
            }}
            onComplete={submitCode}
            invalid={error !== null}
            busy={saving}
            inputRef={codeInput}
          />
          {alert}
          <button type="submit" aria-disabled={saving} aria-busy={saving} className={`${buttonClass} w-full`}>
            {saving ? t('profile.settingPassword') : t('profile.confirmSetPassword')}
          </button>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
            <ResendCodeButton sentAt={codeSentAt} onResend={resend} busy={saving} />
            <button
              type="button"
              onClick={() => {
                setStep('form');
                setCode('');
                setError(null);
              }}
              className="tap-area inline-block text-sm font-medium text-text-secondary underline underline-offset-2 hover:text-text-primary"
            >
              {t('profile.passwordCodeCancel')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
