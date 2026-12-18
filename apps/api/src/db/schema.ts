import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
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
    pinFailedAttempts: integer('pin_failed_attempts').notNull().default(0),
    pinLockedUntil: timestamp('pin_locked_until', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique('memberships_org_user_unique').on(t.organizationId, t.userId),
    unique('memberships_org_id_unique').on(t.organizationId, t.id),
    index('memberships_user_idx').on(t.userId),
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
