# Milestone 4 contract: shared by the backend, Android and web agents

The UI designs are in `UI/` (repo root): the mobile app PDF has 19 screens, the web PDF has 6. This file fixes the **API shapes and rules** that all three tracks build against, so they can work in parallel. The backend implements exactly this; the clients call exactly this. A change needs an entry in the "Contract changes" log at the bottom.

Existing endpoints and rules still apply: `docs/api/identity.md`, `catalog.md`, `sales-inventory.md`.

**General rules**
- Money and quantities are decimal strings. No floats anywhere.
- The tenant comes from `:organizationId` and is checked against the caller's membership, or from the device key.
- Every write that a device can make **offline** carries a client-generated UUID and is **idempotent**:
  - Same id and same content: the original result comes back as `duplicate`.
  - Same id, different content: `rejected`.
- Offline facts are accepted with review **flags**, never silently dropped (ADR-005).
- Error envelope: `{error:{code,message,requestId,details}}`.

## 1. Design tokens (for both clients)

| Token | Value | Use |
|---|---|---|
| `green-900` | `#0B3D2E` | Headers, web sidebar, "cash in drawer" card |
| `green-700` / primary | `#0F6E56` | Primary buttons, active nav, positive numbers |
| `green-100` | `#E3F1EA` | Selected chips, icon tiles, OK badges |
| `amber-500` | `#E3A72F` | Logo tile, avatar |
| `amber-100` | `#FBF0DC` | Udhaar card, warnings, change-to-return |
| `red-700` | `#B42318` | Money out, "to get", refunds, errors |
| `red-100` | `#FDE8E6` | Out-of-stock and alert banners |
| `blue-100` / `blue-800` | `#E4EEF9` / `#1D4E89` | "Waiting to sync" badges |
| `bg` | `#F3F4F1` | App background |
| `surface` | `#FFFFFF` | Cards, radius 16, 1px border `#E4E6E1` |
| `ink` / `ink-2` | `#111A16` / `#5E6B64` | Text / secondary text |

**Type:** numbers and headings use a geometric grotesk (Space Grotesk, bundled, OFL). Body text uses Inter (OFL). Large money: 32–40sp bold. Receipts are monospace.

**Mobile nav:** Home · Sales · **Scan** (raised centre button) · Khata · More.
**Web nav:** Dashboard, Sales, Sales analysis, Products and stock, Employees, Printers and receipts, Shop settings, Subscription.

**Deliberate deviations from the PDF:**
1. **Receipt numbers** stay `B01-D02-000123` (ADR-007). The PDF's `BR01-00001234` has no device part, so two offline phones would collide.
2. **Sign-in** is phone + PIN (as designed), *or* tap a name. Both call the same API.
3. **Card and wallet payments** show as "Coming soon", as in the PDF.
4. **The shared catalogue** ("Found in shared catalogue") is hidden until data licensing is solved (scratchpad §22).
5. **Invitations by SMS:** there is no SMS provider yet. The owner sets the first PIN and the staff member changes it later.

## 2. Auth additions

### Phone + PIN on a device
`POST /auth/pin-login` additionally accepts `{phone, pin}` instead of `{membershipId, pin}`. Rules:
- **Phone matching:** normalised to E.164 (`03001234567`, `3001234567`, `+923001234567` → `+923001234567`) and matched against `users.phone` of active members allowed on the device's branch.
- **No information leaks:** unknown phone, wrong PIN and wrong branch all return the same 401 `Invalid phone or PIN`, with the same timing.
- **Lockout** works as before.

Members get `phone` on create/update. It's validated and normalised, and unique per organisation among active members.

### Browser sessions for the web app
| Method | Path | Notes |
|---|---|---|
| POST | `/auth/web/login` `{email,password}` | 200 `{accessToken, expiresIn}`; sets the refresh token as cookie `dtpos_rt` (`HttpOnly; Secure; SameSite=Strict; Path=/api/v1/auth/web`; Max-Age = refresh TTL) |
| POST | `/auth/web/refresh` | Reads the cookie, rotates it, returns `{accessToken, expiresIn}`. Requires header `X-Requested-With: dtpos-web` (CSRF guard) |
| POST | `/auth/web/logout` | Revokes the refresh token and clears the cookie |

- **Access token:** kept in memory only, never in localStorage.
- **CORS:** an allowlist from env `WEB_ORIGINS` (comma-separated), credentials allowed only for those origins.
- **Local development:** the `Secure` flag is omitted when `NODE_ENV=development`.

### Staff session on the phone
The phone now keeps the tokens from `pin-login`:
- **Access token:** in memory.
- **Refresh token:** encrypted with the Keystore key, per cashier, cleared on "switch cashier".

The online owner/manager screens (dashboard, reports, add product, refunds, khata detail, employees) use the bearer token. Offline, those screens show local data or say "needs internet".

## 3. Customers and udhaar (khata)

New permission keys:
- `customers.view`: all roles.
- `customers.manage`: owner, manager, cashier. Cashiers can add customers and take payments at the counter.
- `customers.credit_limit`: owner, manager.

The existing `customers.manage` key is reused. The seeder adds the new keys.

**Tables**
- **`customers`:**
  - `id`: client-generated UUID, PK, unique per org.
  - `name`, `phone?` (E.164), `address?` ("Gali 4"), `creditLimit?` (money).
  - `status` (`active`/`archived`), `syncSeq`, timestamps.
- **`customer_ledger`:**
  - `id`: client UUID, idempotency key.
  - `customerId`, `branchId`, `deviceId?`, `actorMembershipId`.
  - `type`:
    - `sale_credit`: "you gave", created by a sale's udhaar payment.
    - `manual_credit`: "you gave", goods or money outside a bill.
    - `payment`: "you got".
    - `adjustment`: owner only, signed.
  - `amount` (> 0, except `adjustment`), `method` (`cash` | `bank` | `wallet`, for payments), `note?`, `saleId?`.
  - `occurredAt`, `flags[]`.
- **Balance** = Σ gave − Σ got. Positive means the customer owes the shop ("to get"); negative means the shop holds an advance. It's maintained in `customers.balance` within the same transaction.

**Udhaar sale**
- A sale may include a payment `{method:"udhaar", amount, customerId}`, with `tendered = amount`.
- Mixed payment is allowed, e.g. part cash and part udhaar, as long as Σ payments = grand total.
- On upload, the server creates the `sale_credit` ledger row (its id = the sale's `clientTransactionId`) and raises the balance.
- **Over the credit limit:** the sale is accepted with the flag `credit_limit_exceeded`.
- **Unknown customer id:** the sale is rejected. The device always uploads `customer.upsert` before sales; see §7.

**Endpoints** (bearer, under `/organizations/:organizationId`)
| Method | Path | Permission | Response |
|---|---|---|---|
| GET | `/customers?q=&sort=balance_desc\|recent\|name&owing=true&limit&cursor` | `customers.view` | `{items:[{id,name,phone,address,balance,creditLimit,lastActivityAt}], nextCursor, totals:{toCollect, advanceHeld, customersOwing}}` |
| GET | `/customers/:id` | `customers.view` | customer + `ledger:[{id,type,amount,method,note,saleId,receiptNumber,occurredAt,actorName}]` (newest first, limit 100, `before` cursor) |
| PUT | `/customers/:id` | `customers.manage` | Idempotent upsert by client id; `creditLimit` needs `customers.credit_limit` |
| POST | `/customers/:id/ledger` | `customers.manage` | `{id, type: manual_credit\|payment\|adjustment, amount, method?, note?, occurredAt}`: idempotent |
| GET | `/customers/:id/statement?from&to` | `customers.view` | Same rows plus opening and closing balance (for "Share statement" / the WhatsApp text) |

Devices pull customers with balances: `GET /device/sync/customers?since=&limit=` → `{customers:[...], cursor, hasMore}`, driven by a per-org `customers_seq` and built the same way as the catalogue feed.

## 4. Cash book (roznamcha), money in and out

New permissions:
- `cash.view`: owner, manager.
- `cash.record`: owner, manager.
- `cash.record_counter`: cashier. A cashier may record "money in" or an expense from the drawer, but each such entry is flagged `cashier_entry` for review.

Table `cash_entries`:
- `id`: client UUID, idempotent.
- `branchId`, `deviceId?`, `actorMembershipId`.
- `direction`: `in` | `out`.
- `type`:
  - out: `expense` | `supplier_payment` | `owner_drawing` | `other_out`
  - in: `owner_added` | `other_in`
- `category?`: expense categories are `electricity`, `rent`, `salary`, `tea_food`, `transport`, `repairs`, `other`.
- `supplierName?`, `amount` (> 0), `source` (`drawer` | `bank`), `note?`, `occurredAt`, `flags[]`.

Customer payments are **not** cash entries. They live in `customer_ledger`, and the day view merges the two.

| Method | Path | Permission |
|---|---|---|
| POST | `/cash-entries` (body has `id`, `branchId`) | `cash.record` or `cash.record_counter` |
| GET | `/cash-book?branchId&date=YYYY-MM-DD` | `cash.view` |

`GET /cash-book` returns:

```json
{ "date": "2026-12-19", "branchId": "…",
  "opening": "5000.00",
  "cashSales": {"amount": "40060.00", "bills": 118},
  "udhaarReceivedCash": "3500.00",
  "soldOnUdhaar": {"amount": "8690.00", "bills": 14},
  "expenses": "2250.00", "supplierPayments": "5000.00", "ownerDrawings": "0.00", "otherIn": "0.00", "otherOut": "0.00",
  "cashRefunds": "315.00",
  "moneyIn": "43560.00", "moneyOut": "7565.00",
  "expectedInDrawer": "41310.00",
  "entries": [ {"kind": "cash_entry|customer_payment|refund", "id": "…", "title": "Electricity bill", "subtitle": "Expense · Talha", "direction": "out", "amount": "1800.00", "occurredAt": "…"} ],
  "closed": null }
```

- **Business day** = the shop timezone (`organizations.timezone`) date of `occurredAt` / `soldAt`.
- **Only drawer money counts** toward `expectedInDrawer`; entries with `source=bank` don't.
- **Expected in drawer:** `opening + cash sales (Σ cash payment amount) + udhaar received in cash + money in (drawer) − money out (drawer) − cash refunds`.
- **Opening** = the previous day close's `leftInDrawer` for that branch, or `0`.

## 5. Day close

Table `day_closes`:
- `id`: client UUID.
- `branchId`, `businessDate`, `closedByMembershipId`, `deviceId?`.
- Amounts: `expected`, `counted`, `difference` (counted − expected), `leftInDrawer`.
- `denominations` (jsonb: `{"5000":6,"1000":9,…,"coins":"0"}`), `reason?` (required when the difference ≠ 0), `createdAt`.
- One close per branch per date; a second one is a 409, unless it's the same id and content (`duplicate`).

| Method | Path | Permission |
|---|---|---|
| POST | `/day-closes` `{id, branchId, businessDate, counted, denominations, leftInDrawer, reason?}` | `cash.close` (owner, manager; new key) |
| GET | `/day-closes?branchId&from&to` | `cash.view` |

The server recomputes `expected`; the client's figure is only displayed. Entries dated on a closed day are still accepted, but flagged `after_close` (offline phones can be late).

## 6. Refunds and voids (online, bearer)

`POST /sales/:saleId/refund` `{clientOperationId, reason (min 3 chars), kind: "refund"|"void", items?: [{lineNo, quantity}]}`:
- **Permission:** `sales.refund` for a refund, `sales.void` for a void. A void is only allowed on the same business day, and the whole sale.
- **Partial refund:** if `items` is given, only those quantities are refunded. Line amounts are prorated as `round_half_up(lineTotal × q / quantity)`, and the last remaining unit gets the exact remainder.
- **Stock goes back in:** a new movement type `return` (positive delta, at the sale line's `unitCost`).
- **Money back follows the original payment:** the cash part gives a cash refund, which counts in the cash book; the udhaar part gives a negative `adjustment`-like ledger row of type `sale_return` (add it to the enum).
- **Sale status:** `refunded` (full), `partially_refunded`, or `voided`. Add these statuses.
- **Idempotent** on `clientOperationId`.

Response: the updated sale detail, including `refunds:[{id, kind, amount, reason, byName, at}]`.

## 7. Device sync push (one outbox, many kinds)

`POST /device/sync/push`, with header `X-Device-Key` and body `{operations: [...]}` (≤ 100). Processed **in order**, each op in its own transaction. This replaces nothing: `/device/sales` keeps working, and `sale.create` here does the same thing.

| `type` | `payload` | Who is acting |
|---|---|---|
| `customer.upsert` | `{id, name, phone?, address?}` | `actorMembershipId` (on the op) |
| `sale.create` | as in `/device/sales`, plus udhaar payments | the cashier in the payload |
| `ledger.entry` | `{id, customerId, type: manual_credit\|payment, amount, method, note?, occurredAt}` | `actorMembershipId` |
| `cash.entry` | `{id, direction, type, category?, supplierName?, amount, source, note?, occurredAt}` (branch = device branch) | `actorMembershipId` |
| `day.close` | as in POST `/day-closes` (branch = device branch) | `actorMembershipId` |

Op shape: `{opId: uuid, type, actorMembershipId, payload}`.

Each result: `{opId, status: accepted|duplicate|rejected, id?, flags[], errors[]}`.

- **Authority:**
  - The actor must be a member of the device's organisation, or the op is rejected.
  - If the actor lacks the permission, the op is accepted with the flag `not_permitted`. Exception: `day.close` without `cash.close` is rejected.

## 8. Reports (bearer, read-only)

All take `branchId?` and `from`/`to` ISO datetimes. The server buckets by the shop timezone. Only completed sales count, net of refunds. Profit fields are present **only** when the caller has `reports.view_profit`. Visibility is the same as for sales: `view_all`, `view_branch`, or own only.

`GET /reports/dashboard?branchId&date=YYYY-MM-DD` returns:

```json
{ "netSales","bills","avgBill","discounts","refunds":{"count","amount"},"voids", "grossProfit?",
  "compare": {"label":"vs last Saturday","netSalesChangePct": "12.0"},
  "cashInDrawer","udhaarToCollect":{"amount","customers"},
  "last7Days":[{"date","netSales"}],
  "lowStock":{"low","out","names":["Milk",…]},
  "topProducts":[{"productId","name","quantity","unit","netSales"}],
  "recentSales":[{"id","receiptNumber","soldAt","cashierName","paymentLabel":"Cash|Udhaar|Mixed","status","total"}],
  "salespeople":[{"userId","name","bills","netSales"}],
  "devices":[{"deviceId","name","lastSeenAt","pendingHint":null}] }
```

`GET /reports/sales?from&to&branchId&cashierUserId&categoryId` returns:

```json
{ "grossSales","discounts","returns":{"amount","count"},"netSales","bills","avgBill","grossProfit?","grossMarginPct?",
  "compare":{"netSalesChangePct"},
  "perDay":[{"date","netSales"}], "busiestWeekday":"Saturday",
  "byCategory":[{"categoryId","name","netSales"}],
  "byHour":[{"hour":8,"avgNetSales"}],
  "cashVsUdhaar":{"cash","udhaar"},
  "topProducts":[{"productId","name","quantity","unit","netSales","grossProfit?"}],
  "bySalesperson":[{"userId","name","role","bills","netSales","avgBill","discounts","voids"}] }
```

`GET /reports/sales.csv`: the same filters, one row per sale line (RFC 4180). Cell values starting with `= + - @` get a `'` prefix, to prevent CSV formula injection.

`GET /inventory/summary?branchId` → `{stockValueAtCost? (profit permission), low, out}`.

## 9. Settings and receipts

`organizations` gains:
- `address?` and `phone?`, shown on the receipt.
- `receiptFooter` (default "Thank you! Please visit again.").
- `cashierDiscountLimitPct` (default `5`). A cashier's discount above that share of the bill, or any discount by a member without `sales.discount`, is flagged `discount_over_limit`.
- `PATCH /organizations/:id` accepts these fields.
- `GET /device` returns them, so the phone can print offline.

**Bill discount (client-side allocation):** the client spreads a bill-level discount across lines in proportion to their subtotals, using `floor`, with the remainder paisa going to the line with the largest subtotal (lowest `lineNo` on a tie). The server only sees line discounts, as today.

## 10. Later (not in M4)
- Plans, subscriptions, and payments (needs a Pakistani payment gateway: Safepay, PayFast or JazzCash).
- The super-admin console (web PDF page 6). It needs MFA (TOTP) and audited support access.
- SMS and WhatsApp Business API invitations.
- Card and wallet payments.
- Urdu receipt image mode.
- CSV product import. Allowed in M4 only if time permits: `POST /products/import` with a dry run.

## Contract changes
- 2026-12-19: initial version.
- 2026-12-19 (backend): as built, see `docs/api/m4.md`. Differences and clarifications:
  1. **Paths:** confirmed as the web portal assumes. Reports, the inventory summary and refunds are under `/organizations/:organizationId/…` (`reports/dashboard`, `reports/sales`, `reports/sales.csv`, `inventory/summary`, `sales/:saleId/refund`). `cashierDiscountLimitPct` is a decimal string (`"5.00"`). `compare.netSalesChangePct` (and `grossMarginPct`) is `null` when there is nothing to compare with.
  2. **Phone + PIN:** the phone is matched against `memberships.phone`, a normalised copy of the member's phone kept per shop. This is what makes "unique among active members" a database rule (a duplicate gets 409). A malformed phone also gets the same 401 `Invalid phone or PIN`. When signing in by phone, a lockout (429) is shown only to a member allowed on this device's branch.
  3. **New permission keys** (besides those in §3–§5):
     - `customers.adjust` (owner only): needed for ledger `adjustment`s ("owner only" expressed as a key).
     - `sales.discount_unlimited` (owner, manager): a discount above `cashierDiscountLimitPct` by someone without this key is flagged `discount_over_limit`.
     - A sale with any discount by someone without `sales.discount` gets both `discount_not_permitted` (as before) and `discount_over_limit`.
     - Cashiers also get `cash.record_counter`, so managers do too (roles stay strict subsets).
  4. **Customers:**
     - `PUT /customers/:id`: omitted fields are kept and `null` clears them. Optional `status: active|archived`. Answers 200 with the customer.
     - `GET /customers` has an extra `status=active|archived|all` filter (default `active`). `totals` cover the active customers.
     - Statement `from` and `to` are dates (`YYYY-MM-DD`, shop timezone). The default is the last 30 days. Rows carry a running `balance`; the answer adds `totalGave`, `totalGot` and `organization`.
  5. **Ledger entries:**
     - `POST /customers/:id/ledger` takes an optional `branchId` (which drawer). It is required when the caller can access more than one branch.
     - The answer is 201 `{status: accepted|duplicate, id, balance, flags}`. The same id with different content is 409.
     - `occurredAt` more than 5 minutes ahead gets the flag `clock_skew`.
  6. **Cash lent on udhaar:** a `manual_credit` with `method: cash` is money out of the drawer. The cash book shows it as `udhaarGivenCash` and counts it in `moneyOut`; without this the drawer would never balance.
  7. **Cash book:**
     - The example's `expectedInDrawer` (41310.00) leaves out its own `cashRefunds`. The server follows the formula: 5000 + 43560 − 7565 = **40995.00**.
     - Only drawer entries count in the breakdown fields (`expenses`, …). Extra fields: `ownerAdded`, `udhaarGivenCash` and `bank: {in, out}`.
     - `cashSales` counts every sale of the day, voided ones included; voids and refunds come back out through `cashRefunds` (on the day of the refund).
     - Entry `kind` is `cash_entry | customer_payment | customer_credit | refund`. Each entry also has `type`, `source`, `note` and `flags`.
  8. **Day close:**
     - `opening` is `leftInDrawer` of the **latest earlier** close of the branch (not only yesterday's).
     - `denominations` takes `5000, 1000, 500, 100, 75, 50, 20, 10` (counts) plus `coins` (money). If any are given they must add up to `counted` (400 otherwise).
     - `leftInDrawer` ≤ `counted`. A future date is 400.
     - A difference without a `reason` is 400 online. From a phone (`day.close` op) it is accepted with the flag `reason_missing`, because the phone could not see other phones' sales.
     - The POST answer adds `status: accepted|duplicate` to the close. A second close of the same day is 409.
  9. **Refunds:**
     - Money back goes to the khata first (up to the udhaar still unpaid on that bill), then cash.
     - Concurrent or repeated refunds of an already fully refunded sale get 409. Asking for more than is left gets 400.
     - A refund on a closed day is flagged `after_close`.
     - `refunds[]` items also carry `cashAmount`, `udhaarAmount`, `flags` and `items[{lineNo, quantity, amount}]`. Sale lines carry `refundedQuantity` and `refundedAmount`, and the sale carries `refundedTotal`.
  10. **Sale upload:**
      - At most one udhaar payment per sale. Its `tendered` may be left out (= `amount`).
      - A `clientTransactionId` already used by a khata entry is rejected.
      - Payments in the sale detail carry `customerId`, and the sale carries `customer {id, name}`.
  11. **Push:**
      - `actorMembershipId` is optional for `sale.create`; the cashier comes from the sale.
      - A malformed op answers `rejected` with `opId` (or `null`).
      - An unexpected server error fails the whole request (5xx). Every op is idempotent, so retrying the batch is safe.
  12. **Reports:**
      - The endpoints need `reports.view_sales`.
      - Voided sales never count. Refunds count as returns on the day they happen, attributed to the original cashier.
      - With profit permission there is an extra `profitIncomplete` (some lines have no cost yet).
      - `byHour` always has 24 entries.
      - `cashVsUdhaar` ignores `categoryId`, because payments belong to whole bills.
      - The period is at most one year.
      - Dashboard: `cashInDrawer` is `null` without `cash.view`, `udhaarToCollect` is `null` without `customers.view`, and `lowStock` is `null` without `inventory.view`.
      - CSV: UTF-8 with BOM, voided sales included with their status, at most 200 000 lines. Cells starting with tab or CR are escaped too.
  13. **Inventory summary:** `branchId` is optional (default: all of the caller's branches). "Out" counts only tracked products (a stock row or a minimum set).
  14. **Another shop's ids:** a `branchId` of another shop is 404 everywhere, even for an all-branches owner.
  15. **`GET /sales` additions:** `q` (receipt number or udhaar customer name), `cashierUserId` and `status` filters. Items carry `cashierName`, `itemCount` and `paymentMethods`.
  16. **`GET /device`:** also returns the branch's `address` and `phone`.
