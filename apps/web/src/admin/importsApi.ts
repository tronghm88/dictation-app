// Playlist / channel imports and the Dashboard warnings (spec 006 US3, contracts/admin-api.md).
import type { components } from '@dictation/contracts';
import type { AdminClient } from './adminClient';

export type PlaylistImport = components['schemas']['PlaylistImport'];
export type PlaylistImportState = components['schemas']['PlaylistImportState'];
export type PlaylistItem = components['schemas']['PlaylistItem'];
export type PlaylistItemState = components['schemas']['PlaylistItemState'];
export type DashboardWarning = components['schemas']['DashboardWarning'];

export interface PlaylistImportList {
  items: PlaylistImport[];
  playlistDailyBudget: number;
  playlistUsedToday: number;
}

export interface PlaylistImportPage {
  import: PlaylistImport;
  items: PlaylistItem[];
  total: number;
}

/** Body of `POST /admin/playlist-imports`: an existing category or the name of a new one. */
export type CreateImportRequest =
  { url: string; categoryId: string } | { url: string; newCategoryName: string };

export type ImportAction = 'confirm' | 'pause' | 'resume' | 'cancel';

/** Items per page of `GET /admin/playlist-imports/{id}`. */
export const IMPORT_ITEMS_PAGE_SIZE = 50;

export const importsQueryKey = ['admin', 'playlist-imports'] as const;
export const importQueryKey = (id: string) => [...importsQueryKey, id] as const;
export const warningsQueryKey = ['admin', 'dashboard', 'warnings'] as const;

const one = (id: string) => `/playlist-imports/${encodeURIComponent(id)}`;

export function importsApi(client: AdminClient) {
  return {
    list: () => client.get<PlaylistImportList>('/playlist-imports'),
    get: (id: string, query: { state?: PlaylistItemState; page?: number } = {}) =>
      client.get<PlaylistImportPage>(one(id), { state: query.state, page: query.page }),
    /** Errors: 422 `not_a_list`, 404 `category_not_found`, 409 `import_already_active` { importId }. */
    create: (body: CreateImportRequest) => client.post<PlaylistImport>('/playlist-imports', body),
    /** Errors: 409 `invalid_state`. */
    act: (id: string, action: ImportAction) => client.post<PlaylistImport>(`${one(id)}/${action}`),
    failuresSeen: (id: string) => client.post(`${one(id)}/failures-seen`),
    /** Only from `list_failed` / `awaiting_confirmation`; errors: 409 `invalid_state`. */
    remove: (id: string) => client.delete(one(id)),
    warnings: () => client.get<{ items: DashboardWarning[] }>('/dashboard/warnings'),
  };
}

/** "2026-12-28" (or an ISO date-time) → "28/12/2026"; null → "—". */
export function formatDay(value: string | null): string {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '—';
}

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO date-time → "dd/MM HH:mm" in the admin's local time (ui-text Dashboard). */
export function formatDayTime(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
