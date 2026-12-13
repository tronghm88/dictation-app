// Labels and formats shared by the admin library pages (spec 004 FR-008).
import type { AdminLibraryItem, VideoStatus } from './adminClient';

export const LIBRARY_STATUS_LABEL: Record<VideoStatus, string> = {
  queued: 'Đang chờ',
  processing: 'Đang xử lý',
  ready: 'Sẵn sàng',
  failed: 'Lỗi',
};

export const SOURCE_LABEL: Record<AdminLibraryItem['source'], string> = {
  youtube: 'YouTube',
  audio: 'Audio',
};

export const libraryTitle = (item: Pick<AdminLibraryItem, 'title'>) => item.title || 'Bài học';

/** 605 → "10:05", 3725 → "1:02:05"; null → "—". */
export function formatLength(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
