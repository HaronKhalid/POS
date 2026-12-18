# ADR-009: Data access, authentication and access control libraries

**Date:** 2026-12-18 · **Status:** Accepted

## Decision
- **Data access:** Drizzle ORM (v1) through Nest's first-party `@nestjs/drizzle`, `node-postgres` driver. SQL-like queries make row locks (`FOR UPDATE`), conditional updates and tenant filters explicit, which matters for sales and stock. Migrations are generated SQL in `apps/api/drizzle/`, reviewed and committed, and applied as a release step (`pnpm db:migrate`), never at startup.
- **Authentication:** `@nestjs/authentication` (first-party). JWT access tokens (15 min, HS256, issuer/audience checked) plus rotating refresh tokens (30 days, 90-day family limit) stored in PostgreSQL (`PgRefreshTokenStore`); reuse of a spent refresh token revokes the family. scrypt password hashing (`PasswordHasher`). The store passes the package's own contract suite, including concurrency cases.
- **Access control:** our own global `AccessGuard`, **deny-by-default**: every route declares `@PublicRoute()`, `@SignedIn()`, `@Member()` or `@RequirePermission(key)`, else 403. Tenant scope comes only from the `:organizationId` route param checked against the caller's membership in the database on every request; non-members get 404. Permission keys live in `src/access/permissions.ts` and are synced to the database at startup.
- **Device keys:** `dtd_<deviceId>_<secret>`, SHA-256 of the secret stored, constant-time compare. Used only for device-level routes (`/device`, `/auth/pin-login`).
- **Rate limiting:** `@nestjs/throttler`, global 120/min/IP, 10/min/IP on sign-in routes; runs before authentication.

## Alternatives
Prisma (heavier client, less explicit locking); Passport + `@nestjs/jwt` (more hand-assembly); `@nestjs/authorization` policies (fits record-level ownership; our model is permission keys per tenant membership, so a single guard is simpler).

## Consequences
- Every new route must pick an access rule; forgetting fails closed.
- Roles and permissions are never in tokens: a role change or disabled membership applies on the next request.
- Disabling or re-roling an employee revokes their refresh tokens; an already-issued access token keeps working for at most 15 minutes, but tenant routes re-check membership on each request, so a disabled member is refused immediately.
