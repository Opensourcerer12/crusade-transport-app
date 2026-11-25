import { useState } from 'react';
import { useAuth } from '../lib/auth';
import { Icon } from './Icons';

export default function SignIn() {
  const { signIn, signUp, busy, error, clearError } = useAuth();
  const [mode, setMode] = useState<'in' | 'up'>('in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const submit = () => {
    if (busy) return;
    void (mode === 'in'
      ? signIn(email.trim(), password)
      : signUp(name.trim(), email.trim(), password));
  };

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
          <h1>{mode === 'in' ? 'Sign in' : 'Create your account'}</h1>
          <p className="hint">
            {mode === 'in'
              ? 'One account keeps the roster in step between your phone and your laptop.'
              : 'One account per coordinator or helper. Ask an admin for the event code afterwards.'}
          </p>
        </div>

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

          <div className="field">
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              className="input"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
              minLength={mode === 'up' ? 8 : undefined}
              required
            />
            {mode === 'up' ? <span className="hint">At least 8 characters.</span> : null}
          </div>

          {error ? <div className="banner warn">{error}</div> : null}

          <button className="btn primary" type="submit" disabled={busy}>
            {busy ? 'Working…' : mode === 'in' ? 'Sign in' : 'Create account'}
          </button>
        </form>

        <button
          type="button"
          className="btn ghost"
          onClick={() => {
            clearError();
            setMode(mode === 'in' ? 'up' : 'in');
          }}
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
