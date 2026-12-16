import { Injectable } from '@nestjs/common';

@Injectable()
export class ReportsService {
  /** Creates the lesson report of a first completion. Called after the practice is committed. */
  async lessonCompleted(_userId: string, _videoId: string): Promise<void> {}
}
