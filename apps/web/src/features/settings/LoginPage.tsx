import { useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { isApiError } from '../../api';
import { useAuth } from '../../app/auth/AuthContext';
import type { LoginLocationState } from '../../app/auth/RequireAuth';
import styles from './settings.module.css';

function loginErrorMessage(err: unknown): string {
  if (isApiError(err)) {
    if (err.status === 401) return 'Email hoặc mật khẩu không đúng.';
    if (err.status === 429) return 'Bạn đã thử quá nhiều lần. Hãy chờ một lúc rồi thử lại.';
  }
  return 'Không đăng nhập được. Hãy thử lại.';
}

function safeRedirect(from: string | undefined): string {
  // Only allow in-app paths (no protocol-relative or external URLs).
  if (from && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login')) {
    return from;
  }
  return '/videos';
}

export function LoginPage() {
  const { status, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = safeRedirect((location.state as LoginLocationState | null)?.from);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (status === 'loading') {
    return (
      <p role="status" className="page-status">
        Đang tải…
      </p>
    );
  }
  if (status === 'authenticated' && !submitting) {
    return <Navigate to={from} replace />;
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      void navigate(from, { replace: true });
    } catch (err) {
      setError(loginErrorMessage(err));
      setSubmitting(false);
    }
  }

  return (
    <main className={styles.loginPage}>
      <form className={styles.loginCard} onSubmit={(e) => void onSubmit(e)}>
        <h1>Đăng nhập</h1>
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        <div className="field">
          <label className="field-label" htmlFor="login-email">
            Email
          </label>
          <input
            id="login-email"
            className="input"
            type="email"
            autoComplete="username"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="login-password">
            Mật khẩu
          </label>
          <input
            id="login-password"
            className="input"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <button type="submit" className="btn" disabled={submitting}>
          {submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>
    </main>
  );
}
