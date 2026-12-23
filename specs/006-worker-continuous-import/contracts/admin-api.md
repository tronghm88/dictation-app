# Admin API: playlist imports and Dashboard warnings

Admin session cookie + CSRF as every `/admin/*` route (spec 003). Problem JSON errors. Not
behind `LIBRARY_ENABLED` (the admin builds the library while it is off, like
`POST /admin/library/youtube`). Added to `packages/contracts/openapi.yaml`.

## Types

```ts
type ImportState = 'listing' | 'list_failed' | 'awaiting_confirmation' | 'queued' | 'running'
                 | 'paused' | 'done' | 'cancelled';
type ItemState = 'waiting' | 'processing' | 'ready' | 'failed' | 'left_out' | 'dropped';

interface PlaylistImportDto {
  id: string;
  sourceKind: 'playlist' | 'channel';
  sourceUrl: string;
  title: string | null;
  category: { id: string; name: string } | null; // null only for a finished import whose category was removed
  state: ImportState;
  listError: string | null;
  counts: { found: number; toAdd: number; waiting: number; processing: number; ready: number;
            failed: number; leftOut: number; dropped: number };
  leftOutByReason: Record<string, number>;   // reason_code → count
  truncated: boolean;
  queuePosition: number | null;              // 1 = next after the running one; null when not queued
  expectedStart: string | null;              // ISO date (estimate)
  expectedEnd: string | null;                // ISO date (estimate)
  createdAt: string; confirmedAt: string | null; finishedAt: string | null;
  hasUnseenFailures: boolean;
}

interface PlaylistItemDto {
  position: number; youtubeId: string; title: string | null; durationS: number | null;
  state: ItemState; reasonCode: string | null; reason: string | null;
  videoId: string | null;                    // link to /admin/library/:id when set
}
```

## Endpoints

| Method + path | Body / query | Success | Errors |
|---|---|---|---|
| `POST /admin/playlist-imports` | `{ url, categoryId }` or `{ url, newCategoryName }` | `201 PlaylistImportDto` (`listing`); audit `playlist_import_create` (+ `category_add` when created) | `422 not_a_list`, `422` validation (both or none of `categoryId`/`newCategoryName`), `404 category_not_found`, `409 import_already_active` `{ importId }` |
| `GET /admin/playlist-imports` | — | `200 { items: PlaylistImportDto[], playlistDailyBudget, playlistUsedToday }` newest first | — |
| `GET /admin/playlist-imports/{id}` | `?state=<ItemState>&page=1` (50 per page) | `200 { import: PlaylistImportDto, items: PlaylistItemDto[], total }` | `404 import_not_found` |
| `POST /admin/playlist-imports/{id}/confirm` | — | `200 PlaylistImportDto` (`queued`, or `running` when the queue is empty) | `409 invalid_state` |
| `POST …/{id}/pause` | — | `200` (`paused`) from `queued`/`running` | `409 invalid_state` |
| `POST …/{id}/resume` | — | `200` (`queued`/`running`) from `paused` | `409 invalid_state` |
| `POST …/{id}/cancel` | — | `200` (`cancelled`; waiting → `dropped`) from `queued`/`running`/`paused` | `409 invalid_state` |
| `POST …/{id}/failures-seen` | — | `204` | `404` |
| `DELETE /admin/playlist-imports/{id}` | — | `204` from `list_failed`/`awaiting_confirmation` | `409 invalid_state` |
| `GET /admin/dashboard/warnings` | — | `200 { items: Warning[] }` | — |

Each state change writes its audit row (`playlist_import_confirm`, `_pause`, `_resume`,
`_cancel`, `_delete`) with the import id and source in the detail.

```ts
type Warning =
  | { kind: 'worker_offline'; lastSeenAt: string | null }
  | { kind: 'youtube_cooldown'; until: string }
  | { kind: 'import_failures'; importId: string; title: string | null; failed: number };
```

## Changed: `DELETE /admin/categories/{id}`

Also refused with `409 category_in_use_by_import` `{ importId }` while an import in `listing`,
`awaiting_confirmation`, `queued`, `running` or `paused` uses the category. Finished imports
(`done`, `cancelled`, `list_failed`) of the category are kept, with `category: null`.
