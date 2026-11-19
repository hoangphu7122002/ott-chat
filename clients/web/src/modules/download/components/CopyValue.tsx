import { useState } from 'react';
import { useI18n } from '@web/shared/i18n';

/** A labelled monospace value with a Copy button that says "Copied" for a moment. */
export function CopyValue({ label, value }: { readonly label: string; readonly value: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard refused (insecure context, permissions): the value is still on screen to select */
    }
  };
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium text-text-primary">{label}</p>
      <div className="flex items-start gap-2">
        <code className="min-w-0 flex-1 break-all rounded-field border border-hairline bg-app-bg px-2 py-1 text-xs text-text-primary">
          {value}
        </code>
        <button
          type="button"
          onClick={() => void copy()}
          className="tap-area shrink-0 rounded-field border border-hairline px-3 text-sm font-medium text-text-primary hover:bg-surface-hover"
        >
          {copied ? t('download.copied') : t('download.copy')}
        </button>
      </div>
    </div>
  );
}
