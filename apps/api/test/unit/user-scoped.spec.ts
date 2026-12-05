import { requireUserId, scopedWhere, userScoped, UserScopeError } from '../../src/common/db/user-scoped';

/** Fake Prisma model delegate that records the arguments of every call. */
function fakeDelegate() {
  const calls: Array<{ method: string; args: unknown }> = [];
  const record =
    (method: string) =>
    async (args?: Record<string, unknown>): Promise<unknown> => {
      calls.push({ method, args });
      return method === 'count' ? 0 : [];
    };
  return {
    calls,
    findMany: record('findMany'),
    findFirst: record('findFirst'),
    count: record('count'),
    updateMany: record('updateMany'),
    deleteMany: record('deleteMany'),
    create: record('create'),
  };
}

describe('user-scoped repository helper (Principle III)', () => {
  it.each([undefined, null, '', '   ', 42])('requireUserId throws for %p', (value) => {
    expect(() => requireUserId(value)).toThrow(UserScopeError);
  });

  it('scopedWhere throws when the query has no userId', () => {
    expect(() => scopedWhere(undefined as unknown as string, { name: 'x' })).toThrow(UserScopeError);
  });

  it('scopedWhere rejects a where clause with a different userId', () => {
    expect(() => scopedWhere('u1', { userId: 'u2' })).toThrow(UserScopeError);
  });

  it('userScoped throws before any query when userId is missing', () => {
    const d = fakeDelegate();
    expect(() => userScoped(d, '')).toThrow(UserScopeError);
    expect(d.calls).toHaveLength(0);
  });

  it('adds userId to every read, update and delete', async () => {
    const d = fakeDelegate();
    const repo = userScoped(d, 'u1');
    await repo.findMany({ where: { name: 'Mac' }, orderBy: { createdAt: 'desc' } });
    await repo.findFirst({ where: { id: 'd1' } });
    await repo.findMany();
    await repo.count();
    await repo.updateMany({ where: { id: 'd1' }, data: { name: 'x' } });
    await repo.deleteMany({ where: { id: 'd1' } });
    expect(d.calls).toEqual([
      { method: 'findMany', args: { where: { name: 'Mac', userId: 'u1' }, orderBy: { createdAt: 'desc' } } },
      { method: 'findFirst', args: { where: { id: 'd1', userId: 'u1' } } },
      { method: 'findMany', args: { where: { userId: 'u1' } } },
      { method: 'count', args: { where: { userId: 'u1' } } },
      { method: 'updateMany', args: { where: { id: 'd1', userId: 'u1' }, data: { name: 'x' } } },
      { method: 'deleteMany', args: { where: { id: 'd1', userId: 'u1' } } },
    ]);
  });

  it('sets userId on create and refuses a different one', async () => {
    const d = fakeDelegate();
    const repo = userScoped(d, 'u1');
    await repo.create({ data: { name: 'Mac' } });
    expect(d.calls[0]).toEqual({ method: 'create', args: { data: { name: 'Mac', userId: 'u1' } } });
    expect(() => repo.create({ data: { name: 'Mac', userId: 'u2' } })).toThrow(UserScopeError);
  });
});
