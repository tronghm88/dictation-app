import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { uuidv7 } from 'uuidv7';
import { DeviceLibraryError, listDevices, parseArgs, setServesLibrary } from '../../src/devices/device-library';
import {
  createDeviceToken,
  createUser,
  disconnectTestPrisma,
  setTestEnv,
  testPrisma,
  truncateAll,
} from './setup';

/** Spec 004 T020: `device:library` (contracts/setup-cli.md, research R11). */
describe('device:library CLI (spec 004 US1)', () => {
  beforeAll(() => setTestEnv());
  afterAll(async () => {
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  it('turns serving the library on and off, with one audit row each (actor cli)', async () => {
    const u = await createUser('owner@example.com');
    const d = await createDeviceToken(u.id);
    expect(await setServesLibrary(testPrisma(), d.deviceId, true)).toBe(`library on ${d.deviceId}`);
    expect((await testPrisma().device.findUniqueOrThrow({ where: { id: d.deviceId } })).servesLibrary).toBe(true);
    expect(await setServesLibrary(testPrisma(), d.deviceId, false)).toBe(`library off ${d.deviceId}`);
    expect((await testPrisma().device.findUniqueOrThrow({ where: { id: d.deviceId } })).servesLibrary).toBe(false);

    const audit = await testPrisma().auditEvent.findMany({ where: { kind: 'device_library' }, orderBy: { at: 'asc' } });
    expect(audit.map((a) => [a.outcome, a.detail])).toEqual([
      ['on', { actor: 'cli', deviceId: d.deviceId, enabled: true }],
      ['off', { actor: 'cli', deviceId: d.deviceId, enabled: false }],
    ]);
    expect(audit[0]).toMatchObject({ adminId: null, targetUserId: u.id, targetEmailMasked: 'o***@example.com' });
    expect(JSON.stringify(audit)).not.toContain('owner@example.com');
  });

  it('lists not-revoked devices with masked owner emails and the library flag', async () => {
    const u = await createUser('owner@example.com');
    const keep = await createDeviceToken(u.id, 'Mac mini');
    const gone = await createDeviceToken(u.id, 'Old laptop');
    await testPrisma().device.update({ where: { id: gone.deviceId }, data: { revokedAt: new Date() } });
    await setServesLibrary(testPrisma(), keep.deviceId, true);

    const lines = await listDevices(testPrisma());
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(keep.deviceId);
    expect(lines[0]).toContain('Mac mini');
    expect(lines[0]).toContain('o***@example.com');
    expect(lines[0]).toContain('shared: no');
    expect(lines[0]).toContain('library: yes');
    expect(lines[0]).not.toContain('owner@example.com');
  });

  it('refuses an unknown, malformed or revoked id and writes no audit row', async () => {
    const u = await createUser('owner@example.com');
    const d = await createDeviceToken(u.id);
    await testPrisma().device.update({ where: { id: d.deviceId }, data: { revokedAt: new Date() } });
    for (const id of [uuidv7(), 'nope', d.deviceId]) {
      await expect(setServesLibrary(testPrisma(), id, true)).rejects.toThrow(DeviceLibraryError);
    }
    expect(await testPrisma().auditEvent.count()).toBe(0);
    expect((await testPrisma().device.findUniqueOrThrow({ where: { id: d.deviceId } })).servesLibrary).toBe(false);
  });

  it('exits with 1 and a message for an unknown device (command line)', () => {
    const run = spawnSync(
      process.execPath,
      ['-r', 'ts-node/register/transpile-only', 'src/devices/device-library.ts', '--id', uuidv7()],
      { cwd: path.resolve(__dirname, '../..'), env: { PATH: process.env.PATH, DATABASE_URL: process.env.DATABASE_URL }, encoding: 'utf8' },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('device:library failed: device not found or revoked');
  });

  it('parses the arguments', () => {
    expect(parseArgs(['--list'])).toEqual({ list: true });
    expect(parseArgs(['--id', 'abc', '--off'])).toEqual({ id: 'abc', off: true });
    expect(parseArgs(['--id=abc'])).toEqual({ id: 'abc', off: false });
    expect(() => parseArgs([])).toThrow(/Usage/);
  });
});
