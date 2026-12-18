import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

/** The injected database (`@InjectDrizzle()`). */
export type Database = NodePgDatabase;

/** A transaction handle (`db.transaction(async (tx) => ...)`). */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Either the database or a transaction: for helpers that may run inside one. */
export type DbOrTx = Database | Tx;

/** True for PostgreSQL unique violations (23505), walking Drizzle's wrapped errors. */
export function isUniqueViolation(
  error: unknown,
  constraint?: string,
): boolean {
  for (
    let e = error as
      { code?: string; constraint?: string; cause?: unknown } | undefined;
    e;
    e = e.cause as typeof e
  ) {
    if (e.code === '23505')
      return constraint ? e.constraint === constraint : true;
  }
  return false;
}
