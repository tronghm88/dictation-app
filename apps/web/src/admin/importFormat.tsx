// Labels and badges shared by the import pages (spec 006 US3, contracts/ui-text.md).
import type { PlaylistImport, PlaylistImportState, PlaylistItem, PlaylistItemState } from './importsApi';
import type { IconName } from './ui/Icon';
import { Badge, StatusBadge } from './ui/StatusBadge';
import type { StatusTone } from './ui/StatusBadge';

const IMPORT_LOOK: Record<PlaylistImportState, { tone: StatusTone; icon: IconName; label: string }> = {
  listing: { tone: 'info', icon: 'refresh', label: 'Đang đọc danh sách' },
  list_failed: { tone: 'error', icon: 'alert', label: 'Không đọc được' },
  awaiting_confirmation: { tone: 'warning', icon: 'clock', label: 'Chờ xác nhận' },
  queued: { tone: 'warning', icon: 'clock', label: 'Đang chờ' },
  running: { tone: 'info', icon: 'refresh', label: 'Đang nhập' },
  paused: { tone: 'neutral', icon: 'clock', label: 'Tạm dừng' },
  done: { tone: 'success', icon: 'check', label: 'Xong' },
  cancelled: { tone: 'neutral', icon: 'ban', label: 'Đã huỷ' },
};

/** Import state with a semantic colour, an icon and its text (MASTER.md §2.3). */
export function ImportStateBadge({ imp }: { imp: Pick<PlaylistImport, 'state' | 'queuePosition'> }) {
  const look = IMPORT_LOOK[imp.state];
  const label =
    imp.state === 'queued' && imp.queuePosition !== null
      ? `${look.label} (vị trí ${imp.queuePosition})`
      : look.label;
  return (
    <StatusBadge tone={look.tone} icon={look.icon}>
      {label}
    </StatusBadge>
  );
}

export const ITEM_STATES: readonly PlaylistItemState[] = [
  'waiting',
  'processing',
  'ready',
  'failed',
  'left_out',
  'dropped',
];

export const ITEM_STATE_LABEL: Record<PlaylistItemState, string> = {
  waiting: 'Đang chờ',
  processing: 'Đang xử lý',
  ready: 'Xong',
  failed: 'Lỗi',
  left_out: 'Bỏ qua',
  dropped: 'Đã bỏ',
};

const ITEM_LOOK: Record<PlaylistItemState, { tone: StatusTone; icon: IconName }> = {
  waiting: { tone: 'warning', icon: 'clock' },
  processing: { tone: 'info', icon: 'refresh' },
  ready: { tone: 'success', icon: 'check' },
  failed: { tone: 'error', icon: 'alert' },
  left_out: { tone: 'neutral', icon: 'ban' },
  dropped: { tone: 'neutral', icon: 'x' },
};

export function ItemStateBadge({ state }: { state: PlaylistItemState }) {
  const look = ITEM_LOOK[state];
  return (
    <StatusBadge tone={look.tone} icon={look.icon}>
      {ITEM_STATE_LABEL[state]}
    </StatusBadge>
  );
}

const REASON_TEXT: Record<string, string> = {
  duplicate: 'Trùng trong danh sách',
  already_in_library: 'Đã có trong thư viện',
  live: 'Video trực tiếp',
  unavailable: 'Không xem được',
  video_unavailable: 'Không xem được',
  members_only: 'Chỉ cho hội viên',
  age_restricted: 'Giới hạn độ tuổi',
  not_embeddable: 'Không cho nhúng',
  geo_blocked: 'Bị chặn theo quốc gia',
};

/**
 * Text of a left-out reason code (ui-text "Left-out reasons"). `too_long` shows the limit only
 * when the api's `reason` carries the number of minutes (the DTO has no separate field for it).
 */
export function reasonText(code: string, reason: string | null = null): string {
  if (code === 'too_long') {
    const minutes = reason ? /\d+/.exec(reason)?.[0] : undefined;
    return minutes ? `Quá dài (tối đa ${minutes} phút)` : 'Quá dài';
  }
  return REASON_TEXT[code] ?? 'Lý do khác';
}

/** The reason column of an item: the left-out text, or the job's message for a failed one. */
export function itemReason(item: PlaylistItem): string {
  if (item.state === 'left_out' && item.reasonCode) return reasonText(item.reasonCode, item.reason);
  if (item.state === 'failed') return item.reason ?? item.reasonCode ?? '';
  return '';
}

/** Name of an import: its title, or the link when the title is not known yet. */
export const importName = (imp: Pick<PlaylistImport, 'title' | 'sourceUrl'>) => imp.title || imp.sourceUrl;

/** Category of an import; a finished import may have lost it when its category was removed. */
export function ImportCategoryBadge({ imp }: { imp: Pick<PlaylistImport, 'category'> }) {
  return imp.category ? <Badge tone="meadow">{imp.category.name}</Badge> : <Badge>Chủ đề đã xoá</Badge>;
}
