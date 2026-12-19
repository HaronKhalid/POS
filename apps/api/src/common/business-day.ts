import { sql, type AnyColumn, type SQL } from 'drizzle-orm';

/**
 * Business days (ADR-011): a shop's day is the calendar date in `organizations.timezone`
 * (Asia/Karachi by default), never the server's or UTC date. A sale at 23:30 PKT on the 19th is a
 * sale of the 19th, although it is 18:30 UTC.
 */

/** YYYY-MM-DD of `at` in `timeZone`. */
export function localDate(at: Date, timeZone: string): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/** Adds days to a YYYY-MM-DD date (calendar arithmetic, no time zone involved). */
export function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Every date from `from` to `to`, both included. */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function weekdayOf(dateStr: string): (typeof WEEKDAYS)[number] {
  return WEEKDAYS[new Date(`${dateStr}T00:00:00Z`).getUTCDay()];
}

/** SQL: the instant local midnight of `dateStr` begins in `timeZone` (DST-safe, done by PostgreSQL). */
export const sqlDayStart = (dateStr: string, timeZone: string): SQL =>
  sql`((${dateStr}::date)::timestamp at time zone ${timeZone})`;

/** SQL: `column` falls on the local date `dateStr` (index-friendly range, not a cast of the column). */
export const sqlOnLocalDate = (
  column: SQL | AnyColumn,
  dateStr: string,
  timeZone: string,
): SQL =>
  sql`(${column} >= ${sqlDayStart(dateStr, timeZone)} and ${column} < ${sqlDayStart(addDays(dateStr, 1), timeZone)})`;

/** SQL: the local date of a timestamptz column. */
export const sqlLocalDate = (column: SQL | AnyColumn, timeZone: string): SQL =>
  sql`((${column} at time zone ${timeZone})::date)`;
