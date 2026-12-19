import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Conventions (scratchpad §14):
 * - UUIDv7 primary keys (time-ordered, PostgreSQL 18 `uuidv7()`).
 * - Timestamps are `timestamptz` (UTC); rendered in Asia/Karachi by clients.
 * - Every tenant-owned row carries `organization_id`. Branch-scoped rows reference
 *   `(organization_id, branch_id)` so a row can never point at another tenant's branch.
 */

const id = () =>
  uuid('id')
    .primaryKey()
    .default(sql`uuidv7()`);
const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();

export const users = pgTable(
  'users',
  {
    id: id(),
    /** Stored lower-cased. Null for PIN-only staff (cashiers) who never sign in with a password. */
    email: text('email'),
    fullName: text('full_name').notNull(),
    phone: text('phone'),
    /** Null for PIN-only staff. */
    passwordHash: text('password_hash'),
    status: text('status', { enum: ['active', 'disabled'] })
      .notNull()
      .default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('users_email_unique')
      .on(t.email)
      .where(sql`${t.email} is not null`),
    check('users_status_check', sql`${t.status} in ('active', 'disabled')`),
    check('users_email_lower_check', sql`${t.email} = lower(${t.email})`),
  ],
);

export const organizations = pgTable(
  'organizations',
  {
    id: id(),
    name: text('name').notNull(),
    ownerUserId: uuid('owner_user_id')
      .notNull()
      .references(() => users.id),
    currencyCode: text('currency_code').notNull().default('PKR'),
    timezone: text('timezone').notNull().default('Asia/Karachi'),
    /**
     * Incremented in every catalogue write, under this row's lock, and stamped on the changed rows.
     * Writers of one shop serialise on it, so sync order equals commit order (no skipped changes).
     */
    catalogSeq: bigint('catalog_seq', { mode: 'number' }).notNull().default(0),
    /** Same pattern as `catalog_seq`, for the customers (khata) feed: bumped by every customer or balance change. */
    customersSeq: bigint('customers_seq', { mode: 'number' })
      .notNull()
      .default(0),
    /** Printed on receipts. */
    address: text('address'),
    phone: text('phone'),
    receiptFooter: text('receipt_footer')
      .notNull()
      .default('Thank you! Please visit again.'),
    /** A discount above this share of the bill by a member without `sales.discount_unlimited` is flagged. */
    cashierDiscountLimitPct: numeric('cashier_discount_limit_pct', {
      precision: 5,
      scale: 2,
    })
      .notNull()
      .default('5'),
    status: text('status', { enum: ['active', 'suspended'] })
      .notNull()
      .default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    check(
      'organizations_status_check',
      sql`${t.status} in ('active', 'suspended')`,
    ),
    check(
      'organizations_discount_limit_check',
      sql`${t.cashierDiscountLimitPct} between 0 and 100`,
    ),
  ],
);

export const branches = pgTable(
  'branches',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    /** Short per-organization number used in receipt numbers (ADR-007): 1 → "B01". */
    code: integer('code').notNull(),
    name: text('name').notNull(),
    address: text('address'),
    phone: text('phone'),
    status: text('status', { enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('branches_org_code_unique').on(t.organizationId, t.code),
    unique('branches_org_id_unique').on(t.organizationId, t.id),
    check('branches_code_check', sql`${t.code} between 1 and 99`),
    check('branches_status_check', sql`${t.status} in ('active', 'archived')`),
  ],
);

export const permissions = pgTable('permissions', {
  key: text('key').primaryKey(),
  description: text('description').notNull(),
});

export const roles = pgTable(
  'roles',
  {
    id: id(),
    /** Null for system roles shared by every organization. */
    organizationId: uuid('organization_id').references(() => organizations.id),
    key: text('key').notNull(),
    name: text('name').notNull(),
    isSystem: boolean('is_system').notNull().default(false),
  },
  (t) => [
    uniqueIndex('roles_system_key_unique')
      .on(t.key)
      .where(sql`${t.organizationId} is null`),
    uniqueIndex('roles_org_key_unique')
      .on(t.organizationId, t.key)
      .where(sql`${t.organizationId} is not null`),
  ],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionKey: text('permission_key')
      .notNull()
      .references(() => permissions.key, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionKey] })],
);

export const memberships = pgTable(
  'memberships',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    roleId: uuid('role_id')
      .notNull()
      .references(() => roles.id),
    status: text('status', { enum: ['active', 'disabled'] })
      .notNull()
      .default('active'),
    /** True: access to every branch, current and future. False: only `membership_branches`. */
    allBranches: boolean('all_branches').notNull().default(false),
    pinHash: text('pin_hash'),
    /**
     * E.164 phone for phone + PIN sign-in, copied from the user's phone when it is set or changed
     * here. Kept on the membership so "unique per shop among active members" is a database rule.
     */
    phone: text('phone'),
    pinFailedAttempts: integer('pin_failed_attempts').notNull().default(0),
    pinLockedUntil: timestamp('pin_locked_until', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('memberships_org_user_unique').on(t.organizationId, t.userId),
    unique('memberships_org_id_unique').on(t.organizationId, t.id),
    index('memberships_user_idx').on(t.userId),
    uniqueIndex('memberships_org_phone_active_unique')
      .on(t.organizationId, t.phone)
      .where(sql`${t.phone} is not null and ${t.status} = 'active'`),
    check(
      'memberships_status_check',
      sql`${t.status} in ('active', 'disabled')`,
    ),
    check('memberships_pin_attempts_check', sql`${t.pinFailedAttempts} >= 0`),
  ],
);

export const membershipBranches = pgTable(
  'membership_branches',
  {
    organizationId: uuid('organization_id').notNull(),
    membershipId: uuid('membership_id').notNull(),
    branchId: uuid('branch_id').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.membershipId, t.branchId] }),
    foreignKey({
      name: 'membership_branches_membership_fk',
      columns: [t.organizationId, t.membershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'membership_branches_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
  ],
);

export const devices = pgTable(
  'devices',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    /** Per-branch number used in receipt numbers (ADR-007): 2 → "D02". Never reused. */
    code: integer('code').notNull(),
    name: text('name').notNull(),
    /** SHA-256 (hex) of the device secret. The secret itself is shown once and never stored. */
    keyHash: text('key_hash').notNull(),
    registeredByUserId: uuid('registered_by_user_id')
      .notNull()
      .references(() => users.id),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    unique('devices_branch_code_unique').on(t.branchId, t.code),
    check('devices_code_check', sql`${t.code} between 1 and 99`),
    foreignKey({
      name: 'devices_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    index('devices_org_idx').on(t.organizationId),
  ],
);

/** Store for @nestjs/authentication refresh tokens (RefreshTokenStore contract). */
export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: text('id').primaryKey(),
    familyId: text('family_id').notNull(),
    userId: text('user_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    familyExpiresAt: timestamp('family_expires_at', {
      withTimezone: true,
    }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    claims: jsonb('claims').$type<Record<string, unknown>>(),
  },
  (t) => [
    index('refresh_tokens_family_idx').on(t.familyId),
    index('refresh_tokens_user_idx').on(t.userId),
    index('refresh_tokens_family_expires_idx').on(t.familyExpiresAt),
  ],
);

export const revokedRefreshTokenFamilies = pgTable(
  'revoked_refresh_token_families',
  {
    familyId: text('family_id').primaryKey(),
    revokedAt: timestamp('revoked_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: id(),
    organizationId: uuid('organization_id').references(() => organizations.id),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    deviceId: uuid('device_id'),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    metadata: jsonb('metadata')
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: createdAt(),
  },
  (t) => [
    index('audit_logs_org_created_idx').on(t.organizationId, t.createdAt),
  ],
);

/** Units of measure (scratchpad §5.3). Decimal units allow fractional quantities (3 dp). */
export const UNITS = [
  'piece',
  'pack',
  'dozen',
  'carton',
  'kg',
  'g',
  'litre',
  'ml',
  'metre',
] as const;
export type Unit = (typeof UNITS)[number];
export const DECIMAL_UNITS: ReadonlySet<Unit> = new Set([
  'kg',
  'g',
  'litre',
  'ml',
  'metre',
]);

export const categories = pgTable(
  'categories',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    status: text('status', { enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    syncSeq: bigint('sync_seq', { mode: 'number' }).notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('categories_org_name_unique').on(
      t.organizationId,
      sql`lower(${t.name})`,
    ),
    unique('categories_org_id_unique').on(t.organizationId, t.id),
    index('categories_org_seq_idx').on(t.organizationId, t.syncSeq),
    check(
      'categories_status_check',
      sql`${t.status} in ('active', 'archived')`,
    ),
  ],
);

/**
 * A shop's sellable product. Prices are shop-wide in the MVP (branch prices later).
 * Money is NUMERIC and travels as strings (ADR-006).
 */
export const products = pgTable(
  'products',
  {
    id: id(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    categoryId: uuid('category_id'),
    name: text('name').notNull(),
    sku: text('sku'),
    unit: text('unit', { enum: UNITS }).notNull(),
    sellingPrice: numeric('selling_price', {
      precision: 14,
      scale: 2,
    }).notNull(),
    purchaseCost: numeric('purchase_cost', { precision: 14, scale: 2 }),
    wholesalePrice: numeric('wholesale_price', { precision: 14, scale: 2 }),
    minStock: numeric('min_stock', { precision: 12, scale: 3 }),
    status: text('status', { enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    /** Optimistic concurrency: PATCH may send the version it edited; a mismatch is 409. */
    version: integer('version').notNull().default(1),
    syncSeq: bigint('sync_seq', { mode: 'number' }).notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => users.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    foreignKey({
      name: 'products_category_fk',
      columns: [t.organizationId, t.categoryId],
      foreignColumns: [categories.organizationId, categories.id],
    }),
    unique('products_org_id_unique').on(t.organizationId, t.id),
    uniqueIndex('products_org_sku_unique')
      .on(t.organizationId, sql`lower(${t.sku})`)
      .where(sql`${t.sku} is not null`),
    index('products_org_seq_idx').on(t.organizationId, t.syncSeq),
    index('products_org_status_name_idx').on(
      t.organizationId,
      t.status,
      t.name,
    ),
    check('products_status_check', sql`${t.status} in ('active', 'archived')`),
    check(
      'products_unit_check',
      sql`${t.unit} in ('piece', 'pack', 'dozen', 'carton', 'kg', 'g', 'litre', 'ml', 'metre')`,
    ),
    check('products_selling_price_check', sql`${t.sellingPrice} >= 0`),
    check('products_purchase_cost_check', sql`${t.purchaseCost} >= 0`),
    check('products_wholesale_price_check', sql`${t.wholesalePrice} >= 0`),
    check('products_min_stock_check', sql`${t.minStock} >= 0`),
  ],
);

/** Barcodes are strings (leading zeros matter). One barcode identifies one product per shop. */
export const productBarcodes = pgTable(
  'product_barcodes',
  {
    organizationId: uuid('organization_id').notNull(),
    productId: uuid('product_id').notNull(),
    /** Normalised: GTIN-8/13 digits (UPC-A stored as 13 digits), otherwise trimmed text. */
    value: text('value').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({
      name: 'product_barcodes_pkey',
      columns: [t.organizationId, t.value],
    }),
    foreignKey({
      name: 'product_barcodes_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }).onDelete('cascade'),
    index('product_barcodes_product_idx').on(t.productId),
  ],
);

// ---------------------------------------------------------------------------
// Inventory (scratchpad §5.4): movements are append-only; balances are derived.
// ---------------------------------------------------------------------------

export const MOVEMENT_TYPES = [
  'opening',
  'purchase',
  'sale',
  'adjustment',
  'damage',
  'expiry',
  'loss',
  'return',
] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];

/** Current stock of a product at a branch, plus its weighted-average cost (ADR-008). */
export const inventoryBalances = pgTable(
  'inventory_balances',
  {
    organizationId: uuid('organization_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    productId: uuid('product_id').notNull(),
    /** May go negative when offline sales oversell (ADR-005); flagged on the sale. */
    quantity: numeric('quantity', { precision: 14, scale: 3 })
      .notNull()
      .default('0'),
    /** Weighted-average unit cost; null until a stock-in with a cost is recorded. */
    avgCost: numeric('avg_cost', { precision: 14, scale: 4 }),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({
      name: 'inventory_balances_pkey',
      columns: [t.branchId, t.productId],
    }),
    foreignKey({
      name: 'inventory_balances_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'inventory_balances_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }),
    index('inventory_balances_org_branch_idx').on(t.organizationId, t.branchId),
    check('inventory_balances_avg_cost_check', sql`${t.avgCost} >= 0`),
  ],
);

/** Idempotency record for a stock adjustment batch submitted by a device or user. */
export const stockAdjustments = pgTable(
  'stock_adjustments',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    clientOperationId: uuid('client_operation_id').notNull(),
    payloadHash: text('payload_hash').notNull(),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id),
    note: text('note'),
    createdAt: createdAt(),
  },
  (t) => [
    unique('stock_adjustments_client_op_unique').on(
      t.organizationId,
      t.clientOperationId,
    ),
    foreignKey({
      name: 'stock_adjustments_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
  ],
);

export const stockMovements = pgTable(
  'stock_movements',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    productId: uuid('product_id').notNull(),
    type: text('type', { enum: MOVEMENT_TYPES }).notNull(),
    quantityDelta: numeric('quantity_delta', {
      precision: 14,
      scale: 3,
    }).notNull(),
    /** Cost per unit for stock-in, or the average cost at the time for stock-out. */
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }),
    /** Balance after this movement, for easy history display. */
    quantityAfter: numeric('quantity_after', {
      precision: 14,
      scale: 3,
    }).notNull(),
    sourceType: text('source_type', {
      enum: ['sale', 'adjustment', 'refund'],
    }).notNull(),
    sourceId: uuid('source_id').notNull(),
    reason: text('reason'),
    actorUserId: uuid('actor_user_id').references(() => users.id),
    deviceId: uuid('device_id'),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: 'stock_movements_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'stock_movements_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }),
    index('stock_movements_branch_product_idx').on(
      t.branchId,
      t.productId,
      t.id,
    ),
    index('stock_movements_source_idx').on(t.sourceType, t.sourceId),
    check(
      'stock_movements_type_check',
      sql`${t.type} in ('opening', 'purchase', 'sale', 'adjustment', 'damage', 'expiry', 'loss', 'return')`,
    ),
    check('stock_movements_nonzero_check', sql`${t.quantityDelta} <> 0`),
    check(
      'stock_movements_sign_check',
      sql`(${t.type} in ('opening', 'purchase', 'return') and ${t.quantityDelta} > 0)
        or (${t.type} in ('sale', 'damage', 'expiry', 'loss') and ${t.quantityDelta} < 0)
        or ${t.type} = 'adjustment'`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Customers and udhaar (khata), M4 contract §3
// ---------------------------------------------------------------------------

/**
 * A shop's customer. `id` is generated on the phone (offline-first) and unique per shop, so the
 * primary key is (organization_id, id): a client id chosen by one shop can never touch another's row.
 */
export const customers = pgTable(
  'customers',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id),
    id: uuid('id').notNull(),
    name: text('name').notNull(),
    /** E.164, e.g. +923001234567. */
    phone: text('phone'),
    address: text('address'),
    creditLimit: numeric('credit_limit', { precision: 14, scale: 2 }),
    /**
     * Σ gave − Σ got (ADR-010). Positive: the customer owes the shop. Negative: an advance.
     * Changed only together with a `customer_ledger` row, in the same transaction, under this row's lock.
     */
    balance: numeric('balance', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
    status: text('status', { enum: ['active', 'archived'] })
      .notNull()
      .default('active'),
    /** Review flags from offline writes, e.g. not_permitted. */
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    syncSeq: bigint('sync_seq', { mode: 'number' }).notNull(),
    lastActivityAt: timestamp('last_activity_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdByMembershipId: uuid('created_by_membership_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    primaryKey({ name: 'customers_pkey', columns: [t.organizationId, t.id] }),
    index('customers_org_seq_idx').on(t.organizationId, t.syncSeq),
    index('customers_org_balance_idx').on(t.organizationId, t.balance),
    index('customers_org_activity_idx').on(t.organizationId, t.lastActivityAt),
    check('customers_status_check', sql`${t.status} in ('active', 'archived')`),
    check('customers_credit_limit_check', sql`${t.creditLimit} >= 0`),
  ],
);

export const LEDGER_TYPES = [
  'sale_credit',
  'manual_credit',
  'payment',
  'adjustment',
  'sale_return',
] as const;
export type LedgerType = (typeof LEDGER_TYPES)[number];
export const PAYMENT_METHODS = ['cash', 'bank', 'wallet'] as const;

/** Append-only udhaar ledger. `delta` is the signed effect on the balance (gave +, got −). */
export const customerLedger = pgTable(
  'customer_ledger',
  {
    organizationId: uuid('organization_id').notNull(),
    /** Client UUID (idempotency key); a sale's clientTransactionId for sale_credit; the refund id for sale_return. */
    id: uuid('id').notNull(),
    customerId: uuid('customer_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    deviceId: uuid('device_id').references(() => devices.id),
    actorMembershipId: uuid('actor_membership_id').notNull(),
    type: text('type', { enum: LEDGER_TYPES }).notNull(),
    /** As entered: positive, except adjustment (signed). */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    delta: numeric('delta', { precision: 14, scale: 2 }).notNull(),
    method: text('method', { enum: PAYMENT_METHODS }),
    note: text('note'),
    saleId: uuid('sale_id'),
    refundId: uuid('refund_id'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    payloadHash: text('payload_hash').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({
      name: 'customer_ledger_pkey',
      columns: [t.organizationId, t.id],
    }),
    foreignKey({
      name: 'customer_ledger_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    foreignKey({
      name: 'customer_ledger_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'customer_ledger_sale_fk',
      columns: [t.organizationId, t.saleId],
      foreignColumns: [sales.organizationId, sales.id],
    }),
    foreignKey({
      name: 'customer_ledger_refund_fk',
      columns: [t.organizationId, t.refundId],
      foreignColumns: [saleRefunds.organizationId, saleRefunds.id],
    }),
    foreignKey({
      name: 'customer_ledger_actor_fk',
      columns: [t.organizationId, t.actorMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }),
    index('customer_ledger_customer_idx').on(
      t.organizationId,
      t.customerId,
      t.occurredAt,
    ),
    index('customer_ledger_branch_idx').on(
      t.organizationId,
      t.branchId,
      t.occurredAt,
    ),
    check(
      'customer_ledger_type_check',
      sql`${t.type} in ('sale_credit', 'manual_credit', 'payment', 'adjustment', 'sale_return')`,
    ),
    check(
      'customer_ledger_method_check',
      sql`${t.method} is null or ${t.method} in ('cash', 'bank', 'wallet')`,
    ),
    check(
      'customer_ledger_amount_check',
      sql`(${t.type} in ('sale_credit', 'manual_credit') and ${t.amount} > 0 and ${t.delta} = ${t.amount})
        or (${t.type} in ('payment', 'sale_return') and ${t.amount} > 0 and ${t.delta} = -${t.amount})
        or (${t.type} = 'adjustment' and ${t.amount} <> 0 and ${t.delta} = ${t.amount})`,
    ),
    check(
      'customer_ledger_payment_method_check',
      sql`${t.type} <> 'payment' or ${t.method} is not null`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Sales (scratchpad §5.2, ADR-005/006/007)
// ---------------------------------------------------------------------------

export const SALE_STATUSES = [
  'completed',
  'partially_refunded',
  'refunded',
  'voided',
] as const;
export type SaleStatus = (typeof SALE_STATUSES)[number];

export const sales = pgTable(
  'sales',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    deviceId: uuid('device_id')
      .notNull()
      .references(() => devices.id),
    /** Client-generated UUID: the idempotency key (unique per shop). */
    clientTransactionId: uuid('client_transaction_id').notNull(),
    /** SHA-256 of the canonical request: a retry must carry the same sale. */
    payloadHash: text('payload_hash').notNull(),
    /** Device-generated, e.g. B01-D02-000123 (ADR-007). */
    receiptNumber: text('receipt_number').notNull(),
    cashierMembershipId: uuid('cashier_membership_id').notNull(),
    cashierUserId: uuid('cashier_user_id')
      .notNull()
      .references(() => users.id),
    status: text('status', { enum: SALE_STATUSES })
      .notNull()
      .default('completed'),
    /** The udhaar customer, when part of the bill was given on credit. */
    customerId: uuid('customer_id'),
    currencyCode: text('currency_code').notNull(),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull(),
    discountTotal: numeric('discount_total', {
      precision: 14,
      scale: 2,
    }).notNull(),
    taxTotal: numeric('tax_total', { precision: 14, scale: 2 }).notNull(),
    grandTotal: numeric('grand_total', { precision: 14, scale: 2 }).notNull(),
    paidTotal: numeric('paid_total', { precision: 14, scale: 2 }).notNull(),
    changeDue: numeric('change_due', { precision: 14, scale: 2 }).notNull(),
    /** Σ refunds and voids so far (money given back, cash and udhaar). */
    refundedTotal: numeric('refunded_total', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
    /** Review flags raised at upload (ADR-005): price_mismatch, negative_stock, ... */
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** When the sale happened on the device. Reports use this. */
    soldAt: timestamp('sold_at', { withTimezone: true }).notNull(),
    /** When the server accepted it. */
    receivedAt: timestamp('received_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique('sales_client_txn_unique').on(
      t.organizationId,
      t.clientTransactionId,
    ),
    unique('sales_receipt_unique').on(t.organizationId, t.receiptNumber),
    unique('sales_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'sales_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'sales_cashier_membership_fk',
      columns: [t.organizationId, t.cashierMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }),
    index('sales_org_branch_sold_idx').on(
      t.organizationId,
      t.branchId,
      t.soldAt,
    ),
    index('sales_org_cashier_sold_idx').on(
      t.organizationId,
      t.cashierUserId,
      t.soldAt,
    ),
    check(
      'sales_status_check',
      sql`${t.status} in ('completed', 'partially_refunded', 'refunded', 'voided')`,
    ),
    check(
      'sales_refunded_total_check',
      sql`${t.refundedTotal} >= 0 and ${t.refundedTotal} <= ${t.grandTotal}`,
    ),
    foreignKey({
      name: 'sales_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    check(
      'sales_amounts_check',
      sql`${t.subtotal} >= 0 and ${t.discountTotal} >= 0 and ${t.taxTotal} >= 0
        and ${t.grandTotal} >= 0 and ${t.paidTotal} >= 0 and ${t.changeDue} >= 0
        and ${t.grandTotal} = ${t.subtotal} - ${t.discountTotal} + ${t.taxTotal}
        and ${t.paidTotal} = ${t.grandTotal}`,
    ),
  ],
);

/** Snapshot of what was sold (scratchpad §14.9): later product edits never change old sales. */
export const saleItems = pgTable(
  'sale_items',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    saleId: uuid('sale_id').notNull(),
    lineNo: integer('line_no').notNull(),
    productId: uuid('product_id').notNull(),
    productName: text('product_name').notNull(),
    sku: text('sku'),
    barcode: text('barcode'),
    unit: text('unit').notNull(),
    quantity: numeric('quantity', { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    /** The shop's catalogue price when the sale reached the server (for price_mismatch review). */
    catalogPrice: numeric('catalog_price', {
      precision: 14,
      scale: 2,
    }).notNull(),
    /** Weighted-average cost at sale time; null when unknown (no costed stock-in yet). */
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }),
    amountEntered: numeric('amount_entered', { precision: 14, scale: 2 }),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull(),
    discountAmount: numeric('discount_amount', {
      precision: 14,
      scale: 2,
    }).notNull(),
    taxAmount: numeric('tax_amount', { precision: 14, scale: 2 }).notNull(),
    lineTotal: numeric('line_total', { precision: 14, scale: 2 }).notNull(),
    refundedQuantity: numeric('refunded_quantity', { precision: 14, scale: 3 })
      .notNull()
      .default('0'),
    refundedAmount: numeric('refunded_amount', { precision: 14, scale: 2 })
      .notNull()
      .default('0'),
  },
  (t) => [
    unique('sale_items_line_unique').on(t.saleId, t.lineNo),
    foreignKey({
      name: 'sale_items_sale_fk',
      columns: [t.organizationId, t.saleId],
      foreignColumns: [sales.organizationId, sales.id],
    }).onDelete('cascade'),
    foreignKey({
      name: 'sale_items_product_fk',
      columns: [t.organizationId, t.productId],
      foreignColumns: [products.organizationId, products.id],
    }),
    index('sale_items_product_idx').on(t.organizationId, t.productId),
    check(
      'sale_items_amounts_check',
      sql`${t.quantity} > 0 and ${t.unitPrice} >= 0 and ${t.discountAmount} >= 0
        and ${t.discountAmount} <= ${t.subtotal}
        and ${t.lineTotal} = ${t.subtotal} - ${t.discountAmount} + ${t.taxAmount}`,
    ),
    check(
      'sale_items_refunded_check',
      sql`${t.refundedQuantity} >= 0 and ${t.refundedQuantity} <= ${t.quantity}
        and ${t.refundedAmount} >= 0 and ${t.refundedAmount} <= ${t.lineTotal}`,
    ),
  ],
);

export const salePayments = pgTable(
  'sale_payments',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    saleId: uuid('sale_id').notNull(),
    method: text('method', { enum: ['cash', 'udhaar'] }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    tendered: numeric('tendered', { precision: 14, scale: 2 }).notNull(),
    /** Set for udhaar payments only. */
    customerId: uuid('customer_id'),
  },
  (t) => [
    foreignKey({
      name: 'sale_payments_sale_fk',
      columns: [t.organizationId, t.saleId],
      foreignColumns: [sales.organizationId, sales.id],
    }).onDelete('cascade'),
    index('sale_payments_sale_idx').on(t.saleId),
    check('sale_payments_method_check', sql`${t.method} in ('cash', 'udhaar')`),
    check(
      'sale_payments_customer_check',
      sql`(${t.method} = 'udhaar' and ${t.customerId} is not null and ${t.tendered} = ${t.amount})
        or (${t.method} <> 'udhaar' and ${t.customerId} is null)`,
    ),
    foreignKey({
      name: 'sale_payments_customer_fk',
      columns: [t.organizationId, t.customerId],
      foreignColumns: [customers.organizationId, customers.id],
    }),
    check(
      'sale_payments_amount_check',
      sql`${t.amount} > 0 and ${t.tendered} >= ${t.amount}`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Refunds and voids (M4 contract §6)
// ---------------------------------------------------------------------------

export const saleRefunds = pgTable(
  'sale_refunds',
  {
    id: id(),
    organizationId: uuid('organization_id').notNull(),
    saleId: uuid('sale_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    clientOperationId: uuid('client_operation_id').notNull(),
    payloadHash: text('payload_hash').notNull(),
    kind: text('kind', { enum: ['refund', 'void'] }).notNull(),
    reason: text('reason').notNull(),
    /** Money given back: cashAmount + udhaarAmount. */
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    cashAmount: numeric('cash_amount', { precision: 14, scale: 2 }).notNull(),
    udhaarAmount: numeric('udhaar_amount', {
      precision: 14,
      scale: 2,
    }).notNull(),
    actorMembershipId: uuid('actor_membership_id').notNull(),
    actorUserId: uuid('actor_user_id')
      .notNull()
      .references(() => users.id),
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdAt: createdAt(),
  },
  (t) => [
    unique('sale_refunds_client_op_unique').on(
      t.organizationId,
      t.clientOperationId,
    ),
    unique('sale_refunds_org_id_unique').on(t.organizationId, t.id),
    foreignKey({
      name: 'sale_refunds_sale_fk',
      columns: [t.organizationId, t.saleId],
      foreignColumns: [sales.organizationId, sales.id],
    }),
    foreignKey({
      name: 'sale_refunds_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'sale_refunds_actor_fk',
      columns: [t.organizationId, t.actorMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }),
    index('sale_refunds_sale_idx').on(t.saleId),
    index('sale_refunds_branch_created_idx').on(
      t.organizationId,
      t.branchId,
      t.createdAt,
    ),
    check('sale_refunds_kind_check', sql`${t.kind} in ('refund', 'void')`),
    check(
      'sale_refunds_amounts_check',
      sql`${t.amount} >= 0 and ${t.cashAmount} >= 0 and ${t.udhaarAmount} >= 0
        and ${t.amount} = ${t.cashAmount} + ${t.udhaarAmount}`,
    ),
  ],
);

export const saleRefundItems = pgTable(
  'sale_refund_items',
  {
    organizationId: uuid('organization_id').notNull(),
    refundId: uuid('refund_id').notNull(),
    saleId: uuid('sale_id').notNull(),
    lineNo: integer('line_no').notNull(),
    productId: uuid('product_id').notNull(),
    quantity: numeric('quantity', { precision: 14, scale: 3 }).notNull(),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 14, scale: 4 }),
  },
  (t) => [
    primaryKey({
      name: 'sale_refund_items_pkey',
      columns: [t.refundId, t.lineNo],
    }),
    foreignKey({
      name: 'sale_refund_items_refund_fk',
      columns: [t.organizationId, t.refundId],
      foreignColumns: [saleRefunds.organizationId, saleRefunds.id],
    }).onDelete('cascade'),
    index('sale_refund_items_sale_idx').on(t.saleId),
    check(
      'sale_refund_items_amounts_check',
      sql`${t.quantity} > 0 and ${t.amount} >= 0`,
    ),
  ],
);

// ---------------------------------------------------------------------------
// Cash book and day close (M4 contract §4, §5)
// ---------------------------------------------------------------------------

export const CASH_OUT_TYPES = [
  'expense',
  'supplier_payment',
  'owner_drawing',
  'other_out',
] as const;
export const CASH_IN_TYPES = ['owner_added', 'other_in'] as const;
export const CASH_ENTRY_TYPES = [...CASH_OUT_TYPES, ...CASH_IN_TYPES] as const;
export const EXPENSE_CATEGORIES = [
  'electricity',
  'rent',
  'salary',
  'tea_food',
  'transport',
  'repairs',
  'other',
] as const;

export const cashEntries = pgTable(
  'cash_entries',
  {
    organizationId: uuid('organization_id').notNull(),
    /** Client UUID: the idempotency key. */
    id: uuid('id').notNull(),
    branchId: uuid('branch_id').notNull(),
    deviceId: uuid('device_id').references(() => devices.id),
    actorMembershipId: uuid('actor_membership_id').notNull(),
    direction: text('direction', { enum: ['in', 'out'] }).notNull(),
    type: text('type', { enum: CASH_ENTRY_TYPES }).notNull(),
    category: text('category', { enum: EXPENSE_CATEGORIES }),
    supplierName: text('supplier_name'),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    source: text('source', { enum: ['drawer', 'bank'] }).notNull(),
    note: text('note'),
    occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull(),
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    payloadHash: text('payload_hash').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({
      name: 'cash_entries_pkey',
      columns: [t.organizationId, t.id],
    }),
    foreignKey({
      name: 'cash_entries_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'cash_entries_actor_fk',
      columns: [t.organizationId, t.actorMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }),
    index('cash_entries_branch_idx').on(
      t.organizationId,
      t.branchId,
      t.occurredAt,
    ),
    check(
      'cash_entries_type_check',
      sql`(${t.direction} = 'out' and ${t.type} in ('expense', 'supplier_payment', 'owner_drawing', 'other_out'))
        or (${t.direction} = 'in' and ${t.type} in ('owner_added', 'other_in'))`,
    ),
    check(
      'cash_entries_category_check',
      sql`${t.category} is null or (${t.type} = 'expense' and ${t.category} in ('electricity', 'rent', 'salary', 'tea_food', 'transport', 'repairs', 'other'))`,
    ),
    check('cash_entries_source_check', sql`${t.source} in ('drawer', 'bank')`),
    check('cash_entries_amount_check', sql`${t.amount} > 0`),
  ],
);

export const dayCloses = pgTable(
  'day_closes',
  {
    organizationId: uuid('organization_id').notNull(),
    id: uuid('id').notNull(),
    branchId: uuid('branch_id').notNull(),
    /** The shop-timezone date being closed. */
    businessDate: date('business_date', { mode: 'string' }).notNull(),
    closedByMembershipId: uuid('closed_by_membership_id').notNull(),
    deviceId: uuid('device_id').references(() => devices.id),
    /** Recomputed by the server at close time. */
    expected: numeric('expected', { precision: 14, scale: 2 }).notNull(),
    counted: numeric('counted', { precision: 14, scale: 2 }).notNull(),
    difference: numeric('difference', { precision: 14, scale: 2 }).notNull(),
    leftInDrawer: numeric('left_in_drawer', {
      precision: 14,
      scale: 2,
    }).notNull(),
    denominations: jsonb('denominations')
      .$type<Record<string, number | string>>()
      .notNull()
      .default({}),
    reason: text('reason'),
    /** e.g. reason_missing: a phone closed offline and the server found a difference it did not see. */
    flags: text('flags')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    payloadHash: text('payload_hash').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: 'day_closes_pkey', columns: [t.organizationId, t.id] }),
    unique('day_closes_branch_date_unique').on(
      t.organizationId,
      t.branchId,
      t.businessDate,
    ),
    foreignKey({
      name: 'day_closes_branch_fk',
      columns: [t.organizationId, t.branchId],
      foreignColumns: [branches.organizationId, branches.id],
    }),
    foreignKey({
      name: 'day_closes_actor_fk',
      columns: [t.organizationId, t.closedByMembershipId],
      foreignColumns: [memberships.organizationId, memberships.id],
    }),
    check(
      'day_closes_amounts_check',
      sql`${t.counted} >= 0 and ${t.leftInDrawer} >= 0 and ${t.leftInDrawer} <= ${t.counted}
        and ${t.difference} = ${t.counted} - ${t.expected}`,
    ),
  ],
);
