import type { INestApplication } from '@nestjs/common';
import type { PlaylistImportState, PlaylistItemState, PrismaClient } from '@prisma/client';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { createDeviceToken, createUser, libraryAccountIdForTest } from './setup';

/** Spec 006 test helpers: library devices, categories and playlist imports inserted directly. */

/** A worker device of a new operator; `servesLibrary` by default (it may claim library jobs). */
export async function libraryDevice(
  prisma: PrismaClient,
  servesLibrary = true,
): Promise<{ ownerId: string; deviceId: string; token: string }> {
  const owner = await createUser(`operator${uuidv7()}@example.com`);
  const d = await createDeviceToken(owner.id);
  await prisma.device.update({ where: { id: d.deviceId }, data: { servesLibrary } });
  return { ownerId: owner.id, ...d };
}

let categoryPosition = 0;
export async function createCategory(prisma: PrismaClient, name: string): Promise<string> {
  categoryPosition += 1;
  const id = uuidv7();
  await prisma.libraryCategory.create({ data: { id, name, position: categoryPosition } });
  return id;
}

/** An 11-character YouTube id made from `n`. */
export const ytId = (prefix: string, n: number): string => `${prefix}${String(n).padStart(11 - prefix.length, '0')}`;

export interface SeedItem {
  youtubeId: string;
  state?: PlaylistItemState;
  reasonCode?: string | null;
  finishedAt?: Date | null;
}

let importCount = 0;
/** An import with its items in list order; `confirmedAt` sets the queue order. */
export async function seedImport(
  prisma: PrismaClient,
  opts: {
    categoryId: string;
    state: PlaylistImportState;
    confirmedAt?: Date | null;
    items?: SeedItem[];
    sourceId?: string;
    title?: string | null;
    failuresSeenAt?: Date | null;
    createdAt?: Date;
  },
): Promise<{ importId: string; itemIds: string[] }> {
  importCount += 1;
  const userId = await libraryAccountIdForTest(prisma);
  const importId = uuidv7();
  const sourceId = opts.sourceId ?? `PL${String(importCount).padStart(16, '0')}`;
  await prisma.playlistImport.create({
    data: {
      id: importId,
      userId,
      sourceKind: 'playlist',
      sourceId,
      sourceUrl: `https://www.youtube.com/playlist?list=${sourceId}`,
      title: opts.title === undefined ? `List ${importCount}` : opts.title,
      categoryId: opts.categoryId,
      state: opts.state,
      foundCount: opts.items?.length ?? 0,
      createdByAdminId: uuidv7(),
      confirmedAt: opts.confirmedAt ?? null,
      failuresSeenAt: opts.failuresSeenAt ?? null,
      ...(opts.createdAt ? { createdAt: opts.createdAt } : {}),
    },
  });
  const itemIds: string[] = [];
  for (const [position, item] of (opts.items ?? []).entries()) {
    const id = uuidv7();
    itemIds.push(id);
    await prisma.playlistImportItem.create({
      data: {
        id,
        userId,
        importId,
        position,
        youtubeId: item.youtubeId,
        title: `Video ${position}`,
        durationS: 120,
        state: item.state ?? 'waiting',
        reasonCode: item.reasonCode ?? null,
        finishedAt: item.finishedAt ?? null,
      },
    });
  }
  return { importId, itemIds };
}

/** Ingest calls with a device token (contracts/ingest-api.md). */
export function ingestClient(app: INestApplication) {
  const post = (token: string, path: string, body: unknown) =>
    request(app.getHttpServer())
      .post(`/api/ingest${path}`)
      .set('Authorization', `Bearer ${token}`)
      .set('X-Ingest-Contract', '1')
      .send(body as object);
  return {
    post,
    next: (token: string, types: string[] = ['transcribe', 'list_youtube_source']) => post(token, '/jobs/next', { types }),
    result: (token: string, jobId: string, body: unknown) => post(token, `/jobs/${jobId}/result`, body),
    fail: (token: string, jobId: string, body: unknown) => post(token, `/jobs/${jobId}/fail`, body),
  };
}
