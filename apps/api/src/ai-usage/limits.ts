/** Limits of online AI use (spec 013 research R3, R11, R12): what is allowed and what was used. */
import type { AiFeature, AiLimitKey, Prisma } from '@prisma/client';
import type { AppConfig } from '../common/config/config';
import { userScoped } from '../common/db/user-scoped';

export type Db = Prisma.TransactionClient;

/**
 * The account's own limit, else the default. `null` = no limit configured, the feature is off.
 * An account that was not turned on for AI has 0.
 */
export async function limitOf(db: Db, config: Pick<AppConfig, 'aiUsage'>, userId: string, key: AiLimitKey): Promise<number | null> {
  const configured = config.aiUsage.limits[key];
  if (configured === null) return null;
  const [user, own] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { aiEnabled: true } }),
    userScoped(db.aiUserLimit, userId).findFirst({ where: { key }, select: { value: true } }),
  ]);
  if (!user?.aiEnabled) return 0;
  return own?.value ?? configured;
}

/** Calls of the account on `day`, failed ones too (FR-004). */
export function callsOfUser(db: Db, userId: string, day: Date): Promise<number> {
  return userScoped(db.aiCall, userId).count({ where: { day } });
}

/** Calls of all users on `day`; operator calls are not counted. A system count, not user data. */
export function callsOfApp(db: Db, day: Date): Promise<number> {
  return db.aiCall.count({ where: { day, origin: 'user' } });
}

/** Distinct uses of `feature` the account had on `day`, without `exceptUseId` (a retry is one use). */
export async function otherUses(db: Db, userId: string, feature: AiFeature, day: Date, exceptUseId: string): Promise<number> {
  const uses = (await userScoped(db.aiCall, userId).findMany({
    where: { feature, day, useId: { not: exceptUseId } },
    select: { useId: true },
    distinct: ['useId'],
  })) as Array<{ useId: string }>;
  return uses.length;
}

/** Records that the account reached a limit on `day` (FR-026); once a day and limit. */
export async function markLimitDay(db: Db, userId: string, day: Date, key: AiLimitKey): Promise<void> {
  await db.aiLimitDay.createMany({ data: { userId, day, key }, skipDuplicates: true });
}
