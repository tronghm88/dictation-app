import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { problemCode } from '../api';
import { useAdminAuth } from './AdminAuthContext';
import type {
  AdminDailyQuota,
  AdminDailyQuotaRequest,
  AdminUser,
  AdminUserLessons,
  AdminUserPage,
  SetModeratorRequest,
  UserStatus,
} from './adminClient';
import { libraryQueryKey } from './LibraryPage';
import { SOURCE_LABEL, formatLength, libraryTitle } from './libraryFormat';
import { ActionMenu } from './ui/ActionMenu';
import { Icon } from './ui/Icon';
import type { IconName } from './ui/Icon';
import { PageHeader } from './ui/PageHeader';
import { Badge, StatusBadge } from './ui/StatusBadge';
import type { StatusTone } from './ui/StatusBadge';
import ui from './ui/ui.module.css';
import css from './UsersPage.module.css';

const STATUS_LABEL: Record<UserStatus, string> = {
  pending: 'Chờ duyệt',
  active: 'Đang hoạt động',
  disabled: 'Đã khóa',
};

/** Account status = semantic colour + icon + text (MASTER.md §2.3). */
const STATUS_TONE: Record<UserStatus, { tone: StatusTone; icon: IconName }> = {
  pending: { tone: 'warning', icon: 'clock' },
  active: { tone: 'success', icon: 'check' },
  disabled: { tone: 'error', icon: 'lock' },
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

/** Row button look: the main action is solid, destructive ones are outlined in red. */
const ACTION_STYLE: Record<Action, { className: string; icon: IconName }> = {
  approve: { className: 'btn', icon: 'check' },
  enable: { className: 'btn', icon: 'check' },
  reject: { className: 'btn btn-secondary', icon: 'x' },
  disable: { className: 'btn btn-secondary', icon: 'lock' },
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

/** Library access can be changed for active and pending learners only (admin-api-delta). */
const canChangeAccess = (u: AdminUser) => u.status === 'active' || u.status === 'pending';

/** Confirmation of the library access switch (spec 004 US3, FR-012). */
export const accessConfirmText = (u: AdminUser, enable: boolean) =>
  enable
    ? `Cho ${u.email} xem thư viện? Các bài thư viện sẽ hiện trong danh sách của người này.`
    : `Tắt quyền xem thư viện của ${u.email}? Các bài thư viện sẽ biến mất khỏi danh sách; tiến độ vẫn được giữ.`;

/** The moderator role can be given to active learners only; it can always be removed (spec 005 FR-001). */
const canGiveModerator = (u: AdminUser) => u.status === 'active' && !u.isModerator && !u.isAdmin;

/** Confirmation before giving the moderator role (spec 005 contracts/ui-text.md). */
export const moderatorConfirmText = (u: AdminUser) =>
  `Cho ${u.email} quyền sửa bài trong thư viện và xem báo cáo?`;

const MODERATOR_ON = 'Đặt làm moderator';
const MODERATOR_OFF = 'Bỏ quyền moderator';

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
  const [onlyModerators, setOnlyModerators] = useState(false);
  const q = useDebounced(search.trim(), 300);
  // The page goes back to 1 whenever the filter changes.
  const filterKey = `${q}|${status}|${onlyModerators}`;
  const [paging, setPaging] = useState({ key: filterKey, page: 1 });
  const page = paging.key === filterKey ? paging.page : 1;
  const setPage = (p: number) => setPaging({ key: filterKey, page: p });
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [confirm, setConfirm] = useState<{ user: AdminUser; action: Action } | null>(null);
  const [passwordFor, setPasswordFor] = useState<AdminUser | null>(null);
  const [quotaFor, setQuotaFor] = useState<AdminUser | null>(null);
  const [accessFor, setAccessFor] = useState<AdminUser | null>(null);
  const [moveFor, setMoveFor] = useState<AdminUser | null>(null);
  const [moderatorFor, setModeratorFor] = useState<AdminUser | null>(null);

  const users = useQuery({
    queryKey: ['admin', 'users', q, status, onlyModerators, page],
    queryFn: () =>
      client.get<AdminUserPage>('/users', {
        q: q || undefined,
        status: status || undefined,
        moderator: onlyModerators ? 'true' : undefined,
        page,
      }),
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

  const access = useMutation({
    mutationFn: ({ user, enabled }: { user: AdminUser; enabled: boolean }) =>
      client.put<AdminUser>(`/users/${encodeURIComponent(user.id)}/library-access`, { enabled }),
    onSuccess: (_res, { user, enabled }) =>
      setMessage({
        kind: 'success',
        text: enabled ? `Đã cho ${user.email} xem thư viện.` : `Đã tắt quyền xem thư viện của ${user.email}.`,
      }),
    onError: () => setMessage({ kind: 'error', text: 'Không đổi được quyền xem thư viện. Hãy thử lại.' }),
    onSettled: () => {
      setAccessFor(null);
      void reload();
    },
  });

  /** spec 013 FR-035: one click both ways; nothing is lost by turning AI off. */
  const aiAccess = useMutation({
    mutationFn: ({ user, enabled }: { user: AdminUser; enabled: boolean }) =>
      client.put<AdminUser>(`/users/${encodeURIComponent(user.id)}/ai-access`, { enabled }),
    onSuccess: (_res, { user, enabled }) =>
      setMessage({ kind: 'success', text: enabled ? `Đã bật AI cho ${user.email}.` : `Đã tắt AI của ${user.email}.` }),
    onError: () => setMessage({ kind: 'error', text: 'Không đổi được quyền dùng AI. Hãy thử lại.' }),
    onSettled: () => void reload(),
  });

  const moderator = useMutation({
    mutationFn: ({ user, enabled }: { user: AdminUser; enabled: boolean }) =>
      client.put<AdminUser>(`/users/${encodeURIComponent(user.id)}/moderator`, {
        enabled,
      } satisfies SetModeratorRequest),
    onSuccess: () => setMessage(null),
    onError: (err) =>
      setMessage({
        kind: 'error',
        text: problemCode(err) === 'not_active' ? CHANGED : 'Không thực hiện được. Hãy thử lại.',
      }),
    onSettled: () => {
      setModeratorFor(null);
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
      <PageHeader
        title="Quản lý người dùng"
        actions={
          data && (
            <StatusBadge tone="warning" icon="clock">
              Đang chờ duyệt: {data.pendingCount}
            </StatusBadge>
          )
        }
      />
      {message && (
        <p
          role={message.kind === 'error' ? 'alert' : 'status'}
          className={message.kind === 'error' ? 'alert-error' : 'alert-success'}
        >
          {message.text}
        </p>
      )}
      {users.isError && !data && (
        <p role="alert" className="alert-error">
          Không tải được danh sách. Hãy thử lại.
        </p>
      )}
      <section className={ui.card}>
        <div className={ui.toolbar}>
          <div className={`field ${ui.search}`}>
            <label className="field-label" htmlFor="users-search">
              Tìm email hoặc tên
            </label>
            <Icon name="search" size={16} />
            <input
              id="users-search"
              className="input"
              type="search"
              maxLength={320}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className={`field ${css.statusField}`}>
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
          <label className={css.toolbarCheck}>
            <input
              type="checkbox"
              checked={onlyModerators}
              onChange={(e) => setOnlyModerators(e.target.checked)}
            />{' '}
            Chỉ moderator
          </label>
        </div>

        {users.isPending && (
          <p role="status" aria-busy="true" className={`page-status ${ui.empty} ${css.state}`}>
            Đang tải…
          </p>
        )}
        {data && data.items.length === 0 && (
          <p className={`${ui.empty} ${css.state}`}>Không có người dùng nào.</p>
        )}
        {data && data.items.length > 0 && (
          <div className={ui.tableWrap}>
            <table className={`${ui.table} ${css.table}`}>
              <thead>
                <tr>
                  <th scope="col">Tên</th>
                  <th scope="col">Email</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Ngày đăng ký</th>
                  <th scope="col">Đăng nhập gần nhất</th>
                  <th scope="col">Thư viện</th>
                  <th scope="col">AI</th>
                  <th scope="col">Vai trò</th>
                  <th scope="col">Bài mới mỗi ngày</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((u) => (
                  <tr key={u.id}>
                    <td className={css.name}>{u.name ?? '—'}</td>
                    <td className={css.email}>{u.email}</td>
                    <td>
                      <StatusBadge tone={STATUS_TONE[u.status].tone} icon={STATUS_TONE[u.status].icon}>
                        {STATUS_LABEL[u.status]}
                      </StatusBadge>
                    </td>
                    <td className={`${ui.mono} ${css.date}`}>{formatDate(u.createdAt)}</td>
                    <td className={`${ui.mono} ${css.date}`}>{formatDate(u.lastSignInAt)}</td>
                    <td>
                      {u.libraryAccess ? <Badge tone="blue">Có</Badge> : <Badge tone="plain">Không</Badge>}
                    </td>
                    <td className={css.nowrap}>
                      {u.aiEnabled ? (
                        <StatusBadge tone="success" icon="check">
                          Được dùng
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone="warning" icon="lock">
                          Chưa bật
                        </StatusBadge>
                      )}
                    </td>
                    <td>
                      {u.isAdmin ? (
                        <Badge tone="blue">Quản trị viên</Badge>
                      ) : u.isModerator ? (
                        <Badge tone="pink">Moderator</Badge>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className={`${ui.mono} ${css.nowrap}`}>{quotaLabel(u.dailyLessonQuota)}</td>
                    <td>
                      <div className={css.rowActions}>
                        {/* Approving sign-ups is the page's main task: it stays one click away. */}
                        {u.status === 'pending' && (
                          <button
                            type="button"
                            className={ACTION_STYLE.approve.className}
                            aria-label={`${ACTION_LABEL.approve} ${u.email}`}
                            disabled={act.isPending}
                            onClick={() => run(u, 'approve')}
                          >
                            <Icon name={ACTION_STYLE.approve.icon} size={14} />
                            {ACTION_LABEL.approve}
                          </button>
                        )}
                        <ActionMenu label={`Thao tác cho ${u.email}`}>
                          {ACTIONS_FOR[u.status]
                            // an admin account cannot be locked here (the api answers 409 admin_account)
                            .filter((a) => a !== 'approve' && !(u.isAdmin && a === 'disable'))
                            .map((a) => (
                              <button
                                key={a}
                                type="button"
                                data-danger={a === 'reject' || a === 'disable' ? '' : undefined}
                                aria-label={`${ACTION_LABEL[a]} ${u.email}`}
                                disabled={act.isPending}
                                onClick={() => run(u, a)}
                              >
                                <Icon name={ACTION_STYLE[a].icon} size={16} />
                                {ACTION_LABEL[a]}
                              </button>
                            ))}
                          {!u.isAdmin && (
                            <button
                              type="button"
                              aria-label={`Đặt mật khẩu mới ${u.email}`}
                              onClick={() => setPasswordFor(u)}
                            >
                              <Icon name="key" size={16} />
                              Đặt mật khẩu mới
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Đặt số bài mỗi ngày ${u.email}`}
                            onClick={() => setQuotaFor(u)}
                          >
                            <Icon name="clock" size={16} />
                            Đặt số bài mỗi ngày
                          </button>
                          {canChangeAccess(u) && (
                            <button
                              type="button"
                              aria-label={`${u.libraryAccess ? 'Tắt thư viện' : 'Bật thư viện'} ${u.email}`}
                              disabled={access.isPending}
                              onClick={() => {
                                setMessage(null);
                                setAccessFor(u);
                              }}
                            >
                              <Icon name="book" size={16} />
                              {u.libraryAccess ? 'Tắt thư viện' : 'Bật thư viện'}
                            </button>
                          )}
                          {!u.isAdmin && (
                            <button
                              type="button"
                              aria-label={`${u.aiEnabled ? 'Tắt AI' : 'Bật AI'} ${u.email}`}
                              disabled={aiAccess.isPending}
                              onClick={() => {
                                setMessage(null);
                                aiAccess.mutate({ user: u, enabled: !u.aiEnabled });
                              }}
                            >
                              <Icon name="bulb" size={16} />
                              {u.aiEnabled ? 'Tắt AI' : 'Bật AI'}
                            </button>
                          )}
                          {canGiveModerator(u) && (
                            <button
                              type="button"
                              aria-label={`${MODERATOR_ON} ${u.email}`}
                              disabled={moderator.isPending}
                              onClick={() => {
                                setMessage(null);
                                setModeratorFor(u);
                              }}
                            >
                              <Icon name="users" size={16} />
                              {MODERATOR_ON}
                            </button>
                          )}
                          {u.isModerator && (
                            <button
                              type="button"
                              aria-label={`${MODERATOR_OFF} ${u.email}`}
                              disabled={moderator.isPending}
                              onClick={() => moderator.mutate({ user: u, enabled: false })}
                            >
                              <Icon name="users" size={16} />
                              {MODERATOR_OFF}
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Chuyển bài vào thư viện ${u.email}`}
                            onClick={() => {
                              setMessage(null);
                              setMoveFor(u);
                            }}
                          >
                            <Icon name="upload" size={16} />
                            Chuyển bài vào thư viện
                          </button>
                        </ActionMenu>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && pages > 1 && (
          <nav className={`${ui.pager} ${css.pager}`} aria-label="Phân trang">
            <span className={ui.num}>
              Trang {page} / {pages}
            </span>
            <div className={css.pagerButtons}>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                <Icon name="chevronLeft" size={16} />
                Trang trước
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={page >= pages}
                onClick={() => setPage(page + 1)}
              >
                Trang sau
                <Icon name="chevronRight" size={16} />
              </button>
            </div>
          </nav>
        )}
      </section>

      {confirm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-title"
          className={`${ui.dialog} ${css.modal}`}
        >
          <div className={ui.dialogBody}>
            <p className={css.question} id="confirm-title">
              {CONFIRM[confirm.action]!(confirm.user.email)}
            </p>
          </div>
          <div className={ui.dialogFooter}>
            <button type="button" className="btn btn-secondary" onClick={() => setConfirm(null)}>
              Hủy
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={act.isPending}
              onClick={() => act.mutate({ user: confirm.user, action: confirm.action })}
            >
              {ACTION_LABEL[confirm.action]}
            </button>
          </div>
        </div>
      )}

      {accessFor && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="access-title"
          className={`${ui.dialog} ${css.modal}`}
        >
          <div className={ui.dialogBody}>
            <p className={css.question} id="access-title">
              {accessConfirmText(accessFor, !accessFor.libraryAccess)}
            </p>
          </div>
          <div className={ui.dialogFooter}>
            <button type="button" className="btn btn-secondary" onClick={() => setAccessFor(null)}>
              Hủy
            </button>
            <button
              type="button"
              className="btn"
              disabled={access.isPending}
              onClick={() => access.mutate({ user: accessFor, enabled: !accessFor.libraryAccess })}
            >
              {accessFor.libraryAccess ? 'Tắt thư viện' : 'Bật thư viện'}
            </button>
          </div>
        </div>
      )}

      {moderatorFor && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="moderator-title"
          className={`${ui.dialog} ${css.modal}`}
        >
          <div className={ui.dialogBody}>
            <p className={css.question} id="moderator-title">
              {moderatorConfirmText(moderatorFor)}
            </p>
          </div>
          <div className={ui.dialogFooter}>
            <button type="button" className="btn btn-secondary" onClick={() => setModeratorFor(null)}>
              Hủy
            </button>
            <button
              type="button"
              className="btn"
              disabled={moderator.isPending}
              onClick={() => moderator.mutate({ user: moderatorFor, enabled: true })}
            >
              {MODERATOR_ON}
            </button>
          </div>
        </div>
      )}

      {moveFor && (
        <MoveLessonsDialog
          user={moveFor}
          onClose={(moved) => {
            setMoveFor(null);
            if (moved !== null) {
              setMessage({
                kind: 'success',
                text: `Đã chuyển ${moved} bài của ${moveFor.email} vào thư viện.`,
              });
            }
          }}
        />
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

/**
 * Move chosen ready lessons of a learner into the library (spec 004 US5, FR-009a). Only titles
 * and metadata are listed; the move is all-or-nothing.
 */
function MoveLessonsDialog({ user, onClose }: { user: AdminUser; onClose: (moved: number | null) => void }) {
  const { client } = useAdminAuth();
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const lessons = useQuery({
    queryKey: ['admin', 'users', user.id, 'lessons'],
    queryFn: () => client.get<AdminUserLessons>(`/users/${encodeURIComponent(user.id)}/lessons`),
  });

  const move = useMutation({
    mutationFn: (videoIds: string[]) =>
      client.post<{ moved: number }>('/library/move', { userId: user.id, videoIds }),
    onSuccess: (res, ids) => {
      void queryClient.invalidateQueries({ queryKey: libraryQueryKey });
      onClose(res?.moved ?? ids.length);
    },
    onError: (err) =>
      setError(
        problemCode(err) === 'already_in_library'
          ? 'Có bài đã có trong thư viện. Không bài nào được chuyển.'
          : 'Không chuyển được bài. Hãy thử lại.',
      ),
  });

  const ready = (lessons.data?.items ?? []).filter((l) => l.status === 'ready');
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="move-title"
      className={`${ui.dialog} ${css.modal} ${css.modalWide}`}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (chosen.length === 0) {
            setError('Hãy chọn ít nhất một bài.');
            return;
          }
          setError(null);
          move.mutate(chosen);
        }}
        noValidate
      >
        <div className={ui.dialogBody}>
          <h2 id="move-title" className={css.dialogTitle}>
            Chuyển bài của {user.email} vào thư viện
          </h2>
          {error && (
            <p role="alert" className="alert-error">
              {error}
            </p>
          )}
          {lessons.isPending && (
            <p role="status" className="page-status">
              Đang tải…
            </p>
          )}
          {lessons.isError && (
            <p role="alert" className="alert-error">
              Không tải được danh sách bài. Hãy thử lại.
            </p>
          )}
          {lessons.data && ready.length === 0 && <p>Người này chưa có bài nào sẵn sàng.</p>}
          {ready.length > 0 && (
            <fieldset className={css.choices}>
              <legend className="field-label">Bài sẵn sàng</legend>
              <div className={css.lessonList}>
                {ready.map((l) => (
                  <label key={l.id} className={css.choice}>
                    <input type="checkbox" checked={chosen.includes(l.id)} onChange={() => toggle(l.id)} />{' '}
                    {libraryTitle(l)} · {SOURCE_LABEL[l.source]} · {formatLength(l.durationS)}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        </div>
        <div className={ui.dialogFooter}>
          <button type="button" className="btn btn-secondary" onClick={() => onClose(null)}>
            Hủy
          </button>
          <button type="submit" className="btn" disabled={move.isPending || ready.length === 0}>
            Chuyển {chosen.length} bài
          </button>
        </div>
      </form>
    </div>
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
    <div role="dialog" aria-modal="true" aria-labelledby="pw-title" className={`${ui.dialog} ${css.modal}`}>
      <form onSubmit={onSubmit} noValidate>
        <div className={ui.dialogBody}>
          <h2 id="pw-title" className={css.dialogTitle}>
            Đặt mật khẩu mới cho {user.email}
          </h2>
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
        </div>
        <div className={ui.dialogFooter}>
          <button type="button" className="btn btn-secondary" onClick={() => onClose(false)}>
            Hủy
          </button>
          <button type="submit" className="btn" disabled={save.isPending}>
            Lưu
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
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="quota-title"
      className={`${ui.dialog} ${css.modal}`}
    >
      <form onSubmit={onSubmit} noValidate>
        <div className={ui.dialogBody}>
          <h2 id="quota-title" className={css.dialogTitle}>
            Số bài mới mỗi ngày của {user.email}
          </h2>
          {error && (
            <p role="alert" className="alert-error">
              {error}
            </p>
          )}
          <fieldset className={css.choices}>
            <legend className="field-label">Hạn mức</legend>
            <label className={css.choice}>
              <input
                type="radio"
                name="quota-mode"
                checked={mode === 'default'}
                onChange={() => setMode('default')}
              />{' '}
              Mặc định{current?.mode === 'default' && current.value !== null ? ` (${current.value})` : ''}
            </label>
            <label className={css.choice}>
              <input
                type="radio"
                name="quota-mode"
                checked={mode === 'custom'}
                onChange={() => setMode('custom')}
              />{' '}
              Số bài
            </label>
            {mode === 'custom' && (
              <div className={`field ${css.choiceField}`}>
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
            <label className={css.choice}>
              <input
                type="radio"
                name="quota-mode"
                checked={mode === 'unlimited'}
                onChange={() => setMode('unlimited')}
              />{' '}
              Không giới hạn
            </label>
          </fieldset>
        </div>
        <div className={ui.dialogFooter}>
          <button type="button" className="btn btn-secondary" onClick={() => onClose(false)}>
            Hủy
          </button>
          <button type="submit" className="btn" disabled={save.isPending}>
            Lưu
          </button>
        </div>
      </form>
    </div>
  );
}
