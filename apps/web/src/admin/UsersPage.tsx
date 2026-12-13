import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { problemCode } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import type {
  AdminDailyQuota,
  AdminDailyQuotaRequest,
  AdminUser,
  AdminUserPage,
  UserStatus,
} from './adminClient';
import styles from './admin.module.css';

const STATUS_LABEL: Record<UserStatus, string> = {
  pending: 'Chờ duyệt',
  active: 'Đang hoạt động',
  disabled: 'Đã khóa',
};

const CHANGED = 'Tài khoản vừa được thay đổi. Danh sách đã được tải lại.';

type Action = 'approve' | 'reject' | 'disable' | 'enable';

/** Actions that need a confirmation step (FR-033a, FR-034) and their question. */
const CONFIRM: Partial<Record<Action, (email: string) => string>> = {
  reject: (email) => `Từ chối và xóa yêu cầu của ${email}?`,
  disable: (email) => `Khóa tài khoản ${email}? Người dùng sẽ bị đăng xuất trong tối đa 15 phút.`,
};

const ACTION_LABEL: Record<Action, string> = {
  approve: 'Duyệt',
  reject: 'Từ chối',
  disable: 'Khóa',
  enable: 'Mở khóa',
};

const ACTIONS_FOR: Record<UserStatus, Action[]> = {
  pending: ['approve', 'reject'],
  active: ['disable'],
  disabled: ['enable'],
};

/** Quota column (spec 004 FR-021): "Mặc định (1)", a number, or "Không giới hạn". */
export function quotaLabel(quota: AdminDailyQuota | undefined): string {
  if (!quota) return '—';
  if (quota.mode === 'unlimited') return 'Không giới hạn';
  if (quota.mode === 'default') return `Mặc định (${quota.value ?? '—'})`;
  return String(quota.value ?? '—');
}

const QUOTA_MAX = 1000;

const dateFmt = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
const formatDate = (iso: string | null) => (iso ? dateFmt.format(new Date(iso)) : 'Chưa từng');

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/**
 * User management (spec 003 US4, US6, US7). Shows only the allowed account fields (spec 003
 * FR-032) plus the daily lesson quota of spec 004 (FR-021).
 */
export function UsersPage() {
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<UserStatus | ''>('');
  const q = useDebounced(search.trim(), 300);
  // The page goes back to 1 whenever the filter changes.
  const filterKey = `${q}|${status}`;
  const [paging, setPaging] = useState({ key: filterKey, page: 1 });
  const page = paging.key === filterKey ? paging.page : 1;
  const setPage = (p: number) => setPaging({ key: filterKey, page: p });
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ user: AdminUser; action: Action } | null>(null);
  const [passwordFor, setPasswordFor] = useState<AdminUser | null>(null);
  const [quotaFor, setQuotaFor] = useState<AdminUser | null>(null);

  const users = useQuery({
    queryKey: ['admin', 'users', q, status, page],
    queryFn: () =>
      client.get<AdminUserPage>('/users', { q: q || undefined, status: status || undefined, page }),
    placeholderData: keepPreviousData,
  });

  const reload = () => queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });

  const act = useMutation({
    mutationFn: ({ user, action }: { user: AdminUser; action: Action }) =>
      client.post(`/users/${encodeURIComponent(user.id)}/${action}`),
    onSuccess: () => setMessage(null),
    onError: (err) => {
      setMessage({
        kind: 'error',
        text: problemCode(err) === 'status_changed' ? CHANGED : 'Không thực hiện được. Hãy thử lại.',
      });
    },
    onSettled: () => {
      setConfirm(null);
      void reload();
    },
  });

  function run(user: AdminUser, action: Action) {
    if (CONFIRM[action]) setConfirm({ user, action });
    else act.mutate({ user, action });
  }

  const data = users.data;
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  return (
    <>
      <h1>Quản lý người dùng</h1>
      {data && <p className="hint">Đang chờ duyệt: {data.pendingCount}</p>}
      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
        >
          {message.text}
        </p>
      )}
      <div className={styles.toolbar}>
        <div className="field">
          <label className="field-label" htmlFor="users-search">
            Tìm email
          </label>
          <input
            id="users-search"
            className="input"
            type="search"
            maxLength={320}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="users-status">
            Trạng thái
          </label>
          <select
            id="users-status"
            className="input"
            value={status}
            onChange={(e) => setStatus(e.target.value as UserStatus | '')}
          >
            <option value="">Tất cả</option>
            <option value="pending">{STATUS_LABEL.pending}</option>
            <option value="active">{STATUS_LABEL.active}</option>
            <option value="disabled">{STATUS_LABEL.disabled}</option>
          </select>
        </div>
      </div>

      {users.isError && !data && (
        <p role="alert" className="alert-error">
          Không tải được danh sách. Hãy thử lại.
        </p>
      )}
      {users.isPending && (
        <p role="status" className="page-status">
          Đang tải…
        </p>
      )}
      {data && data.items.length === 0 && <p>Không có người dùng nào.</p>}
      {data && data.items.length > 0 && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th scope="col">Email</th>
              <th scope="col">Trạng thái</th>
              <th scope="col">Ngày đăng ký</th>
              <th scope="col">Đăng nhập gần nhất</th>
              <th scope="col">Bài mới mỗi ngày</th>
              <th scope="col">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((u) => (
              <tr key={u.id}>
                <td>{u.email}</td>
                <td>
                  <span className={styles.badge}>{STATUS_LABEL[u.status]}</span>
                </td>
                <td>{formatDate(u.createdAt)}</td>
                <td>{formatDate(u.lastSignInAt)}</td>
                <td>{quotaLabel(u.dailyLessonQuota)}</td>
                <td>
                  <div className={styles.actions}>
                    {ACTIONS_FOR[u.status].map((a) => (
                      <button
                        key={a}
                        type="button"
                        className={a === 'approve' || a === 'enable' ? 'btn' : 'btn btn-secondary'}
                        aria-label={`${ACTION_LABEL[a]} ${u.email}`}
                        disabled={act.isPending}
                        onClick={() => run(u, a)}
                      >
                        {ACTION_LABEL[a]}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={`Đặt mật khẩu mới ${u.email}`}
                      onClick={() => setPasswordFor(u)}
                    >
                      Đặt mật khẩu mới
                    </button>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={`Đặt số bài mỗi ngày ${u.email}`}
                      onClick={() => setQuotaFor(u)}
                    >
                      Đặt số bài mỗi ngày
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data && pages > 1 && (
        <nav className={styles.pager} aria-label="Phân trang">
          <button
            type="button"
            className="btn btn-secondary"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            Trang trước
          </button>
          <span>
            Trang {page} / {pages}
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={page >= pages}
            onClick={() => setPage(page + 1)}
          >
            Trang sau
          </button>
        </nav>
      )}

      {confirm && (
        <div role="dialog" aria-modal="true" aria-labelledby="confirm-title" className={styles.dialog}>
          <p id="confirm-title">{CONFIRM[confirm.action]!(confirm.user.email)}</p>
          <div className={styles.actions}>
            <button
              type="button"
              className="btn"
              disabled={act.isPending}
              onClick={() => act.mutate({ user: confirm.user, action: confirm.action })}
            >
              {ACTION_LABEL[confirm.action]}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
              Hủy
            </button>
          </div>
        </div>
      )}

      {quotaFor && (
        <SetQuotaDialog
          user={quotaFor}
          onClose={(done) => {
            setQuotaFor(null);
            if (done) {
              setMessage({ kind: 'success', text: `Đã đặt số bài mới mỗi ngày cho ${quotaFor.email}.` });
              void reload();
            }
          }}
        />
      )}

      {passwordFor && (
        <SetPasswordDialog
          user={passwordFor}
          onClose={(done) => {
            setPasswordFor(null);
            if (done) setMessage({ kind: 'success', text: `Đã đặt mật khẩu mới cho ${passwordFor.email}.` });
          }}
        />
      )}
    </>
  );
}

/** Set a new password for a learner (spec 003 US7). The password is never shown again. */
function SetPasswordDialog({ user, onClose }: { user: AdminUser; onClose: (done: boolean) => void }) {
  const { client } = useAdminAuth();
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (pw: string) =>
      client.post(`/users/${encodeURIComponent(user.id)}/password`, { password: pw }),
    onSuccess: () => onClose(true),
    onError: () => setError('Không đặt được mật khẩu. Hãy thử lại.'),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (password.length < 8) return setError('Mật khẩu cần ít nhất 8 ký tự.');
    if (password.length > 256) return setError('Mật khẩu dài quá 256 ký tự.');
    if (password !== again) return setError('Hai mật khẩu không khớp.');
    setError(null);
    save.mutate(password);
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="pw-title" className={styles.dialog}>
      <form onSubmit={onSubmit} noValidate>
        <h2 id="pw-title">Đặt mật khẩu mới cho {user.email}</h2>
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        <div className="field">
          <label className="field-label" htmlFor="pw-new">
            Mật khẩu mới
          </label>
          <input
            id="pw-new"
            className="input"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="pw-again">
            Nhập lại mật khẩu mới
          </label>
          <input
            id="pw-again"
            className="input"
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
          />
        </div>
        <div className={styles.actions}>
          <button type="submit" className="btn" disabled={save.isPending}>
            Lưu
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => onClose(false)}>
            Hủy
          </button>
        </div>
      </form>
    </div>
  );
}

type QuotaMode = AdminDailyQuota['mode'];

/** Set a learner's daily lesson quota: default, a number 0–1000, or no limit (spec 004 FR-021). */
function SetQuotaDialog({ user, onClose }: { user: AdminUser; onClose: (done: boolean) => void }) {
  const { client } = useAdminAuth();
  const current = user.dailyLessonQuota;
  const [mode, setMode] = useState<QuotaMode>(current?.mode ?? 'default');
  const [value, setValue] = useState(
    current?.mode === 'custom' && current.value !== null ? String(current.value) : '',
  );
  const [error, setError] = useState<string | null>(null);
  const invalid = `Số bài phải là số nguyên từ 0 đến ${QUOTA_MAX}.`;

  const save = useMutation({
    mutationFn: (body: AdminDailyQuotaRequest) =>
      client.put(`/users/${encodeURIComponent(user.id)}/daily-quota`, body),
    onSuccess: () => onClose(true),
    onError: (err) =>
      setError(problemCode(err) === 'invalid_quota' ? invalid : 'Không lưu được. Hãy thử lại.'),
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (mode !== 'custom') {
      setError(null);
      save.mutate({ mode });
      return;
    }
    const n = Number(value.trim());
    if (value.trim() === '' || !Number.isInteger(n) || n < 0 || n > QUOTA_MAX) return setError(invalid);
    setError(null);
    save.mutate({ mode: 'custom', value: n });
  }

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="quota-title" className={styles.dialog}>
      <form onSubmit={onSubmit} noValidate className={styles.quotaForm}>
        <h2 id="quota-title">Số bài mới mỗi ngày của {user.email}</h2>
        {error && (
          <p role="alert" className="alert-error">
            {error}
          </p>
        )}
        <fieldset>
          <legend className="field-label">Hạn mức</legend>
          <label>
            <input
              type="radio"
              name="quota-mode"
              checked={mode === 'default'}
              onChange={() => setMode('default')}
            />{' '}
            Mặc định{current?.mode === 'default' && current.value !== null ? ` (${current.value})` : ''}
          </label>
          <label>
            <input
              type="radio"
              name="quota-mode"
              checked={mode === 'custom'}
              onChange={() => setMode('custom')}
            />{' '}
            Số bài
          </label>
          {mode === 'custom' && (
            <div className="field">
              <label className="field-label" htmlFor="quota-value">
                Số bài mỗi ngày (0–{QUOTA_MAX})
              </label>
              <input
                id="quota-value"
                className="input"
                type="number"
                inputMode="numeric"
                min={0}
                max={QUOTA_MAX}
                step={1}
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </div>
          )}
          <label>
            <input
              type="radio"
              name="quota-mode"
              checked={mode === 'unlimited'}
              onChange={() => setMode('unlimited')}
            />{' '}
            Không giới hạn
          </label>
        </fieldset>
        <div className={styles.actions}>
          <button type="submit" className="btn" disabled={save.isPending}>
            Lưu
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => onClose(false)}>
            Hủy
          </button>
        </div>
      </form>
    </div>
  );
}
