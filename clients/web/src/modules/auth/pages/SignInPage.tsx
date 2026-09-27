import { useState } from 'react';
import type { FormEvent } from 'react';

export interface SignInPageProps {
  error: string | null;
  onSignIn(email: string, password: string): Promise<void>;
  /** FR-1.1 / UC-02 — a guest can register as well as sign in (actor A1). Resolves to a notice to show, if any. */
  onSignUp(email: string, password: string): Promise<string | null>;
}

type Mode = 'signIn' | 'signUp';

export function SignInPage({ error, onSignIn, onSignUp }: SignInPageProps) {
  const [mode, setMode] = useState<Mode>('signIn');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const isSignUp = mode === 'signUp';

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSubmitting(true);
    setNotice(null);
    const run = isSignUp ? onSignUp(email, password).then(setNotice) : onSignIn(email, password);
    void run.finally(() => setSubmitting(false));
  };

  const switchMode = () => {
    setMode(isSignUp ? 'signIn' : 'signUp');
    setNotice(null);
  };

  const idleLabel = isSignUp ? 'Create account' : 'Sign in';
  const busyLabel = isSignUp ? 'Creating account…' : 'Signing in…';

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100">
      <form onSubmit={handleSubmit} className="w-full max-w-sm space-y-4 rounded-xl bg-white p-8 shadow-md">
        <h1 className="text-xl font-semibold text-slate-900">{isSignUp ? 'Create an account' : 'Sign in'}</h1>

        <label className="block text-sm font-medium text-slate-700">
          Email
          <input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        <label className="block text-sm font-medium text-slate-700">
          Password
          <input
            type="password"
            required
            minLength={isSignUp ? 6 : undefined}
            autoComplete={isSignUp ? 'new-password' : 'current-password'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
        </label>

        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}

        {notice && (
          <p role="status" className="text-sm text-slate-700">
            {notice}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {submitting ? busyLabel : idleLabel}
        </button>

        <p className="text-center text-sm text-slate-600">
          {isSignUp ? 'Already have an account?' : 'New here?'}{' '}
          <button type="button" onClick={switchMode} className="font-medium text-slate-900 underline">
            {isSignUp ? 'Sign in' : 'Create an account'}
          </button>
        </p>
      </form>
    </div>
  );
}
