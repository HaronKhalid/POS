# API — Product catalogue (Milestone 2, server)

Base `/api/v1/organizations/:organizationId`. Money and quantities are **decimal strings** (`"250.00"`, `"1.250"`); JSON numbers are refused.

## Products

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/products?q=&categoryId=&status=active\|archived\|all&limit=&cursor=` | `products.view` | Name order. `q` matches name (contains), SKU (exact, any case) or barcode. Returns `{items, nextCursor}`. |
| GET | `/products/lookup?barcode=` | `products.view` | Scanner lookup. **404 = unknown barcode** (`details.barcode` has the normalised value) → app offers quick-create. 400 = bad check digit. Archived products are returned with `status: "archived"`. |
| GET | `/products/:productId` | `products.view` | |
| POST | `/products` | `products.create` | `{name, unit, sellingPrice, sku?, categoryId?, purchaseCost?, wholesalePrice?, minStock?, barcodes?[]}` |
| PATCH | `/products/:productId` | `products.update` (+ `prices.update` to change selling/wholesale price) | Any subset, plus optional `version`: stale → 409 with `details.currentVersion`. `barcodes` replaces the set. `status: "archived"` hides it (never deleted). |

Product fields: `id, name, sku, categoryId, unit, decimalQuantity, sellingPrice, wholesalePrice, purchaseCost*, minStock, status, version, barcodes[], syncSeq, updatedAt`.
\* `purchaseCost` is only returned to members with `purchases.manage` or `reports.view_profit` (owners, managers) — never to cashiers, and only they may set it.

**Units:** `piece, pack, dozen, carton` (whole quantities) · `kg, g, litre, ml, metre` (`decimalQuantity: true`, up to 3 decimals).

**Barcodes:** strings. EAN-13 / EAN-8 / UPC-A must have a valid check digit; UPC-A is stored as 13 digits (`036000291452` → `0036000291452`) so either scan form matches. Other codes (Code 128, shop labels) are stored as given (1–64 printable ASCII). One barcode → one product per shop (409 names the product that has it); different shops are independent.

## Categories

| Method | Path | Permission |
|---|---|---|
| GET | `/categories` | `products.view` |
| POST | `/categories` `{name}` | `products.create` (409 duplicate name, any case) |
| PATCH | `/categories/:categoryId` `{name?, status?}` | `products.update` |

## Offline cache feed (Android)

Devices use `GET /api/v1/device/sync/catalog?since=&limit=` with `X-Device-Key` (same response, never cost). The member route below is the same feed for signed-in staff.

`GET /sync/catalog?since=<cursor>&limit=<≤1000>` (`products.view`) →
`{ products: [...], categories: [...], cursor, hasMore }`

1. First run: `since=0`. Store everything in Room.
2. Repeat with `since = cursor` while `hasMore` is true. Save `cursor` after each page is written locally (in the same Room transaction).
3. Later syncs start from the saved cursor. Archived rows arrive too: hide them locally, don't delete (old sales reference them).

Guarantee: every catalogue write takes the shop's row lock and stamps changed rows with the next `catalog_seq`, so sequence order equals commit order and a device that follows cursors never misses a change (tested with concurrent writes).

## Not in this slice
Opening stock and stock levels (Milestone 3, with stock movements) · CSV import/export · product images · branch-specific prices · shared global catalogue (needs data licensing, scratchpad §22) · price-embedded weight barcodes.
