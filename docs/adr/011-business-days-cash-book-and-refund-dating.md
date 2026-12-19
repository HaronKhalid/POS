# ADR-011: Business days, the cash book and when refunds count

**Date:** 2026-12-19 · **Status:** Accepted

## Context
The cash book, day close, dashboard and reports all group money by day and hour. The server runs in UTC, and the shops are in Pakistan (UTC+5, no DST today). Offline phones upload late. Refunds happen after the sale, sometimes on another day.

## Decision
- **A business day is the calendar date in `organizations.timezone`** (default `Asia/Karachi`). A sale at 23:30 PKT belongs to that date, even though it is 18:30 UTC. PostgreSQL does the conversion (`(date::timestamp at time zone tz)` gives the day's bounds; the queries use index-friendly ranges).
- **Sales** count on their `soldAt` (device time). **Cash entries and khata entries** count on their `occurredAt`. **Refunds and voids** count on the day they are made (`created_at`):
  - In the cash book, cash refunds are money out of the drawer that day.
  - In reports, refunds are "returns" of that day, attributed to the original sale's cashier and branch.
  - Voided sales never count as sales.
- **The cash book counts only drawer money.** Bank-sourced entries and non-cash customer payments are listed, but they don't change `expectedInDrawer`. Formula:
  `opening + cash sales + udhaar received in cash + owner added + other in − expenses − supplier payments − owner drawings − other out − udhaar lent in cash − cash refunds`
  `opening` is the latest earlier close's `leftInDrawer`.
- **Day close.**
  - Cash writes (sales, cash entries, khata entries, refunds) take the branch row `FOR SHARE`. A close takes it `FOR UPDATE`, then recomputes `expected`.
  - So no write is half-counted, and a write that commits after a close sees it and is flagged `after_close`. It is accepted, because offline phones can be late.
  - A unique key `(organization, branch, date)` ensures exactly one close per day.

## Consequences
- Late offline uploads change past cash books. Their flags (`after_close`) make them visible, and the close keeps its recorded `expected`.
- Changing a shop's timezone would re-bucket history. The timezone is not editable yet.
