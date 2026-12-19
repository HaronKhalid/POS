# Threat model — Digital Takhleeq POS

**Date:** 2026-12-19 · **Scope:** API (Milestones 0–3), Android app v0.1, planned M4 (`docs/api/m4-contract.md`) and the web owner portal.
**Method:** assets → actors → trust boundaries → STRIDE per component → ranked risks. The findings came from reading the code and from scripted attacks against a locally running API, on a throwaway database with synthetic data only (see "Findings log").

## 1. Assets

| Asset | Why it matters | Where it lives |
|---|---|---|
| Sales and money records (sales, payments, the cash book and day closes from M4) | The shop's income and its tax evidence. Tampering hides theft. | `sales*`, `cash_entries`, `day_closes` |
| Udhaar (khata) balances (M4) | Money customers owe. Changing them is direct theft. | `customers.balance`, `customer_ledger` |
| Stock and costs | Shrinkage, profit figures. Cost is commercially sensitive. | `inventory_balances`, `stock_movements`, `products.purchase_cost` |
| Owner accounts (email + password) | Full control of every shop the owner has | `users.password_hash` (scrypt) |
| Staff PINs (4–6 digits) | Identity at the counter, and attribution of every sale | `memberships.pin_hash` (server); PBKDF2 verifier on the phone |
| Device keys | Let a phone upload sales and pull the catalogue without anyone signed in | Server stores SHA-256 only; the phone stores it AES-GCM encrypted with a Keystore key |
| Access and refresh tokens | Sessions | Server: refresh token families in PostgreSQL. Clients: memory or Keystore-encrypted |
| JWT signing secret, DB credentials, backups | Compromise of any one of them compromises every tenant | Server environment, backup storage |
| Tenant isolation | One shop must never see or change another shop's data | Every query filters by `organization_id`, plus composite foreign keys |
| Play Store signing key (later) | Lets someone push a malicious app update to every shop | Play App Signing + an upload key |

## 2. Actors

| Actor | Capability | Typical goal |
|---|---|---|
| **Dishonest cashier** | A valid PIN, physical access to the counter phone, knows the other cashiers | Skim cash, give away udhaar, hide refunds, sign in as a colleague, reach the owner's screens |
| **Dishonest manager** | Manager role: prices, stock adjustments, staff PIN reset, refunds (M4) | Fake refunds and stock write-offs, impersonate cashiers, manipulate the cash book |
| **Stolen or lost phone** | Device key, cached catalogue, offline PIN verifiers, unsynced sales. Root possible. | Sign in, sell or refund, brute-force PINs, pull the catalogue |
| **Rival shop on the platform** (cross-tenant attacker) | A valid owner account in another shop | Read or change another shop's data, poison shared data, deny service |
| **Network attacker on shop Wi-Fi** | Sniff and modify traffic, run a rogue AP or DNS | Steal tokens or the owner's password, modify uploads |
| **Credential stuffer / internet attacker** | Leaked password lists, many IPs, scripted HTTP | Take over owner accounts, enumerate users, cause DoS |
| **Malicious or compromised platform insider** | DB, server or backup access, CI and GitHub access | Read all tenants' data, alter records, push a backdoor |
| **Supply-chain attacker** | A poisoned npm, Gradle or GitHub Action dependency | Code execution in CI, on the server, or in the app |

## 3. Trust boundaries

```
[Customer] → [Cashier at counter] → (Android app ─ Room DB ─ Keystore) ──TLS──▶ [Reverse proxy (Caddy)] ─▶ [NestJS API] ─▶ [PostgreSQL]
                                                                               ▲                              │
[Owner browser: web portal] ─────────────────────────TLS (cookie + bearer)─────┘                       [Encrypted backups, off-site]
[Developer laptop] ─▶ [GitHub repo + Actions] ─▶ [Server deploy] ; [Play Console]
```

1. **Phone ↔ API:** everything from the phone is untrusted: totals, prices, `cashierMembershipId`, `soldAt`, and in M4 `actorMembershipId`. The server recomputes and flags.
2. **Device key ↔ person:** a device key proves *which phone*, never *which person*. Person-level authority needs a PIN session (bearer) or is only *claimed* in a payload (sales, and M4 sync push), so it must be flagged, not trusted.
3. **Tenant ↔ tenant:** enforced in the API (AccessGuard, `organization_id` filters) and in the schema (composite `(organization_id, id)` foreign keys). There is no row-level security in PostgreSQL yet (defence in depth, see R-12).
4. **Browser ↔ API (M4):** cookie-based refresh introduces CSRF and CORS concerns.
5. **Server ↔ operators:** SSH, DB, backups, CI secrets.

## 4. STRIDE per component

| Component | S (spoofing) | T (tampering) | R (repudiation) | I (information disclosure) | D (denial of service) | E (elevation of privilege) |
|---|---|---|---|---|---|---|
| Auth (password) | Credential stuffing → 10/min/IP throttle, scrypt; no MFA yet | — | Logins are not audited (R-10) | `register` says an email is taken (accepted, R-11) | Throttle key is the proxy IP unless `TRUST_PROXY` is set (fixed: SEC-05) | — |
| PIN sign-in | 4-digit PIN brute force (lockout 5/15 min; parallel bypass **fixed**: SEC-04) | — | `membership.pin_locked` audited | Staff list is visible to anyone holding the device key (by design) | Anyone with the device key can lock out a cashier (accepted) | Owner PIN on a phone = owner session in that shop (SEC-01, needs design) |
| Tokens | alg:none, tampering and HS512 confusion all refused (tested) | — | — | — | — | Revoked phone's PIN session kept working (**fixed**: SEC-03); PIN session reached other shops (**fixed**: SEC-02) |
| Devices | Device key = bearer secret. SHA-256 stored, timing-safe compare. | — | Registration and revocation audited | — | Malformed key → 500 (**fixed**: SEC-09) | — |
| Sale upload | `cashierMembershipId` is only a claim (any member, no flag for owner attribution; R-07) | Totals recomputed; other shops' products, other devices' prefixes and replays all refused (tested) | Payload hash kept; idempotent | — | 413 on legitimate large batches (**fixed**: SEC-08); summary overflow 500 (**fixed**: SEC-11); stock numeric overflow possible from a malicious device (R-09) | Backdated `soldAt` not flagged (R-08) |
| Catalogue | — | Price changes audited | `product.price_changed` audited | Cost hidden from cashiers and devices (tested) | Crafted cursor → 500 (**fixed**: SEC-10) | — |
| Inventory | — | Another shop's or a made-up branch id reached the stock tables (**fixed**: SEC-06) | Adjustments keep their actor and payload hash | — | — | Manager can write stock off at will (by role design; review via reports) |
| Members | — | — | Role, status and PIN-reset changes audited | — | — | Escalation rules hold (tested: cashier → manager, manager → manager, editing self or owner). Manager can reset a cashier's PIN and then sign in as them (R-06). |
| HTTP layer | — | — | — | `X-Powered-By`, no security headers (**fixed**: SEC-07) | Body limits, deep JSON (fine) | — |
| Android | Offline PIN verifier: 4 digits is brute-forceable on a rooted phone (R-04) | Room DB is plaintext on rooted phones (sales history; no secrets) | — | Screenshots of PIN, setup and sales screens (**fixed**: FLAG_SECURE, SEC-12); cleartext HTTP on Android 8.x release builds (**fixed**: SEC-13) | — | — |
| Infra | Docker Postgres was bound to 0.0.0.0 in local dev (**fixed**: SEC-14) | Backups must be encrypted and checksummed | — | — | — | Insider with DB access: no RLS, no field encryption (R-12) |

## 5. Top risks, ranked (after the fixes in this review)

| # | Risk | Likelihood × impact | Status |
|---|---|---|---|
| R-01 | **A PIN session is a full session.** An owner or manager who sets a PIN for counter switching makes a 4–6 digit PIN plus the phone equivalent to their password within that shop: they can register devices, manage staff and change prices. Now bounded to the device's shop and killed by device revocation (SEC-02, SEC-03). | High | **Needs design:** step-up. PIN sessions should not get `devices.manage`, `employees.*`, `branches.manage`, `organization.settings.manage`, `subscription.manage` or `reports.view_profit`; those need a password session. Or require 6-digit PINs for owner and manager. |
| R-02 | M4 `/device/sync/push` trusts `actorMembershipId` from a device key. A cashier's phone can record cash-outs, ledger payments and customer upserts in the owner's name. | High | Needs design (see the M4 review in the final report) |
| R-03 | M4 refunds and voids by managers: the classic POS fraud path (sell, refund to cash, pocket it). | High | Needs design: limits, reasons, owner notification, report |
| R-04 | A stolen, rooted phone: decrypt the PIN verifier through the Keystore oracle, then brute-force a 4-digit PIN offline (10⁴ × 60k PBKDF2 ≈ seconds on a GPU, a few minutes on a CPU). The PIN then works online too (until the device is revoked). | Medium | Accepted, with mitigations: revoke the device (now kills sessions), 6-digit PINs for owner and manager |
| R-05 | No MFA for owners. The platform admin console must not ship without TOTP. | Medium | Planned (M4 §10) |
| R-06 | A manager resets a cashier's PIN and sells as them. | Medium | Audited (`pinReset: true`). Recommend showing "PIN reset by X" to the owner and requiring the cashier to change it. |
| R-07 | A device can attribute an uploaded sale to any member, the owner included, without that member's PIN. | Low–Medium | Recommend flagging `attributed_without_session` when the member never PIN-signed-in on that device |
| R-08 | `soldAt` far in the past is accepted unflagged (manipulates closed days and reports in M4). | Medium (M4) | Recommend flag `backdated` (before device registration, or older than N days) |
| R-09 | Stock quantity overflow (numeric(14,3)) after many maximum-quantity uploads from a hostile device → 500 on that product. | Low | Accepted; cap the quantity per sale line (for example 10⁶) |
| R-10 | Successful and failed password logins, refresh-token reuse and device-key failures are not audited. | Medium (forensics) | Recommend `auth.login_failed` and similar events, with IP |
| R-11 | Email enumeration via `register` (409). | Low | Accepted until email verification exists |
| R-12 | No PostgreSQL row-level security. A single missed `organization_id` filter = cross-tenant leak. | Medium | Mitigated by the AccessGuard, composite FKs, IDOR e2e tests and the review checklist. RLS is a later hardening step. |

## 6. Findings log (this review)

The SEC ids match the regression tests in `apps/api/test/security.e2e-spec.ts` and `apps/api/src/app.setup.spec.ts`, and `ApiUrlPolicyTest.kt` on Android. See the final report for the full table with severities.

## 7. What the review verified as sound (attacks that failed)
- Cross-tenant IDOR on every route with an id: 23 probes (org, branch, member, device, product, inventory, sales, adjustments), all 404.
- Mass assignment: `strictObject` on every body. Unknown fields → 400. The `owner` role can never be granted.
- Privilege escalation: cashier → manager routes 403. A manager cannot create a manager, edit themselves or the owner, or change shop settings.
- JWT: `alg:none`, payload tampering, weak secret guessing and HS512 confusion all 401. `iss`, `aud` and `exp` are present and checked.
- Refresh-token race: 5 parallel refreshes of one token → exactly 1 success, and the family is revoked on reuse.
- Sale tampering: negative quantities, totals mismatch, another shop's product, another device's receipt prefix and replay with an altered payload are all rejected. 3 parallel uploads of one sale → 1 accepted, 2 duplicates.
- SQL injection and LIKE wildcards in `q`: parameterised and escaped. A body over 100 kB on ordinary routes → 413. 40k-deep JSON → no crash. `__proto__` → 400.
- Login timing: known email vs unknown email, 439 ms vs 449 ms (no usable difference).
- `X-Forwarded-For` spoofing does not change the throttle bucket (trust proxy is off by default).
- CORS: no `Access-Control-Allow-Origin` is sent to foreign origins.
