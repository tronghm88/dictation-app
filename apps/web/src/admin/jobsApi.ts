// The worker job queue, read-only (fast change 20261225-073446).
import type { components } from '@dictation/contracts';
import type { AdminClient } from './adminClient';

export type AdminJob = components['schemas']['AdminJob'];
export type AdminJobQueue = components['schemas']['AdminJobQueue'];

export const jobsQueryKey = ['admin', 'jobs'] as const;

export function jobsApi(client: AdminClient) {
  return {
    queue: () => client.get<AdminJobQueue>('/jobs'),
  };
}

/** Vietnamese name of each job type. */
export const JOB_TYPE_LABEL: Record<AdminJob['type'], string> = {
  transcribe: 'Tạo bài từ YouTube',
  transcribe_audio: 'Tạo bài từ file âm thanh',
  estimate_level: 'Ước lượng trình độ',
  enrich_sentences: 'Dịch và từ vựng',
  list_youtube_source: 'Đọc danh sách YouTube',
  create_quiz: 'Tạo câu hỏi nghe hiểu',
};
