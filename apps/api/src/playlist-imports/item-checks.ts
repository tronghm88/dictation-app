import type { ListYoutubeSourceItemIn } from '../ingest/ingest-payloads';

/** A library row with the same YouTube id, as the checks need it. */
export interface LibraryRowState {
  status: 'queued' | 'processing' | 'ready' | 'failed';
  errorCode: string | null;
}

export interface CheckedItem {
  position: number;
  youtubeId: string;
  title: string | null;
  durationS: number | null;
  state: 'waiting' | 'left_out';
  reasonCode: string | null;
}

/** Library failures that will not pass on a new try (spec 006 research R5). */
const LASTING_LIBRARY_FAILURES = new Set(['too_long', 'video_unavailable', 'not_embeddable']);
const LIVE = new Set(['is_live', 'is_upcoming', 'was_live']);
const UNAVAILABLE = new Set(['private', 'premium_only', 'subscriber_only', 'needs_auth']);

/**
 * The left-out reasons after listing (spec 006 research R5), first match wins: `duplicate` (kept
 * once, not stored), `already_in_library`, `live`, `unavailable`, `too_long`. A library row that
 * failed for a reason that may pass now is retried (`waiting`). Positions follow the list order
 * without the duplicates.
 */
export function checkListedItems(
  listed: readonly ListYoutubeSourceItemIn[],
  library: ReadonlyMap<string, LibraryRowState>,
  maxDurationS: number,
): { items: CheckedItem[]; duplicates: number } {
  const seen = new Set<string>();
  const items: CheckedItem[] = [];
  let duplicates = 0;
  for (const entry of listed) {
    if (seen.has(entry.youtubeId)) {
      duplicates += 1;
      continue;
    }
    seen.add(entry.youtubeId);
    items.push({
      position: items.length,
      youtubeId: entry.youtubeId,
      title: entry.title,
      durationS: entry.durationS,
      ...reason(entry, library.get(entry.youtubeId), maxDurationS),
    });
  }
  return { items, duplicates };
}

/**
 * A library row that failed for a reason that may pass on a new try: the playlist item reuses the
 * row (spec 006 research R5); any other existing row means "already in the library".
 */
export function isRetryableLibraryRow(row: LibraryRowState): boolean {
  return row.status === 'failed' && !LASTING_LIBRARY_FAILURES.has(row.errorCode ?? '');
}

function reason(
  entry: ListYoutubeSourceItemIn,
  row: LibraryRowState | undefined,
  maxDurationS: number,
): { state: 'waiting' | 'left_out'; reasonCode: string | null } {
  const leftOut = (reasonCode: string) => ({ state: 'left_out' as const, reasonCode });
  if (row && !isRetryableLibraryRow(row)) {
    return leftOut('already_in_library');
  }
  if (entry.liveStatus && LIVE.has(entry.liveStatus)) return leftOut('live');
  if (entry.availability && UNAVAILABLE.has(entry.availability)) return leftOut('unavailable');
  if (entry.durationS !== null && entry.durationS > maxDurationS) return leftOut('too_long');
  return { state: 'waiting', reasonCode: null };
}
