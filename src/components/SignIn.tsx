import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { loadInvite } from '../lib/invite';
import { Icon } from './Icons';

type Mode = 'in' | 'up' | 'reset';

export default function SignIn() {
  const { signIn, signUp, resetPassword, busy, error, clearError } = useAuth();
  const [mode, setMode] = useState<Mode>('in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  // A shared invite link opens this screen; say what it is for, because the
  // roster only appears after signing in.
  const [invite] = useState(() => loadInvite());

  const submit = () => {
    if (busy) return;
    if (mode === 'in') void signIn(email.trim(), password);
    else if (mode === 'up') void signUp(name.trim(), email.trim(), password);
    else void resetPassword(email.trim(), resetCode.trim(), password);
  };

  const go = (next: Mode) => {
    clearError();
    setMode(next);
    setPassword('');
  };

  const heading = mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create your account' : 'New password';
  const intro =
    mode === 'in'
      ? 'One account keeps the roster in step between your phone and your laptop.'
      : mode === 'up'
        ? 'One account per coordinator or helper. Ask an admin for the event code afterwards.'
        : 'Ask an admin of your event for a reset code: Settings → Who has access → Reset password. It works once, for one hour.';

  return (
    <div className="auth">
      <div className="auth-card">
        <div className="brand">
          <span className="brand-mark">
            <Icon name="route" style={{ color: '#eafff6' }} />
          </span>
          <span className="brand-text">
            <strong>Crusade Transport</strong>
            <span>Coordinator</span>
          </span>
        </div>

        <div>
          <h1>{heading}</h1>
          <p className="hint">{intro}</p>
        </div>

        {invite ? (
          <div className="banner ok">
            <div>
              <strong>You were invited to {invite}.</strong>
              <p className="hint" style={{ marginTop: 4 }}>
                Sign in, or create an account here, and the app asks to join it. An admin on{' '}
                {invite} approves you before its roster opens.
              </p>
            </div>
          </div>
        ) : null}

        <form
          className="auth-form"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          {mode === 'up' ? (
            <div className="field">
              <label htmlFor="auth-name">Your name</label>
              <input
                id="auth-name"
                className="input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                autoComplete="name"
                required
              />
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              className="input"
              type="email"
              inputMode="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
            />
          </div>

          {mode === 'reset' ? (
            <div className="field">
              <label htmlFor="auth-code">Reset code</label>
              <input
                id="auth-code"
                className="input"
                value={resetCode}
                onChange={(event) => setResetCode(event.target.value.toUpperCase())}
                autoComplete="one-time-code"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={6}
                required
              />
            </div>
          ) : null}

          <div className="field">
            <label htmlFor="auth-password">{mode === 'reset' ? 'New password' : 'Password'}</label>
            <input
              id="auth-password"
              className="input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
              minLength={mode === 'in' ? undefined : 8}
              required
            />
            {mode !== 'in' ? <span className="hint">At least 8 characters.</span> : null}
          </div>

          {error ? <div className="banner warn">{error}</div> : null}

          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? 'Working…' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Set new password'}
          </button>
        </form>

        {mode === 'in' ? (
          <button type="button" className="btn ghost" onClick={() => go('reset')}>
            Forgot your password?
          </button>
        ) : null}

        <button
          type="button"
          className="btn ghost"
          onClick={() => go(mode === 'in' ? 'up' : 'in')}
        >
          {mode === 'in' ? 'New here? Create an account' : 'Already have an account? Sign in'}
        </button>

        <p className="hint">
          After signing in the app works offline: it keeps the roster on this device and syncs when
          it has signal.
        </p>
      </div>
    </div>
  );
}
