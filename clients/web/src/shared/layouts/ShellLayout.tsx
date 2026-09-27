import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import type { AuthUser } from '@web/modules/auth';

export interface ShellLayoutProps {
  user: AuthUser;
  onSignOut(): void;
  children?: ReactNode;
}

const navLinkClassName =
  'text-sm text-slate-600 hover:text-slate-900 [&.active]:font-semibold [&.active]:text-slate-900';

/** The frame every signed-in screen renders inside. Layout only — it owns no data. */
export function ShellLayout({ user, onSignOut, children }: ShellLayoutProps) {
  return (
    <div className="min-h-screen bg-slate-100">
      <header className="flex items-center justify-between bg-white px-6 py-4 shadow-sm">
        <nav className="flex items-center gap-4">
          <Link to="/" className={navLinkClassName}>
            Chats
          </Link>
          <Link to="/contacts" className={navLinkClassName}>
            Contacts
          </Link>
          <Link to="/profile" className={navLinkClassName}>
            Profile
          </Link>
          <Link to="/statistics" className={navLinkClassName}>
            Statistics
          </Link>
        </nav>
        <div className="flex items-center gap-4">
          <span className="text-sm font-medium text-slate-900">{user.displayName}</span>
          <button
            type="button"
            onClick={onSignOut}
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto max-w-4xl px-6 py-6">{children}</main>
    </div>
  );
}
