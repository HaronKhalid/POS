import { and, eq, sql } from 'drizzle-orm';
import { localDate } from '../../common/business-day.js';
import type { DbOrTx, Tx } from '../../db/database.js';
import { branches, dayCloses, organizations } from '../../db/schema.js';

/**
 * Cash-affecting writes (sales, cash entries, customer payments, refunds) take the branch row
 * FOR SHARE; a day close takes it FOR UPDATE. So a close never computes its expected cash while
 * such a write is half done, and a write that commits after the close sees it (flag after_close).
 * Lock order everywhere: sale row → branch → inventory balances (product id order) → organization → customer.
 */
export async function lockBranchShared(
  tx: Tx,
  organizationId: string,
  branchId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(
      and(
        eq(branches.id, branchId),
        eq(branches.organizationId, organizationId),
      ),
    )
    .for('share');
  return rows.length > 0;
}

export async function lockBranchExclusive(
  tx: Tx,
  organizationId: string,
  branchId: string,
): Promise<boolean> {
  const rows = await tx
    .select({ id: branches.id })
    .from(branches)
    .where(
      and(
        eq(branches.id, branchId),
        eq(branches.organizationId, organizationId),
      ),
    )
    .for('update');
  return rows.length > 0;
}

export async function orgTimezone(
  db: DbOrTx,
  organizationId: string,
): Promise<string> {
  const [org] = await db
    .select({ timezone: organizations.timezone })
    .from(organizations)
    .where(eq(organizations.id, organizationId));
  return org?.timezone ?? 'Asia/Karachi';
}

export async function isDayClosed(
  db: DbOrTx,
  organizationId: string,
  branchId: string,
  businessDate: string,
): Promise<boolean> {
  const rows = await db
    .select({ one: sql<number>`1` })
    .from(dayCloses)
    .where(
      and(
        eq(dayCloses.organizationId, organizationId),
        eq(dayCloses.branchId, branchId),
        eq(dayCloses.businessDate, businessDate),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

/** Adds `after_close` when the business day of `at` is already closed for the branch. */
export async function afterCloseFlag(
  db: DbOrTx,
  organizationId: string,
  branchId: string,
  at: Date,
  timeZone: string,
  flags: Set<string>,
): Promise<void> {
  if (await isDayClosed(db, organizationId, branchId, localDate(at, timeZone)))
    flags.add('after_close');
}

/** How far a device clock may run ahead before an entry is flagged `clock_skew`. */
export const CLOCK_SKEW_MS = 5 * 60_000;
