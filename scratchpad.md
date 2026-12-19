# Digital Takhleeq POS --- Master Scratchpad

> **Document purpose:** Single source of truth for product discovery,
> architecture, implementation, testing, deployment, and commercial
> launch.
>
> **Product:** Digital Takhleeq POS\
> **Working tagline:** Your entire shop. One mobile app.\
> **Initial market:** Pakistan\
> **Initial customer segment:** Independent kiryana / grocery / general
> stores\
> **Primary client:** Android mobile application\
> **Architecture:** Offline-capable mobile client + modular-monolith
> API + multi-tenant SaaS platform\
> **Status:** Product blueprint --- validate assumptions before
> production implementation.

------------------------------------------------------------------------

## Decisions log (approved 2026-12-18)

- Scope: Android app + NestJS API only for MVP; owner web / super-admin web deferred (ADR-001).
- Auth: owner email + password; phone optional; cashiers switch by PIN on a shared device (ADR-004).
- Udhaar ledger: built in Milestone 4 (2026-12-19) — customers, khata, udhaar payments, credit limits (docs/api/m4.md).
- Team: solo developer, fast-track roadmap in docs/roadmap.md.
- Offline-first checkout from Milestone 3; offline sales accepted and flagged, not rejected (ADR-005).
- Money/quantity precision (ADR-006), receipt numbering (ADR-007), weighted-average costing (ADR-008).
- Android v0.1: single :app module, manual DI (Hilt deferred), OkHttp + kotlinx.serialization, Room outbox, WorkManager sync. Catalogue and sale upload use the device key only (GET /device/sync/catalog added), so syncing never needs a cashier session. Offline PIN: local PBKDF2 verifier created on a successful online PIN sign-in (server PIN hashes never leave the server). Cash only, no discounts at the till yet.
- Milestone 3 (server): sales uploaded by device key in batches, exactly once per clientTransactionId (same content → duplicate, different → rejected); server recomputes totals with integer paisa, half-up per line; offline facts (old price, negative stock, unpermitted discount, disabled cashier) are accepted with review flags; cash only; stock as append-only movements with weighted-average cost; purchases recorded as stock-in adjustments until the suppliers module.
- Milestone 2 (server): shop-wide prices, barcodes normalised with check digits (UPC-A stored as EAN-13), purchase cost hidden from cashiers, per-shop `catalog_seq` change feed for the offline cache. Global catalogue deferred pending licensing.
- Milestone 1 (API): Drizzle + @nestjs/authentication + deny-by-default AccessGuard (ADR-009). Employees are PIN-only users created by the owner/manager; email invitations, email verification and password reset wait for an email provider.

------------------------------------------------------------------------

## 0. Instructions for Claude Code

You are acting as a principal software architect, senior Android
engineer, senior backend engineer, database designer, QA lead, and
pragmatic technical co-founder.

Build this product incrementally. Do not attempt to generate the entire
system in one pass.

### Non-negotiable working rules

1.  **Inspect before changing.** If a repository already exists, inspect
    its structure, code, dependencies, tests, Git status, and
    documentation before proposing changes.
2.  **Plan each milestone.** Before implementation, summarize the
    objective, files/modules affected, data model changes, risks, and
    acceptance criteria.
3.  **Implement vertical slices.** Complete one working end-to-end
    capability at a time rather than creating many empty modules.
4.  **Do not invent integrations.** Verify current SDK/API documentation
    and provider eligibility before implementing payment gateways,
    barcode catalogues, printer support, or other external services.
5.  **Keep secrets out of source control.** Use environment variables
    and secret management. Commit `.env.example`, never real
    credentials.
6.  **Test business rules.** Sales totals, discounts, taxes, stock
    movements, refunds, permissions, tenant isolation, subscription
    state, and synchronization require automated tests.
7.  **Preserve data integrity.** Use database transactions, constraints,
    idempotency keys, audit trails, and safe migrations.
8.  **Enforce tenant isolation on the server.** Never trust a tenant,
    branch, role, price, or permission supplied by an untrusted mobile
    client.
9.  **Design for intermittent connectivity.** The first release should
    support local product lookup, checkout, receipt generation, and a
    durable pending-sync queue. Clearly document limits of offline
    multi-device stock accuracy.
10. **No fake completion.** Do not claim a feature works until it is
    implemented and tested on supported hardware or a representative
    test environment.
11. **Avoid premature complexity.** Start with a modular monolith, not
    microservices. Add Redis, queues, and additional infrastructure only
    when justified.
12. **Keep documentation current.** Update this file, the README, API
    contracts, architecture decision records, and setup instructions as
    implementation decisions change.
13. **Do not silently change scope.** If a decision materially affects
    cost, security, compatibility, or architecture, explain the
    trade-off and ask before changing it.
14. **Use supported stable versions.** Check current official
    documentation and compatibility before selecting exact dependency
    versions. Do not blindly copy outdated version numbers from this
    document.
15. **Do not use production customer data for development or tests.**

### Required response after each milestone

Report: - What was implemented. - Important files created/changed. -
Database migrations added. - Tests run and their results. - Manual
device/hardware checks still required. - Known limitations and risks. -
Exact commands to run the work locally. - Recommended next milestone.

### Initial task

Start with repository reconnaissance and a concise implementation plan.
Do not immediately scaffold every application. If the repository is
empty, propose the monorepo structure and create only the foundational
documentation/configuration needed for Milestone 0 after confirming the
plan.

------------------------------------------------------------------------

# PART I --- PRODUCT DEFINITION

## 1. Product vision

Digital Takhleeq POS is a mobile-first point-of-sale and
retail-management SaaS for small and medium-sized retailers. A
shopkeeper should be able to run daily checkout and core shop operations
from an Android phone without requiring a desktop computer or dedicated
barcode scanner.

The phone acts as: - Barcode / QR scanner. - Checkout terminal. -
Product and inventory manager. - Sales and employee reporting device. -
Receipt generator. - Connection point for a Bluetooth thermal printer.

The cloud platform provides: - Secure shop accounts and tenant
isolation. - Multi-branch and employee management. - Central product
catalogue. - Cross-device synchronization and backup. - Subscription and
feature-plan enforcement. - Platform-wide administration and analytics.

### Product principles

1.  Mobile-first, not desktop software squeezed onto a phone.
2.  Fast checkout with minimal taps.
3.  Offline-tolerant operation.
4.  Clear and trustworthy financial records.
5.  Simple enough for a non-technical shopkeeper.
6.  Affordable for Pakistan's independent retailers.
7.  Secure separation of every business's data.
8.  Extendable to other retail verticals without compromising the
    grocery MVP.

## 2. Target users and personas

### Shop owner

-   Creates and owns the business account.
-   Sets up branches, products, prices, stock, employees, and
    subscription.
-   Sees sales, cash, expenses, stock, and employee performance.
-   Controls refunds, discounts, roles, and sensitive settings.

### Manager

-   Manages daily operations for assigned branch(es).
-   May manage stock, products, purchases, and reports according to
    permissions.
-   Cannot manage subscription or transfer ownership unless explicitly
    authorized.

### Cashier / salesman

-   Uses an individual login.
-   Scans products, builds carts, takes payment, and issues receipts.
-   Sees only permitted sales and operational information.
-   Cannot see profit, subscription, or other restricted information by
    default.

### Platform administrator

-   Operates the Digital Takhleeq SaaS.
-   Manages plans, tenants, support, billing status, and platform
    health.
-   Uses a separate privileged admin interface and strong audit
    controls.

## 3. Initial market and scope

### Initial launch

-   Country: Pakistan.
-   Currency: PKR.
-   Time zone: Asia/Karachi.
-   Language: English initially; design for Urdu localization and
    right-to-left layouts.
-   Platform: Android first.
-   Customer segment: independent kiryana, grocery, and general stores.
-   Connectivity assumption: internet can be unreliable; checkout should
    work offline for locally available products.

### Explicitly out of scope for first MVP

-   iOS application.
-   Full accounting / tax filing suite.
-   Payroll and HR.
-   Banking or wallet custody.
-   Marketplace for wholesalers.
-   AI product recognition.
-   Advanced forecasting.
-   Complex warehouse / franchise workflows.
-   Full restaurant table and kitchen management.
-   Guaranteed globally consistent stock while multiple devices are
    offline.

## 4. Product terminology

Use consistent terminology across UI, APIs, database, and docs:

-   **Platform:** Digital Takhleeq POS service.
-   **Organization / Tenant:** A customer's business account and data
    boundary.
-   **Branch:** A physical shop/location under an organization.
-   **User:** A person with login credentials.
-   **Membership:** A user's relationship to an organization, including
    role and status.
-   **Role:** Named collection of permissions.
-   **Permission:** Specific allowed action.
-   **Global catalogue product:** Shared identity record for a retail
    product.
-   **Shop product:** A tenant's sellable product record and commercial
    settings.
-   **Inventory balance:** Current quantity for a product at a branch.
-   **Stock movement:** Immutable record explaining a stock quantity
    change.
-   **Sale:** Completed or otherwise status-tracked checkout
    transaction.
-   **Sale item:** Snapshot of a product, quantity, price, and discount
    at the time of sale.
-   **Payment:** Tender record associated with a sale.
-   **Subscription:** Contract/status granting access to plan features
    for an organization.
-   **Device:** Registered installation used to process and synchronize
    activity.

------------------------------------------------------------------------

# PART II --- REQUIREMENTS

## 5. MVP requirements

### 5.1 Authentication and onboarding

-   Register using phone number or email; verify contact method.
-   Secure login and logout.
-   Password reset / account recovery.
-   Create organization and first branch.
-   Owner membership created automatically.
-   Invite employee by phone/email or controlled invitation code.
-   Accept invitation and establish individual credentials.
-   Support multiple organization memberships for a user in future.
-   Revoke sessions and lost devices.
-   Do not use a shared owner login for cashiers.

### 5.2 POS checkout

-   Search product by name, SKU, or barcode.
-   Scan supported retail barcode using phone camera.
-   Scan QR codes, but treat arbitrary QR content as untrusted input.
-   Add product to cart.
-   Increase/decrease quantity and remove item.
-   Support decimal quantity for weight/volume products where
    configured.
-   Display item price, quantity, discount, line total, subtotal, total,
    and payment due.
-   Apply authorized line-level or bill-level discounts.
-   Support cash payment in MVP.
-   Model payment methods so card, bank transfer, and split tender can
    be added.
-   Validate prices and discounts on server when online.
-   Save offline transactions locally and queue synchronization.
-   Hold/resume cart if safe and included in release scope.
-   Generate unique receipt/transaction reference.
-   Show completed-sale confirmation.
-   Prevent accidental duplicate sale submission.
-   Support receipt reprint without creating another sale.
-   Require permission and reason for void/refund operations.

### 5.3 Product management

-   Create, edit, archive products.
-   Barcode is optional; multiple identifiers may be supported later.
-   SKU/internal code.
-   Product name, brand, category, description, image.
-   Unit of measure: piece, pack, carton, kg, g, litre, ml, etc.
-   Purchase cost and selling price.
-   Optional wholesale price.
-   Tax configuration, initially configurable and not hard-coded.
-   Minimum stock threshold.
-   Product active/inactive state.
-   Product variants deferred unless needed for pilot.
-   CSV import/export with validation and duplicate detection.
-   Quick product creation when a scan is unknown.

### 5.4 Inventory

-   Opening stock.
-   Purchase receipt stock-in.
-   Sale stock-out.
-   Customer return stock-in when resellable.
-   Supplier return stock-out.
-   Damage, expiry, loss, and manual adjustment.
-   Stock movement history with actor, branch, reason, timestamp, and
    source reference.
-   Low-stock alerts.
-   Negative stock policy configurable by owner.
-   Stock count / reconciliation workflow.
-   Unit conversion for cases/cartons and individual units, with
    explicit conversion factors.
-   Branch-specific inventory.
-   Do not overwrite inventory history; append movements and
    derive/reconcile balances.

### 5.5 Sales and reporting

-   Sales list with filters by date, branch, cashier, and status.
-   Sale detail and printable/shareable receipt.
-   Daily, weekly, monthly, and custom date ranges.
-   Gross sales, discounts, returns, net sales, taxes if configured,
    payment totals.
-   Sales by employee, product, category, and branch.
-   Cashier shift summary / cash reconciliation should be planned after
    core checkout.
-   Profit reporting must use recorded cost basis and must be labelled
    accurately.
-   Revenue is not profit.
-   Gross profit calculation must define how cost of goods sold is
    valued.
-   Net profit requires expense and other accounting data; do not label
    sales minus purchase cost as net profit.

### 5.6 Employee and access management

Initial roles: - Owner. - Manager. - Cashier.

Permissions should be granular, not only hard-coded role names.
Examples: - `sales.create` - `sales.view_own` - `sales.view_branch` -
`sales.view_all` - `sales.void` - `sales.refund` - `products.view` -
`products.create` - `products.update` - `prices.update` -
`inventory.view` - `inventory.adjust` - `purchases.manage` -
`customers.manage` - `expenses.manage` - `reports.view_sales` -
`reports.view_profit` - `employees.invite` - `employees.manage` -
`branches.manage` - `subscription.manage` -
`organization.settings.manage`

Requirements: - Assign user to organization and optionally one or more
branches. - Enforce permissions in API, not only by hiding UI
controls. - Cashier sees own sales by default. - Owner controls manager
and cashier access. - Revoke membership and sessions. - Log role and
permission changes. - Do not allow a user to escalate their own
privileges.

### 5.7 Receipts and printers

-   Digital receipt view.
-   Share receipt as text or PDF/image where supported.
-   Print to compatible ESC/POS thermal printers.
-   Support 58mm and 80mm layouts where device/printer testing confirms
    compatibility.
-   Pair/select printer and print test page.
-   Shop name, address, phone, tax details if applicable, receipt
    number, date/time, cashier, line items, totals, payment method, and
    footer.
-   Reprint clearly marked as copy where appropriate.
-   Printer failure must not undo a completed sale.
-   Save receipt data locally so it can be printed after checkout.
-   Test Urdu rendering separately; many printers have limited native
    glyph support. Raster/image printing may be required.
-   Maintain a tested hardware compatibility matrix.

### 5.8 Offline MVP

MVP offline support: - Cached products and prices. - Local cart. -
Checkout with locally cached product data. - Local sale persistence. -
Local receipt generation and printing. - Durable outbox for
synchronization. - Visible pending/synced/failed status. - Retry with
backoff. - Idempotent server ingestion. - Conflict reporting.

Offline limitations: - The app cannot know current stock changes made by
other disconnected devices. - Do not claim strict real-time stock
accuracy across offline devices. - Define a configurable negative-stock
/ oversell policy. - For the first pilot, recommend one primary checkout
device per branch or online validation where available. - Offline
refunds/voids should be restricted or require explicit later
reconciliation.

### 5.9 Subscription and plan management

-   Free trial with configurable length.
-   Monthly and annual plans.
-   Plan feature entitlements and limits.
-   Manual payment activation for pilot.
-   Payment gateway integration only after provider onboarding and
    technical verification.
-   Signed webhook verification.
-   Idempotent webhook processing.
-   Renewal, grace period, past due, suspended, cancelled, expired
    states.
-   Never delete business records because a plan expires.
-   Provide export/data access and clear retention policy.
-   Avoid disabling access to local pending sales or existing receipts
    solely due to transient internet failure.
-   Enforce feature limits server-side.
-   Subscription status must be cached safely for offline operation with
    a defined expiry/grace policy.

### 5.10 SaaS super-admin

Separate web application and privileged access: - Tenant search and
details. - Subscription status and plan. - Trial and payment records. -
Suspend/reactivate with reason and audit record. - Plan and entitlement
management. - Platform metrics: registered tenants, paying tenants, MRR,
churn, failed payments, trial conversion. - Support tools with least
privilege. - No routine access to customer transaction details unless
authorized for support and audited. - Strong authentication, ideally
MFA. - Separate admin role model and session policy.

## 6. Later modules

Design extension points, but do not build all at MVP: - Suppliers and
purchase invoices. - Customer accounts and udhaar ledger. - Expenses. -
Returns and refunds. - Multiple branches and stock transfers. -
Loyalty. - Barcode label generation. - Wholesale pricing. - Batch, lot,
and expiry management. - Clothing variants. - Electronics serial numbers
and warranties. - Restaurant ordering. - Pharmacy workflows only after
domain-specific regulatory review. - Accounting integrations. - Advanced
analytics and forecasting.

------------------------------------------------------------------------

# PART III --- UX AND PRODUCT DESIGN

## 7. UX principles

-   Primary actions reachable with one hand.
-   Large touch targets and readable type.
-   Checkout screen should minimize navigation.
-   Search and scan must both be available.
-   Cart total should remain visually prominent.
-   Clearly distinguish online/offline and sync state.
-   Never hide errors that affect payment, stock, or receipt integrity.
-   Use plain language for non-technical users.
-   Avoid cluttered dashboards.
-   Use confirmation for destructive or financial actions.
-   Support low-end Android devices and variable screen sizes.
-   Plan for English and Urdu localization.
-   Use accessible contrast and semantic labels.

## 8. Suggested mobile navigation

Main tabs: 1. POS 2. Sales 3. Products 4. Inventory 5. More

Dashboard/home can summarize: - Today's sales. - Transaction count. -
Low-stock alerts. - Sync status. - Quick actions.

Role-based navigation: - Cashier: POS, own sales, printer/settings
limited to device. - Manager: branch operations and permitted reports. -
Owner: full business dashboard and management.

## 9. Core screens

### Authentication

-   Welcome.
-   Register.
-   Login.
-   Verify contact.
-   Forgot password.
-   Organization selection.
-   Branch selection.
-   Employee invitation acceptance.

### POS

-   Checkout home.
-   Scanner.
-   Product search results.
-   Cart.
-   Quantity editor.
-   Discount dialog.
-   Payment selection.
-   Sale confirmation.
-   Receipt detail.
-   Held carts if supported.

### Products and inventory

-   Product list.
-   Product detail.
-   Create/edit product.
-   Barcode assignment.
-   CSV import.
-   Stock overview.
-   Stock adjustment.
-   Stock movement history.
-   Low-stock list.

### Sales

-   Sales list.
-   Sale detail.
-   Receipt.
-   Refund/void workflow.
-   Daily summary.

### People and settings

-   Employees.
-   Invite employee.
-   Role/permission assignment.
-   Branch management.
-   Shop settings.
-   Printer setup.
-   Sync status.
-   Subscription and plan.
-   Help/support.

### Web owner dashboard

The Android app remains the primary operating interface. A responsive
web dashboard may be offered for owners who want larger reports and
administrative convenience, but do not make a PC mandatory.

------------------------------------------------------------------------

# PART IV --- TECHNICAL ARCHITECTURE

## 10. Architecture style

Use a **modular monolith** for the backend: - One deployable API
initially. - Modules organized by business domain. - Clear module
interfaces. - Shared database with tenant-scoped records. - Background
worker can be introduced when asynchronous workload justifies it. -
Avoid microservices until scale/team boundaries make them necessary.

Client applications: - Native Android app. - Responsive web owner/admin
application. - Separate platform super-admin area, or separate protected
app boundary.

## 11. Recommended stack

### Android

-   Kotlin.
-   Jetpack Compose.
-   Android Jetpack architecture components.
-   CameraX.
-   ML Kit Barcode Scanning, after checking current licensing and device
    requirements.
-   Room for local SQLite database.
-   Kotlin Coroutines and Flow.
-   Retrofit or Ktor client for API calls.
-   WorkManager for durable background synchronization.
-   Android Keystore for protected local secrets.
-   Bluetooth APIs and a maintained ESC/POS integration, after hardware
    validation.
-   Hilt or another maintained dependency injection framework.

### Backend

-   TypeScript.
-   NestJS.
-   REST API with OpenAPI documentation.
-   Prisma ORM or a carefully selected SQL data-access approach.
-   PostgreSQL.
-   Redis only when justified for caching, rate limiting, queues, or
    coordination.
-   Background jobs for reports, notifications, and scheduled
    subscription tasks.
-   Object storage for images and generated documents.
-   Structured logs and error monitoring.

### Web

-   Next.js.
-   TypeScript.
-   Tailwind CSS.
-   Accessible component library.
-   Server-side authorization for protected data.
-   Shared API contracts where appropriate.

### Infrastructure

-   Docker for local development and deployment consistency.
-   CI/CD through GitHub Actions.
-   Managed PostgreSQL with automated backups.
-   Object storage.
-   HTTPS and managed secrets.
-   Monitoring, error reporting, uptime checks, and database restore
    drills.

### Version policy

Do not pin versions from this document. Select compatible stable
releases at implementation time, document them in lockfiles, and record
major architectural choices in ADRs.

## 12. High-level component diagram

``` mermaid
flowchart TB
  subgraph Clients
    AND["Android POS"]
    WEB["Owner Web Dashboard"]
    ADMIN["SaaS Super Admin"]
  end

  subgraph AndroidDevice["Android Device"]
    CAM["Camera / Barcode Scanner"]
    ROOM["Room Local Database"]
    OUTBOX["Sync Outbox / WorkManager"]
    BT["Bluetooth ESC/POS Printer"]
  end

  subgraph API["NestJS Modular Monolith"]
    AUTH["Auth & Sessions"]
    TENANT["Organizations / Branches"]
    ACCESS["Membership / RBAC"]
    CATALOG["Global Catalogue"]
    PRODUCT["Shop Products"]
    STOCK["Inventory"]
    SALE["Sales / Checkout"]
    PAY["Payments"]
    REPORT["Reporting"]
    BILL["Subscriptions"]
    AUDIT["Audit"]
  end

  DB[("PostgreSQL")]
  OBJ["Object Storage"]
  JOB["Background Jobs"]
  PG["Payment Provider"]
  PUSH["Push Notification Provider"]

  AND <--> ROOM
  AND --> CAM
  AND --> BT
  ROOM <--> OUTBOX
  OUTBOX <--> API
  WEB <--> API
  ADMIN <--> API
  API <--> DB
  API --> OBJ
  API --> JOB
  BILL <--> PG
  JOB --> PUSH
```

## 13. Monorepo structure

Suggested starting structure:

``` text
digital-takhleeq-pos/
├── apps/
│   ├── android-pos/
│   │   ├── app/
│   │   └── feature-modules/
│   ├── api/
│   ├── owner-web/
│   └── super-admin-web/
├── packages/
│   ├── api-contracts/
│   ├── shared-types/
│   └── tooling/
├── infrastructure/
│   ├── docker/
│   ├── deployment/
│   ├── monitoring/
│   └── backups/
├── docs/
│   ├── architecture/
│   ├── database/
│   ├── api/
│   ├── security/
│   ├── product/
│   ├── hardware/
│   └── operations/
├── scripts/
├── .github/
│   └── workflows/
├── .env.example
├── docker-compose.yml
├── README.md
└── scratchpad.md
```

### Backend module structure

``` text
apps/api/src/
├── main.ts
├── app.module.ts
├── common/
│   ├── decorators/
│   ├── guards/
│   ├── filters/
│   ├── interceptors/
│   ├── pipes/
│   └── utils/
├── config/
├── database/
├── modules/
│   ├── auth/
│   ├── users/
│   ├── organizations/
│   ├── branches/
│   ├── memberships/
│   ├── roles/
│   ├── catalogue/
│   ├── products/
│   ├── inventory/
│   ├── sales/
│   ├── payments/
│   ├── customers/
│   ├── suppliers/
│   ├── purchases/
│   ├── expenses/
│   ├── reports/
│   ├── subscriptions/
│   ├── notifications/
│   ├── devices/
│   ├── sync/
│   └── audit/
└── health/
```

### Android feature structure

Organize by feature, with shared core modules:

``` text
apps/android-pos/
├── app/
├── core/
│   ├── common/
│   ├── design-system/
│   ├── database/
│   ├── network/
│   ├── scanner/
│   ├── printer/
│   ├── sync/
│   ├── security/
│   └── testing/
└── feature/
    ├── auth/
    ├── onboarding/
    ├── dashboard/
    ├── pos/
    ├── sales/
    ├── products/
    ├── inventory/
    ├── employees/
    ├── reports/
    ├── settings/
    └── subscription/
```

------------------------------------------------------------------------

# PART V --- DATA MODEL

## 14. Database design principles

1.  Use UUIDs for externally referenced entity IDs.
2.  Use `NUMERIC/DECIMAL` for money; never floating-point.
3.  Store currency code explicitly, initially `PKR`.
4.  Store timestamps in UTC; render in `Asia/Karachi`.
5.  Store barcodes as strings to preserve leading zeroes.
6.  Use foreign keys and database constraints.
7.  Add `organization_id` to tenant-owned records.
8.  Add `branch_id` where records are branch-specific.
9.  Snapshot product name, SKU, unit, and price into sale items.
10. Keep financial and inventory events auditable.
11. Prefer archive/soft-delete for business records referenced by
    transactions.
12. Use explicit status enums or constrained values.
13. Add indexes for tenant, branch, date, barcode, and common report
    filters.
14. Define retention and privacy rules before production.

## 15. Core entities

### Identity and tenancy

-   User
-   Organization
-   Branch
-   Membership
-   Role
-   Permission
-   RolePermission
-   MembershipRole or membership role assignment
-   Invitation
-   Device
-   Session / refresh-token record

### Product catalogue

-   CatalogueProduct
-   ProductIdentifier
-   Brand
-   Category
-   ShopProduct
-   UnitOfMeasure
-   ProductUnitConversion
-   ProductImage

### Inventory

-   InventoryBalance
-   StockMovement
-   StockAdjustment
-   StockCount
-   StockCountLine
-   StockTransfer
-   StockTransferLine

### Sales

-   Sale
-   SaleItem
-   Payment
-   Refund
-   RefundItem
-   HeldCart (if implemented)
-   ReceiptSequence or branch sequence record

### Commercial operations

-   Supplier
-   Purchase
-   PurchaseItem
-   Customer
-   CustomerLedgerEntry
-   Expense
-   ExpenseCategory

### SaaS

-   Plan
-   PlanEntitlement
-   Subscription
-   SubscriptionEvent
-   PaymentAttempt
-   WebhookEvent
-   Promotion (later)

### Reliability and governance

-   SyncBatch / SyncOperation
-   IdempotencyRecord
-   AuditLog
-   Notification
-   SupportTicket (later)

## 16. Suggested relational model

This is a conceptual schema. Claude must turn it into a reviewed Prisma
schema and migrations, not blindly assume every field is final.

``` text
User
- id
- full_name
- phone
- email
- password_hash / external_auth_reference
- status
- created_at
- updated_at

Organization
- id
- name
- slug
- owner_user_id
- currency_code
- timezone
- status
- created_at
- updated_at

Branch
- id
- organization_id
- name
- address
- phone
- status
- created_at

Membership
- id
- organization_id
- user_id
- status
- created_at

Role
- id
- organization_id (nullable for system roles)
- name
- is_system_role

Permission
- id
- key
- description

RolePermission
- role_id
- permission_id

MembershipRole
- membership_id
- role_id
- branch_id (nullable for organization-wide scope)

CatalogueProduct
- id
- canonical_name
- brand_id
- category_id
- description
- source
- verification_status
- created_at
- updated_at

ProductIdentifier
- id
- catalogue_product_id
- identifier_type
- identifier_value
- issuing_agency
- verified_at

ShopProduct
- id
- organization_id
- catalogue_product_id (nullable)
- name_snapshot
- sku
- unit_of_measure_id
- purchase_cost
- selling_price
- tax_profile_id (nullable)
- minimum_stock
- active
- created_at
- updated_at

BranchProduct
- id
- organization_id
- branch_id
- shop_product_id
- active

InventoryBalance
- id
- organization_id
- branch_id
- shop_product_id
- quantity
- updated_at
- UNIQUE(branch_id, shop_product_id)

StockMovement
- id
- organization_id
- branch_id
- shop_product_id
- movement_type
- quantity_delta
- unit_cost_snapshot (nullable)
- source_type
- source_id
- reason
- actor_user_id
- device_id
- created_at

Sale
- id
- organization_id
- branch_id
- cashier_user_id
- device_id
- client_transaction_id
- receipt_number
- status
- currency_code
- subtotal
- discount_total
- tax_total
- grand_total
- paid_total
- change_due
- completed_at
- created_at
- UNIQUE(organization_id, client_transaction_id)

SaleItem
- id
- sale_id
- shop_product_id
- product_name_snapshot
- sku_snapshot
- barcode_snapshot
- unit_snapshot
- quantity
- unit_price
- unit_cost_snapshot
- discount_amount
- tax_amount
- line_total

Payment
- id
- organization_id
- sale_id
- method
- amount
- reference
- status
- created_at

SubscriptionPlan
- id
- name
- billing_interval
- price
- currency_code
- active

PlanEntitlement
- id
- plan_id
- feature_key
- limit_value (nullable)
- enabled

Subscription
- id
- organization_id
- plan_id
- status
- starts_at
- current_period_start
- current_period_end
- trial_ends_at
- grace_ends_at
- cancelled_at
- provider
- provider_subscription_id

AuditLog
- id
- organization_id (nullable for platform events)
- actor_user_id
- action
- entity_type
- entity_id
- metadata_json
- ip_address (where appropriate)
- device_id
- created_at
```

### Schema review requirements

Before finalizing: - Decide whether a product can be shared by multiple
branches with branch-specific prices. - Decide whether stock is tracked
at branch level. - Define unit conversion and rounding rules. - Define
sale status lifecycle. - Define how tax-inclusive and tax-exclusive
pricing work. - Define discount authorization and maximums. - Define
inventory costing method. Start with a clearly documented method such as
weighted average or FIFO; do not mix methods. - Define refund stock
disposition (resellable, damaged, quarantine). - Define receipt
numbering and collision prevention. - Define account deletion and data
export. - Ensure tenant IDs are validated from authenticated
membership. - Add database constraints for non-negative values where
appropriate, while allowing explicit negative stock only if business
policy supports it.

## 17. Financial calculation rules

-   Use decimal arithmetic end-to-end.
-   Never calculate money with binary floating-point.
-   Define quantity precision by unit.
-   Define rounding policy and apply consistently.
-   Store line totals and transaction totals as server-validated
    snapshots.
-   Validate that payment total and change due reconcile.
-   Define treatment of partial payment and credit sale before enabling
    it.
-   Define whether discounts are before or after tax.
-   Preserve original sale amounts after a later price change.
-   Refunds reference original sale and item lines.
-   Do not silently edit completed sales; use void/refund/adjustment
    records.

Example:

``` text
line_subtotal = quantity * unit_price
line_discount = approved discount
taxable_amount = line_subtotal - line_discount
line_tax = tax calculation according to configured tax policy
line_total = taxable_amount + line_tax
sale_total = sum(line_total)
amount_due = sale_total - valid prior payments
change_due = max(0, tendered_cash - amount_due)
```

All calculations require tests for decimal quantities, rounding
boundaries, discounts, taxes, refunds, and split payments.

------------------------------------------------------------------------

# PART VI --- API DESIGN

## 18. API conventions

-   REST API under `/api/v1`.
-   JSON request/response.
-   OpenAPI/Swagger documentation.
-   Authentication through short-lived access token plus secure refresh
    mechanism.
-   Authorization enforced server-side.
-   Tenant and branch scope derived/validated from authenticated
    membership.
-   Consistent error envelope.
-   Pagination for lists.
-   Filtering and sorting allowlists.
-   Idempotency keys for sale creation, sync ingestion, payment actions,
    and webhook processing.
-   Request correlation ID.
-   Rate limits for authentication and sensitive endpoints.
-   API versioning and backward compatibility for supported mobile
    versions.

Example error envelope:

``` json
{
  "error": {
    "code": "INSUFFICIENT_PERMISSION",
    "message": "You do not have permission to perform this action.",
    "requestId": "request-uuid",
    "details": {}
  }
}
```

## 19. Proposed endpoint groups

### Auth

``` text
POST   /api/v1/auth/register
POST   /api/v1/auth/login
POST   /api/v1/auth/refresh
POST   /api/v1/auth/logout
POST   /api/v1/auth/verify-contact
POST   /api/v1/auth/forgot-password
POST   /api/v1/auth/reset-password
GET    /api/v1/auth/me
```

### Organizations and branches

``` text
POST   /api/v1/organizations
GET    /api/v1/organizations
GET    /api/v1/organizations/:organizationId
PATCH  /api/v1/organizations/:organizationId
POST   /api/v1/organizations/:organizationId/branches
GET    /api/v1/organizations/:organizationId/branches
PATCH  /api/v1/branches/:branchId
```

### Memberships and employees

``` text
GET    /api/v1/organizations/:organizationId/members
POST   /api/v1/organizations/:organizationId/invitations
POST   /api/v1/invitations/:token/accept
PATCH  /api/v1/memberships/:membershipId
DELETE /api/v1/memberships/:membershipId
GET    /api/v1/roles
POST   /api/v1/roles
PATCH  /api/v1/roles/:roleId
```

### Products and catalogue

``` text
GET    /api/v1/catalogue/products/lookup?barcode=
GET    /api/v1/products
POST   /api/v1/products
GET    /api/v1/products/:productId
PATCH  /api/v1/products/:productId
POST   /api/v1/products/import
GET    /api/v1/products/export
```

### Inventory

``` text
GET    /api/v1/inventory
GET    /api/v1/inventory/:productId
POST   /api/v1/inventory/adjustments
GET    /api/v1/inventory/movements
POST   /api/v1/inventory/counts
```

### Sales

``` text
POST   /api/v1/sales
GET    /api/v1/sales
GET    /api/v1/sales/:saleId
POST   /api/v1/sales/:saleId/void
POST   /api/v1/sales/:saleId/refunds
GET    /api/v1/sales/:saleId/receipt
```

### Sync

``` text
GET    /api/v1/sync/bootstrap
POST   /api/v1/sync/push
GET    /api/v1/sync/pull?cursor=
GET    /api/v1/sync/status
```

### Reports

``` text
GET    /api/v1/reports/summary
GET    /api/v1/reports/sales-by-period
GET    /api/v1/reports/sales-by-cashier
GET    /api/v1/reports/top-products
GET    /api/v1/reports/inventory
```

### Subscriptions

``` text
GET    /api/v1/subscriptions/current
GET    /api/v1/subscription-plans
POST   /api/v1/subscriptions/trial
POST   /api/v1/subscriptions/checkout
POST   /api/v1/subscriptions/cancel
POST   /api/v1/webhooks/:provider
```

### Platform admin

``` text
GET    /api/v1/platform/organizations
GET    /api/v1/platform/subscriptions
POST   /api/v1/platform/organizations/:id/suspend
POST   /api/v1/platform/organizations/:id/reactivate
POST   /api/v1/platform/plans
PATCH  /api/v1/platform/plans/:id
GET    /api/v1/platform/metrics
```

These are endpoint candidates, not permission to expose every endpoint
publicly. Each endpoint needs request validation, authorization, rate
limits as appropriate, audit policy, and tests.

## 20. Sale creation contract (illustrative)

Request:

``` json
{
  "clientTransactionId": "client-generated-uuid",
  "branchId": "branch-uuid",
  "deviceId": "device-uuid",
  "currencyCode": "PKR",
  "items": [
    {
      "shopProductId": "product-uuid",
      "quantity": "2",
      "unitPrice": "250.00",
      "discountAmount": "0.00"
    }
  ],
  "payments": [
    {
      "method": "CASH",
      "amount": "500.00"
    }
  ],
  "clientCreatedAt": "2026-01-01T10:00:00Z"
}
```

Server behaviour: 1. Authenticate user. 2. Resolve organization
membership and branch permission. 3. Check subscription entitlement for
creating sales, with documented offline/grace policy. 4. Validate
idempotency/client transaction ID. 5. Fetch authoritative product/price
rules where online policy requires. 6. Validate quantities, discounts,
payment amounts, and status. 7. Lock or safely update inventory rows to
avoid race conditions. 8. Create sale, sale items, payments, stock
movements, and audit event in one database transaction. 9. Return
canonical sale, receipt number, totals, and synchronization
acknowledgement. 10. If the same client transaction ID is retried,
return the existing canonical sale rather than creating a duplicate.

**Important:** Never trust the client-provided total, unit price,
discount, tenant ID, cashier ID, or permission. The server must derive
or validate these values. For offline sales, preserve client snapshots
and apply a documented reconciliation policy when uploaded.

------------------------------------------------------------------------

# PART VII --- BARCODE AND PRODUCT CATALOGUE

## 21. Barcode/QR behaviour

Support common retail formats as justified by scanner SDK and pilot
evidence: - EAN-13 - EAN-8 - UPC-A - UPC-E - Code 128 - QR Code

Do not assume every QR code is a product identifier. Treat QR payloads
as untrusted data; do not automatically open arbitrary URLs.

Barcode values must be strings, never numeric types, to preserve leading
zeroes.

### Scanner flow

``` text
Open scanner
  -> Camera permission
  -> CameraX preview
  -> Barcode detector
  -> Normalize detected value
  -> Debounce duplicate frame detections
  -> Search local shop product index
      -> Found: add to cart
      -> Not found: lookup shared catalogue if online
          -> Found: prompt owner to add to shop catalogue
          -> Not found: quick-create product
  -> Return to checkout
```

Scanner requirements: - Camera permission denial fallback. - Flashlight
toggle. - Low-light handling. - Focus and camera lifecycle handling. -
Avoid repeated scans from continuous frames. - Manual barcode entry
fallback. - Product not found workflow. - Device performance test on
lower-end Android devices.

## 22. Central product catalogue strategy

Separate global product identity from shop-specific commercial records.

### Global catalogue data

-   GTIN/barcode identifiers.
-   Product name.
-   Brand.
-   Manufacturer if verified.
-   Category.
-   Package size and unit.
-   Product image and source.
-   Verification status.
-   Data provenance and licence metadata.

### Shop-specific data

-   Selling price.
-   Purchase cost.
-   Branch stock.
-   Supplier.
-   Minimum stock.
-   Tax treatment.
-   Active status.
-   Shop's own SKU and product name override.

A barcode identifies a trade item; it does not provide the shop's
selling price or guarantee current stock.

### Potential data sources to investigate

1.  **GS1 Pakistan / Verified by GS1**
    -   Contact GS1 Pakistan for commercial terms, bulk GTIN access, API
        availability, permitted fields, attribution, coverage, and
        redistribution rights.
    -   Do not assume a public lookup page means a free bulk API or
        unrestricted database licence.
    -   Website: https://gs1pk.org/
    -   Verify current official documentation and service availability
        before integration.
2.  **Open Food Facts**
    -   Public food product database and API.
    -   Investigate Pakistan coverage and product quality.
    -   Review ODbL obligations, attribution, database sharing, and
        implications for combining/redistributing data.
    -   Documentation:
        https://openfoodfacts.github.io/openfoodfacts-server/api/
    -   Website: https://world.openfoodfacts.org/
    -   Do not copy data into a proprietary closed catalogue without a
        legal/licensing review.
3.  **Merchant-contributed catalogue**
    -   Shopkeeper submits barcode, name, brand, package size, image.
    -   Deduplicate by identifier.
    -   Store contributor and provenance.
    -   Mark unverified until reviewed.
    -   Provide report/correction workflow.
    -   Do not represent unverified submissions as manufacturer-verified
        facts.
4.  **Supplier/distributor imports**
    -   Invite local wholesalers and distributors to provide licensed
        CSV/API catalogues.
    -   Record source and licence.
    -   Build a validated CSV import template.
5.  **Manual entry**
    -   Always support manual product creation.
    -   Include barcode assignment and duplicate warning.
    -   Allow barcode-less produce and weighed goods.

### Catalogue lookup flow

``` text
Scan barcode
  -> Search tenant's shop products
  -> If not found, search local cached global catalogue
  -> If online, query permitted external/internal catalogue sources
  -> Display candidate match and source/verification status
  -> Owner confirms and sets shop-specific price/cost/stock
  -> Save shop product and identifier mapping
```

Do not make checkout dependent on a third-party catalogue being online.

------------------------------------------------------------------------

# PART VIII --- OFFLINE AND SYNCHRONIZATION

## 23. Local data model

Use Room/SQLite for: - Cached organization and branch configuration. -
User's permitted product catalogue. - Local inventory snapshot with
last-sync time. - Pending sales. - Pending stock operations where
permitted. - Receipt snapshots. - Sync outbox. - Sync cursor and device
metadata.

Sensitive tokens must be protected using platform security facilities.
Do not store plaintext passwords or long-lived secrets in ordinary
preferences.

## 24. Outbox pattern

Every offline-capable operation should be persisted locally before the
UI reports durable success.

Example local outbox record:

``` text
id: UUID
device_id: UUID
organization_id: UUID
branch_id: UUID
operation_type: SALE_CREATE
client_operation_id: UUID
payload: versioned JSON
created_at: UTC timestamp
attempt_count: integer
next_attempt_at: timestamp
status: PENDING | SYNCING | SYNCED | FAILED | NEEDS_REVIEW
last_error_code: nullable
```

### Synchronization rules

-   Persist locally first.
-   Use WorkManager with network constraints for background sync.
-   Retry transient errors with exponential backoff and jitter.
-   Do not retry permanent validation errors indefinitely.
-   Use idempotency keys.
-   Server returns canonical IDs and accepted/rejected status.
-   Keep user-visible sync status.
-   Preserve failed payload for investigation without exposing sensitive
    data in logs.
-   Use versioned payload contracts.
-   Support pagination/cursors for pulling updates.
-   Resolve conflicts explicitly; never silently overwrite.

### Conflict policy

Define separate rules for: - Sale upload duplication. - Product price
changed while offline. - Product archived while offline. - Stock
oversold on multiple devices. - Employee permission revoked while device
offline. - Subscription expires while device offline. - Refund created
offline. - Device lost or compromised.

For MVP, avoid offline operations with high fraud or consistency risk,
such as unrestricted refunds and price overrides.

## 25. Offline security and limits

-   Device registration and revocation.
-   Encrypted or platform-protected local sensitive data where
    appropriate.
-   App lock/PIN option for shared devices.
-   Auto-lock after inactivity.
-   Limit offline session lifetime.
-   Do not claim revocation is instantaneous while a device is offline.
-   Define maximum offline duration and policy.
-   Clear local data safely on logout/removal, while protecting
    unsynchronized sales from accidental loss through a controlled
    recovery workflow.

------------------------------------------------------------------------

# PART IX --- SUBSCRIPTIONS AND COMMERCIAL MODEL

## 26. Initial plan hypothesis

These are hypotheses for customer interviews, not finalized market
prices.

  ------------------------------------------------------------------------
  Plan                              Indicative price Intended audience
  --------------------- ---------------------------- ---------------------
  Trial                         Free, limited period Evaluation

  Basic                           PKR 499--699/month Single small shop

  Growth                        PKR 999--1,499/month Shop with staff and
                                                     richer reports

  Pro                         PKR 1,999--2,999/month Multiple branches /
                                                     advanced operations
  ------------------------------------------------------------------------

Validate willingness to pay with real shopkeepers. Compare local
alternatives, hardware cost, support burden, and value delivered before
launch.

### Potential entitlements

-   Maximum branches.
-   Maximum active employees.
-   Number of registered devices.
-   Advanced reports.
-   Supplier/purchase module.
-   Customer ledger.
-   Data export.
-   Priority support.
-   Additional integrations.

Do not hard-code plan names in business logic. Use feature entitlements
and limits stored in the database.

## 27. Subscription state machine

Possible states: - `TRIALING` - `ACTIVE` - `PAST_DUE` - `GRACE_PERIOD` -
`SUSPENDED` - `CANCELLED` - `EXPIRED`

Define exact transitions and allowed operations.

Example policy: - Trial: plan entitlements enabled until trial end. -
Active: entitled access. - Past due: reminder and retry. - Grace:
temporary access based on published policy. - Suspended: restrict new
cloud operations, preserve read/export/support access as policy
permits. - Cancelled: access through paid-through date unless immediate
cancellation is contractually required. - Expired: renewal required for
paid features; never delete business data automatically.

## 28. Payment provider strategy

Pakistan provider onboarding, merchant eligibility, settlement, fees,
recurring billing support, refunds, and webhook behaviour must be
verified directly with each provider.

Potential providers to evaluate: - Safepay: https://safepay.com.pk/ -
Other licensed/available local payment gateways and bank merchant
services. - Manual bank transfer / supported wallet payment for pilot,
with admin verification.

Do not assume a gateway supports automatic recurring card charges for
every merchant. Confirm: - Merchant eligibility and required
documents. - Supported payment methods. - Recurring mandate/consent. -
Tokenization model. - Refund support. - Webhook signature
verification. - Retry behaviour. - Settlement timing and fees. - Dispute
handling. - Sandbox and production differences.

### Payment workflow

1.  Organization selects a plan.
2.  Backend creates pending subscription/payment attempt.
3.  Backend creates provider checkout session.
4.  Customer completes provider-hosted payment.
5.  Provider sends signed webhook.
6.  Backend verifies signature and event.
7.  Backend stores webhook event idempotently.
8.  Backend confirms payment with provider if required.
9.  Subscription becomes active.
10. App refreshes entitlements.

Never activate solely from a client redirect/success screen.

## 29. SaaS financial metrics

Track: - MRR. - ARR (annualized recurring revenue). - Paying tenants. -
Trial-to-paid conversion. - Monthly logo churn. - Revenue churn. -
Failed payment rate. - Average revenue per account. - Customer
acquisition cost when measurable. - Support cost per tenant. - Gross
margin.

Clearly distinguish gross subscription receipts from revenue recognized,
taxes, refunds, fees, and profit.

------------------------------------------------------------------------

# PART X --- SECURITY, PRIVACY, AND COMPLIANCE

## 30. Security baseline

-   HTTPS only in production.
-   Password hashing using a modern password-hashing algorithm such as
    Argon2id or appropriately configured bcrypt.
-   Short-lived access tokens and secure refresh-token
    rotation/revocation.
-   Rate limiting and brute-force protection.
-   MFA for platform administrators; consider owner MFA.
-   Server-side RBAC.
-   Tenant isolation on every query and mutation.
-   PostgreSQL Row-Level Security as defence in depth where practical.
-   Parameterized queries / ORM-safe access.
-   Input validation and output encoding.
-   Secure file upload validation.
-   Secrets manager/environment-based secrets.
-   Encryption at rest provided by infrastructure and additional
    field-level encryption where justified.
-   Audit sensitive actions.
-   Dependency scanning and patching.
-   Backups and tested restore process.
-   Monitoring and alerting.
-   Security incident response procedure.

### Tenant isolation requirements

-   Tenant scope is derived from authenticated membership.
-   Client cannot select arbitrary organization IDs to access data.
-   Every tenant-owned query includes tenant scope.
-   Branch permissions are checked separately.
-   Background jobs carry validated tenant context.
-   Cache keys include tenant scope.
-   Object-storage paths and signed URLs are tenant-scoped.
-   Exports verify tenant and user permissions.
-   Tests attempt cross-tenant access for every sensitive resource.

## 31. Privacy and legal review

Before commercial launch, obtain appropriate local legal/accounting
advice regarding: - Pakistan data protection and privacy obligations
applicable at launch. - Consumer and electronic transaction
requirements. - Tax invoice requirements and applicable tax rules. -
Payment gateway and merchant requirements. - Data retention and
deletion. - Customer consent and marketing messages. - Employee personal
information. - Third-party catalogue licensing. - Terms of service and
privacy policy. - Refund and subscription cancellation policy.

Do not claim tax compliance or legal certification without a verified
implementation and professional review.

------------------------------------------------------------------------

# PART XI --- HARDWARE AND RECEIPT PRINTING

## 32. Printer integration strategy

Initial target: - Android phone. - Bluetooth ESC/POS-compatible thermal
printer. - 58mm and 80mm paper widths, subject to testing.

Do not assume all printers are identical. Different manufacturers vary
in: - Bluetooth pairing and permissions. - ESC/POS command support. -
Character encodings. - Paper width and printable area. - Image/raster
printing. - Cutting support. - Connection stability.

### Printer module responsibilities

-   Discover/pair or connect to selected printer.
-   Maintain printer configuration per device/branch as appropriate.
-   Test connection.
-   Format receipt.
-   Send print job.
-   Report success/failure.
-   Reconnect safely.
-   Prevent duplicate printing caused by retries.
-   Allow reprint from sale history.

### Hardware test matrix

Record: - Phone make/model. - Android version. - Printer make/model. -
Bluetooth profile/connection method. - Paper width. - Text layout. -
Logo/image output. - Urdu output. - Print time. - Disconnect/reconnect
behaviour. - Long receipt behaviour.

### Receipt layout

``` text
             SHOP NAME
          Address / Phone
--------------------------------
Receipt: BR01-00001234
Date: 15-12-2026  08:30 PM
Cashier: Employee Name
--------------------------------
Item              Qty   Amount
Milk 1L            2     500.00
Biscuits           3     240.00
--------------------------------
Subtotal                 740.00
Discount                   0.00
Tax                        0.00
TOTAL                    740.00
Paid                     800.00
Change                    60.00
--------------------------------
Payment: CASH
       Thank you!
```

Example only. Format currency, dates, tax details, and language
according to branch settings.

------------------------------------------------------------------------

# PART XII --- TESTING AND QUALITY

## 33. Required test layers

### Unit tests

-   Money calculations.
-   Quantity/unit conversions.
-   Discounts.
-   Tax policy.
-   Payment reconciliation.
-   Subscription entitlements.
-   Permission checks.
-   Inventory movement rules.
-   Sync state transitions.

### Integration tests

-   Sale creation transaction.
-   Stock movement and balance update.
-   Refund workflow.
-   Tenant-scoped queries.
-   Invitation acceptance.
-   Subscription activation from verified webhook.
-   Idempotent sync ingestion.
-   Database migration and constraints.

### End-to-end tests

-   Register owner and create shop.
-   Add product.
-   Scan/search product.
-   Complete cash sale.
-   Print receipt.
-   View sale in owner report.
-   Invite cashier and restrict permissions.
-   Process offline sale and sync.
-   Renew or expire subscription.

### Security tests

-   Cross-tenant IDOR attempts.
-   Branch privilege escalation.
-   Role escalation.
-   Refresh-token replay.
-   Brute-force login.
-   Malicious file upload.
-   Webhook spoofing/replay.
-   Duplicate payment event.
-   Unauthorized refunds.
-   Sensitive data leakage in logs.

### Hardware/manual tests

-   Camera focus and low light.
-   Barcode scanning speed.
-   Bluetooth pairing.
-   Printer disconnection.
-   App process killed during pending sync.
-   Phone reboot with unsynced sale.
-   Low storage.
-   Battery saver/background restrictions.
-   Low-end device performance.
-   Urdu receipt rendering.

## 34. Critical acceptance criteria

MVP is not ready for pilot until:

1.  A shop owner can register and create a shop.
2.  Owner can add products manually and assign barcodes.
3.  Cashier can sign in with separate credentials.
4.  Cashier can scan a supported barcode and add the correct shop
    product.
5.  Unknown barcode can be handled without blocking checkout.
6.  Sale total is correct using decimal arithmetic.
7.  Completed sale is stored exactly once.
8.  Stock movement and sale records are transactionally consistent.
9.  Receipt can be viewed and reprinted.
10. At least one supported Bluetooth printer works on tested devices.
11. Offline sale is persisted locally and survives app restart.
12. Pending sale syncs once connectivity returns.
13. Tenant A cannot access Tenant B's data.
14. Cashier cannot perform owner-only operations.
15. Owner can see daily sales and cashier attribution.
16. Backup restoration has been tested.
17. Errors and sync failures are visible and recoverable.
18. Subscription expiry behaviour is tested and documented.

------------------------------------------------------------------------

# PART XIII --- DEVELOPMENT ROADMAP

## 35. Milestone 0: Discovery and foundation

Deliverables: - Repository audit. - Architecture decision records. -
Product requirements. - UX flow map. - Threat model. - Data model
draft. - Local development environment. - CI pipeline baseline. -
`.env.example`. - Docker Compose for local PostgreSQL and required
services. - Formatting, linting, and test commands. - README setup
guide.

Exit criteria: - New developer can clone and run the documented local
environment. - Architecture and initial scope are approved. - No
production secrets are committed.

## 36. Milestone 1: Identity and multi-tenancy

Deliverables: - Registration/login. - User model. - Organization
creation. - Branch creation. - Membership model. - Owner role and
permission system. - Employee invitation. - Tenant-scoped API guards. -
Audit logging foundation.

Exit criteria: - Owner creates organization and branch. - User can join
through invitation. - Cross-tenant tests pass.

## 37. Milestone 2: Product catalogue and scanner

Deliverables: - Shop product CRUD. - Barcode identifier model. - Product
search. - CameraX scanner. - Barcode normalization. - Unknown barcode
flow. - Manual product creation. - Local product cache.

Exit criteria: - Supported barcodes scan on representative Android
devices. - Leading zeros preserved. - Duplicate frame detections do not
add duplicate cart items unintentionally.

## 38. Milestone 3: Checkout and receipts

Deliverables: - Cart. - Quantity and discount rules. - Cash payment. -
Sale transaction. - Sale item snapshots. - Inventory movement on sale. -
Receipt view. - Receipt numbering. - Reprint.

Exit criteria: - Financial calculation tests pass. - Duplicate requests
do not create duplicate sales. - Sale and inventory are transactionally
consistent.

## 39. Milestone 4: Printer and offline checkout

Deliverables: - Printer connection abstraction. - Test print. - Receipt
printing. - Room local database. - Local sale persistence. - Outbox. -
WorkManager sync. - Sync status UI. - Idempotent sync API.

Exit criteria: - Offline sale survives app restart. - Sale syncs once
after reconnection. - Tested printer/device matrix is documented.

## 40. Milestone 5: Inventory and reporting

Deliverables: - Stock overview. - Stock adjustments. - Stock movement
history. - Low-stock alerts. - Daily/weekly/monthly reports. - Sales by
cashier. - Basic owner dashboard.

Exit criteria: - Reports reconcile to underlying sales/payment
records. - Cashier visibility restrictions pass tests.

## 41. Milestone 6: SaaS subscriptions and super-admin

Deliverables: - Plan and entitlement models. - Trial lifecycle. - Manual
payment recording. - Subscription state machine. - Super-admin tenant
management. - Payment provider sandbox integration after due
diligence. - Verified webhooks and idempotency. - Billing reports.

Exit criteria: - Plan limits enforced server-side. - Webhook replay does
not duplicate activation. - Expired subscription does not erase data.

## 42. Milestone 7: Pilot and launch

Deliverables: - Pilot onboarding. - Support workflow. - Privacy policy
and terms. - Backup/restore runbook. - Monitoring. - Performance
checks. - Android release signing. - Play Store listing and privacy
declarations. - Production deployment. - Incident response checklist.

Exit criteria: - 5--10 pilot shops complete real workflows. - Critical
defects resolved. - Shop owners understand backup, offline, pricing, and
subscription behaviour. - Support and recovery process is operational.

### Indicative timeline

A focused small team may need roughly 14--20 weeks for a constrained
first commercial release, but this is a planning estimate, not a
commitment. Hardware testing, offline edge cases, payment onboarding,
and product discovery may extend it. A solo developer should plan for a
longer schedule.

------------------------------------------------------------------------

# PART XIV --- BUSINESS VALIDATION AND LAUNCH

## 43. Pilot research

Before committing to a large build, interview 5--10 local shopkeepers.

Questions: - How do you currently record sales? - How many transactions
per day? - How many products do you sell? - How many products have
barcodes? - How do you track loose/weighted items? - How many employees
use the counter? - Do employees share one phone/account? - Do customers
request receipts? - Which thermal printer do you own, if any? - How
reliable is your internet? - How do you handle udhaar? - How do you
track purchases and suppliers? - What is the biggest source of stock
mismatch? - What would make you switch? - What monthly price would feel
reasonable? - Would you pay for setup/training?

Observe actual checkout workflows. Do not rely only on stated
preferences.

## 44. Pilot metrics

Track: - Time from first scan to completed sale. - Barcode match rate. -
Unknown product rate. - Failed/abandoned checkout rate. - Printer
success rate. - Offline sync success rate. - Inventory discrepancy
rate. - Daily active shops. - Weekly active cashiers. - Transactions per
active shop. - Support tickets per shop. - Trial-to-paid conversion. -
30/60/90-day retention.

Do not collect more personal data than necessary. Make analytics
privacy-conscious.

## 45. Customer onboarding

1.  Create shop account.
2.  Configure shop and branch.
3.  Import or add products.
4.  Set selling prices and opening stock.
5.  Connect printer.
6.  Create employee accounts.
7.  Train owner and cashier.
8.  Run test sale and refund/void demonstration.
9.  Explain offline and sync status.
10. Explain backups, subscription, and support.

Offer assisted onboarding for early pilot shops. Record repeated setup
problems and simplify the product.

------------------------------------------------------------------------

# PART XV --- OPERATIONS AND DEPLOYMENT

## 46. Environments

Maintain: - Local development. - Automated test/CI. - Staging. -
Production.

Never use production customer data in local or staging environments
unless appropriately anonymized and explicitly authorized.

## 47. Deployment baseline

-   Containerized API.
-   Managed PostgreSQL.
-   Automated migrations with reviewed release process.
-   Object storage.
-   HTTPS.
-   Secret manager.
-   Monitoring and error tracking.
-   Structured logs with sensitive data redacted.
-   Database backups.
-   Point-in-time recovery if supported and affordable.
-   Documented restore drill.
-   Health/readiness endpoints.
-   Rollback strategy.
-   Rate limits and WAF/security controls as appropriate.

## 48. Backup and recovery

Define: - Recovery Point Objective (RPO). - Recovery Time Objective
(RTO). - Backup frequency. - Retention period. - Encryption. - Access
control. - Restore testing schedule. - Incident owner.

A backup that has never been restored is not a proven recovery strategy.

## 49. Observability

Monitor: - API latency and error rates. - Database connections and query
performance. - Sync queue age and failures. - Payment webhook
failures. - Subscription renewal failures. - Printer-related support
reports. - Background job failures. - Storage capacity. - Backup
success. - Android crash-free sessions.

Never log passwords, tokens, full payment credentials, or unnecessary
customer data.

------------------------------------------------------------------------

# PART XVI --- RISKS AND DECISIONS

## 50. Major risks

  -----------------------------------------------------------------------
  Risk                                Mitigation
  ----------------------------------- -----------------------------------
  Incorrect sale totals               Decimal arithmetic, server
                                      validation, automated tests

  Duplicate offline sales             UUID + idempotency + unique
                                      constraints

  Cross-shop data leakage             Tenant-scoped access, RLS where
                                      appropriate, security tests

  Offline stock oversell              Explicit policy, conflict flags,
                                      branch/device limits

  Barcode catalogue gaps              Manual entry, merchant catalogue,
                                      licensed sources

  Unlicensed catalogue copying        Source provenance and legal review

  Printer incompatibility             Hardware matrix and abstraction
                                      layer

  Subscription payment disputes       Signed webhooks, provider
                                      reconciliation, audit

  Shopkeeper confusion                Usability testing and assisted
                                      onboarding

  Excessive scope                     Strict MVP and milestone acceptance
                                      criteria

  Data loss                           Local persistence, cloud backups,
                                      restore drills

  Employee misuse                     Least privilege, individual
                                      accounts, audit trail
  -----------------------------------------------------------------------

## 51. Architecture decisions to record (ADRs)

Create one short ADR per significant decision: - ADR-001: Modular
monolith. - ADR-002: Native Kotlin Android. - ADR-003: PostgreSQL as
primary database. - ADR-004: Multi-tenant shared database strategy. -
ADR-005: Tenant isolation and RLS policy. - ADR-006: Room local
database. - ADR-007: Offline outbox and idempotent sync. - ADR-008:
Money and quantity precision. - ADR-009: Inventory costing method. -
ADR-010: Receipt numbering. - ADR-011: Printer integration
abstraction. - ADR-012: Subscription entitlement model. - ADR-013:
Authentication/session strategy. - ADR-014: Product catalogue licensing
strategy. - ADR-015: Backup and recovery targets.

Each ADR should include: - Context. - Decision. - Alternatives
considered. - Consequences. - Date and status.

## 52. Open questions to resolve during discovery

Do not block initial repository planning on all of these, but resolve
before implementing the relevant module:

1.  Phone-only registration or email plus phone?
2.  Is one phone shared by multiple cashiers, or does each cashier use
    their own device?
3.  Is one checkout device per branch the initial pilot policy?
4.  Can sales proceed when local stock appears insufficient?
5.  Should negative stock be permitted?
6.  Which inventory costing method is needed for gross profit?
7.  Which tax scenarios must be supported?
8.  Are credit/udhaar sales part of MVP or phase two?
9.  Which exact printer models are available for pilot testing?
10. Is receipt sharing via PDF, image, or text sufficient initially?
11. What is the legal/licensing position for catalogue sources?
12. Which payment provider will approve the merchant account and
    required recurring model?
13. What are the final subscription prices and trial length?
14. What customer data export and deletion policies are required?
15. What offline session duration is acceptable?

------------------------------------------------------------------------

# PART XVII --- CLAUDE CODE EXECUTION PLAN

## 53. How Claude should work through this scratchpad

Do not start by generating the complete codebase.

### Step 1 --- Repository reconnaissance

-   Inspect current working directory and Git status.
-   Identify existing applications and code.
-   Identify existing conventions and dependencies.
-   Read all relevant project documentation.
-   Report findings and risks.
-   Do not delete or overwrite existing work.

### Step 2 --- Architecture proposal

-   Confirm the MVP scope.
-   Propose exact monorepo tooling.
-   Propose exact Android module setup.
-   Propose backend module boundaries.
-   Draft database ERD.
-   Draft tenant threat model.
-   Draft offline sale/sync sequence.
-   List unresolved decisions.

### Step 3 --- Foundation implementation

After approval: - Create monorepo structure. - Add lint/format/test
tooling. - Add environment templates. - Add local PostgreSQL Docker
Compose. - Add health endpoint. - Add CI workflow. - Add architecture
docs and ADRs.

### Step 4 --- Vertical implementation

Implement milestones in order. Each milestone must include: - UI. -
API. - Database migration. - Authorization. - Automated tests. -
Documentation. - Acceptance criteria.

### Step 5 --- Hardware validation

Do not claim scanning or printing complete based only on mocks. Test on
physical Android devices and actual printer models.

### Step 6 --- Production readiness

Run security, backup/restore, load, offline recovery, and
tenant-isolation tests before onboarding real shops.

## 54. First prompt to Claude Code

Use this as the first instruction after providing this file:

``` text
Read the complete scratchpad.md carefully. Treat it as the product and architecture baseline for Digital Takhleeq POS.

You are the principal architect and engineering lead. Do not generate the entire application immediately.

PHASE 1 — RECONNAISSANCE AND PLANNING

1. Inspect the repository and Git status.
2. Identify whether it is empty or contains existing code.
3. Inspect installed tooling and relevant project conventions.
4. Compare the repository state with the scratchpad.
5. Identify architectural conflicts, missing decisions, and technical risks.
6. Propose the exact monorepo structure and development tooling.
7. Draft the initial ER diagram and tenant-isolation strategy.
8. Draft the offline sale and synchronization sequence.
9. Propose Milestone 0 tasks with file paths and acceptance criteria.
10. Identify which decisions need my approval before implementation.

Do not:
- Scaffold every feature at once.
- Invent payment gateway credentials or catalogue APIs.
- Hard-code unverified product records.
- Use floating-point money calculations.
- Trust tenant IDs or prices supplied by the mobile client.
- Skip automated tests.
- Commit secrets.
- Claim hardware functionality without physical testing.
- Introduce microservices without a demonstrated need.

Return:
A. Repository findings.
B. Proposed architecture.
C. Proposed folder structure.
D. Initial database model and ER diagram.
E. Security and offline risks.
F. Milestone-by-milestone execution plan.
G. Exact questions requiring my decision.

Wait for approval before making broad architectural changes or implementing Milestone 0.
```

## 55. Subsequent milestone prompts

After approving the plan, use focused instructions:

### Foundation

``` text
Implement approved Milestone 0 only. Create the documented foundation, development environment, CI checks, environment templates, and setup instructions. Run all checks and report exact results.
```

### Identity and tenancy

``` text
Implement Milestone 1 only. Build authentication, organizations, branches, memberships, invitations, RBAC, and tenant isolation. Include cross-tenant security tests and migrations.
```

### Product and scanning

``` text
Implement Milestone 2 only. Build shop product management, barcode lookup, product search, Android camera scanning, and unknown-product handling. Test on a physical Android device before claiming scanner completion.
```

### Checkout

``` text
Implement Milestone 3 only. Build cart, decimal-safe totals, cash checkout, transactional sale and inventory records, receipt generation, and idempotent sale creation. Add comprehensive financial tests.
```

### Offline and printer

``` text
Implement Milestone 4 only. Build Room persistence, durable outbox, WorkManager synchronization, retry and idempotency, printer abstraction, and ESC/POS printing. Test app restart and real printer hardware.
```

### Reporting and subscriptions

``` text
Implement the next approved milestone only. Verify every report against source transactions. Implement subscription state and entitlements server-side. Payment provider integration must use verified provider documentation and signed webhooks.
```

------------------------------------------------------------------------

# PART XVIII --- DEFINITION OF DONE

## 56. Engineering definition of done

A feature is complete only when: - Requirements are documented. - UI
states include loading, empty, success, and error. - Inputs are
validated. - Authorization is enforced server-side. - Tenant/branch
boundaries are enforced. - Database migrations are reversible or have a
documented recovery plan. - Business rules have automated tests. -
Relevant integration tests pass. - Logs avoid sensitive data. -
Accessibility and device behaviour are considered. - Documentation is
updated. - Known limitations are recorded. - Manual hardware checks are
completed where relevant.

## 57. Commercial definition of done

The product is ready for a controlled pilot only when: - Owner
onboarding works. - Cashier onboarding works. - Real products can be
scanned or manually selected. - Cash sale completes correctly. - Receipt
can be printed on a tested printer. - Offline sale is recoverable and
synchronizes exactly once. - Owner reports reconcile with
transactions. - Employee permissions work. - Tenant isolation tests
pass. - Backup restore is demonstrated. - Support and issue-reporting
process exists. - Subscription and data-retention terms are clear.

------------------------------------------------------------------------

# FINAL PRODUCT DIRECTION

Build Digital Takhleeq POS as a reliable, mobile-first retail platform
for Pakistani kiryana stores.

The first objective is not to build the largest feature set. It is to
make these five operations dependable:

1.  Identify a product.
2.  Complete a sale accurately.
3.  Print or share a receipt.
4.  Keep inventory and sales records consistent.
5.  Let the owner monitor the shop and employees.

Everything else should grow around that reliable core.

**Build small, validate with real shops, protect financial data, and
expand only when customer evidence justifies it.**
