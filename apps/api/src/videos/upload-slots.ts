/**
 * Uploads in progress on `POST /videos/audio` (security review M1). Each upload holds about
 * 15 MB in the store client (5 MiB parts, 2 in flight), so their number is limited: one per
 * learner, and `maxConcurrent` in total.
 *
 * The counter lives in memory: the api runs as one process (plan: one NestJS monolith on one
 * VPS). Running more api processes would need a shared counter instead.
 */
export class UploadSlots {
  private readonly learners = new Set<string>();

  constructor(private readonly maxConcurrent: number) {}

  /**
   * Takes a slot for `userId`. Returns `learner_busy` when this learner already uploads,
   * `full` when all slots are taken, else `ok`; only `ok` must be followed by `release`.
   */
  acquire(userId: string): 'ok' | 'learner_busy' | 'full' {
    if (this.learners.has(userId)) return 'learner_busy';
    if (this.learners.size >= this.maxConcurrent) return 'full';
    this.learners.add(userId);
    return 'ok';
  }

  release(userId: string): void {
    this.learners.delete(userId);
  }

  get inProgress(): number {
    return this.learners.size;
  }
}
