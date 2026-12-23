import type { JobStatus, JobType, Prisma } from '@prisma/client';
import { uuidv7 } from 'uuidv7';
import { isRetryableLibraryRow, type LibraryRowState } from './item-checks';

/**
 * The playlist import queue inside a caller's transaction (spec 006 research R4, data-model §5).
 * Plain functions, so the claim (`JobsService`), the item-follows-job step (`JobStatusService`)
 * and the admin state changes share one set of rules:
 *
 * - The head is the `running` import, else the oldest `queued` or `paused` one by `confirmed_at`.
 *   A `paused` head blocks the queue. Only one import is `running`.
 * - Every queue change takes `lockQueue` first, so two changes never both promote an import.
 */

/** Serialises every change of the import queue for the rest of the transaction. */
export async function lockQueue(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('playlist_import_queue'))`;
}

export interface HeadImport {
  id: string;
  state: 'queued' | 'running' | 'paused';
  /** never null here: playlist_imports_category_check keeps it set until the import is finished */
  categoryId: string;
}

/** The head of the queue (see above), or null when no import is confirmed and unfinished. */
export async function headImport(tx: Prisma.TransactionClient): Promise<HeadImport | null> {
  const rows = await tx.$queryRaw<HeadImport[]>`
    SELECT id::text, state::text, category_id::text AS "categoryId" FROM playlist_imports
    WHERE state IN ('queued', 'running', 'paused')
    ORDER BY (state = 'running') DESC, confirmed_at, id
    LIMIT 1`;
  return rows[0] ?? null;
}

/** With the queue lock held: a `queued` head becomes `running` (a `paused` head stays and blocks). */
export async function promoteHead(tx: Prisma.TransactionClient): Promise<void> {
  const head = await headImport(tx);
  if (head?.state === 'queued') {
    await tx.$executeRaw`UPDATE playlist_imports SET state = 'running' WHERE id = ${head.id}::uuid AND state = 'queued'`;
  }
}

/**
 * With the queue lock held: a `running` import with no `waiting` and no `processing` item
 * becomes `done`, and the next import is promoted. True when it was finished.
 */
export async function finishIfDone(tx: Prisma.TransactionClient, importId: string): Promise<boolean> {
  const done = await tx.$executeRaw`
    UPDATE playlist_imports SET state = 'done', finished_at = now()
    WHERE id = ${importId}::uuid AND state = 'running'
      AND NOT EXISTS (
        SELECT 1 FROM playlist_import_items i
        WHERE i.import_id = ${importId}::uuid AND i.state IN ('waiting', 'processing'))`;
  if (done === 0) return false;
  await promoteHead(tx);
  return true;
}

/** A library row with this YouTube id, with the error code of its latest `transcribe` job. */
export interface LibraryRow extends LibraryRowState {
  id: string;
  youtubeId: string;
}

/**
 * The library rows with these YouTube ids. A removed row counts as present (the admin removed
 * it on purpose), so it is reported as `ready`: the item is "already in the library".
 */
export async function libraryRows(
  tx: Prisma.TransactionClient,
  libraryId: string,
  youtubeIds: readonly string[],
): Promise<Map<string, LibraryRow>> {
  if (youtubeIds.length === 0) return new Map();
  const rows = await tx.$queryRaw<Array<LibraryRow & { removed: boolean }>>`
    SELECT v.id::text, v.youtube_id AS "youtubeId", v.status::text, v.removed_at IS NOT NULL AS removed,
           (SELECT j.error_code FROM jobs j
            WHERE j.ref_id = v.id AND j.user_id = v.user_id AND j.type = 'transcribe'
            ORDER BY j.created_at DESC LIMIT 1) AS "errorCode"
    FROM videos v
    WHERE v.user_id = ${libraryId}::uuid AND v.youtube_id = ANY(${[...youtubeIds]}::text[])`;
  return new Map(
    rows.map((r) => [
      r.youtubeId,
      { id: r.id, youtubeId: r.youtubeId, status: r.removed ? 'ready' : r.status, errorCode: r.errorCode },
    ]),
  );
}

/** The claimed job, as `JobsService` returns it, plus its playlist item. */
export interface PlaylistClaimedJob {
  id: string;
  userId: string;
  type: JobType;
  refId: string;
  status: JobStatus;
  attempts: number;
  error: string | null;
  deviceId: string | null;
  playlistItemId: string;
}

/** Bounds the loop over items that turn out to be in the library already (≤ 500 per import). */
const MAX_STEPS = 2000;

/**
 * spec 006 research R4: makes the next playlist video and claims it for `deviceId`, in the
 * caller's claim transaction. The caller has checked the device, the requested types and the
 * playlist budget, and counts the claim. Steps: take the head import (`queued` → `running`;
 * a `paused` head blocks); lock its first `waiting` item; a video that is in the library by now
 * → item `left_out` `already_in_library`, next item; else create the library row
 * (`origin = admin_playlist`, the import's category) or reuse a row that failed for a reason
 * that may pass now, and a `transcribe` job with `playlist_item_id` that is claimed in place.
 * A head with no waiting item is finished when none is processing, and the next import is used.
 */
export async function claimNextPlaylistVideo(
  tx: Prisma.TransactionClient,
  deviceId: string,
  libraryId: string,
): Promise<PlaylistClaimedJob | null> {
  await lockQueue(tx);
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const head = await headImport(tx);
    if (!head || head.state === 'paused') return null;
    if (head.state === 'queued') {
      await tx.$executeRaw`UPDATE playlist_imports SET state = 'running' WHERE id = ${head.id}::uuid`;
    }
    const [item] = await tx.$queryRaw<Array<{ id: string; youtubeId: string; title: string | null }>>`
      SELECT id::text, youtube_id AS "youtubeId", title FROM playlist_import_items
      WHERE import_id = ${head.id}::uuid AND state = 'waiting'
      ORDER BY position
      FOR UPDATE SKIP LOCKED
      LIMIT 1`;
    if (!item) {
      if (await finishIfDone(tx, head.id)) continue;
      return null;
    }

    const row = (await libraryRows(tx, libraryId, [item.youtubeId])).get(item.youtubeId);
    if (row && !isRetryableLibraryRow(row)) {
      await tx.$executeRaw`
        UPDATE playlist_import_items
        SET state = 'left_out', reason_code = 'already_in_library', finished_at = now()
        WHERE id = ${item.id}::uuid`;
      continue;
    }
    let videoId: string;
    if (row) {
      // research R5: a new job on the same row (unique (user_id, youtube_id)); no second row
      videoId = row.id;
      await tx.video.updateMany({
        where: { id: videoId, userId: libraryId },
        data: { status: 'queued', lastError: null },
      });
      await tx.video.updateMany({ where: { id: videoId, userId: libraryId, categoryId: null }, data: { categoryId: head.categoryId } });
    } else {
      videoId = uuidv7();
      await tx.video.create({
        data: {
          id: videoId,
          userId: libraryId,
          youtubeId: item.youtubeId,
          title: item.title,
          status: 'queued',
          origin: 'admin_playlist',
          categoryId: head.categoryId,
        },
      });
    }
    const jobId = uuidv7();
    await tx.job.create({
      data: {
        id: jobId,
        userId: libraryId,
        type: 'transcribe',
        refId: videoId,
        status: 'processing',
        attempts: 1,
        lockedAt: new Date(),
        deviceId,
        playlistItemId: item.id,
      },
    });
    await tx.$executeRaw`
      UPDATE playlist_import_items
      SET state = 'processing', video_id = ${videoId}::uuid, started_at = now(), finished_at = NULL
      WHERE id = ${item.id}::uuid`;
    return {
      id: jobId,
      userId: libraryId,
      type: 'transcribe',
      refId: videoId,
      status: 'processing',
      attempts: 1,
      error: null,
      deviceId,
      playlistItemId: item.id,
    };
  }
  return null;
}
