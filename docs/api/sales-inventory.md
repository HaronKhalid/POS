# API — Checkout, stock and sales (Milestone 3, server)

Money and quantities are decimal strings (`"250.00"`, `"1.250"`). Base for shop routes: `/api/v1/organizations/:organizationId`.

## Uploading sales (Android → server)

`POST /api/v1/device/sales` with header `X-Device-Key`. Body `{ "sales": [ ...up to 50 ] }`. Always **200**; each sale gets its own result:

```json
{ "results": [
  { "clientTransactionId": "…", "status": "accepted",  "saleId": "…", "flags": [] },
  { "clientTransactionId": "…", "status": "duplicate", "saleId": "…" },
  { "clientTransactionId": "…", "status": "rejected",  "errors": ["totals.grandTotal: device says 699.00, server computes 700.00"] }
]}
```

One sale:

```json
{
  "clientTransactionId": "uuid made on the phone before saving the sale",
  "receiptNumber": "B01-D02-000123",
  "cashierMembershipId": "uuid of the PIN-signed-in cashier",
  "soldAt": "2026-12-18T10:15:00+05:00",
  "items": [
    { "productId": "…", "barcode": "0012345678905", "quantity": "2", "unitPrice": "250" },
    { "productId": "…", "quantity": "1.250", "unitPrice": "160", "amountEntered": "200" }
  ],
  "payments": [{ "method": "cash", "amount": "700", "tendered": "800" }],
  "totals": { "subtotal": "700", "discountTotal": "0", "taxTotal": "0",
              "grandTotal": "700", "paidTotal": "700", "changeDue": "100" }
}
```

**Device rules (the Android app must follow these):**
1. Generate `clientTransactionId` and the receipt number **before** saving the sale locally; never change them. Keep the sale in the local outbox until the server answers `accepted` or `duplicate`.
2. Retrying is always safe: the same sale returns `duplicate` with the original id. `rejected` means a bug or bad data: keep it and show it to the owner, don't retry it unchanged.
3. Receipt numbers: `B<branch code>-D<device code>-<6–9 digit counter>` (from `GET /device`). The counter is local to the device and never reused.
4. Maths, identical to the server's (`apps/api/src/modules/sales/sale-math.ts`):
   - `line subtotal = round_half_up(quantity × unitPrice, 2)`, or exactly `amountEntered` when selling by amount. In that case `quantity = round_half_up(amountEntered ÷ unitPrice, 3)`.
   - `line total = subtotal − discount` (discount ≤ subtotal).
   - `grandTotal = Σ line totals`. There is no tax yet.
   - Cash only: `Σ payment.amount = grandTotal`, `tendered ≥ amount`, and `changeDue = Σ (tendered − amount)`.
   - Use integer paisa / thousandths or BigDecimal. Never `Double`.
5. Piece-type units (piece, pack, dozen, carton) take whole quantities only.

**Accepted but flagged** for the owner's review (an offline sale already happened, so it is never refused for these):
- `price_mismatch`: the price differs from the current catalogue price.
- `negative_stock`: the shop sold more than the recorded stock.
- `discount_not_permitted`: the cashier lacks `sales.discount`.
- `cashier_not_authorized`: the cashier was disabled, moved, or lacks `sales.create`.
- `archived_product`
- `clock_skew`: `soldAt` is more than 5 minutes in the future.

**Rejected:**
- Totals that don't match the server's calculation.
- Unknown product or one from another shop.
- Fractional pieces.
- A sell-by-amount quantity that doesn't match.
- A receipt prefix belonging to another device, or a receipt number that's already used.
- A cashier who isn't a member of this shop.
- A reused `clientTransactionId` with different content.

## Sales history

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/sales?branchId=&from=&to=&flagged=&limit=&before=` | `sales.view_own` | Newest first; page with `before = nextBefore` |
| GET | `/sales/summary?from=&to=&branchId=` | `sales.view_own` | `{count, grandTotal, discountTotal, cash, flagged}` |
| GET | `/sales/:saleId` | `sales.view_own` | Lines (snapshot of name, price, catalogue price), payments |

**Who sees what:**
- With `sales.view_all`: every sale in the shop.
- With `sales.view_branch`: the sales of their own branches.
- Otherwise (cashiers): only their own sales.

Cost (`unitCost`) is shown only to owners and managers.

## Stock

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/inventory?branchId=&lowOnly=` | `inventory.view` | Every active product with quantity, `minStock`, `low`; `avgCost` for owners/managers |
| GET | `/inventory/movements?branchId=&productId=&before=&limit=` | `inventory.view` | Append-only history with running balance |
| POST | `/inventory/adjustments` | `inventory.adjust` | See below |

Adjustment body: `{clientOperationId, branchId, note?, items:[{productId, type, quantity, unitCost?, reason?}]}`.

- **Types:** `opening` and `purchase` must add stock. `damage`, `expiry` and `loss` must remove it. `adjustment` (a recount) can go either way.
- **Quantity** is signed.
- **Retrying** with the same `clientOperationId` is safe. Reusing it for a different adjustment gives 409.
- **Cost:** stock-in with a `unitCost` updates the weighted-average cost: `(qty × avg + in × cost) ÷ (qty + in)`. Only owners and managers may record costs.

## Not in this slice
- Returns, refunds and voids.
- Suppliers and purchase orders: purchases are recorded as stock-in adjustments for now.
- Udhaar (credit) sales.
- Card and wallet payments.
- Tax.
- Shift and cash-drawer close.
