import { createHash, randomBytes } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaClient, type User, type UserStatus } from '@prisma/client';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { AppModule } from '../../src/app.module';
import { AUDIO_STORE_ENV } from '../../src/audio/audio.config';
import { AUDIO_STORE, type AudioStore } from '../../src/audio/audio-store';
import { configureApp } from '../../src/app.setup';
import { hashPassword } from '../../src/auth/password';
import { CLOCK, type Clock } from '../../src/common/time/clock';

/**
 * Integration test helpers. The Postgres container and migrations are handled once per run by
 * global-setup.ts; DATABASE_URL comes from there. Secrets below are test-only values.
 */

export const TEST_JWT_SECRET = 'test-only-jwt-secret-0123456789-abcdefghijklmnop';

/** Sets the environment the api needs. Call before building the app. */
export function setTestEnv(overrides: Record<string, string> = {}): void {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set: run with the integration jest project');
  process.env.JWT_ACCESS_SECRET = TEST_JWT_SECRET;
  process.env.COOKIE_SECURE = 'true';
  process.env.WEB_PUBLIC_URL = 'http://localhost:5173';
  delete process.env.LOGIN_RATE_LIMIT_MAX;
  delete process.env.LOGIN_RATE_LIMIT_WINDOW_S;
  delete process.env.INGEST_RATE_LIMIT_MAX;
  delete process.env.INGEST_RATE_LIMIT_WINDOW_S;
  delete process.env.AI_REPORTS_ENABLED;
  delete process.env.TRUST_PROXY;
  // spec 003: switches default off; tests turn them on with overrides
  for (const name of [
    'SIGNUP_ENABLED',
    // fast 20261225-074000: Google sign-in and the seeded admin
    'GOOGLE_CLIENT_ID',
    'ADMIN_EMAIL',
    'SIGNUP_RATE_LIMIT_MAX',
    'SIGNUP_RATE_LIMIT_WINDOW_S',
    'SIGNUP_DATA_NOTE_VERSION',
    'SHARED_WORKER_ENABLED',
    'ADMIN_IDLE_TIMEOUT_MIN',
    'ADMIN_MAX_SESSION_H',
    // spec 004 (research R15)
    'LIBRARY_ENABLED',
    'LESSON_DAILY_QUOTA_DEFAULT',
    'WORKER_DAILY_JOB_CAP',
    'YOUTUBE_MAX_DURATION_MIN',
    'LEARNER_AUDIO_MAX_MB',
    'LEARNER_AUDIO_MAX_DURATION_MIN',
    'LIBRARY_MAX_DURATION_MIN',
    'LEARNER_UPLOAD_MAX_CONCURRENT',
    'QUOTA_TIME_ZONE',
    'LEVEL_ESTIMATE_ENABLED',
    'LEVEL_ESTIMATE_RUNS',
    'LEVEL_ESTIMATE_MAX_WORDS',
    // spec 006 (research R10)
    'PLAYLIST_DAILY_BUDGET',
    'PLAYLIST_MAX_ITEMS',
    'YOUTUBE_COOLDOWN_HOURS',
    'YOUTUBE_COOLDOWN_MAX_DAYS',
    'WORKER_OFFLINE_WARN_MIN',
    // orphan sweep of the audio store
    'AUDIO_SWEEP_INTERVAL_MIN',
    'AUDIO_SWEEP_GRACE_H',
    'AUDIO_SWEEP_MAX_DELETES',
    'AUDIO_SWEEP_DRY_RUN',
    // spec 002: tests never reach a real audio store; they pass a FakeAudioStore instead
    ...AUDIO_STORE_ENV,
    'AUDIO_STORE_FORCE_PATH_STYLE',
    // spec 007 (research R12)
    'QUIZ_ENABLED',
    'QUIZ_MAX_LISTENS',
    'QUIZ_MAX_SHORT_PLAYS',
    'QUIZ_SHORT_PART_MIN_S',
    'QUIZ_SHORT_PART_MAX_S',
    'QUIZ_LATER_SPEEDS',
    'QUIZ_COUNT_BY_DURATION',
    'QUIZ_LEVEL_DELTA',
    'QUIZ_MIN_QUESTIONS',
    'QUIZ_MAX_QUESTIONS',
    'QUIZ_MIN_DURATION_S',
    'QUIZ_MAX_RECREATE',
    'QUIZ_MAX_WORDS',
    'QUIZ_GUESS_RUNS',
    'QUIZ_SWEEP_INTERVAL_MIN',
    // spec 010
    'STREAK_MIN_ACTIVE_MINUTES',
    'FIRE_RISE_PERCENT',
    'FIRE_FADE_DAYS',
    'FIRE_FADE_POWER',
    'DAILY_GOAL_MINUTES',
    'DAILY_GOAL_DEFAULT_MINUTES',
    // spec 013
    'AI_CALLS_PER_DAY',
    'WRITING_REVIEWS_PER_DAY',
    'AI_REPORT_COMMENTS_PER_DAY',
    'AI_APP_CALLS_PER_DAY',
    'AI_MODEL_PRICES',
    'AI_MONTHLY_BUDGET_USD',
    'AI_BUDGET_WARN_PERCENT',
    'AI_FORECAST_FROM_DAY',
    'AI_MAX_COST_WINDOW_DAYS',
  ]) {
    delete process.env[name];
  }
  Object.assign(process.env, overrides);
}

/**
 * A clock tests can move (spec 004: next quota day, next worker cap day). Starts at the real time.
 */
export class TestClock implements Clock {
  private offsetMs = 0;
  now(): Date {
    return new Date(Date.now() + this.offsetMs);
  }
  /** Moves the clock forward by `hours`. */
  advanceHours(hours: number): void {
    this.offsetMs += hours * 3_600_000;
  }
  reset(): void {
    this.offsetMs = 0;
  }
}

/**
 * Builds and initialises the Nest app with the same setup as main.ts. `options.audioStore`
 * replaces the audio store (use `FakeAudioStore`); without it the store is "not configured".
 * `options.clock` replaces the api clock (use `TestClock`).
 */
export async function createTestApp(
  envOverrides: Record<string, string> = {},
  options: { audioStore?: AudioStore; clock?: Clock } = {},
): Promise<INestApplication> {
  setTestEnv(envOverrides);
  let builder = Test.createTestingModule({ imports: [AppModule] });
  if (options.audioStore) builder = builder.overrideProvider(AUDIO_STORE).useValue(options.audioStore);
  if (options.clock) builder = builder.overrideProvider(CLOCK).useValue(options.clock);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ bodyParser: false, logger: ['error', 'warn'] });
  configureApp(app);
  await app.init();
  return app;
}

let prisma: PrismaClient | undefined;

/** A Prisma client for test arrangement and assertions (separate from the app's client). */
export function testPrisma(): PrismaClient {
  prisma ??= new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  return prisma;
}

export async function disconnectTestPrisma(): Promise<void> {
  await prisma?.$disconnect();
  prisma = undefined;
}

/**
 * Empties every table except Prisma's migration history. Call in beforeEach. The system library
 * account inserted by the migration `master_library` (spec 004) is put back with the same id
 * and values, as it exists in every real database.
 */
export async function truncateAll(client: PrismaClient = testPrisma()): Promise<void> {
  const rows = await client.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length === 0) return;
  libraryAccount ??= await client.user.findFirst({ where: { kind: 'library' } });
  const list = rows.map((r) => `"public"."${r.tablename.replace(/"/g, '""')}"`).join(', ');
  await client.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
  if (libraryAccount) {
    const { id, email, passwordHash, status, kind, createdAt } = libraryAccount;
    await client.user.create({ data: { id, email, passwordHash, status, kind, createdAt } });
  }
}

/** The library account as the migration created it (read once per test file). */
let libraryAccount: User | null | undefined;

/** Id of the system library account (spec 004 research R1). */
export async function libraryAccountIdForTest(client: PrismaClient = testPrisma()): Promise<string> {
  const row = await client.user.findFirstOrThrow({ where: { kind: 'library' }, select: { id: true } });
  return row.id;
}

/** Creates a learner. Default status `active` (the owner and approved learners, spec 003). */
export async function createUser(
  email = 'owner@example.com',
  password = 'correct horse battery',
  status: UserStatus = 'active',
): Promise<{
  id: string;
  email: string;
  password: string;
}> {
  const user = await testPrisma().user.create({
    // spec 013: a test learner may use AI unless the test says otherwise
    data: { id: uuidv7(), email, passwordHash: await hashPassword(password), status, aiEnabled: true },
  });
  return { id: user.id, email: user.email, password };
}

/** Creates an admin account (spec 003 FR-021); `seed:admin` does the same in production. */
export async function createAdmin(
  email = 'admin@example.com',
  password = 'admin password 123',
): Promise<{ id: string; email: string; password: string }> {
  // an admin is a normal account with role `admin`
  const admin = await testPrisma().user.create({
    data: { id: uuidv7(), email, passwordHash: await hashPassword(password), status: 'active', role: 'admin' },
  });
  return { id: admin.id, email: admin.email, password };
}

/** The Origin the admin api accepts in tests (WEB_PUBLIC_URL of setTestEnv). */
export const TEST_ORIGIN = 'http://localhost:5173';

/** Signs in on the admin api and returns the `admin_session=…` cookie pair. */
export async function adminLogin(
  app: INestApplication,
  email = 'admin@example.com',
  password = 'admin password 123',
): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/api/admin/login')
    .set('Origin', TEST_ORIGIN)
    .send({ email, password });
  if (res.status !== 200) throw new Error(`admin login failed with ${res.status}`);
  const cookie = cookieFrom(res.headers['set-cookie'] as unknown as string[], 'admin_session');
  if (!cookie) throw new Error('admin login set no admin_session cookie');
  return cookie;
}

/** Extracts `name=value` of a Set-Cookie header, for sending the cookie back. */
export function cookieFrom(setCookie: string[] | string | undefined, name: string): string | undefined {
  const list = Array.isArray(setCookie) ? setCookie : setCookie ? [setCookie] : [];
  const found = list.find((c) => c.startsWith(`${name}=`));
  return found?.split(';')[0];
}

/** Creates a user and signs in through the api; returns the learner access token. */
export async function loginAs(
  app: INestApplication,
  email = 'owner@example.com',
): Promise<{ userId: string; accessToken: string }> {
  const user = await createUser(email);
  const res = await request(app.getHttpServer()).post('/api/auth/login').send({ email: user.email, password: user.password });
  if (res.status !== 200) throw new Error(`login failed with ${res.status}`);
  return { userId: user.id, accessToken: res.body.accessToken as string };
}

/** Inserts a worker device for `userId` and returns its (test-only) plain device token. */
export async function createDeviceToken(userId: string, name = 'Mac mini'): Promise<{ deviceId: string; token: string }> {
  const token = randomBytes(32).toString('base64url');
  const device = await testPrisma().device.create({
    data: { id: uuidv7(), userId, name, tokenHash: createHash('sha256').update(token).digest('hex') },
  });
  return { deviceId: device.id, token };
}
