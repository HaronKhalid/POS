# Web portal (`apps/web`)

The owner and manager portal: React 19, TypeScript (strict), Vite, react-router, TanStack Query. Plain CSS with the design tokens from `docs/api/m4-contract.md` §1. Charts are hand-made SVG; there is no chart library. Inter and Space Grotesk are self-hosted through `@fontsource` (OFL). There are no CDNs and no analytics.

## Run it

```bash
pnpm install                     # at the repo root
pnpm dev:web                     # http://localhost:5173, talks to VITE_API_URL
VITE_DEMO=1 pnpm dev:web         # sample data, no backend needed (dev server only)
pnpm --filter @dt-pos/web test   # Vitest
pnpm --filter @dt-pos/web build  # typecheck + production build into apps/web/dist
```

Environment (`apps/web/.env.local`, see `.env.example`):
- `VITE_API_URL`: the API base, ending in `/api/v1`. Default: `http://localhost:3000/api/v1`. Its origin is written into the CSP `connect-src` at build time, so build once per environment.
- `VITE_DEMO=1`: **demo mode**. A fake `fetch` (`src/demo/demoFetch.ts`) serves clearly fake sample data ("Demo Store (sample data)", "Sample Milk 1L"). It works only under `vite dev`. The code checks `import.meta.env.DEV`, which production builds replace with `false`, so the fixtures are not in `dist/` at all. The build was checked by grepping `dist/` for them. Demo mode opens already signed in.

The API must allow the portal's origin: set `WEB_ORIGINS=http://localhost:5173` (contract §2).

## Screens (web design PDF pages 1–5)

| Screen | API used | Notes |
|---|---|---|
| Sign in / Create shop | `POST /auth/web/login`, `POST /auth/register`, then `/auth/web/login` | The tokens returned by register are discarded. The session is the cookie-based one. |
| Shell | `GET /auth/me`, `GET /branches` | The sidebar becomes a top bar and drawer under 900px. The plan card says "Plan: coming soon". |
| Dashboard | `GET /reports/dashboard`, `GET /inventory?lowOnly=true` | Shows one day (Today, Yesterday, or a picked day), because the endpoint takes a single `date`. Longer ranges are on Sales analysis. Gross profit only when it is in the response. |
| Sales | `GET /sales`, `/sales/summary`, `/sales/:id`, `POST /sales/:id/refund` | Refund or void dialog: reason of at least 3 characters, a partial refund by line, a client `clientOperationId` per dialog. Reprint prints a body-level receipt with a print stylesheet, on 58 or 80 mm named pages. "Copy WhatsApp text" copies plain text. |
| Sales analysis | `GET /reports/sales`, `GET /reports/sales.csv` | The CSV is fetched with the bearer token and saved as a Blob. Filters: range, salesperson, category. |
| Products and stock | catalogue API, `GET /inventory`, `/inventory/movements`, `/inventory/summary`, `POST /inventory/adjustments` | Tabs: Products, Low stock, Stock movements, Categories. Add or edit panel. Opening stock uses an `opening` adjustment. A stock count is an `adjustment` with delta = counted − current, computed in BigInt thousandths. Purchases and write-offs also go through this dialog. |
| Employees | `GET /members`, `GET /roles`, `POST/PATCH /members` | The role matrix is built from `GET /roles` permissions. The owner sets the first PIN (contract deviation 5). |
| Printers and receipts | `GET/PATCH /organizations/:id`, `GET /devices` | Receipt settings (§9) with a live 58/80 mm preview, and a list of phones. |
| Shop settings | `PATCH /organizations/:id {name}`, branches API | Branch list, add, edit and archive. |
| Subscription | none | "Plans coming soon". |

Hidden or disabled as the brief asks: "Found in shared catalogue" is omitted, and "Import CSV" is shown disabled with a "coming soon" tooltip.

## Security model

- **Session:** the refresh token exists only in the httpOnly `dtpos_rt` cookie. The access token lives only in memory, in the `ApiClient` instance, and never in localStorage or sessionStorage (there is a test for this).
- **Refresh:** `POST /auth/web/refresh` is sent with `credentials: 'include'` and `X-Requested-With: dtpos-web`. It runs on app load, before expiry (30 s early), and once after a 401. Concurrent callers share one refresh (single-flight).
- **Cookies on API calls:** ordinary API calls use `credentials: 'omit'`, so only the three `/auth/web/*` calls carry the cookie.
- **Permissions:** the UI hides what the member can't do, using `GET /auth/me` permissions. The server still enforces everything. Profit and cost fields render only when the server sends them.
- **No HTML injection:** there is no `dangerouslySetInnerHTML`, `eval` or `new Function` (oxlint `react/no-danger`, `no-eval` and `no-implied-eval` are errors). All text is rendered by React, so it is escaped. Chart tooltips are React text nodes. The WhatsApp receipt is plain text on the clipboard.
- **CSV:** built by the server, with formula-injection protection per contract §8. The client never parses or builds CSV.
- **Idempotency:** refunds, opening stock and stock adjustments send a client UUID generated once per dialog or form, so a retry cannot apply twice.
- **No secrets:** there are no secrets in the bundle, no source maps in production (`build.sourcemap: false`), and `<meta name="referrer" content="no-referrer">`.

### Content-Security-Policy

The production build injects this meta tag (`vite.config.ts`):

```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self';
connect-src 'self' <API origin>; object-src 'none'; base-uri 'self'; form-action 'self';
manifest-src 'self'; worker-src 'none'[; upgrade-insecure-requests when the API is https]
```

There is no `'unsafe-inline'` and no `'unsafe-eval'`. Inline styles are set only through the CSSOM (`element.style`), which `style-src 'self'` allows.

**The host should also send it as an HTTP header**, plus the headers a meta tag can't carry. For example, Cloudflare Pages or Netlify `_headers` in `apps/web/public/`:

```
/*
  Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; font-src 'self'; connect-src 'self' https://api.example.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Cross-Origin-Opener-Policy: same-origin
/assets/*
  Cache-Control: public, max-age=31536000, immutable
```

It is an SPA, so all paths must rewrite to `/index.html`. On Cloudflare Pages that is automatic. On Netlify, add `/* /index.html 200` to `_redirects`.

**Cookie and site note.** The refresh cookie is `SameSite=Strict`. That works when the portal and the API are on the same *site* (e.g. `app.example.com` and `api.example.com`). Put both under one registrable domain. Do not use `*.pages.dev` together with a different API domain.

## Assumptions (please confirm, backend)

1. **Paths.** Reports and refunds (§6, §8) live under `/organizations/:organizationId/…` like every other bearer shop route: `…/reports/dashboard`, `…/reports/sales`, `…/reports/sales.csv`, `…/inventory/summary`, `…/sales/:id/refund`.
2. **Discount limit format.** `cashierDiscountLimitPct` is sent on PATCH as a decimal string (`"5"`). Reading accepts a string or a number.
3. **Compare data.** `compare.netSalesChangePct` may be `null` when there is no comparison data.
4. **Hours.** `byHour` holds the hours that have data. The client sorts them and doesn't fill gaps.

## Contract changes (proposals, not yet in m4-contract.md)

The portal works without these: it falls back or hides the field. With them it matches the design more closely.

1. **More fields on the sales list.** `GET /sales` items: add `cashierName`, `paymentLabel` (`Cash|Udhaar|Mixed`) and `itemCount`. Today the web maps names through `GET /members`, which needs `employees.manage`. Without that permission it shows "—", and the Items column from the design is omitted.
2. **Server-side sales filters.** `GET /sales`: add `q` (receipt number), `cashierUserId` and `status`. Today search, staff and status only filter the loaded page, so results across pages can look incomplete.
3. **Cashier name and device on sale detail.** `GET /sales/:id`: add `cashierName` and `deviceName` (for "Counter 1 phone"), and an event history (printed, shared) if the phone ever uploads it.
4. **Last active.** `GET /members`: add `lastActiveAt`, for the design's "Last active" column (omitted for now).
5. **Inventory search.** `GET /inventory`: add optional `productIds` or `q`, so the stock-count dialog doesn't need the whole list for large shops.

## Known gaps

- Only the first membership in `/auth/me` is used. There is no switcher yet for people in several shops.
- Dashboard "Export" downloads the sales CSV for that day. PDF export is not built.
- The receipt reprint uses the browser print dialog. Direct Bluetooth printing is done by the phones.
- With "All branches", stock screens show the first active branch, and say so.
- DST: day boundaries use the shop timezone's offset at noon on each day, which is exact for Asia/Karachi (no DST).
