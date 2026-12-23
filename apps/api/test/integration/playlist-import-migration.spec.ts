import { readdirSync } from 'node:fs';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { disconnectTestPrisma, libraryAccountIdForTest, testPrisma, truncateAll } from './setup';

/**
 * Spec 006 T008: the `playlist_import` migration (data-model §2–§4): one active import per list,
 * one item per video in an import, and a job keeps going when its item row is deleted.
 */
describe('migration playlist_import', () => {
  const prisma = testPrisma();
  const dir = path.resolve(__dirname, '../../prisma/migrations');
  const folder = readdirSync(dir).find((name) => name.endsWith('_playlist_import'));

  let libraryId: string;
  let categoryId: string;

  beforeEach(async () => {
    await truncateAll();
    libraryId = await libraryAccountIdForTest();
    categoryId = uuidv7();
    await prisma.libraryCategory.create({ data: { id: categoryId, name: 'Travel', position: 1 } });
  });
  afterAll(async () => {
    await disconnectTestPrisma();
  });

  const createImport = (state: 'listing' | 'running' | 'done' | 'cancelled' | 'list_failed' | 'paused', sourceId = 'PLabcdefghij') =>
    prisma.playlistImport.create({
      data: {
        id: uuidv7(),
        userId: libraryId,
        sourceKind: 'playlist',
        sourceId,
        sourceUrl: `https://www.youtube.com/playlist?list=${sourceId}`,
        categoryId,
        state,
        createdByAdminId: uuidv7(),
      },
    });

  it('exists after the report_on_library migration', () => {
    expect(folder).toBeDefined();
    expect(folder! > '20261219150000_report_on_library').toBe(true);
  });

  it('allows only one active import of the same list', async () => {
    await createImport('running');
    await expect(createImport('listing')).rejects.toThrow();
    await expect(createImport('paused')).rejects.toThrow();
    // another list is fine
    await expect(createImport('listing', 'PLzyxwvutsrq')).resolves.toBeDefined();
  });

  it('allows a new import of a list once the earlier one is finished', async () => {
    const first = await createImport('running');
    await prisma.playlistImport.update({ where: { id: first.id }, data: { state: 'done' } });
    await createImport('cancelled');
    await createImport('list_failed');
    await expect(createImport('listing')).resolves.toBeDefined();
  });

  it('keeps one item per video in an import', async () => {
    const imp = await createImport('running');
    const item = { userId: libraryId, importId: imp.id, youtubeId: 'dQw4w9WgXcQ', state: 'waiting' as const };
    await prisma.playlistImportItem.create({ data: { id: uuidv7(), position: 0, ...item } });
    await expect(prisma.playlistImportItem.create({ data: { id: uuidv7(), position: 1, ...item } })).rejects.toThrow();
  });

  it('sets jobs.playlist_item_id to null when the item is deleted; new columns have defaults', async () => {
    const imp = await createImport('running');
    const itemId = uuidv7();
    await prisma.playlistImportItem.create({
      data: { id: itemId, userId: libraryId, importId: imp.id, position: 0, youtubeId: 'dQw4w9WgXcQ', state: 'processing' },
    });
    const jobId = uuidv7();
    await prisma.job.create({
      data: { id: jobId, userId: libraryId, type: 'transcribe', refId: uuidv7(), playlistItemId: itemId },
    });
    await prisma.playlistImportItem.delete({ where: { id: itemId } });
    expect((await prisma.job.findUniqueOrThrow({ where: { id: jobId } })).playlistItemId).toBeNull();

    const device = await prisma.device.create({ data: { id: uuidv7(), userId: libraryId, name: 'Mac', tokenHash: 'h' } });
    expect(device.youtubeCooldownUntil).toBeNull();
    expect(device.youtubeCooldownStarts).toEqual([]);
    const day = await prisma.workerDayCount.create({ data: { day: new Date('2026-12-23'), claimed: 1 } });
    expect(day.playlistClaimed).toBe(0);
  });
});
