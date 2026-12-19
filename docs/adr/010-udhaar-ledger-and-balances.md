# ADR-010: Udhaar ledger with a maintained balance

**Date:** 2026-12-19 · **Status:** Accepted

## Context
Shops need each customer's khata balance instantly, on the server and offline on the phone, and it must never drift from the entries that make it up. Entries come from several places: offline phones (sales with an udhaar part, payments, cash lent), the web (adjustments) and refunds.

## Decision
- **Append-only `customer_ledger`.** Each row stores the amount as entered and a signed `delta`. Money given (`sale_credit`, `manual_credit`) is +, money got (`payment`, `sale_return`) is −, and an `adjustment` is signed. A CHECK constraint ties `delta` to `type` and `amount`.
- **The balance is maintained.** `customers.balance` = Σ delta. It changes only inside the same transaction as the ledger insert, in one `UPDATE … SET balance = balance + delta`. The row lock serialises concurrent entries for one customer, so the balance is exact under concurrency (e2e: 12 parallel udhaar sales).
- **Ids are made on the phone and unique per shop.** The primary key is `(organization_id, id)`, for customers too, so another shop can never collide with or overwrite a row. Retries are safe:
  - same id and content → `duplicate`;
  - different content → rejected / 409.
  A sale's credit row uses the sale's `clientTransactionId`; a refund's return row uses the refund id.
- **Offline feed.** A per-shop `customers_seq` is bumped under the organization row lock, as for `catalog_seq`. Every customer or balance change stamps the row, so the phone pulls changed customers with their balances in commit order.
- **Refunds give udhaar back first.** On a bill paid partly on udhaar, a refund first reduces what is still owed on that bill, then pays cash. No cash leaves the drawer while the customer still owes for those goods.
- **Credit limits never block a sale.** An offline sale already happened, so going over the limit is accepted and flagged `credit_limit_exceeded`.
- **Lock order** everywhere: sale row → branch (shared; a day close takes it exclusive) → inventory balances in product-id order → organization → customer.

## Alternatives
- **Derive the balance with `SUM()` on every read.** Always correct, but slow for lists sorted by balance, and the phone would still need a snapshot.
- **Optimistic balance version numbers.** Adds retries for a counter that a single UPDATE handles exactly.

## Consequences
- Balance reads are O(1).
- Writes for one shop serialise briefly on the organization row (as catalogue writes already do). That is fine at kiryana volumes.
- A reconciliation query (`balance = Σ delta`) can audit it any time.
