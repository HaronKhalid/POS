import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import {
  canAccessBranch,
  MemberContextLoader,
  type MemberContext,
} from '../../access/member-context.js';
import { localDate } from '../../common/business-day.js';
import { isWholeQuantity } from '../../common/decimal.js';
import {
  fromMilli,
  fromPaisa,
  sum,
  toMilli,
  toPaisa,
} from '../../common/money.js';
import { isUniqueViolation, type Database } from '../../db/database.js';
import {
  branches,
  customers,
  DECIMAL_UNITS,
  memberships,
  organizations,
  products,
  saleItems,
  salePayments,
  saleRefundItems,
  saleRefunds,
  sales,
  users,
  type SaleStatus,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import {
  afterCloseFlag,
  CLOCK_SKEW_MS,
  lockBranchShared,
  orgTimezone,
} from '../cash/day-close.helpers.js';
import { canSeeCost } from '../catalog/catalog.service.js';
import {
  applyLedgerEntry,
  CustomerNotFoundError,
} from '../customers/ledger.js';
import type { DeviceIdentity } from '../devices/device-key.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { planRefund, splitRefund } from './refund-math.js';
import { computeSale } from './sale-math.js';
import { salesScope } from './sales-scope.js';
import {
  saleUploadSchema,
  type ListSalesQuery,
  type RefundInput,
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

/** discountTotal / subtotal > pct / 100, in exact integers (pct has 2 decimals). */
export function discountOverLimit(
  discountPaisa: bigint,
  subtotalPaisa: bigint,
  limitPct: string,
): boolean {
  return discountPaisa * 10_000n > subtotalPaisa * toPaisa(limitPct);
}

/**
 * Sale upload (ADR-005). Rules:
 * - Exactly once: `clientTransactionId` is unique per shop. A retry with the same content returns
 *   `duplicate` with the original sale id; the same id with different content is rejected.
 * - The server recomputes every amount; a mismatch rejects the sale (a device bug, never silently fixed).
 * - Sales that happened offline are facts: price changes, negative stock, a cashier since disabled or
 *   a discount without permission do not reject them but raise review flags for the owner.
 * - Each sale is its own transaction, so one bad sale never blocks the rest of the batch.
 * - M4: udhaar payments raise the customer's balance in the same transaction (flag
 *   credit_limit_exceeded); discounts above the shop's cashier limit are flagged discount_over_limit;
 *   sales dated on a closed day are flagged after_close.
 */
@Injectable()
export class SalesService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly inventory: InventoryService,
    private readonly members: MemberContextLoader,
    private readonly audit: AuditService,
  ) {}

  async receiptPrefix(device: DeviceIdentity): Promise<string> {
    const [branch] = await this.db
      .select({ code: branches.code })
      .from(branches)
      .where(eq(branches.id, device.branchId));
    return `B${String(branch.code).padStart(2, '0')}-D${String(device.code).padStart(2, '0')}-`;
  }

  async uploadBatch(
    device: DeviceIdentity,
    raw: unknown[],
  ): Promise<{ results: SaleResult[] }> {
    const prefix = await this.receiptPrefix(device);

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

  async uploadOne(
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
    const payments = sale.payments.map((p) => ({
      ...p,
      tendered: p.tendered ?? p.amount,
    }));
    const math = computeSale(sale.items, payments, sale.totals);
    if (!math.ok) return reject(math.errors);
    const udhaar = sale.payments.find((p) => p.method === 'udhaar');

    try {
      return await this.db.transaction(async (tx) => {
        const flags = new Set<string>();
        // Lock order: branch (vs. day close) → inventory → organization → customer.
        await lockBranchShared(tx, device.organizationId, device.branchId);
        const [org] = await tx
          .select({
            timezone: organizations.timezone,
            discountLimitPct: organizations.cashierDiscountLimitPct,
          })
          .from(organizations)
          .where(eq(organizations.id, device.organizationId));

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
        const discount = toPaisa(math.sale.totals.discountTotal);
        if (discount > 0n && !ctx?.permissions.has('sales.discount')) {
          flags.add('discount_not_permitted');
          flags.add('discount_over_limit');
        } else if (
          discount > 0n &&
          !ctx?.permissions.has('sales.discount_unlimited') &&
          discountOverLimit(
            discount,
            toPaisa(math.sale.totals.subtotal),
            org.discountLimitPct,
          )
        ) {
          flags.add('discount_over_limit');
        }
        if (Date.parse(sale.soldAt) > Date.now() + CLOCK_SKEW_MS)
          flags.add('clock_skew');
        await afterCloseFlag(
          tx,
          device.organizationId,
          device.branchId,
          new Date(sale.soldAt),
          org.timezone,
          flags,
        );
        if (udhaar) {
          const [customer] = await tx
            .select({ id: customers.id })
            .from(customers)
            .where(
              and(
                eq(customers.organizationId, device.organizationId),
                eq(customers.id, udhaar.customerId),
              ),
            );
          if (!customer)
            throw new Rejected([
              'payments: unknown customer (upload customer.upsert first)',
            ]);
        }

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
            customerId: udhaar?.customerId ?? null,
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
          payments.map((p) => ({
            organizationId: device.organizationId,
            saleId: row.id,
            method: p.method,
            amount: p.amount,
            tendered: p.tendered,
            customerId: p.method === 'udhaar' ? p.customerId : null,
          })),
        );

        if (udhaar) {
          const entry = await applyLedgerEntry(tx, {
            organizationId: device.organizationId,
            id: clientTransactionId,
            customerId: udhaar.customerId,
            branchId: device.branchId,
            deviceId: device.deviceId,
            actorMembershipId: sale.cashierMembershipId,
            type: 'sale_credit',
            amount: udhaar.amount,
            saleId: row.id,
            occurredAt: new Date(sale.soldAt),
            flags: [],
            payloadHash: `sale:${payloadHash}`,
          });
          if (entry.flags.includes('credit_limit_exceeded'))
            flags.add('credit_limit_exceeded');
        }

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
      if (error instanceof CustomerNotFoundError)
        return reject(['payments: unknown customer']);
      if (isUniqueViolation(error, 'customer_ledger_pkey'))
        return reject([
          'clientTransactionId is already used by a khata entry of this shop',
        ]);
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

  async list(member: MemberContext, q: ListSalesQuery) {
    const conds = salesScope(member, q.branchId);
    if (q.from) conds.push(gte(sales.soldAt, new Date(q.from)));
    if (q.to) conds.push(lt(sales.soldAt, new Date(q.to)));
    if (q.flagged !== undefined) {
      conds.push(
        q.flagged
          ? sql`cardinality(${sales.flags}) > 0`
          : sql`cardinality(${sales.flags}) = 0`,
      );
    }
    if (q.cashierUserId) conds.push(eq(sales.cashierUserId, q.cashierUserId));
    if (q.status) conds.push(eq(sales.status, q.status));
    if (q.q) {
      const like = `%${q.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      conds.push(
        sql`(${sales.receiptNumber} ilike ${like} or exists (select 1 from ${customers} c where c.organization_id = ${sales.organizationId} and c.id = ${sales.customerId} and c.name ilike ${like}))`,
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
        cashierName: users.fullName,
        status: sales.status,
        grandTotal: sales.grandTotal,
        refundedTotal: sales.refundedTotal,
        customerId: sales.customerId,
        itemCount: sql<number>`(select count(*)::int from ${saleItems} si where si.organization_id = ${sales.organizationId} and si.sale_id = ${sales.id})`,
        paymentMethods: sql<
          string[]
        >`(select array_agg(distinct sp.method order by sp.method) from ${salePayments} sp where sp.organization_id = ${sales.organizationId} and sp.sale_id = ${sales.id})`,
        flags: sales.flags,
        soldAt: sales.soldAt,
        receivedAt: sales.receivedAt,
      })
      .from(sales)
      .innerJoin(users, eq(users.id, sales.cashierUserId))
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
      .where(and(eq(sales.id, saleId), ...salesScope(member)));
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
        customerId: salePayments.customerId,
      })
      .from(salePayments)
      .where(eq(salePayments.saleId, sale.id));
    const refunds = await this.db
      .select({
        id: saleRefunds.id,
        kind: saleRefunds.kind,
        amount: saleRefunds.amount,
        cashAmount: saleRefunds.cashAmount,
        udhaarAmount: saleRefunds.udhaarAmount,
        reason: saleRefunds.reason,
        byName: users.fullName,
        at: saleRefunds.createdAt,
        flags: saleRefunds.flags,
      })
      .from(saleRefunds)
      .innerJoin(users, eq(users.id, saleRefunds.actorUserId))
      .where(
        and(
          eq(saleRefunds.organizationId, member.organizationId),
          eq(saleRefunds.saleId, sale.id),
        ),
      )
      .orderBy(asc(saleRefunds.createdAt), asc(saleRefunds.id));
    const refundItems =
      refunds.length === 0
        ? []
        : await this.db
            .select({
              refundId: saleRefundItems.refundId,
              lineNo: saleRefundItems.lineNo,
              quantity: saleRefundItems.quantity,
              amount: saleRefundItems.amount,
            })
            .from(saleRefundItems)
            .where(
              and(
                eq(saleRefundItems.organizationId, member.organizationId),
                eq(saleRefundItems.saleId, sale.id),
              ),
            )
            .orderBy(asc(saleRefundItems.lineNo));
    let customer: { id: string; name: string } | null = null;
    if (sale.customerId) {
      [customer] = await this.db
        .select({ id: customers.id, name: customers.name })
        .from(customers)
        .where(
          and(
            eq(customers.organizationId, member.organizationId),
            eq(customers.id, sale.customerId),
          ),
        );
    }
    const showCost = canSeeCost(member);
    const { payloadHash: _hash, organizationId: _org, ...rest } = sale;
    return {
      ...rest,
      customer,
      items: items.map(({ unitCost, organizationId: _o, saleId: _s, ...i }) =>
        showCost ? { ...i, unitCost } : i,
      ),
      payments,
      refunds: refunds.map((r) => ({
        ...r,
        items: refundItems
          .filter((i) => i.refundId === r.id)
          .map(({ refundId: _r, ...i }) => i),
      })),
    };
  }

  /**
   * Refund (part or all) or void a sale, online (M4 contract §6). Exactly once per clientOperationId.
   * Stock goes back in (movement `return`, at the line's cost); money back follows the original
   * payment, udhaar first (a `sale_return` khata row), then cash (counted in the cash book).
   */
  async refund(member: MemberContext, saleId: string, input: RefundInput) {
    const needed = input.kind === 'void' ? 'sales.void' : 'sales.refund';
    if (!member.permissions.has(needed))
      throw new ForbiddenException(
        input.kind === 'void'
          ? 'You do not have permission to void sales.'
          : 'You do not have permission to refund sales.',
      );
    if (input.kind === 'void' && input.items)
      throw new BadRequestException(
        'A void cancels the whole sale: leave out items, or use a refund',
      );
    const payloadHash = createHash('sha256')
      .update(
        JSON.stringify({
          saleId,
          kind: input.kind,
          reason: input.reason,
          items: input.items ?? null,
        }),
      )
      .digest('hex');

    try {
      await this.db.transaction(async (tx) => {
        // Lock order: sale → branch → inventory → organization → customer.
        const [sale] = await tx
          .select()
          .from(sales)
          .where(and(eq(sales.id, saleId), ...salesScope(member)))
          .for('update');
        if (!sale) throw new NotFoundException('Sale not found');

        const [previous] = await tx
          .select({
            saleId: saleRefunds.saleId,
            payloadHash: saleRefunds.payloadHash,
          })
          .from(saleRefunds)
          .where(
            and(
              eq(saleRefunds.organizationId, member.organizationId),
              eq(saleRefunds.clientOperationId, input.clientOperationId),
            ),
          );
        if (previous) {
          if (previous.payloadHash !== payloadHash)
            throw new ConflictException(
              'This clientOperationId was already used for a different refund',
            );
          return; // duplicate: answer with the sale as it is now
        }

        if (sale.status === 'voided')
          throw new ConflictException('This sale is already voided');
        if (sale.status === 'refunded')
          throw new ConflictException('This sale is already fully refunded');
        const tz = await orgTimezone(tx, member.organizationId);
        if (input.kind === 'void') {
          if (localDate(sale.soldAt, tz) !== localDate(new Date(), tz))
            throw new ConflictException(
              'A sale can only be voided on the day it was made; use a refund',
            );
          if (toPaisa(sale.refundedTotal) > 0n)
            throw new ConflictException(
              'This sale is partly refunded; refund the rest instead of voiding',
            );
        }

        const lines = await tx
          .select()
          .from(saleItems)
          .where(
            and(
              eq(saleItems.organizationId, member.organizationId),
              eq(saleItems.saleId, sale.id),
            ),
          )
          .orderBy(asc(saleItems.lineNo));
        const plan = planRefund(lines, input.items);
        if (!plan.ok) throw new BadRequestException(plan.errors.join('; '));

        const payments = await tx
          .select({ method: salePayments.method, amount: salePayments.amount })
          .from(salePayments)
          .where(
            and(
              eq(salePayments.organizationId, member.organizationId),
              eq(salePayments.saleId, sale.id),
            ),
          );
        const [udhaarBack] = await tx
          .select({
            sum: sql<string>`coalesce(sum(${saleRefunds.udhaarAmount}), 0)::numeric(14,2)::text`,
          })
          .from(saleRefunds)
          .where(
            and(
              eq(saleRefunds.organizationId, member.organizationId),
              eq(saleRefunds.saleId, sale.id),
            ),
          );
        const money = splitRefund(
          plan.totalPaisa,
          sum(
            payments
              .filter((p) => p.method === 'udhaar')
              .map((p) => toPaisa(p.amount)),
          ),
          toPaisa(udhaarBack.sum),
        );

        await lockBranchShared(tx, member.organizationId, sale.branchId);
        const flags = new Set<string>();
        await afterCloseFlag(
          tx,
          member.organizationId,
          sale.branchId,
          new Date(),
          tz,
          flags,
        );
        const [refund] = await tx
          .insert(saleRefunds)
          .values({
            organizationId: member.organizationId,
            saleId: sale.id,
            branchId: sale.branchId,
            clientOperationId: input.clientOperationId,
            payloadHash,
            kind: input.kind,
            reason: input.reason,
            amount: fromPaisa(plan.totalPaisa),
            cashAmount: fromPaisa(money.cash),
            udhaarAmount: fromPaisa(money.udhaar),
            actorMembershipId: member.membershipId,
            actorUserId: member.userId,
            flags: [...flags].sort(),
          })
          .returning({ id: saleRefunds.id });
        await tx.insert(saleRefundItems).values(
          plan.lines.map((l) => ({
            organizationId: member.organizationId,
            refundId: refund.id,
            saleId: sale.id,
            lineNo: l.lineNo,
            productId: l.productId,
            quantity: l.quantity,
            amount: l.amount,
            unitCost: l.unitCost,
          })),
        );

        // Stock back in, product-id order (same lock order as sales).
        for (const l of [...plan.lines].sort(
          (a, b) =>
            a.productId.localeCompare(b.productId) || a.lineNo - b.lineNo,
        )) {
          await this.inventory.applyMovement(tx, {
            organizationId: member.organizationId,
            branchId: sale.branchId,
            productId: l.productId,
            type: 'return',
            quantityDelta: l.quantity,
            unitCost: l.unitCost,
            sourceType: 'refund',
            sourceId: refund.id,
            reason: input.reason,
            actorUserId: member.userId,
          });
        }

        if (money.udhaar > 0n && sale.customerId) {
          await applyLedgerEntry(tx, {
            organizationId: member.organizationId,
            id: refund.id,
            customerId: sale.customerId,
            branchId: sale.branchId,
            actorMembershipId: member.membershipId,
            type: 'sale_return',
            amount: fromPaisa(money.udhaar),
            note: input.reason,
            saleId: sale.id,
            refundId: refund.id,
            occurredAt: new Date(),
            flags,
            payloadHash: `refund:${payloadHash}`,
          });
        }

        for (const l of plan.lines) {
          await tx
            .update(saleItems)
            .set({
              refundedQuantity: sql`${saleItems.refundedQuantity} + ${l.quantity}::numeric`,
              refundedAmount: sql`${saleItems.refundedAmount} + ${l.amount}::numeric`,
            })
            .where(
              and(
                eq(saleItems.organizationId, member.organizationId),
                eq(saleItems.saleId, sale.id),
                eq(saleItems.lineNo, l.lineNo),
              ),
            );
        }
        const everything = lines.every((line) => {
          const p = plan.lines.find((x) => x.lineNo === line.lineNo);
          return (
            toMilli(line.refundedQuantity) + (p ? toMilli(p.quantity) : 0n) ===
            toMilli(line.quantity)
          );
        });
        const status: SaleStatus =
          input.kind === 'void'
            ? 'voided'
            : everything
              ? 'refunded'
              : 'partially_refunded';
        await tx
          .update(sales)
          .set({
            status,
            refundedTotal: fromPaisa(
              toPaisa(sale.refundedTotal) + plan.totalPaisa,
            ),
          })
          .where(eq(sales.id, sale.id));

        await this.audit.record(
          {
            organizationId: member.organizationId,
            actorUserId: member.userId,
            action: input.kind === 'void' ? 'sale.voided' : 'sale.refunded',
            entityType: 'sale',
            entityId: sale.id,
            metadata: {
              refundId: refund.id,
              receiptNumber: sale.receiptNumber,
              amount: fromPaisa(plan.totalPaisa),
              cash: fromPaisa(money.cash),
              udhaar: fromPaisa(money.udhaar),
              reason: input.reason,
              lines: plan.lines.map((l) => ({
                lineNo: l.lineNo,
                quantity: l.quantity,
                amount: l.amount,
              })),
              flags: [...flags],
            },
          },
          tx,
        );
      });
    } catch (error) {
      if (!isUniqueViolation(error, 'sale_refunds_client_op_unique'))
        throw error;
      // The same operation id, used concurrently on another sale or committed just before.
      const [other] = await this.db
        .select({
          saleId: saleRefunds.saleId,
          payloadHash: saleRefunds.payloadHash,
        })
        .from(saleRefunds)
        .where(
          and(
            eq(saleRefunds.organizationId, member.organizationId),
            eq(saleRefunds.clientOperationId, input.clientOperationId),
          ),
        );
      if (!other || other.payloadHash !== payloadHash)
        throw new ConflictException(
          'This clientOperationId was already used for a different refund',
        );
    }
    return this.get(member, saleId);
  }

  /** Totals for a period (e.g. "today"), within what the member may see. Voided sales excluded. */
  async summary(
    member: MemberContext,
    q: { branchId?: string; from: string; to: string },
  ) {
    const conds = salesScope(member, q.branchId);
    conds.push(
      gte(sales.soldAt, new Date(q.from)),
      lt(sales.soldAt, new Date(q.to)),
      inArray(sales.status, ['completed', 'partially_refunded', 'refunded']),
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
