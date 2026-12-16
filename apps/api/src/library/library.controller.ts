import { Controller, Get, UseGuards } from '@nestjs/common';
import { CurrentUserId, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { type MyLimitsDto, QuotaService } from '../videos/quota.service';
import { type LibraryCategoriesDto, type LibraryFiltersDto, VideosService } from '../videos/videos.service';

/** Learner routes of spec 004 (contracts/public-api-delta.md). */
@Controller()
@UseGuards(JwtAuthGuard)
export class LibraryController {
  constructor(
    private readonly quota: QuotaService,
    private readonly videos: VideosService,
  ) {}

  /** The learner's daily quota, today's use, the next reset and the length limits (FR-022). */
  @Get('me/limits')
  limits(@CurrentUserId() userId: string): Promise<MyLimitsDto> {
    return this.quota.limitsFor(userId);
  }

  /** Categories, levels and tags used by readable library lessons (FR-035); 404 without the library. */
  @Get('library/filters')
  filters(@CurrentUserId() userId: string): Promise<LibraryFiltersDto> {
    return this.videos.libraryFilters(userId);
  }

  /** Categories with their ready-lesson counts, for browsing the library (fast 20261214-203557). */
  @Get('library/categories')
  categories(@CurrentUserId() userId: string): Promise<LibraryCategoriesDto> {
    return this.videos.libraryCategories(userId);
  }
}
