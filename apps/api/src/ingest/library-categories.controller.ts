import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { ProblemException } from '../common/http/problem';
import { IngestDeviceGuard, type IngestRequest } from '../devices/ingest-device.guard';
import { IngestRateLimitGuard } from './ingest-rate-limit.guard';

export interface IngestLibraryCategory {
  id: string;
  name: string;
  position: number;
  /** Library lessons in this category that are not removed. */
  lessonCount: number;
}

/**
 * `GET /ingest/library/categories` (spec 006 research R1, contracts/ingest-api-delta.md §1): the
 * library categories for `worker categories` and the folder-import picker. Read only. Only a
 * `serves_library` device may call it, like the folder-import calls.
 */
@Controller('ingest/library')
@UseGuards(IngestDeviceGuard, IngestRateLimitGuard)
export class LibraryCategoriesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('categories')
  async categories(@Req() req: IngestRequest): Promise<{ items: IngestLibraryCategory[] }> {
    if (!req.device) throw new ProblemException(401, { code: 'invalid_device_token' });
    if (!req.device.servesLibrary) {
      throw new ProblemException(403, {
        code: 'not_library_device',
        detail: 'This worker is not allowed to add to the library. Ask the operator to run device:library.',
      });
    }
    const libraryId = await libraryAccountId(this.prisma);
    const [categories, counts] = await Promise.all([
      this.prisma.libraryCategory.findMany({ orderBy: [{ position: 'asc' }, { name: 'asc' }] }),
      this.prisma.video.groupBy({
        by: ['categoryId'],
        where: { userId: libraryId, removedAt: null, categoryId: { not: null } },
        _count: { _all: true },
      }),
    ]);
    const byId = new Map(counts.map((c) => [c.categoryId, c._count._all]));
    return {
      items: categories.map((c) => ({ id: c.id, name: c.name, position: c.position, lessonCount: byId.get(c.id) ?? 0 })),
    };
  }
}
