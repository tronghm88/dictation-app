import { useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { isApiError } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import styles from './AdminLoginPage.module.css';

function loginError(err: unknown): string {
  if (isApiError(err)) {
    if (err.status === 401) return 'Email hoặc mật khẩu không đúng.';
    if (err.status === 429) return 'Bạn đã thử quá nhiều lần. Hãy chờ một lúc rồi thử lại.';
  }
  return 'Không đăng nhập được. Hãy thử lại.';
}

/** Admin sign-in (spec 003 US3). Not linked from any learner page. */
export function AdminLoginPage() {
  const { status, expired, login } = useAdminAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (status === 'loading') {
    return (
      <main className={styles.page} aria-busy="true">
        <p role="status" className="page-status">
          Đang tải…
        </p>
      </main>
    );
  }
  if (status === 'signedIn' && !submitting) return <Navigate to="/admin/dashboard" replace />;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      void navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      setPassword('');
      setError(loginError(err));
      setSubmitting(false);
    }
  }

  return (
    <main className={styles.page}>
      <div className={styles.card}>
        <div className={styles.brand}>
          <span className={styles.logo} aria-hidden="true">
            D
          </span>
          <span className={styles.brandText}>
            <span>Dictation</span>
            <small>Quản trị</small>
          </span>
        </div>
        <form className={styles.form} onSubmit={(e) => void onSubmit(e)}>
          <h1 className={styles.title}>Đăng nhập quản trị</h1>
          <div className="field">
            <label className="field-label" htmlFor="admin-email">
              Email
            </label>
            <input
              id="admin-email"
              className="input"
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="admin-password">
              Mật khẩu
            </label>
            <input
              id="admin-password"
              className="input"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {expired && !error && (
            <p role="status" className="alert-error">
              Phiên quản trị đã hết hạn. Hãy đăng nhập lại.
            </p>
          )}
          {error && (
            <p role="alert" className="alert-error">
              {error}
            </p>
          )}
          <button type="submit" className={`btn ${styles.submit}`} disabled={submitting}>
            {submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
          </button>
        </form>
      </div>
    </main>
  );
}
