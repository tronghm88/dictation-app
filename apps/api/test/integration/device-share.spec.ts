import { uuidv7 } from 'uuidv7';
import { DeviceShareError, listDevices, parseArgs, setShared } from '../../src/devices/device-share';
import {
  createDeviceToken,
  createUser,
  disconnectTestPrisma,
  setTestEnv,
  testPrisma,
  truncateAll,
} from './setup';

describe('device:share CLI (spec 003 FR-040)', () => {
  beforeAll(() => setTestEnv());
  afterAll(async () => {
    await disconnectTestPrisma();
  });
  beforeEach(async () => {
    await truncateAll();
  });

  it('lists not-revoked devices with masked owner emails', async () => {
    const u = await createUser('owner@example.com');
    const keep = await createDeviceToken(u.id, 'Mac mini');
    const gone = await createDeviceToken(u.id, 'Old laptop');
    await testPrisma().device.update({ where: { id: gone.deviceId }, data: { revokedAt: new Date() } });

    const lines = await listDevices(testPrisma());
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(keep.deviceId);
    expect(lines[0]).toContain('o***@example.com');
    expect(lines[0]).toContain('shared: no');
    expect(lines[0]).not.toContain('owner@example.com');
  });

  it('marks and unmarks a device', async () => {
    const u = await createUser('owner@example.com');
    const d = await createDeviceToken(u.id);
    expect(await setShared(testPrisma(), d.deviceId, true)).toBe(
      `shared ${d.deviceId} (owner o***@example.com)`,
    );
    expect((await testPrisma().device.findUniqueOrThrow({ where: { id: d.deviceId } })).isShared).toBe(true);
    expect(await setShared(testPrisma(), d.deviceId, false)).toBe(`not shared ${d.deviceId}`);
    expect((await testPrisma().device.findUniqueOrThrow({ where: { id: d.deviceId } })).isShared).toBe(false);
  });

  it('refuses an unknown, malformed or revoked id', async () => {
    const u = await createUser('owner@example.com');
    const d = await createDeviceToken(u.id);
    await testPrisma().device.update({ where: { id: d.deviceId }, data: { revokedAt: new Date() } });
    for (const id of [uuidv7(), 'nope', d.deviceId]) {
      await expect(setShared(testPrisma(), id, true)).rejects.toThrow(DeviceShareError);
    }
  });

  it('parses the arguments', () => {
    expect(parseArgs(['--list'])).toEqual({ list: true });
    expect(parseArgs(['--id', 'abc', '--off'])).toEqual({ id: 'abc', off: true });
    expect(parseArgs(['--id=abc'])).toEqual({ id: 'abc', off: false });
    expect(() => parseArgs([])).toThrow(/Usage/);
  });
});
