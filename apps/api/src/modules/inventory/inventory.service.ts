import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import {
  assertOwnBranch,
  type MemberContext,
} from '../../access/member-context.js';
import { isWholeQuantity } from '../../common/decimal.js';
import { fromMilli, toMilli } from '../../common/money.js';
import {
  isUniqueViolation,
  type Database,
  type Tx,
} from '../../db/database.js';
import {
  DECIMAL_UNITS,
  inventoryBalances,
  products,
  stockAdjustments,
  stockMovements,
  type MovementType,
} from '../../db/schema.js';
import { canSeeCost } from '../catalog/catalog.service.js';

export interface MovementInput {
  organizationId: string;
  branchId: string;
  productId: string;
  type: MovementType;
  /** Signed canonical quantity, e.g. "-2.000". */
  quantityDelta: string;
  /** Cost per unit for stock-in (opening/purchase/positive adjustment); ignored for stock-out. */
  unitCost?: string | null;
  sourceType: 'sale' | 'adjustment' | 'refund';
  sourceId: string;
  reason?: string | null;
  actorUserId: string | null;
  deviceId?: string | null;
}

export interface MovementResult {
  quantityAfter: string;
  /** Average cost before this movement (= after, for stock-out). The sale's cost snapshot. */
  avgCost: string | null;
}

export interface AdjustmentInput {
  clientOperationId: string;
  branchId: string;
  note?: string;
  items: {
    productId: string;
    type: Exclude<MovementType, 'sale'>;
    quantity: string;
    unitCost?: string;
    reason?: string;
  }[];
}

const IN_TYPES = new Set<MovementType>(['opening', 'purchase']);
const OUT_TYPES = new Set<MovementType>(['damage', 'expiry', 'loss']);

@Injectable()
export class InventoryService {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /**
   * Appends one movement and updates the balance in the same transaction. The balance row is
   * locked by the upsert until commit; callers touching several products must go in a stable
   * order (sorted product ids) to avoid deadlocks. Weighted-average cost per ADR-008, in SQL NUMERIC.
   */
  async applyMovement(tx: Tx, m: MovementInput): Promise<MovementResult> {
    const delta = m.quantityDelta;
    const cost = toMilli(delta) > 0n ? (m.unitCost ?? null) : null;
    const result = await tx.execute<{
      quantity: string;
      avg_cost: string | null;
      prev_avg: string | null;
    }>(sql`
      with prev as (
        select avg_cost from ${inventoryBalances}
        where branch_id = ${m.branchId} and product_id = ${m.productId}
      )
      insert into ${inventoryBalances} (organization_id, branch_id, product_id, quantity, avg_cost)
      values (${m.organizationId}, ${m.branchId}, ${m.productId}, ${delta}::numeric, ${cost}::numeric)
      on conflict (branch_id, product_id) do update set
        avg_cost = case
          when ${cost}::numeric is null then ${inventoryBalances.avgCost}
          when ${inventoryBalances.avgCost} is null or ${inventoryBalances.quantity} <= 0 then ${cost}::numeric
          else round(
            (${inventoryBalances.quantity} * ${inventoryBalances.avgCost} + ${delta}::numeric * ${cost}::numeric)
            / (${inventoryBalances.quantity} + ${delta}::numeric), 4)
        end,
        quantity = ${inventoryBalances.quantity} + ${delta}::numeric,
        updated_at = now()
      returning quantity::text as quantity, avg_cost::text as avg_cost, (select avg_cost::text from prev) as prev_avg`);
    const row = result.rows[0];

    await tx.insert(stockMovements).values({
      organizationId: m.organizationId,
      branchId: m.branchId,
      productId: m.productId,
      type: m.type,
      quantityDelta: delta,
      unitCost: cost ?? row.prev_avg ?? row.avg_cost,
      quantityAfter: row.quantity,
      sourceType: m.sourceType,
      sourceId: m.sourceId,
      reason: m.reason ?? null,
      actorUserId: m.actorUserId,
      deviceId: m.deviceId ?? null,
    });
    return {
      quantityAfter: row.quantity,
      avgCost: row.prev_avg ?? row.avg_cost,
    };
  }

  /** Opening stock, purchases, counts and write-offs. Idempotent on clientOperationId. */
  async adjust(member: MemberContext, input: AdjustmentInput) {
    await assertOwnBranch(this.db, member, input.branchId);
    if (
      input.items.some((i) => i.unitCost !== undefined) &&
      !canSeeCost(member)
    ) {
      throw new BadRequestException('You cannot record costs');
    }
    const payloadHash = createHash('sha256')
      .update(JSON.stringify(input))
      .digest('hex');

    try {
      return await this.db.transaction(async (tx) => {
        const [adjustment] = await tx
          .insert(stockAdjustments)
          .values({
            organizationId: member.organizationId,
            branchId: input.branchId,
            clientOperationId: input.clientOperationId,
            payloadHash,
            actorUserId: member.userId,
            note: input.note ?? null,
          })
          .returning({ id: stockAdjustments.id });

        const productIds = [...new Set(input.items.map((i) => i.productId))];
        const found = await tx
          .select({ id: products.id, unit: products.unit })
          .from(products)
          .where(
            and(
              eq(products.organizationId, member.organizationId),
              inArray(products.id, productIds),
            ),
          );
        const units = new Map(found.map((p) => [p.id, p.unit]));

        const sorted = input.items
          .map((item, index) => ({ item, index }))
          .sort(
            (a, b) =>
              a.item.productId.localeCompare(b.item.productId) ||
              a.index - b.index,
          );
        const results: { productId: string; quantityAfter: string }[] = [];
        for (const { item, index } of sorted) {
          const unit = units.get(item.productId);
          if (!unit)
            throw new BadRequestException(`items[${index}]: unknown product`);
          if (
            !DECIMAL_UNITS.has(unit) &&
            !isWholeQuantity(item.quantity.replace('-', ''))
          ) {
            throw new BadRequestException(
              `items[${index}]: quantity must be whole for unit "${unit}"`,
            );
          }
          const q = toMilli(item.quantity);
          if (q === 0n)
            throw new BadRequestException(
              `items[${index}]: quantity cannot be zero`,
            );
          if (IN_TYPES.has(item.type) && q < 0n)
            throw new BadRequestException(
              `items[${index}]: ${item.type} must add stock`,
            );
          if (OUT_TYPES.has(item.type) && q > 0n)
            throw new BadRequestException(
              `items[${index}]: ${item.type} must remove stock`,
            );

          const r = await this.applyMovement(tx, {
            organizationId: member.organizationId,
            branchId: input.branchId,
            productId: item.productId,
            type: item.type,
            quantityDelta: fromMilli(q),
            unitCost: item.unitCost ?? null,
            sourceType: 'adjustment',
            sourceId: adjustment.id,
            reason: item.reason ?? null,
            actorUserId: member.userId,
          });
          results[index] = {
            productId: item.productId,
            quantityAfter: r.quantityAfter,
          };
        }
        return {
          adjustmentId: adjustment.id,
          duplicate: false,
          items: results,
        };
      });
    } catch (error) {
      if (!isUniqueViolation(error, 'stock_adjustments_client_op_unique'))
        throw error;
      const [existing] = await this.db
        .select({
          id: stockAdjustments.id,
          payloadHash: stockAdjustments.payloadHash,
        })
        .from(stockAdjustments)
        .where(
          and(
            eq(stockAdjustments.organizationId, member.organizationId),
            eq(stockAdjustments.clientOperationId, input.clientOperationId),
          ),
        );
      if (existing.payloadHash !== payloadHash) {
        throw new ConflictException(
          'This operation id was already used for a different adjustment',
        );
      }
      return { adjustmentId: existing.id, duplicate: true, items: [] };
    }
  }

  /** Stock for a branch, with low-stock flags. Cost only for members who may see it. */
  async balances(member: MemberContext, branchId: string, lowOnly: boolean) {
    await assertOwnBranch(this.db, member, branchId);
    const rows = await this.db
      .select({
        productId: products.id,
        name: products.name,
        unit: products.unit,
        status: products.status,
        minStock: products.minStock,
        quantity: sql<string>`coalesce(${inventoryBalances.quantity}, 0)::numeric(14,3)::text`,
        avgCost: inventoryBalances.avgCost,
        low: sql<boolean>`${products.minStock} is not null and coalesce(${inventoryBalances.quantity}, 0) <= ${products.minStock}`,
      })
      .from(products)
      .leftJoin(
        inventoryBalances,
        and(
          eq(inventoryBalances.productId, products.id),
          eq(inventoryBalances.branchId, branchId),
        ),
      )
      .where(
        and(
          eq(products.organizationId, member.organizationId),
          eq(products.status, 'active'),
          lowOnly
            ? sql`${products.minStock} is not null and coalesce(${inventoryBalances.quantity}, 0) <= ${products.minStock}`
            : undefined,
        ),
      )
      .orderBy(asc(products.name));
    const showCost = canSeeCost(member);
    return rows.map(({ avgCost, ...r }) => (showCost ? { ...r, avgCost } : r));
  }

  /**
   * Stock value at weighted-average cost (only positive stock; profit permission only), and counts of
   * low (at or under minimum, above zero) and out-of-stock (zero or less) tracked products.
   */
  async summary(member: MemberContext, branchId?: string) {
    if (branchId) await assertOwnBranch(this.db, member, branchId);
    const branchFilter = branchId
      ? sql`b.id = ${branchId}`
      : member.allBranches
        ? sql`true`
        : member.branchIds.length > 0
          ? sql`b.id in (${sql.join(
              member.branchIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`
          : sql`false`;
    const result = await this.db.execute<{
      value: string;
      low: number;
      out: number;
    }>(sql`
      select
        coalesce(round(sum(greatest(coalesce(ib.quantity, 0), 0) * coalesce(ib.avg_cost, 0)), 2), 0)::numeric(14,2)::text as value,
        count(*) filter (where coalesce(ib.quantity, 0) > 0 and p.min_stock is not null
          and ib.quantity <= p.min_stock)::int as low,
        count(*) filter (where coalesce(ib.quantity, 0) <= 0
          and (ib.product_id is not null or p.min_stock is not null))::int as out
      from products p
      join branches b on b.organization_id = p.organization_id and b.status = 'active' and ${branchFilter}
      left join inventory_balances ib on ib.branch_id = b.id and ib.product_id = p.id
      where p.organization_id = ${member.organizationId} and p.status = 'active'`);
    const row = result.rows[0];
    return {
      ...(member.permissions.has('reports.view_profit')
        ? { stockValueAtCost: row.value }
        : {}),
      low: row.low,
      out: row.out,
    };
  }

  async movements(
    member: MemberContext,
    q: { branchId: string; productId?: string; before?: string; limit: number },
  ) {
    await assertOwnBranch(this.db, member, q.branchId);
    const rows = await this.db
      .select({
        id: stockMovements.id,
        productId: stockMovements.productId,
        productName: products.name,
        type: stockMovements.type,
        quantityDelta: stockMovements.quantityDelta,
        quantityAfter: stockMovements.quantityAfter,
        unitCost: stockMovements.unitCost,
        sourceType: stockMovements.sourceType,
        sourceId: stockMovements.sourceId,
        reason: stockMovements.reason,
        actorUserId: stockMovements.actorUserId,
        createdAt: stockMovements.createdAt,
      })
      .from(stockMovements)
      .innerJoin(products, eq(products.id, stockMovements.productId))
      .where(
        and(
          eq(stockMovements.organizationId, member.organizationId),
          eq(stockMovements.branchId, q.branchId),
          q.productId ? eq(stockMovements.productId, q.productId) : undefined,
          q.before ? lt(stockMovements.id, q.before) : undefined,
        ),
      )
      .orderBy(desc(stockMovements.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const showCost = canSeeCost(member);
    return {
      items: page.map(({ unitCost, ...r }) =>
        showCost ? { ...r, unitCost } : r,
      ),
      nextBefore: rows.length > q.limit ? page[page.length - 1].id : null,
    };
  }
}
