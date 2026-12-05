/**
 * User-scoped repository helper (Principle III). Every query on a business table must carry the
 * signed-in user's id. `userScoped(prisma.device, userId)` returns a small wrapper that adds
 * `userId` to every `where` and to every `create`, and throws when `userId` is missing.
 */

export class UserScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserScopeError';
  }
}

export function requireUserId(userId: unknown): string {
  if (typeof userId !== 'string' || userId.trim() === '') {
    throw new UserScopeError('userId is required for every user-scoped query (Principle III)');
  }
  return userId;
}

type Where = Record<string, unknown>;

/** Returns `where` with `userId` set; refuses a `where` that names a different user. */
export function scopedWhere<W extends Where>(userId: string, where?: W): W & { userId: string } {
  const id = requireUserId(userId);
  if (where && where.userId !== undefined && where.userId !== id) {
    throw new UserScopeError('where.userId does not match the scoped userId');
  }
  return { ...(where ?? ({} as W)), userId: id };
}

/* eslint-disable @typescript-eslint/no-explicit-any -- generic wrapper over Prisma model delegates */
type Method = (args: any) => any;
/* eslint-enable @typescript-eslint/no-explicit-any */

/** The subset of a Prisma model delegate that can be scoped by a `userId` column. */
export interface ScopableDelegate {
  findMany: Method;
  findFirst: Method;
  count: Method;
  updateMany: Method;
  deleteMany: Method;
  create: Method;
}

type Arg<M extends Method> = NonNullable<Parameters<M>[0]>;
type ScopedArgs<M extends Method> = Omit<Arg<M>, 'where'> & { where?: Where };

export function userScoped<D extends ScopableDelegate>(delegate: D, userId: string) {
  const id = requireUserId(userId);
  const withWhere = (args: { where?: Where } | undefined): Record<string, unknown> => ({
    ...(args ?? {}),
    where: scopedWhere(id, args?.where),
  });

  return {
    userId: id,
    findMany: (args?: ScopedArgs<D['findMany']>): ReturnType<D['findMany']> => delegate.findMany(withWhere(args)),
    findFirst: (args?: ScopedArgs<D['findFirst']>): ReturnType<D['findFirst']> => delegate.findFirst(withWhere(args)),
    count: (args?: ScopedArgs<D['count']>): ReturnType<D['count']> => delegate.count(withWhere(args)),
    updateMany: (args: ScopedArgs<D['updateMany']>): ReturnType<D['updateMany']> =>
      delegate.updateMany(withWhere(args)),
    deleteMany: (args?: ScopedArgs<D['deleteMany']>): ReturnType<D['deleteMany']> =>
      delegate.deleteMany(withWhere(args)),
    create: (args: Omit<Arg<D['create']>, 'data'> & { data: Record<string, unknown> }): ReturnType<D['create']> => {
      if (args.data.userId !== undefined && args.data.userId !== id) {
        throw new UserScopeError('data.userId does not match the scoped userId');
      }
      return delegate.create({ ...args, data: { ...args.data, userId: id } });
    },
  };
}
