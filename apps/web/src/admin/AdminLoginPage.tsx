import { useState } from 'react';
import type { FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { isApiError } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import styles from './admin.module.css';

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
      <p role="status" className="page-status">
        Đang tải…
      </p>
    );
  }
  if (status === 'signedIn' && !submitting) return <Navigate to="/admin/users" replace />;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      void navigate('/admin/users', { replace: true });
    } catch (err) {
      setPassword('');
      setError(loginError(err));
      setSubmitting(false);
    }
  }

  return (
    <main className={styles.loginPage}>
      <form className={styles.loginCard} onSubmit={(e) => void onSubmit(e)}>
        <h1>Đăng nhập quản trị</h1>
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
        <button type="submit" className="btn" disabled={submitting}>
          {submitting ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>
    </main>
  );
}
