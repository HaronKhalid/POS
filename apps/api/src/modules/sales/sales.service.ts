import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, desc, eq, gte, inArray, lt, sql, type SQL } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import {
  canAccessBranch,
  MemberContextLoader,
  type MemberContext,
} from '../../access/member-context.js';
import { isWholeQuantity } from '../../common/decimal.js';
import { fromMilli, toMilli, toPaisa } from '../../common/money.js';
import { isUniqueViolation, type Database } from '../../db/database.js';
import {
  branches,
  DECIMAL_UNITS,
  memberships,
  products,
  saleItems,
  salePayments,
  sales,
} from '../../db/schema.js';
import { canSeeCost } from '../catalog/catalog.service.js';
import type { DeviceIdentity } from '../devices/device-key.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { computeSale } from './sale-math.js';
import {
  saleUploadSchema,
  type ListSalesQuery,
  type SaleUpload,
} from './sales.schemas.js';

export type SaleResult =
  | {
      clientTransactionId: string | null;
      status: 'accepted';
      saleId: string;
      flags: string[];
    }
  | { clientTransactionId: string | null; status: 'duplicate'; saleId: string }
  | {
      clientTransactionId: string | null;
      status: 'rejected';
      errors: string[];
    };

/** Business-rule rejection inside the sale transaction (rolls it back). */
class Rejected extends Error {
  constructor(readonly errors: string[]) {
    super(errors.join('; '));
  }
}

/** How far the device clock may run ahead before the sale is flagged. */
const CLOCK_SKEW_MS = 5 * 60_000;

/**
 * Sale upload (ADR-005). Rules:
 * - Exactly once: `clientTransactionId` is unique per shop. A retry with the same content returns
 *   `duplicate` with the original sale id; the same id with different content is rejected.
 * - The server recomputes every amount; a mismatch rejects the sale (a device bug, never silently fixed).
 * - Sales that happened offline are facts: price changes, negative stock, a cashier since disabled or
 *   a discount without permission do not reject them but raise review flags for the owner.
 * - Each sale is its own transaction, so one bad sale never blocks the rest of the batch.
 */
@Injectable()
export class SalesService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventory: InventoryService,
    private readonly members: MemberContextLoader,
  ) {}

  async uploadBatch(
    device: DeviceIdentity,
    raw: unknown[],
  ): Promise<{ results: SaleResult[] }> {
    const [branch] = await this.db
      .select({ code: branches.code })
      .from(branches)
      .where(eq(branches.id, device.branchId));
    const prefix = `B${String(branch.code).padStart(2, '0')}-D${String(device.code).padStart(2, '0')}-`;

    const results: SaleResult[] = [];
    for (const item of raw) {
      const parsed = saleUploadSchema.safeParse(item);
      if (!parsed.success) {
        const id = (item as { clientTransactionId?: unknown } | null)
          ?.clientTransactionId;
        results.push({
          clientTransactionId: typeof id === 'string' ? id : null,
          status: 'rejected',
          errors: parsed.error.issues.map(
            (i) => `${i.path.join('.') || 'sale'}: ${i.message}`,
          ),
        });
        continue;
      }
      results.push(await this.uploadOne(device, prefix, parsed.data));
    }
    return { results };
  }

  private async uploadOne(
    device: DeviceIdentity,
    prefix: string,
    sale: SaleUpload,
  ): Promise<SaleResult> {
    const clientTransactionId = sale.clientTransactionId;
    const payloadHash = createHash('sha256')
      .update(JSON.stringify(sale))
      .digest('hex');
    const reject = (errors: string[]): SaleResult => ({
      clientTransactionId,
      status: 'rejected',
      errors,
    });

    const existing = await this.findExisting(
      device.organizationId,
      clientTransactionId,
      payloadHash,
    );
    if (existing) return existing;

    if (!sale.receiptNumber.startsWith(prefix)) {
      return reject([
        `receiptNumber must start with ${prefix} for this device`,
      ]);
    }
    const math = computeSale(sale.items, sale.payments, sale.totals);
    if (!math.ok) return reject(math.errors);

    try {
      return await this.db.transaction(async (tx) => {
        const flags = new Set<string>();

        // Cashier: must belong to this shop. Authority problems are flagged, not rejected.
        const [cashier] = await tx
          .select({ userId: memberships.userId })
          .from(memberships)
          .where(
            and(
              eq(memberships.id, sale.cashierMembershipId),
              eq(memberships.organizationId, device.organizationId),
            ),
          );
        if (!cashier)
          throw new Rejected([
            'cashierMembershipId: not a member of this shop',
          ]);
        const ctx = await this.members.load(
          cashier.userId,
          device.organizationId,
          tx,
        );
        if (
          !ctx ||
          !ctx.permissions.has('sales.create') ||
          !canAccessBranch(ctx, device.branchId)
        ) {
          flags.add('cashier_not_authorized');
        }
        if (
          sale.items.some((i) => toPaisa(i.discountAmount) > 0n) &&
          !ctx?.permissions.has('sales.discount')
        ) {
          flags.add('discount_not_permitted');
        }
        if (Date.parse(sale.soldAt) > Date.now() + CLOCK_SKEW_MS)
          flags.add('clock_skew');

        // Products: must exist in this shop. Price drift and archived products are flagged.
        const ids = [...new Set(sale.items.map((i) => i.productId))];
        const found = await tx
          .select({
            id: products.id,
            name: products.name,
            sku: products.sku,
            unit: products.unit,
            sellingPrice: products.sellingPrice,
            status: products.status,
          })
          .from(products)
          .where(
            and(
              eq(products.organizationId, device.organizationId),
              inArray(products.id, ids),
            ),
          );
        const byId = new Map(found.map((p) => [p.id, p]));
        const errors: string[] = [];
        sale.items.forEach((item, i) => {
          const p = byId.get(item.productId);
          if (!p) return errors.push(`items[${i}]: unknown product`);
          if (!DECIMAL_UNITS.has(p.unit) && !isWholeQuantity(item.quantity)) {
            errors.push(
              `items[${i}]: quantity must be whole for unit "${p.unit}"`,
            );
          }
          if (toPaisa(item.unitPrice) !== toPaisa(p.sellingPrice))
            flags.add('price_mismatch');
          if (p.status === 'archived') flags.add('archived_product');
        });
        if (errors.length > 0) throw new Rejected(errors);

        const t = math.sale.totals;
        const [row] = await tx
          .insert(sales)
          .values({
            organizationId: device.organizationId,
            branchId: device.branchId,
            deviceId: device.deviceId,
            clientTransactionId,
            payloadHash,
            receiptNumber: sale.receiptNumber,
            cashierMembershipId: sale.cashierMembershipId,
            cashierUserId: cashier.userId,
            currencyCode: 'PKR',
            ...t,
            soldAt: new Date(sale.soldAt),
          })
          .returning({ id: sales.id });

        // Stock out, one movement per line, in product-id order (stable lock order: no deadlocks).
        const costs: (string | null)[] = [];
        const order = sale.items
          .map((item, index) => ({ item, index }))
          .sort(
            (a, b) =>
              a.item.productId.localeCompare(b.item.productId) ||
              a.index - b.index,
          );
        for (const { item, index } of order) {
          const moved = await this.inventory.applyMovement(tx, {
            organizationId: device.organizationId,
            branchId: device.branchId,
            productId: item.productId,
            type: 'sale',
            quantityDelta: fromMilli(-toMilli(item.quantity)),
            sourceType: 'sale',
            sourceId: row.id,
            actorUserId: cashier.userId,
            deviceId: device.deviceId,
          });
          costs[index] = moved.avgCost;
          if (toMilli(moved.quantityAfter) < 0n) flags.add('negative_stock');
        }

        await tx.insert(saleItems).values(
          sale.items.map((item, i) => {
            const p = byId.get(item.productId)!;
            const line = math.sale.lines[i];
            return {
              organizationId: device.organizationId,
              saleId: row.id,
              lineNo: i + 1,
              productId: p.id,
              productName: p.name,
              sku: p.sku,
              barcode: item.barcode ?? null,
              unit: p.unit,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              catalogPrice: p.sellingPrice,
              unitCost: costs[i],
              amountEntered: item.amountEntered ?? null,
              subtotal: line.subtotal,
              discountAmount: line.discountAmount,
              taxAmount: line.taxAmount,
              lineTotal: line.lineTotal,
            };
          }),
        );
        await tx.insert(salePayments).values(
          sale.payments.map((p) => ({
            organizationId: device.organizationId,
            saleId: row.id,
            method: p.method,
            amount: p.amount,
            tendered: p.tendered,
          })),
        );

        const flagList = [...flags].sort();
        if (flagList.length > 0)
          await tx
            .update(sales)
            .set({ flags: flagList })
            .where(eq(sales.id, row.id));
        return {
          clientTransactionId,
          status: 'accepted' as const,
          saleId: row.id,
          flags: flagList,
        };
      });
    } catch (error) {
      if (error instanceof Rejected) return reject(error.errors);
      if (isUniqueViolation(error, 'sales_client_txn_unique')) {
        // Another upload of the same sale committed first.
        const again = await this.findExisting(
          device.organizationId,
          clientTransactionId,
          payloadHash,
        );
        if (again) return again;
      }
      if (isUniqueViolation(error, 'sales_receipt_unique')) {
        return reject([
          `receiptNumber ${sale.receiptNumber} is already used by another sale`,
        ]);
      }
      throw error;
    }
  }

  private async findExisting(
    organizationId: string,
    clientTransactionId: string,
    payloadHash: string,
  ) {
    const [row] = await this.db
      .select({ id: sales.id, payloadHash: sales.payloadHash })
      .from(sales)
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.clientTransactionId, clientTransactionId),
        ),
      );
    if (!row) return null;
    if (row.payloadHash !== payloadHash) {
      return {
        clientTransactionId,
        status: 'rejected' as const,
        errors: ['clientTransactionId was already used for a different sale'],
      };
    }
    return {
      clientTransactionId,
      status: 'duplicate' as const,
      saleId: row.id,
    };
  }

  /** Which sales a member may see: all branches, their branches, or only their own. */
  private scope(member: MemberContext, branchId?: string): SQL[] {
    const conds: SQL[] = [eq(sales.organizationId, member.organizationId)];
    if (branchId) {
      if (!canAccessBranch(member, branchId))
        throw new NotFoundException('Branch not found');
      conds.push(eq(sales.branchId, branchId));
    }
    if (member.permissions.has('sales.view_all')) return conds;
    if (member.permissions.has('sales.view_branch')) {
      if (!member.allBranches) {
        conds.push(
          member.branchIds.length > 0
            ? inArray(sales.branchId, [...member.branchIds])
            : sql`false`,
        );
      }
      return conds;
    }
    conds.push(eq(sales.cashierUserId, member.userId));
    return conds;
  }

  async list(member: MemberContext, q: ListSalesQuery) {
    const conds = this.scope(member, q.branchId);
    if (q.from) conds.push(gte(sales.soldAt, new Date(q.from)));
    if (q.to) conds.push(lt(sales.soldAt, new Date(q.to)));
    if (q.flagged !== undefined) {
      conds.push(
        q.flagged
          ? sql`cardinality(${sales.flags}) > 0`
          : sql`cardinality(${sales.flags}) = 0`,
      );
    }
    if (q.before) conds.push(lt(sales.id, q.before));
    const rows = await this.db
      .select({
        id: sales.id,
        receiptNumber: sales.receiptNumber,
        branchId: sales.branchId,
        deviceId: sales.deviceId,
        cashierUserId: sales.cashierUserId,
        status: sales.status,
        grandTotal: sales.grandTotal,
        flags: sales.flags,
        soldAt: sales.soldAt,
        receivedAt: sales.receivedAt,
      })
      .from(sales)
      .where(and(...conds))
      .orderBy(desc(sales.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    return {
      items: page,
      nextBefore: rows.length > q.limit ? page[page.length - 1].id : null,
    };
  }

  async get(member: MemberContext, saleId: string) {
    const [sale] = await this.db
      .select()
      .from(sales)
      .where(and(eq(sales.id, saleId), ...this.scope(member)));
    if (!sale) throw new NotFoundException('Sale not found');
    const items = await this.db
      .select()
      .from(saleItems)
      .where(eq(saleItems.saleId, sale.id))
      .orderBy(saleItems.lineNo);
    const payments = await this.db
      .select({
        method: salePayments.method,
        amount: salePayments.amount,
        tendered: salePayments.tendered,
      })
      .from(salePayments)
      .where(eq(salePayments.saleId, sale.id));
    const showCost = canSeeCost(member);
    const { payloadHash: _hash, organizationId: _org, ...rest } = sale;
    return {
      ...rest,
      items: items.map(({ unitCost, organizationId: _o, saleId: _s, ...i }) =>
        showCost ? { ...i, unitCost } : i,
      ),
      payments,
    };
  }

  /** Totals for a period (e.g. "today"), within what the member may see. Voided sales excluded. */
  async summary(
    member: MemberContext,
    q: { branchId?: string; from: string; to: string },
  ) {
    const conds = this.scope(member, q.branchId);
    conds.push(
      gte(sales.soldAt, new Date(q.from)),
      lt(sales.soldAt, new Date(q.to)),
      eq(sales.status, 'completed'),
    );
    const [row] = await this.db
      .select({
        // numeric(20,2): a sum of many sales can exceed one sale's numeric(14,2) (was a 500).
        count: sql<number>`count(*)::int`,
        grandTotal: sql<string>`coalesce(sum(${sales.grandTotal}), 0)::numeric(20,2)::text`,
        discountTotal: sql<string>`coalesce(sum(${sales.discountTotal}), 0)::numeric(20,2)::text`,
        flagged: sql<number>`count(*) filter (where cardinality(${sales.flags}) > 0)::int`,
      })
      .from(sales)
      .where(and(...conds));
    return { ...row, cash: row.grandTotal };
  }
}
