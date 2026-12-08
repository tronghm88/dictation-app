/**
 * Fixture lesson seed (T056): one `ready` video with 10 sentences, Vietnamese translations,
 * low-confidence word indexes, proper nouns and 3 vocabulary items. Used by the US2–US4 tests
 * and for local development, so lessons can be practised without running the worker.
 *
 *   npm run seed:fixture -w apps/api -- --email you@example.com [--youtube-id abcdefghijk]
 *
 * Needs DATABASE_URL only, and an existing user (see `seed:owner`). When the user already has
 * the fixture video, nothing is changed. The text is written for this project (no transcript
 * of a real video); the YouTube id is a placeholder unless `--youtube-id` is given.
 */
import { type Prisma, PrismaClient } from '@prisma/client';
import { uuidv7 } from 'uuidv7';

export const FIXTURE_YOUTUBE_ID = 'fixtureLes1';
export const FIXTURE_TITLE = 'Fixture lesson: a day with Professor Whitman';
export const FIXTURE_PIPELINE_VERSION = 'fixture-1';

export interface FixtureSegment {
  idx: number;
  start: number;
  end: number;
  text: string;
  translationVi: string;
  /** Word positions in `text` (whitespace tokens) with a low recognition score (F-17). */
  lowConfidenceWordIdx: number[];
  properNouns: string[];
}

export interface FixtureVocab {
  segmentIdx: number;
  type: 'word' | 'collocation' | 'phrasal_verb' | 'idiom';
  text: string;
  lemma: string;
  /** Inclusive word positions in the segment text. */
  wordFrom: number;
  wordTo: number;
  pos: string;
  meaningEn: string;
  meaningVi: string;
  cefr: 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2' | null;
}

export const FIXTURE_SEGMENTS: readonly FixtureSegment[] = [
  { idx: 0, start: 0.5, end: 1.8, text: 'I am 20.', translationVi: 'Tôi 20 tuổi.', lowConfidenceWordIdx: [], properNouns: [] },
  {
    idx: 1,
    start: 2.0,
    end: 5.1,
    text: 'Professor Whitman teaches history at Oxford.',
    translationVi: 'Giáo sư Whitman dạy lịch sử ở Oxford.',
    lowConfidenceWordIdx: [1],
    properNouns: ['Whitman', 'Oxford'],
  },
  {
    idx: 2,
    start: 5.4,
    end: 8.9,
    text: 'The story of the ship and the person who sailed it.',
    translationVi: 'Câu chuyện về con tàu và người đã lái nó.',
    lowConfidenceWordIdx: [],
    properNouns: [],
  },
  {
    idx: 3,
    start: 9.2,
    end: 12.0,
    text: 'She picked it up on her way to the station.',
    translationVi: 'Cô ấy đã nhặt nó trên đường đến nhà ga.',
    lowConfidenceWordIdx: [],
    properNouns: [],
  },
  {
    idx: 4,
    start: 12.3,
    end: 15.0,
    text: 'We are going to the store after class.',
    translationVi: 'Chúng tôi sẽ đi đến cửa hàng sau giờ học.',
    lowConfidenceWordIdx: [],
    properNouns: [],
  },
  {
    idx: 5,
    start: 15.4,
    end: 18.6,
    text: 'They wanted to receive the letter before Monday.',
    translationVi: 'Họ muốn nhận lá thư trước thứ Hai.',
    lowConfidenceWordIdx: [3],
    properNouns: ['Monday'],
  },
  {
    idx: 6,
    start: 19.0,
    end: 21.5,
    text: 'There is a lot of rain in London today.',
    translationVi: 'Hôm nay ở London mưa rất nhiều.',
    lowConfidenceWordIdx: [],
    properNouns: ['London'],
  },
  {
    idx: 7,
    start: 21.8,
    end: 24.9,
    text: "He couldn't believe it was already 7 o'clock.",
    translationVi: 'Anh ấy không thể tin là đã 7 giờ rồi.',
    lowConfidenceWordIdx: [6],
    properNouns: [],
  },
  {
    idx: 8,
    start: 25.3,
    end: 28.0,
    text: "Let's take a break and grab a coffee.",
    translationVi: 'Hãy nghỉ một chút và uống cà phê.',
    lowConfidenceWordIdx: [],
    properNouns: [],
  },
  {
    idx: 9,
    start: 28.4,
    end: 31.2,
    text: 'See you next week, everyone.',
    translationVi: 'Hẹn gặp mọi người tuần sau.',
    lowConfidenceWordIdx: [],
    properNouns: [],
  },
];

export const FIXTURE_VOCAB: readonly FixtureVocab[] = [
  {
    segmentIdx: 3,
    type: 'phrasal_verb',
    text: 'picked up',
    lemma: 'pick up',
    wordFrom: 1,
    wordTo: 3,
    pos: 'VERB',
    meaningEn: 'to lift something from a surface',
    meaningVi: 'nhặt lên',
    cefr: 'A2',
  },
  {
    segmentIdx: 6,
    type: 'collocation',
    text: 'a lot of',
    lemma: 'a lot of',
    wordFrom: 2,
    wordTo: 4,
    pos: 'DET',
    meaningEn: 'a large amount or number of',
    meaningVi: 'nhiều',
    cefr: 'A1',
  },
  {
    segmentIdx: 8,
    type: 'collocation',
    text: 'take a break',
    lemma: 'take a break',
    wordFrom: 1,
    wordTo: 3,
    pos: 'VERB',
    meaningEn: 'to stop working or doing something for a short time',
    meaningVi: 'nghỉ giải lao',
    cefr: 'A2',
  },
];

export interface SeededFixture {
  videoId: string;
  created: boolean;
  /** Segment ids by idx. */
  segmentIds: string[];
}

type SeedClient = Pick<PrismaClient, '$transaction' | 'video'>;

/**
 * Creates the fixture video for `userId` (status `ready`), with words, segments and vocabulary.
 * Returns the existing video unchanged when the user already has `youtubeId`.
 */
export async function seedFixtureLesson(
  prisma: SeedClient,
  userId: string,
  youtubeId: string = FIXTURE_YOUTUBE_ID,
): Promise<SeededFixture> {
  const existing = await prisma.video.findFirst({
    where: { userId, youtubeId },
    select: { id: true, segments: { select: { id: true }, orderBy: { idx: 'asc' } } },
  });
  if (existing) return { videoId: existing.id, created: false, segmentIds: existing.segments.map((s) => s.id) };

  const videoId = uuidv7();
  const segmentIds = FIXTURE_SEGMENTS.map(() => uuidv7());
  const words: Array<{ w: string; start: number; end: number; score: number }> = [];
  const segments: Prisma.SegmentCreateManyInput[] = FIXTURE_SEGMENTS.map((s, i) => {
    const tokens = s.text.split(/\s+/).filter(Boolean);
    const step = (s.end - s.start) / tokens.length;
    const wordFrom = words.length;
    tokens.forEach((w, k) => {
      const start = Math.round((s.start + k * step) * 1000) / 1000;
      const end = Math.round((s.start + (k + 1) * step) * 1000) / 1000;
      words.push({ w, start, end, score: s.lowConfidenceWordIdx.includes(k) ? 0.3 : 0.95 });
    });
    return {
      id: segmentIds[i]!,
      videoId,
      idx: s.idx,
      start: s.start,
      end: s.end,
      text: s.text,
      translationVi: s.translationVi,
      wordFrom,
      wordTo: words.length - 1,
      speechRate: Math.round((tokens.length / (s.end - s.start)) * 100) / 100,
      lowConfidenceWordIdx: s.lowConfidenceWordIdx,
      properNouns: s.properNouns,
    };
  });
  const durationS = FIXTURE_SEGMENTS[FIXTURE_SEGMENTS.length - 1]!.end + 1;

  await prisma.$transaction(async (tx) => {
    await tx.video.create({
      data: {
        id: videoId,
        userId,
        youtubeId,
        title: FIXTURE_TITLE,
        durationS,
        status: 'ready',
        pipelineVersion: FIXTURE_PIPELINE_VERSION,
      },
    });
    await tx.videoWords.create({ data: { videoId, data: words } });
    await tx.segment.createMany({ data: segments });
    for (const v of FIXTURE_VOCAB) {
      // word_range is int4range (no Prisma type), written with raw SQL like the ingest service.
      await tx.$executeRaw`
        INSERT INTO vocab_items (id, segment_id, type, text, lemma, word_range, pos, meaning_en, meaning_vi, cefr)
        VALUES (${uuidv7()}::uuid, ${segmentIds[v.segmentIdx]!}::uuid, ${v.type}::vocab_type, ${v.text}, ${v.lemma},
                int4range(${v.wordFrom}::int, ${v.wordTo}::int, '[]'), ${v.pos}, ${v.meaningEn}, ${v.meaningVi},
                ${v.cefr}::cefr)`;
    }
  });
  return { videoId, created: true, segmentIds };
}

function argValue(argv: string[], name: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === name) return argv[i + 1];
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1);
  }
  return undefined;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const email = argValue(argv, '--email');
  const youtubeId = argValue(argv, '--youtube-id') ?? FIXTURE_YOUTUBE_ID;
  if (!email) throw new Error('Usage: npm run seed:fixture -w apps/api -- --email you@example.com [--youtube-id <11 chars>]');
  if (!/^[A-Za-z0-9_-]{11}$/.test(youtubeId)) throw new Error('--youtube-id must be 11 characters [A-Za-z0-9_-]');
  if (!process.env.DATABASE_URL) throw new Error('Missing required environment variable: DATABASE_URL');

  const prisma = new PrismaClient();
  try {
    const user = await prisma.user.findUnique({ where: { email: email.trim() }, select: { id: true } });
    if (!user) throw new Error('No user with this email; create it first with seed:owner');
    const result = await seedFixtureLesson(prisma, user.id, youtubeId);
    process.stdout.write(
      `Fixture lesson ${result.created ? 'created' : 'already exists'}: video ${result.videoId} (${result.segmentIds.length} sentences)\n`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`seed:fixture failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exit(1);
  });
}
