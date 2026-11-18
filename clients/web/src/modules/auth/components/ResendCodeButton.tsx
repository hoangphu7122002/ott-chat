import { useEffect, useState } from 'react';
import { formatCountdown, resendSecondsLeft } from '@web/modules/auth/model/rules';
import { useI18n } from '@web/shared/i18n';

export interface ResendCodeButtonProps {
  /** `Date.now()` of the last code sent: the countdown restarts when this changes. */
  readonly sentAt: number;
  readonly onResend: () => void;
  readonly busy?: boolean;
}

/**
 * "Send a new code", locked for the cooldown after each send, with the time
 * left in the button. Waiting is stated, not hidden behind a dead control.
 *
 * Only the *end* of the wait is announced (a visually hidden `role="status"`):
 * a live region ticking every second would drown the screen reader.
 * The button is `disabled` while counting — there is nothing to press — and it
 * is the one place in the form where that is right.
 */
export function ResendCodeButton({ sentAt, onResend, busy = false }: ResendCodeButtonProps) {
  const { t } = useI18n();
  const [now, setNow] = useState(() => Date.now());
  const left = resendSecondsLeft(sentAt, now);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [sentAt]);

  return (
    <>
      <button
        type="button"
        onClick={onResend}
        disabled={left > 0}
        aria-disabled={busy}
        className="tap-area inline-block text-sm font-medium text-accent-fg underline underline-offset-2 disabled:cursor-default disabled:text-text-secondary disabled:no-underline"
      >
        {left > 0 ? t('auth.resendIn', { time: formatCountdown(left) }) : t('auth.resendCode')}
      </button>
      <span role="status" className="sr-only">
        {left === 0 ? t('auth.resendReady') : ''}
      </span>
    </>
  );
}
