# Roadmap (solo, fast-track)

Scope is per [ADR-001](adr/001-mvp-scope-and-modular-monolith.md). Each milestone is a working vertical slice.

| # | Milestone | Outcome | Status |
|---|---|---|---|
| 0 | Foundation | Monorepo, API health endpoint, error envelope, CI, Docker Postgres, ADRs | ✅ Done (API) · ⏳ Android shell needs Android Studio |
| 1 | Identity & tenancy | Owner email signup, shop + branch, roles/permissions, cashier invite + PIN, device registration, cross-tenant tests | ✅ API done ([docs](api/identity.md)) · email verification / password reset pending an email provider |
| 2 | Products & scanner | Product CRUD, local Room cache, CameraX/ML Kit scan, unknown-barcode quick create, sell-by-amount | ✅ Server + Android (search, camera scan, offline catalogue) |
| 3 | Offline-first checkout | Cart, decimal-safe totals, cash sale stored locally, outbox, idempotent sync, stock movements | ✅ Server + Android (cash checkout, outbox, exactly-once upload) · needs a real-phone trial |
| 4 | Receipts & printing + M4 contract | Receipt view/share, ESC/POS Bluetooth printing, hardware matrix | ✅ Server: [M4 API](api/m4.md): phone+PIN, web cookie sessions, khata/udhaar, cash book, day close, refunds/voids, sync push, reports, receipt settings · printing is client-side |
| 5 | Stock & reports | Adjustments, low stock, daily summary, sales by cashier, gross profit | |
| 6 | Subscriptions | Plans/entitlements, trial, manual payment activation, admin endpoints, RLS | |
| 7 | Pilot | 5–10 shops, Play Store release, backups + tested restore | |

**In parallel (non-code):** interview 5 shopkeepers (scratchpad §43) before Milestone 2 ends; buy test printers + low-end phone.

## Deferred
Super-admin web · SMS OTP · payment gateway · iOS.
