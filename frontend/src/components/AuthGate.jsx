import { createContext, useContext, useState } from 'react';
import { BadgeCheck, KeyRound, LoaderCircle, LogOut, MailCheck, UserPlus, Wrench } from 'lucide-react';
import { apiRequest, clearApiAuthToken, setApiAuthToken } from '../services/apiClient';

const AuthContext = createContext({ user: null });

export function useAuth() {
  return useContext(AuthContext);
}

/**
 * Login and verified reporter self-registration.
 * DRF tokens stay in module memory only; account data/password hashes are stored by Django.
 */
export function AuthGate({ enabled = false, onAuthenticated, children }) {
  const [authenticated, setAuthenticated] = useState(false);
  const [user, setUser] = useState(null);
  const [screen, setScreen] = useState('login');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [verificationCode, setVerificationCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function completeSignIn(response) {
    if (!response?.token) {
      throw new Error('The authentication server returned no access token.');
    }
    setApiAuthToken(response.token);
    setUser(response.user || null);
    setPassword('');
    setPasswordConfirm('');
    setAuthenticated(true);
    setScreen('login');
    setNotice('');
    await onAuthenticated?.(response.user || null);
  }

  async function handleLogin(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setIsSubmitting(true);
    try {
      const response = await apiRequest('/auth/token/', {
        method: 'POST',
        body: { username: username.trim(), password },
        timeoutMs: 10000,
      });
      await completeSignIn(response);
    } catch (err) {
      setError(err?.message || 'Unable to sign in. Check your username and password.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRegister(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    if (password !== passwordConfirm) {
      setError('Passwords do not match.');
      return;
    }
    setIsSubmitting(true);
    try {
      await apiRequest('/auth/register/', {
        method: 'POST',
        body: {
          username: username.trim(),
          email: email.trim(),
          first_name: firstName.trim(),
          last_name: lastName.trim(),
          password,
          password_confirm: passwordConfirm,
        },
        timeoutMs: 15000,
      });
      setScreen('verify');
      setPassword('');
      setPasswordConfirm('');
      setNotice(`A 6-digit verification code was sent to ${email.trim()}. It expires in 10 minutes.`);
    } catch (err) {
      setError(err?.message || 'Unable to create your account. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleVerify(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setIsSubmitting(true);
    try {
      const response = await apiRequest('/auth/verify-email/', {
        method: 'POST',
        body: { email: email.trim(), code: verificationCode.trim() },
        timeoutMs: 10000,
      });
      await completeSignIn(response);
    } catch (err) {
      setError(err?.message || 'Email verification failed. Check the code and try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResend(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setIsSubmitting(true);
    try {
      await apiRequest('/auth/resend-verification/', {
        method: 'POST',
        body: { email: email.trim() },
        timeoutMs: 10000,
      });
      setScreen('verify');
      setVerificationCode('');
      setNotice('If this account is awaiting verification, a new code has been sent.');
    } catch (err) {
      setError(err?.message || 'Unable to resend the verification code.');
    } finally {
      setIsSubmitting(false);
    }
  }

  function switchScreen(next) {
    setError('');
    setNotice('');
    setScreen(next);
  }

  function handleSignOut() {
    clearApiAuthToken();
    window.location.reload();
  }

  if (!enabled) {
    return <AuthContext.Provider value={{ user: null }}>{children}</AuthContext.Provider>;
  }

  if (authenticated) {
    return (
      <AuthContext.Provider value={{ user }}>
        {children}
        <button
          type="button"
          onClick={handleSignOut}
          className="fixed bottom-4 right-4 z-50 inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white/95 px-3 py-2 text-xs font-semibold text-slate-700 shadow-lg backdrop-blur hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200 dark:hover:bg-slate-800"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          Sign out
        </button>
      </AuthContext.Provider>
    );
  }

  const isLogin = screen === 'login';
  const isRegister = screen === 'register';

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10">
      <section className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-7 shadow-2xl">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600 text-white">
          {isLogin ? <KeyRound className="h-6 w-6" aria-hidden="true" /> : screen === 'verify' ? <MailCheck className="h-6 w-6" aria-hidden="true" /> : <UserPlus className="h-6 w-6" aria-hidden="true" />}
        </div>
        <div className="mt-5 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-indigo-300">Campus Operations</p>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-white">FixFlow Agent</h1>
          <p className="mt-2 text-sm text-slate-400">
            {isLogin
              ? 'Sign in to access your campus maintenance account.'
              : isRegister
                ? 'Create a student or staff reporter account.'
                : 'Verify your email to activate your account.'}
          </p>
        </div>

        {screen === 'login' && (
          <form onSubmit={handleLogin} className="mt-7 space-y-4">
            <div>
              <label htmlFor="fixflow-username" className="mb-1.5 block text-xs font-semibold text-slate-300">Username</label>
              <input id="fixflow-username" autoComplete="username" required value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none transition focus:border-indigo-400"
                placeholder="Your username" />
            </div>
            <div>
              <label htmlFor="fixflow-password" className="mb-1.5 block text-xs font-semibold text-slate-300">Password</label>
              <input id="fixflow-password" type="password" autoComplete="current-password" required value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none transition focus:border-indigo-400"
                placeholder="Enter your password" />
            </div>
            <button type="submit" disabled={isSubmitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60">
              {isSubmitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              {isSubmitting ? 'Signing in…' : 'Sign in securely'}
            </button>
          </form>
        )}

        {isRegister && (
          <form onSubmit={handleRegister} className="mt-7 space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="fixflow-first-name" className="mb-1.5 block text-xs font-semibold text-slate-300">First name</label>
                <input id="fixflow-first-name" required autoComplete="given-name" value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-400" />
              </div>
              <div>
                <label htmlFor="fixflow-last-name" className="mb-1.5 block text-xs font-semibold text-slate-300">Last name</label>
                <input id="fixflow-last-name" autoComplete="family-name" value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-400" />
              </div>
            </div>
            <div>
              <label htmlFor="fixflow-register-username" className="mb-1.5 block text-xs font-semibold text-slate-300">Username</label>
              <input id="fixflow-register-username" required minLength={3} autoComplete="username" value={username}
                onChange={(event) => setUsername(event.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-400" />
            </div>
            <div>
              <label htmlFor="fixflow-register-email" className="mb-1.5 block text-xs font-semibold text-slate-300">Campus email</label>
              <input id="fixflow-register-email" required type="email" autoComplete="email" value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-400" />
            </div>
            <div>
              <label htmlFor="fixflow-register-password" className="mb-1.5 block text-xs font-semibold text-slate-300">Password (10+ characters)</label>
              <input id="fixflow-register-password" required minLength={10} type="password" autoComplete="new-password" value={password}
                onChange={(event) => setPassword(event.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-400" />
            </div>
            <div>
              <label htmlFor="fixflow-register-confirm" className="mb-1.5 block text-xs font-semibold text-slate-300">Confirm password</label>
              <input id="fixflow-register-confirm" required minLength={10} type="password" autoComplete="new-password" value={passwordConfirm}
                onChange={(event) => setPasswordConfirm(event.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-400" />
            </div>
            <button type="submit" disabled={isSubmitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60">
              {isSubmitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
              {isSubmitting ? 'Creating account…' : 'Create reporter account'}
            </button>
          </form>
        )}

        {screen === 'resend' && (
          <form onSubmit={handleResend} className="mt-7 space-y-4">
            <div>
              <label htmlFor="fixflow-resend-email" className="mb-1.5 block text-xs font-semibold text-slate-300">Account email</label>
              <input id="fixflow-resend-email" required type="email" autoComplete="email" value={email}
                onChange={(event) => setEmail(event.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2.5 text-sm text-white outline-none focus:border-indigo-400" />
            </div>
            <button type="submit" disabled={isSubmitting || !email.trim()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60">
              {isSubmitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <MailCheck className="h-4 w-4" />}
              {isSubmitting ? 'Sending…' : 'Resend verification code'}
            </button>
          </form>
        )}

        {screen === 'verify' && (
          <form onSubmit={handleVerify} className="mt-7 space-y-4">
            <div className="rounded-lg border border-indigo-800 bg-indigo-950/50 p-3 text-xs leading-5 text-indigo-100">
              We sent a 6-digit code to <strong>{email}</strong>. Enter it below to activate your reporter account.
            </div>
            <div>
              <label htmlFor="fixflow-verification-code" className="mb-1.5 block text-xs font-semibold text-slate-300">Email verification code</label>
              <input id="fixflow-verification-code" required inputMode="numeric" pattern="[0-9]{6}" maxLength={6}
                autoComplete="one-time-code" value={verificationCode}
                onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-3 text-center font-mono text-xl tracking-[0.4em] text-white outline-none focus:border-indigo-400"
                placeholder="000000" />
            </div>
            <button type="submit" disabled={isSubmitting || verificationCode.length !== 6}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60">
              {isSubmitting ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <BadgeCheck className="h-4 w-4" />}
              {isSubmitting ? 'Verifying…' : 'Verify email and sign in'}
            </button>
          </form>
        )}

        {notice && <p role="status" className="mt-4 rounded-lg border border-emerald-800 bg-emerald-950/60 px-3 py-2 text-xs text-emerald-200">{notice}</p>}
        {error && <p role="alert" className="mt-4 rounded-lg border border-rose-800 bg-rose-950/70 px-3 py-2 text-xs text-rose-200">{error}</p>}

        <div className="mt-5 flex flex-col items-center gap-2 text-xs text-slate-400">
          {isLogin && (
            <>
              <button type="button" onClick={() => switchScreen('register')} className="font-semibold text-indigo-300 hover:text-indigo-200">
                New here? Create a student/staff account
              </button>
              <button type="button" onClick={() => switchScreen('resend')} className="text-slate-400 hover:text-slate-200">
                Need another verification code?
              </button>
            </>
          )}
          {isRegister && (
            <button type="button" onClick={() => switchScreen('login')} className="font-semibold text-indigo-300 hover:text-indigo-200">
              Already have an account? Sign in
            </button>
          )}
          {screen === 'verify' && (
            <>
              <button type="button" onClick={() => switchScreen('resend')} className="font-semibold text-indigo-300 hover:text-indigo-200">
                Resend verification code
              </button>
              <button type="button" onClick={() => switchScreen('login')} className="text-slate-400 hover:text-slate-200">
                Back to sign in
              </button>
            </>
          )}
          {screen === 'resend' && (
            <button type="button" onClick={() => switchScreen('login')} className="font-semibold text-indigo-300 hover:text-indigo-200">
              Back to sign in
            </button>
          )}
          <p className="flex items-center gap-1 text-center text-[11px] leading-5 text-slate-500">
            <MailCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
            Email verification is required. Passwords are securely hashed by the backend.
          </p>
        </div>
      </section>
    </main>
  );
}
