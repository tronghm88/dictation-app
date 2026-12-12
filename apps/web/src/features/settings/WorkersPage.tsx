import { useState } from 'react';
import type { FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '../../api';
import { useMeta } from '../../app/meta';
import type { Device } from '../../api';
import { useApi } from '../../app/auth/AuthContext';
import styles from './settings.module.css';

export const devicesQueryKey = ['devices'] as const;

const USER_CODE_PATTERN = /^[A-Z0-9]{8}$/;

/** Upper-case and drop spaces/dashes, so "abcd-1234" becomes "ABCD1234". */
export function normalizeUserCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8);
}

function confirmErrorMessage(err: unknown): string {
  if (isApiError(err)) {
    if (err.status === 404) return 'Không tìm thấy mã này. Hãy kiểm tra lại mã trên worker.';
    if (err.status === 410) return 'Mã đã hết hạn. Hãy chạy lại lệnh đăng ký trên worker để lấy mã mới.';
  }
  return 'Không xác nhận được mã. Hãy thử lại.';
}

const dateFormat = new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

function formatDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : dateFormat.format(d);
}

function ConfirmCodeForm() {
  const api = useApi();
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);

  const confirm = useMutation({
    mutationFn: (userCode: string) => api.post('/auth/device/confirm', { body: { userCode } }),
    onSuccess: () => {
      setCode('');
      void queryClient.invalidateQueries({ queryKey: devicesQueryKey });
    },
  });

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!USER_CODE_PATTERN.test(code)) {
      setInputError('Mã gồm đúng 8 ký tự (chữ hoặc số).');
      return;
    }
    setInputError(null);
    confirm.mutate(code);
  }

  const errorText = inputError ?? (confirm.isError ? confirmErrorMessage(confirm.error) : null);

  return (
    <form className={styles.codeForm} onSubmit={onSubmit} aria-labelledby="add-worker-title">
      <h2 id="add-worker-title">Thêm worker</h2>
      <p className="hint">
        Chạy lệnh đăng ký trên máy worker, rồi nhập mã 8 ký tự hiện trên màn hình worker.
      </p>
      {errorText && (
        <p role="alert" className="alert-error">
          {errorText}
        </p>
      )}
      {confirm.isSuccess && !inputError && (
        <p role="status" className="alert-success">
          Đã xác nhận worker.
        </p>
      )}
      <div className={styles.codeRow}>
        <div className="field">
          <label className="field-label" htmlFor="worker-user-code">
            Mã người dùng
          </label>
          <input
            id="worker-user-code"
            className={`input ${styles.codeInput}`}
            value={code}
            onChange={(e) => {
              setCode(normalizeUserCode(e.target.value));
              if (confirm.isSuccess || confirm.isError) confirm.reset();
            }}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            placeholder="ABCD1234"
            aria-invalid={inputError ? true : undefined}
          />
        </div>
        <button type="submit" className="btn" disabled={confirm.isPending}>
          {confirm.isPending ? 'Đang xác nhận…' : 'Xác nhận'}
        </button>
      </div>
    </form>
  );
}

function DeviceRow({ device }: { device: Device }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const name = device.name ?? 'Worker';
  const lastSeen = formatDate(device.lastSeenAt);
  const revokedAt = formatDate(device.revokedAt);
  const revoked = Boolean(device.revokedAt);

  const revoke = useMutation({
    mutationFn: () => api.post('/devices/{id}/revoke', { params: { id: device.id ?? '' } }),
    onSuccess: () => {
      setAsking(false);
      void queryClient.invalidateQueries({ queryKey: devicesQueryKey });
    },
  });

  return (
    <li className={styles.deviceRow}>
      <div className={styles.deviceInfo}>
        <span className={styles.deviceName}>{name}</span>
        <span className="hint">Lần cuối hoạt động: {lastSeen ?? 'chưa kết nối'}</span>
        <span className={revoked ? styles.badgeRevoked : styles.badgeActive}>
          {revoked ? `Đã thu hồi${revokedAt ? ` (${revokedAt})` : ''}` : 'Đang hoạt động'}
        </span>
      </div>
      {!revoked && (
        <div className={styles.deviceActions}>
          {revoke.isError && (
            <p role="alert" className="alert-error">
              Không thu hồi được. Hãy thử lại.
            </p>
          )}
          {asking ? (
            <div role="group" aria-label={`Xác nhận thu hồi ${name}`} className={styles.confirmBox}>
              <span>Thu hồi worker này? Worker sẽ không nhận việc được nữa.</span>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => revoke.mutate()}
                disabled={revoke.isPending}
              >
                {revoke.isPending ? 'Đang thu hồi…' : 'Thu hồi'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setAsking(false)}
                disabled={revoke.isPending}
              >
                Huỷ
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setAsking(true)}
              aria-label={`Thu hồi ${name}`}
            >
              Thu hồi
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function DeviceList() {
  const api = useApi();
  const devices = useQuery({ queryKey: devicesQueryKey, queryFn: () => api.get('/devices') });
  const { sharedWorkerEnabled } = useMeta();
  // spec 003 FR-044: a learner without their own worker gets lessons from the shared worker
  const hasActive = devices.isSuccess && devices.data.some((d) => !d.revokedAt);

  return (
    <section aria-labelledby="worker-list-title">
      <h2 id="worker-list-title">Danh sách worker</h2>
      {devices.isPending && <p role="status">Đang tải…</p>}
      {devices.isError && (
        <p role="alert" className="alert-error">
          Không tải được danh sách worker.
        </p>
      )}
      {devices.isSuccess && sharedWorkerEnabled && !hasActive && (
        <p className="hint">
          Bài học của bạn được chuẩn bị bởi máy xử lý chung. Bạn không cần đăng ký máy riêng.
        </p>
      )}
      {devices.isSuccess && devices.data.length === 0 && <p className="hint">Chưa có worker nào.</p>}
      {devices.isSuccess && devices.data.length > 0 && (
        <ul className={styles.deviceList}>
          {devices.data.map((device, i) => (
            <DeviceRow key={device.id ?? i} device={device} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Settings → Workers: confirm a worker's user code, list workers and revoke them (FR-002). */
export function WorkersPage() {
  return (
    <div className={styles.workers}>
      <ConfirmCodeForm />
      <DeviceList />
    </div>
  );
}
