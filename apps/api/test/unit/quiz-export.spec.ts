import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { isInsideRepository, parseArgs, runQuizExport } from '../../src/scripts/quiz-export';

/** Spec 007 T030: the quality-check export never writes lesson text into the repository. */
const repository = path.resolve(__dirname, '../../../..');

/** A client that fails on any use: these cases must stop before the database is read. */
const noDatabase = new Proxy({}, { get: () => () => Promise.reject(new Error('database used')) }) as PrismaClient;

describe('quiz:export arguments', () => {
  it('reads --out, repeated --id and --limit', () => {
    expect(parseArgs(['--out', '/x/a.json'])).toEqual({ out: '/x/a.json', ids: [], limit: undefined });
    const id = '019b0000-0000-7000-8000-000000000001';
    expect(parseArgs(['--id', id, '--out', 'a.json', '--limit', '3'])).toEqual({ out: 'a.json', ids: [id], limit: 3 });
  });

  it.each([
    [[]],
    [['--out']],
    [['--out', 'a.json', '--what']],
    // a learner's own lesson content is visible to its owner only (constitution I): no account choice
    [['--out', 'a.json', '--user', 'me@example.com']],
    [['--out', 'a.json', '--id', 'not-an-id']],
    [['--out', 'a.json', '--limit', '0']],
  ])('refuses %p', (argv) => {
    expect(() => parseArgs(argv)).toThrow();
  });
});

describe('quiz:export output path', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'quiz-export-'));
    symlinkSync(path.join(repository, 'apps'), path.join(dir, 'link'));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('accepts a path outside the repository', () => {
    expect(isInsideRepository(path.join(dir, 'lessons.json'))).toBe(false);
    expect(isInsideRepository(path.join(dir, 'new-folder', 'lessons.json'))).toBe(false);
  });

  it.each([
    ['the repository root', () => path.join(repository, 'lessons.json')],
    ['a folder below it', () => path.join(repository, 'apps', 'api', 'lessons.json')],
    ['a folder that does not exist yet', () => path.join(repository, 'nope', 'lessons.json')],
    ['a relative path (npm runs in apps/api)', () => 'lessons.json'],
    ['a symbolic link into it', () => path.join(dir, 'link', 'lessons.json')],
  ])('refuses %s, before the database is read', async (_name, out) => {
    expect(isInsideRepository(out())).toBe(true);
    await expect(runQuizExport(['--out', out()], noDatabase)).rejects.toThrow(/outside the repository/);
  });
});
