import { useState } from 'react';
import { KeyRound, LoaderCircle, LogOut, Wrench } from 'lucide-react';
import { apiRequest, clearApiAuthToken, setApiAuthToken } from '../services/apiClient';

/**
 * Production login for the DRF TokenAuthentication API.
 * Tokens stay in module memory only and are cleared on refresh/sign-out.
 */
export function AuthGate({ enabled = false, onAuthenticated, children }) {
  const [authenticated, setAuthenticated] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setIsSubmitting(true);
    try {
      const response = await apiRequest('/auth/token/', {
        method: 'POST',
        body: { username: username.trim(), password },
        timeoutMs: 10000,
      });
      if (!response?.token) {
        throw new Error('The authentication server returned no access token.');
      }
      setApiAuthToken(response.token);
      setPassword('');
      setAuthenticated(true);
      await onAuthenticated?.();
    } catch (err) {
      setError(err?.message || 'Unable to sign in. Check your username and password.');
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleSignOut() {
    clearApiAuthToken();
    window.location.reload();
  }

  if (!enabled) return children;

  if (authenticated) {
    return (
      <>
        {children}
        <button
          type="button"
          onClick={handleSignOut}
          className="fixed bottom-4 right-4 z-50 inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white/95 px-3 py-2 text-xs font-semibold text-slate-700 shadow-lg backdrop-blur hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
        </button>
      </>
    );
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-7 shadow-2xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-white">
          <Wrench className="h-6 w-6" aria-hidden="true" />
        </div>
        <div className="mt-5 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-300">Campus Operations</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-white">FixFlow Agent</h1>
          <p className="mt-2 text-sm text-slate-400">Sign in to access complaints, approvals and work orders.</p>
        </div>

        <form onSubmit={handleSubmit} className="mt-7 space-y-4">
          <div>
            <label htmlFor="fixflow-username" className="mb-1.5 block text-xs font-semibold text-slate-300">
              Username
            </label>
            <input
              id="fixflow-username"
              autoComplete="username"
              required
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none transition focus:border-indigo-400"
              placeholder="Your operator username"
            />
          </div>
          <div>
            <label htmlFor="fixflow-password" className="mb-1.5 block text-xs font-semibold text-slate-300">
              Password
            </label>
            <input
              id="fixflow-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none transition focus:border-indigo-400"
              placeholder="Enter your password"
            />
          </div>
          {error && (
            <p role="alert" className="rounded-lg border border-rose-800 bg-rose-950/70 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            {isSubmitting ? 'Signing in…' : 'Sign in securely'}
          </button>
        </form>

        <p className="mt-5 text-center text-[11px] leading-5 text-slate-500">
          Your session token stays in browser memory only. Refreshing or closing the page signs you out.
        </p>
      </section>
    </main>
  );
}
