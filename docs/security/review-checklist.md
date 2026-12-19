# Security review checklist: apply to every merge

Copy this list into the PR description and tick each item, or write "n/a" with a reason. A PR that adds a route, table, permission or dependency needs a second look by the security agent (or a `/security-review` run) before it is merged. CI (`.github/workflows/security.yml`) covers secrets, dependency advisories and static analysis. This list covers what tools cannot see.

## 1. Authorisation (every new or changed route)
- [ ] The route declares exactly one of `@PublicRoute()`, `@SignedIn()`, `@Member()`, `@RequirePermission(key)`. `@PublicRoute()` is only for health, sign-in and device-key routes.
- [ ] The permission is the narrowest one that fits. New keys are added to `permissions.ts` and to the right roles only.
- [ ] Device-key routes call `DeviceKeyService.authenticate()` first and take the tenant **only** from the device, never from the body.
- [ ] Anything a device only *claims* (`cashierMembershipId`, `actorMembershipId`, `soldAt`, prices) is re-checked on the server. A mismatch becomes a review flag or a rejection, never silent trust.
- [ ] Sensitive actions (devices, staff, settings, refunds and voids, credit limits, ledger adjustments, day close) were considered for PIN sessions: should a PIN session be allowed (see R-01)?

## 2. Tenant isolation
- [ ] Every query on a tenant table filters by `organization_id` from `CurrentMember` or the device. Never from the request body.
- [ ] Every id from the URL, query or body (branch, product, customer, sale, membership, category) is looked up **with** the organization filter. Not found → 404, not 403.
- [ ] Branch ids are checked to belong to the shop (`assertBranchAccess` alone is not enough for all-branch members: see the inventory `assertBranch`).
- [ ] New child tables have `organization_id` and a composite FK `(organization_id, parent_id)` to `(organization_id, id)`.
- [ ] An e2e test calls the new route with another shop's token or ids and expects 404.

## 3. Idempotency and races
- [ ] Offline-capable writes carry a client UUID with `unique(organization_id, id)`. Same id and same content → `duplicate`; same id and different content → `rejected` or 409.
- [ ] Counters, balances and limits are updated in **one conditional SQL statement** or under `SELECT … FOR UPDATE`. Never read-then-write in JS (the PIN lockout bug, SEC-04).
- [ ] Rows are locked in a stable order (sorted ids) when touching several.

## 4. Money maths
- [ ] Decimal strings in and out. BigInt paisa or SQL NUMERIC inside. No `Number()`, `parseFloat` or `Double` for money (Semgrep rule `dtpos-no-number-for-money`).
- [ ] Rounding is half-up and stated, with the remainder handled (partial refunds, bill discount allocation).
- [ ] Results fit the column (`numeric(14,2)`); sums use a wider cast (SEC-11).
- [ ] The server recomputes totals; client totals are only compared.
- [ ] Refunds cannot exceed what was sold minus what was already refunded, line by line, under a lock.

## 5. Input limits
- [ ] Zod `strictObject` for bodies. Strings have `.max()`, arrays have `.max()`, numbers have bounds, ids use `z.uuid()`.
- [ ] Cursors and other opaque inputs are validated after decoding (SEC-10).
- [ ] A new large-body route is added to `LARGE_BODY_ROUTES` in `app.setup.ts` only if it really needs it.
- [ ] Search uses `ilike` with `escapeLike`. No `sql.raw` with user input.
- [ ] CSV export escapes `= + - @` (and tab or CR) with a leading `'` (M4 §8).

## 6. Secrets and auth material
- [ ] No secrets in code, tests, fixtures, logs, audit metadata or error messages. `.env` stays ignored.
- [ ] PINs, passwords and keys are hashed or encrypted (scrypt server-side; Keystore on the phone). Device keys are SHA-256 + timing-safe compare.
- [ ] Tokens: the access token lives in memory; the refresh token is in an HttpOnly cookie (web) or Keystore-encrypted (phone). Never in localStorage, logs or URLs.
- [ ] Cookie flags: `HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth/web`. State-changing cookie routes require the `X-Requested-With: dtpos-web` header and an allow-listed `Origin`.

## 7. Logging and audit
- [ ] Security-relevant changes write an `audit_logs` row **in the same transaction**: who, what, before and after (role, status, price, limits, refunds, ledger adjustments, day close, device).
- [ ] Unexpected errors are logged server-side with the request id; the client gets the generic 500 envelope.
- [ ] Nothing sensitive is logged on Android (`Log.*`); there is no OkHttp body logging in release.

## 8. Dependencies and build
- [ ] A new dependency is justified (first-party Nest package checked first, `apps/api/AGENTS.md`), maintained, licence-compatible, and pinned by the lockfile.
- [ ] `pnpm audit --prod --audit-level=high` is clean. Dependabot PRs are reviewed, not auto-merged.
- [ ] GitHub Actions come from trusted publishers. Workflows have `permissions:` set to the minimum.
- [ ] Android release: R8 on, `usesCleartextTraffic=false`, `allowBackup=false`, no new exported components without a permission.

## 9. Tests
- [ ] A regression test reproduces the attack for every security fix (`apps/api/test/security*.e2e-spec.ts`).
- [ ] The full suites pass: `pnpm test`, `pnpm test:e2e`, `./gradlew testDebugUnitTest`.
