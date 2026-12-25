import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router';
import { isApiError, problemCode } from '../../api';
import { useAuth } from '../../app/auth/AuthContext';
import { useMeta } from '../../app/meta';
import type { LoginLocationState } from '../../app/auth/RequireAuth';
import { useRole } from '../../app/role';
import { DATA_NOTE } from '../signup/SignupPage';
import { GoogleSignInButton } from './GoogleSignInButton';
import styles from './settings.module.css';

const PENDING = 'Tài khoản của bạn đang chờ duyệt.';
const DISABLED = 'Tài khoản này đã bị khóa. Hãy liên hệ quản trị viên.';
const TOO_MANY = 'Bạn đã thử quá nhiều lần. Hãy chờ một lúc rồi thử lại.';

function loginErrorMessage(err: unknown): string {
  // spec 003: the account state is told only after the right password
  const code = problemCode(err);
  if (code === 'account_pending') return PENDING;
  if (code === 'account_disabled') return DISABLED;
  if (isApiError(err)) {
    if (err.status === 401) return 'Email hoặc mật khẩu không đúng.';
    if (err.status === 429) return TOO_MANY;
  }
  return 'Không đăng nhập được. Hãy thử lại.';
}

function googleErrorMessage(err: unknown): string {
  const code = problemCode(err);
  if (code === 'account_pending') return PENDING;
  if (code === 'account_disabled') return DISABLED;
  if (code === 'signup_closed') return 'Hiện chưa mở đăng ký.';
  if (code === 'google_link_not_allowed') {
    return 'Không mở được tài khoản này bằng Google. Hãy đăng nhập bằng email và mật khẩu.';
  }
  if (isApiError(err) && err.status === 429) return TOO_MANY;
  return 'Không đăng nhập được bằng Google. Hãy thử lại.';
}

function safeRedirect(from: string | undefined): string {
  // Only allow in-app paths (no protocol-relative or external URLs).
  if (from && from.startsWith('/') && !from.startsWith('//') && !from.startsWith('/login')) {
    return from;
  }
  return '/videos';
}

/**
 * The one sign-in page, for learners and admins (fast 20261225-074000). An admin page sends the
 * person here with `admin` set: a signed-in admin then signs in again to start an admin session.
 */
export function LoginPage() {
  const { status, login, loginWithGoogle } = useAuth();
  const role = useRole();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as LoginLocationState | null;
  const from = safeRedirect(state?.from);
  const forAdmin = state?.admin === true;
  const { signupEnabled, googleClientId } = useMeta();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** The Google token of a new user, waiting for their agreement to the data note. */
  const [newCredential, setNewCredential] = useState<string | null>(null);
  const [accept, setAccept] = useState(false);

  const loader = (
    <p role="status" className="page-status">
      Đang tải…
    </p>
  );
  if (status === 'loading') return loader;
  if (status === 'authenticated' && !submitting) {
    if (!forAdmin) return <Navigate to={from} replace />;
    if (!role.settled) return loader;
    if (!role.isAdmin) return <Navigate to="/videos" replace />;
  }

  async function signIn(attempt: () => Promise<void>, onError: (err: unknown) => void) {
    setError(null);
    setSubmitting(true);
    try {
      await attempt();
      void navigate(from, { replace: true });
    } catch (err) {
      onError(err);
      setSubmitting(false);
    }
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void signIn(
      () => login(email.trim(), password),
      (err) => setError(loginErrorMessage(err)),
    );
  }

  function onGoogle(credential: string, acceptDataNote?: boolean) {
    void signIn(
      () => loginWithGoogle(credential, acceptDataNote),
      (err) => {
        const needsNote = problemCode(err) === 'data_note_required';
        setNewCredential(needsNote ? credential : null);
        setAccept(false);
        if (!needsNote) setError(googleErrorMessage(err));
      },
    );
  }

  if (newCredential) {
    return (
      <main className={styles.loginPage}>
        <div className={styles.loginCard}>
          <h1>Tạo tài khoản</h1>
          <p className={styles.note}>{DATA_NOTE}</p>
          <label className={styles.consent}>
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            <span>Tôi đã hiểu và đồng ý.</span>
          </label>
          <button
            type="button"
            className={`btn ${styles.wide}`}
            disabled={!accept || submitting}
            onClick={() => onGoogle(newCredential, true)}
          >
            Tiếp tục
          </button>
          <button type="button" className={`btn btn-secondary ${styles.wide}`} onClick={() => setNewCredential(null)}>
            Hủy
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.loginPage}>
      <div className={styles.loginCard}>
        <form onSubmit={onSubmit}>
          <h1>Đăng nhập</h1>
          {forAdmin && !error && (state?.expired || status === 'authenticated') && (
            <p role="status" className="alert-error">
              {state?.expired
                ? 'Phiên quản trị đã hết hạn. Hãy đăng nhập lại.'
                : 'Đăng nhập lại để vào trang quản trị.'}
            </p>
          )}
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
        {googleClientId && (
          <>
            <p className={styles.or}>hoặc</p>
            <GoogleSignInButton clientId={googleClientId} onCredential={(c) => onGoogle(c)} />
          </>
        )}
        {signupEnabled && (
          <Link to="/signup" className={styles.switchLink}>
            Tạo tài khoản
          </Link>
        )}
      </div>
    </main>
  );
}
