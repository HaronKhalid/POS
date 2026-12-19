# Architecture Decision Records

One short record per significant decision. Status: Proposed → Accepted → Superseded.

| ADR | Decision | Status |
|---|---|---|
| [001](001-mvp-scope-and-modular-monolith.md) | MVP = Android app + one NestJS modular-monolith API | Accepted |
| [002](002-native-kotlin-android.md) | Native Kotlin + Jetpack Compose for the POS client | Accepted |
| [003](003-postgresql-shared-database-tenancy.md) | PostgreSQL, shared database, `organization_id` tenancy | Accepted |
| [004](004-authentication-and-cashier-pin.md) | Email + password for owners; PIN switching for cashiers | Accepted |
| [005](005-offline-first-checkout.md) | Offline-first checkout: local sale → outbox → idempotent sync | Accepted |
| [006](006-money-and-quantity-precision.md) | Money as integer paisa (device) / NUMERIC (server) | Accepted |
| [007](007-receipt-numbering.md) | Receipt numbers = branch + device + per-device sequence | Accepted |
| [008](008-inventory-costing.md) | Weighted-average inventory costing | Accepted |
| [009](009-data-access-auth-and-access-control.md) | Drizzle, @nestjs/authentication, deny-by-default access guard | Accepted |
| [010](010-udhaar-ledger-and-balances.md) | Udhaar ledger: append-only rows, balance maintained in the same transaction | Accepted |
| [011](011-business-days-cash-book-and-refund-dating.md) | Business days in the shop timezone; cash book; refunds count when made | Accepted |

Template: Context · Decision · Alternatives · Consequences · Date/Status.
