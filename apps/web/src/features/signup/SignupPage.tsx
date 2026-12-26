import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { problemCode, problemMember } from '../../api';
import { useApi, useAuth } from '../../app/auth/AuthContext';
import { useMeta } from '../../app/meta';
import { NAME_RULE, validName } from '../name';
import settingsStyles from '../settings/settings.module.css';
import styles from './signup.module.css';

/**
 * Data-handling note (spec 003 FR-013, contracts/ui-text.md). Version: SIGNUP_DATA_NOTE_VERSION
 * (`2026-12-3` with the AI use sentence of spec 013 FR-017; `2026-12-2` added the
 * uploaded-audio sentence of spec 002 FR-028, spec 004 ui-text.md).
 */
export const DATA_NOTE =
  'Video bạn thêm và bản ghi lời (transcript) tạo từ video đó được xử lý trên một máy do chủ ứng dụng vận hành. ' +
  'File audio bạn tải lên được lưu ở một nhà cung cấp lưu trữ bên thứ ba và được xử lý trên máy tính của chủ ứng dụng; ' +
  'chúng không được gửi tới dịch vụ AI nào. ' +
  'Dữ liệu học tập của bạn chỉ tài khoản của bạn xem được. ' +
  'Báo cáo AI dùng số liệu thống kê đã ẩn danh, được gửi tới một nhà cung cấp AI trên cloud. ' +
  'Ứng dụng đếm số lần mỗi người dùng AI; quản trị viên xem được các con số này, không xem được nội dung qua đó.';

const MIN_PASSWORD = 8;
const MAX_PASSWORD = 256;

type Field = 'name' | 'email' | 'password' | 'again' | 'accept';
type FieldErrors = Partial<Record<Field, string>>;

const MESSAGES = {
  name: NAME_RULE,
  email: 'Hãy nhập một địa chỉ email hợp lệ.',
  short: 'Mật khẩu cần ít nhất 8 ký tự.',
  long: 'Mật khẩu dài quá 256 ký tự.',
  mismatch: 'Hai mật khẩu không khớp.',
  accept: 'Hãy đọc và đồng ý với ghi chú để tiếp tục.',
} as const;

/** Maps the api's 422 `errors` (path + keyword, contracts/public-api-delta.md) to field messages. */
function serverFieldErrors(err: unknown): FieldErrors | null {
  if (problemCode(err) !== 'validation_error') return null;
  const list = problemMember(err, 'errors');
  if (!Array.isArray(list)) return null;
  const out: FieldErrors = {};
  for (const e of list as Array<{ path?: string; keyword?: string; message?: string }>) {
    if (e.path === '/name') out.name = MESSAGES.name;
    else if (e.path === '/email') out.email = MESSAGES.email;
    else if (e.path === '/password')
      out.password = e.keyword === 'maxLength' ? MESSAGES.long : MESSAGES.short;
    else if (e.path === '/acceptDataNote' || e.message?.includes('acceptDataNote'))
      out.accept = MESSAGES.accept;
  }
  return Object.keys(out).length ? out : null;
}

function generalError(err: unknown): string {
  const code = problemCode(err);
  if (code === 'too_many_signup_attempts') {
    const s = Number(problemMember(err, 'retryAfterS'));
    const minutes = Number.isFinite(s) && s > 0 ? Math.ceil(s / 60) : 15;
    return `Bạn đã thử quá nhiều lần. Hãy thử lại sau ${minutes} phút.`;
  }
  if (code === 'signup_closed') return 'Hiện chưa mở đăng ký.';
  return 'Không gửi được yêu cầu. Hãy thử lại.';
}

/** Learner sign-up (spec 003 US1, US2, US8). The account waits for admin approval. */
export function SignupPage() {
  const { status } = useAuth();
  const api = useApi();
  const meta = useMeta();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [accept, setAccept] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState<string | null>(null);

  const signup = useMutation({
    mutationFn: (body: { name: string; email: string; password: string; acceptDataNote: true }) =>
      api.post('/auth/signup', { body }),
    onError: (err) => {
      setPassword('');
      setAgain('');
      const fields = serverFieldErrors(err);
      if (fields) setFieldErrors(fields);
      else setError(generalError(err));
    },
  });

  if (status === 'loading' || !meta.loaded) {
    return (
      <p role="status" className="page-status">
        Đang tải…
      </p>
    );
  }
  if (status === 'authenticated') return <Navigate to="/" replace />;

  const backLink = (
    <Link to="/login" className={styles.switchLink}>
      Đã có tài khoản? Đăng nhập
    </Link>
  );

  if (!meta.signupEnabled) {
    return (
      <main className={settingsStyles.loginPage}>
        <div className={settingsStyles.loginCard}>
          <h1>Tạo tài khoản</h1>
          <p>Hiện chưa mở đăng ký.</p>
          {backLink}
        </div>
      </main>
    );
  }

  if (signup.isSuccess) {
    return (
      <main className={settingsStyles.loginPage}>
        <div className={settingsStyles.loginCard}>
          <h1>Tạo tài khoản</h1>
          <p role="status" className="alert-success">
            Cảm ơn bạn. Tài khoản đang chờ quản trị viên duyệt. Bạn có thể đăng nhập sau khi được duyệt.
          </p>
          {backLink}
        </div>
      </main>
    );
  }

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const errs: FieldErrors = {};
    const checkedName = validName(name);
    if (checkedName === null) errs.name = MESSAGES.name;
    if (password.length < MIN_PASSWORD) errs.password = MESSAGES.short;
    else if (password.length > MAX_PASSWORD) errs.password = MESSAGES.long;
    if (again !== password) errs.again = MESSAGES.mismatch;
    if (!accept) errs.accept = MESSAGES.accept;
    setFieldErrors(errs);
    if (Object.keys(errs).length) return;
    signup.mutate({ name: checkedName!, email: email.trim(), password, acceptDataNote: true });
  }

  const describedBy = (f: Field) => (fieldErrors[f] ? `signup-${f}-error` : undefined);
  const fieldError = (f: Field) =>
    fieldErrors[f] ? (
      <p id={`signup-${f}-error`} className={styles.fieldError}>
        {fieldErrors[f]}
      </p>
    ) : null;

  return (
    <main className={settingsStyles.loginPage}>
      <form className={settingsStyles.loginCard} onSubmit={onSubmit} noValidate>
        <h1>Tạo tài khoản</h1>
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        <div className="field">
          <label className="field-label" htmlFor="signup-name">
            Tên
          </label>
          <input
            id="signup-name"
            className="input"
            type="text"
            autoComplete="nickname"
            required
            maxLength={40}
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={describedBy('name')}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {fieldError('name')}
        </div>
        <div className="field">
          <label className="field-label" htmlFor="signup-email">
            Email
          </label>
          <input
            id="signup-email"
            className="input"
            type="email"
            autoComplete="username"
            required
            maxLength={320}
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={describedBy('email')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          {fieldError('email')}
        </div>
        <div className="field">
          <label className="field-label" htmlFor="signup-password">
            Mật khẩu
          </label>
          <input
            id="signup-password"
            className="input"
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={describedBy('password')}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          {fieldError('password')}
        </div>
        <div className="field">
          <label className="field-label" htmlFor="signup-again">
            Nhập lại mật khẩu
          </label>
          <input
            id="signup-again"
            className="input"
            type="password"
            autoComplete="new-password"
            required
            aria-invalid={Boolean(fieldErrors.again)}
            aria-describedby={describedBy('again')}
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
          {fieldError('again')}
        </div>
        <p className={styles.note}>{DATA_NOTE}</p>
        <label className={styles.consent}>
          <input
            type="checkbox"
            checked={accept}
            aria-invalid={Boolean(fieldErrors.accept)}
            aria-describedby={describedBy('accept')}
            onChange={(e) => setAccept(e.target.checked)}
          />
          <span>Tôi đã hiểu và đồng ý.</span>
        </label>
        {fieldError('accept')}
        <button type="submit" className="btn" disabled={signup.isPending}>
          {signup.isPending ? 'Đang gửi…' : 'Tạo tài khoản'}
        </button>
        {backLink}
      </form>
    </main>
  );
}
