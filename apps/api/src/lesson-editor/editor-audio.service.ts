import { Inject, Injectable } from '@nestjs/common';
import { type AudioUrlDto, audioPlayLink } from '../audio/audio-link';
import { AUDIO_STORE, type AudioStore } from '../audio/audio-store';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { libraryAccountId } from '../common/db/lesson-access';
import { PrismaService } from '../common/db/prisma.service';
import { editableLessonWhere, lessonNotFound, UUID } from './editor-data';

/**
 * Play link of a library audio lesson for the admin editor (spec 005 US5,
 * `GET /admin/library/{videoId}/audio`). Only lessons the editor can open (ready, not removed
 * library lessons; `404 not_found` otherwise); the link itself is made exactly like the learner
 * route (`audioPlayLink`, same lifetime, same store errors).
 */
@Injectable()
export class EditorAudioService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AUDIO_STORE) private readonly store: AudioStore,
  ) {}

  async audioUrl(videoId: string): Promise<AudioUrlDto> {
    if (!UUID.test(videoId)) throw lessonNotFound();
    const video = await this.prisma.video.findFirst({
      where: editableLessonWhere(videoId, await libraryAccountId(this.prisma)),
      select: { source: true, audioKey: true },
    });
    if (!video) throw lessonNotFound();
    return audioPlayLink(this.store, this.config.defaults.audio.urlTtlS, video);
  }
}
