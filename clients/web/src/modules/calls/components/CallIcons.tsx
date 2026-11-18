/**
 * The call screens' icons. Inline SVG, `currentColor`, decorative — the control
 * around each one carries the accessible name (the brief forbids an icon
 * package; `ShellLayout` draws its own the same way).
 */
const svg = {
  viewBox: '0 0 24 24',
  fill: 'none',
  'aria-hidden': true,
  className: 'h-6 w-6 shrink-0',
} as const;
const stroke = {
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

export function PhoneIcon() {
  return (
    <svg {...svg}>
      <path
        d="M5 4h3.2l1.6 4-2 1.3a11 11 0 0 0 5.9 5.9l1.3-2 4 1.6V18a2 2 0 0 1-2.2 2A15.5 15.5 0 0 1 3 6.2 2 2 0 0 1 5 4Z"
        {...stroke}
      />
    </svg>
  );
}

export function VideoIcon() {
  return (
    <svg {...svg}>
      <rect x="3" y="6.5" width="12" height="11" rx="2.5" {...stroke} />
      <path d="m15 10.5 5.5-3v9l-5.5-3" {...stroke} />
    </svg>
  );
}

export function VideoOffIcon() {
  return (
    <svg {...svg}>
      <path
        d="M3 3l18 18M9.5 6.5H12.5A2.5 2.5 0 0 1 15 9v1.5l5.5-3v9M15 15v.5a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 3 15.5v-7"
        {...stroke}
      />
    </svg>
  );
}

export function MicIcon() {
  return (
    <svg {...svg}>
      <rect x="9" y="3" width="6" height="11" rx="3" {...stroke} />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21" {...stroke} />
    </svg>
  );
}

export function MicOffIcon() {
  return (
    <svg {...svg}>
      <path
        d="M3 3l18 18M9 9v2a3 3 0 0 0 5 2.2M15 9.5V6a3 3 0 0 0-5.7-1.3M5.5 11a6.5 6.5 0 0 0 10.2 5.3M18.5 11a6.4 6.4 0 0 1-.6 2.7M12 17.5V21"
        {...stroke}
      />
    </svg>
  );
}

/** The handset, rotated: the universal end-call glyph. */
export function HangupIcon() {
  return (
    <svg {...svg} className="h-6 w-6 shrink-0 rotate-[135deg]">
      <path
        d="M5 4h3.2l1.6 4-2 1.3a11 11 0 0 0 5.9 5.9l1.3-2 4 1.6V18a2 2 0 0 1-2.2 2A15.5 15.5 0 0 1 3 6.2 2 2 0 0 1 5 4Z"
        {...stroke}
      />
    </svg>
  );
}
