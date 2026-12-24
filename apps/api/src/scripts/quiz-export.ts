/**
 * Lessons for the quiz quality check (spec 007 T030, quickstart §3).
 *
 *   npm run quiz:export -w apps/api -- --out /absolute/path/lessons.json \
 *     [--id <lessonId>]... [--limit <n>]
 *
 * Needs DATABASE_URL only. Read-only. Writes `{"lessons":[{id, level, durationS, sentences}]}` of
 * ready library lessons only, oldest first. A learner's own lesson content is visible to its owner
 * only (constitution I), so there is no option to export it.
 *
 * The file holds lesson text: it is created new (never overwritten), readable by the operator
 * only, and refused inside the repository. Prints counts only.
 */
import { existsSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { libraryAccountId } from '../common/db/lesson-access';
import { quizLevel, quizSentences, type QuizSentence } from '../quiz/quiz-store';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** `apps/api/src/scripts` → the repository root. */
const REPOSITORY_ROOT = path.resolve(__dirname, '../../../..');

export interface ExportOptions {
  out: string;
  ids: string[];
  limit: number | undefined;
}

export interface ExportedLesson {
  id: string;
  level: string | null;
  durationS: number;
  sentences: QuizSentence[];
}

export function parseArgs(argv: readonly string[]): ExportOptions {
  const options: ExportOptions = { out: '', ids: [], limit: undefined };
  for (let i = 0; i < argv.length; i += 2) {
    const [name, value] = [argv[i]!, argv[i + 1]];
    if (value === undefined) throw new Error(`Missing value for ${name}`);
    if (name === '--out') options.out = value;
    else if (name === '--id') {
      if (!UUID.test(value)) throw new Error('--id must be a lesson id');
      options.ids.push(value.toLowerCase());
    } else if (name === '--limit') {
      options.limit = Number(value);
      if (!Number.isInteger(options.limit) || options.limit < 1) throw new Error('--limit must be a positive number');
    } else throw new Error(`Unknown argument ${name}`);
  }
  if (!options.out) throw new Error('--out <file outside the repository> is required');
  return options;
}

/**
 * Whether writing `file` would write inside `root`. Compares the real folders by device and inode,
 * so a symbolic link or another letter case does not get around it.
 */
export function isInsideRepository(file: string, root: string = REPOSITORY_ROOT): boolean {
  const repository = statSync(root);
  let dir = path.dirname(path.resolve(file));
  while (!existsSync(dir)) dir = path.dirname(dir);
  for (dir = realpathSync(dir); ; dir = path.dirname(dir)) {
    const { dev, ino } = statSync(dir);
    if (dev === repository.dev && ino === repository.ino) return true;
    if (dir === path.dirname(dir)) return false;
  }
}

type ExportClient = Pick<PrismaClient, 'user' | 'video' | 'segment'>;

/** The chosen library lessons; a lesson without active sentences is left out. */
export async function loadLessons(prisma: ExportClient, options: Omit<ExportOptions, 'out'>): Promise<ExportedLesson[]> {
  const libraryId = await libraryAccountId(prisma);
  const videos = await prisma.video.findMany({
    where: { userId: libraryId, status: 'ready', removedAt: null, ...(options.ids.length ? { id: { in: options.ids } } : {}) },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, durationS: true, cefrLevel: true, levelEstimate: true },
  });
  const missing = new Set(options.ids).size - videos.length;
  if (options.ids.length && missing > 0) {
    throw new Error(`${missing} lesson id(s) are not ready library lessons`);
  }
  const lessons: ExportedLesson[] = [];
  for (const video of videos.slice(0, options.limit)) {
    const sentences = await quizSentences(prisma, libraryId, video.id);
    const last = sentences[sentences.length - 1];
    if (!last) continue;
    lessons.push({ id: video.id, level: quizLevel(video), durationS: video.durationS ?? last.end, sentences });
  }
  return lessons;
}

/** Writes the file and returns the line to print (counts only). */
export async function runQuizExport(argv: readonly string[], prisma: ExportClient): Promise<string> {
  const options = parseArgs(argv);
  const out = path.resolve(options.out);
  if (isInsideRepository(out)) {
    throw new Error('The output file must be outside the repository (use an absolute path)');
  }
  if (existsSync(out)) throw new Error('The output file already exists; choose a new name');
  const lessons = await loadLessons(prisma, options);
  writeFileSync(out, JSON.stringify({ lessons }), { flag: 'wx', mode: 0o600 });
  return `lessons ${lessons.length}, sentences ${lessons.reduce((n, l) => n + l.sentences.length, 0)}`;
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error('Missing required environment variable: DATABASE_URL');
  const prisma = new PrismaClient();
  try {
    process.stdout.write(`${await runQuizExport(process.argv.slice(2), prisma)}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`quiz:export failed: ${err instanceof Error ? err.message : 'unknown error'}\n`);
    process.exit(1);
  });
}
