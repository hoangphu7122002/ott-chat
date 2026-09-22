import type { AuthUser } from '@web/auth/useAuth';

export interface ShellPageProps {
  user: AuthUser;
  onSignOut(): void;
}

/** The signed-in shell. No chat features yet — this ticket is the frame everything else hangs on. */
export function ShellPage({ user, onSignOut }: ShellPageProps) {
  return (
    <div className="min-h-screen bg-slate-100">
      <header className="flex items-center justify-between bg-white px-6 py-4 shadow-sm">
        <span className="text-sm font-medium text-slate-900">{user.displayName}</span>
        <button
          type="button"
          onClick={onSignOut}
          className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
        >
          Sign out
        </button>
      </header>
    </div>
  );
}
