import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { z } from 'zod';
import {
  and,
  asc,
  eq,
  gt,
  ilike,
  inArray,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import type { MemberContext } from '../../access/member-context.js';
import { isWholeQuantity } from '../../common/decimal.js';
import {
  isUniqueViolation,
  type Database,
  type Tx,
} from '../../db/database.js';
import {
  DECIMAL_UNITS,
  categories,
  organizations,
  productBarcodes,
  products,
  type Unit,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { normalizeBarcode } from './barcode.js';
import type {
  CreateProductInput,
  ListProductsQuery,
  UpdateProductInput,
} from './catalog.schemas.js';

type ProductRow = typeof products.$inferSelect;

export interface ProductView {
  id: string;
  name: string;
  sku: string | null;
  categoryId: string | null;
  unit: Unit;
  /** Quantities may have decimals (kg, litre, ...). */
  decimalQuantity: boolean;
  sellingPrice: string;
  wholesalePrice: string | null;
  /** Only for members who may see costs (purchases.manage or reports.view_profit). */
  purchaseCost?: string | null;
  minStock: string | null;
  status: 'active' | 'archived';
  version: number;
  barcodes: string[];
  syncSeq: number;
  updatedAt: Date;
}

/** Cashiers never see purchase cost (scratchpad §2: no profit information by default). */
export const canSeeCost = (m: MemberContext) =>
  m.permissions.has('purchases.manage') ||
  m.permissions.has('reports.view_profit');

const encodeCursor = (name: string, id: string) =>
  Buffer.from(JSON.stringify([name, id])).toString('base64url');
function decodeCursor(cursor: string): [string, string] {
  try {
    const v: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      v.every((x) => typeof x === 'string') &&
      // The id is cast to uuid in SQL; a crafted non-uuid would otherwise be a 500.
      z.uuid().safeParse(v[1]).success
    )
      return v as [string, string];
  } catch {
    /* fall through */
  }
  throw new BadRequestException('Invalid cursor');
}
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

@Injectable()
export class CatalogService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  // ---------- products ----------

  async list(member: MemberContext, q: ListProductsQuery) {
    const conditions: (SQL | undefined)[] = [
      eq(products.organizationId, member.organizationId),
    ];
    if (q.status !== 'all') conditions.push(eq(products.status, q.status));
    if (q.categoryId) conditions.push(eq(products.categoryId, q.categoryId));
    if (q.q) {
      const barcode = normalizeBarcode(q.q);
      conditions.push(
        or(
          ilike(products.name, `%${escapeLike(q.q)}%`),
          ilike(products.sku, escapeLike(q.q)),
          barcode.ok
            ? sql`exists (select 1 from ${productBarcodes} pb where pb.organization_id = ${products.organizationId} and pb.product_id = ${products.id} and pb.value = ${barcode.value})`
            : undefined,
        ),
      );
    }
    if (q.cursor) {
      const [name, id] = decodeCursor(q.cursor);
      conditions.push(
        sql`(${products.name}, ${products.id}) > (${name}, ${id}::uuid)`,
      );
    }
    const rows = await this.db
      .select()
      .from(products)
      .where(and(...conditions))
      .orderBy(asc(products.name), asc(products.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const items = await this.withBarcodes(page, member);
    const last = page.at(-1);
    return {
      items,
      nextCursor:
        rows.length > q.limit && last ? encodeCursor(last.name, last.id) : null,
    };
  }

  async get(member: MemberContext, productId: string): Promise<ProductView> {
    const [row] = await this.db
      .select()
      .from(products)
      .where(
        and(
          eq(products.id, productId),
          eq(products.organizationId, member.organizationId),
        ),
      );
    if (!row) throw new NotFoundException('Product not found');
    return (await this.withBarcodes([row], member))[0];
  }

  /** Scanner lookup. 404 means "unknown barcode": the app offers quick-create. Archived products are returned with their status. */
  async lookup(member: MemberContext, raw: string): Promise<ProductView> {
    const barcode = normalizeBarcode(raw);
    if (!barcode.ok) throw new BadRequestException(barcode.reason);
    const [row] = await this.db
      .select({ product: products })
      .from(productBarcodes)
      .innerJoin(
        products,
        and(
          eq(products.id, productBarcodes.productId),
          eq(products.organizationId, productBarcodes.organizationId),
        ),
      )
      .where(
        and(
          eq(productBarcodes.organizationId, member.organizationId),
          eq(productBarcodes.value, barcode.value),
        ),
      );
    if (!row)
      throw new NotFoundException({
        message: 'No product has this barcode',
        details: { barcode: barcode.value },
      });
    return (await this.withBarcodes([row.product], member))[0];
  }

  async create(
    member: MemberContext,
    input: CreateProductInput,
  ): Promise<ProductView> {
    if (input.purchaseCost !== undefined && !canSeeCost(member)) {
      throw new ForbiddenException('You cannot set purchase cost');
    }
    this.assertQuantityFitsUnit(input.unit, input.minStock);
    const barcodes = this.normalizeAll(input.barcodes ?? []);

    const id = await this.write(member, async (tx, seq) => {
      if (input.categoryId)
        await this.assertCategoryActive(
          tx,
          member.organizationId,
          input.categoryId,
        );
      const [row] = await tx
        .insert(products)
        .values({
          organizationId: member.organizationId,
          name: input.name,
          sku: input.sku ?? null,
          categoryId: input.categoryId ?? null,
          unit: input.unit,
          sellingPrice: input.sellingPrice,
          purchaseCost: input.purchaseCost ?? null,
          wholesalePrice: input.wholesalePrice ?? null,
          minStock: input.minStock ?? null,
          syncSeq: seq,
          createdByUserId: member.userId,
        })
        .returning({ id: products.id });
      await this.insertBarcodes(tx, member.organizationId, row.id, barcodes);
      await this.audit.record(
        {
          organizationId: member.organizationId,
          actorUserId: member.userId,
          action: 'product.created',
          entityType: 'product',
          entityId: row.id,
          metadata: {
            name: input.name,
            sellingPrice: input.sellingPrice,
            barcodes,
          },
        },
        tx,
      );
      return row.id;
    });
    return this.get(member, id);
  }

  async update(
    member: MemberContext,
    productId: string,
    input: UpdateProductInput,
  ): Promise<ProductView> {
    const barcodes = input.barcodes
      ? this.normalizeAll(input.barcodes)
      : undefined;

    await this.write(member, async (tx, seq) => {
      const [current] = await tx
        .select()
        .from(products)
        .where(
          and(
            eq(products.id, productId),
            eq(products.organizationId, member.organizationId),
          ),
        )
        .for('update');
      if (!current) throw new NotFoundException('Product not found');
      if (input.version !== undefined && input.version !== current.version) {
        throw new ConflictException({
          message:
            'This product was changed by someone else. Reload and try again.',
          details: { currentVersion: current.version },
        });
      }

      const priceChanged =
        (input.sellingPrice !== undefined &&
          input.sellingPrice !== current.sellingPrice) ||
        (input.wholesalePrice !== undefined &&
          input.wholesalePrice !== current.wholesalePrice);
      if (priceChanged && !member.permissions.has('prices.update')) {
        throw new ForbiddenException(
          'You do not have permission to change prices',
        );
      }
      if (input.purchaseCost !== undefined && !canSeeCost(member)) {
        throw new ForbiddenException('You cannot set purchase cost');
      }
      const unit = input.unit ?? current.unit;
      this.assertQuantityFitsUnit(
        unit,
        input.minStock === undefined ? current.minStock : input.minStock,
      );
      if (input.categoryId)
        await this.assertCategoryActive(
          tx,
          member.organizationId,
          input.categoryId,
        );

      const { version: _v, barcodes: _b, ...fields } = input;
      await tx
        .update(products)
        .set({
          ...fields,
          version: current.version + 1,
          syncSeq: seq,
          updatedAt: new Date(),
        })
        .where(eq(products.id, productId));

      if (barcodes) {
        await tx
          .delete(productBarcodes)
          .where(
            and(
              eq(productBarcodes.organizationId, member.organizationId),
              eq(productBarcodes.productId, productId),
            ),
          );
        await this.insertBarcodes(
          tx,
          member.organizationId,
          productId,
          barcodes,
        );
      }

      await this.audit.record(
        {
          organizationId: member.organizationId,
          actorUserId: member.userId,
          action: priceChanged ? 'product.price_changed' : 'product.updated',
          entityType: 'product',
          entityId: productId,
          metadata: {
            fields: Object.keys(fields).concat(barcodes ? ['barcodes'] : []),
            ...(priceChanged
              ? {
                  sellingPrice: {
                    from: current.sellingPrice,
                    to: input.sellingPrice ?? current.sellingPrice,
                  },
                  wholesalePrice: {
                    from: current.wholesalePrice,
                    to: input.wholesalePrice ?? current.wholesalePrice,
                  },
                }
              : {}),
          },
        },
        tx,
      );
    });
    return this.get(member, productId);
  }

  // ---------- categories ----------

  listCategories(member: MemberContext) {
    return this.db
      .select({
        id: categories.id,
        name: categories.name,
        status: categories.status,
        syncSeq: categories.syncSeq,
      })
      .from(categories)
      .where(eq(categories.organizationId, member.organizationId))
      .orderBy(asc(categories.name));
  }

  async createCategory(member: MemberContext, name: string) {
    try {
      return await this.write(member, async (tx, seq) => {
        const [row] = await tx
          .insert(categories)
          .values({ organizationId: member.organizationId, name, syncSeq: seq })
          .returning({
            id: categories.id,
            name: categories.name,
            status: categories.status,
            syncSeq: categories.syncSeq,
          });
        return row;
      });
    } catch (error) {
      if (isUniqueViolation(error, 'categories_org_name_unique'))
        throw new ConflictException('A category with this name already exists');
      throw error;
    }
  }

  async updateCategory(
    member: MemberContext,
    categoryId: string,
    changes: { name?: string; status?: 'active' | 'archived' },
  ) {
    try {
      return await this.write(member, async (tx, seq) => {
        const [row] = await tx
          .update(categories)
          .set({ ...changes, syncSeq: seq, updatedAt: new Date() })
          .where(
            and(
              eq(categories.id, categoryId),
              eq(categories.organizationId, member.organizationId),
            ),
          )
          .returning({
            id: categories.id,
            name: categories.name,
            status: categories.status,
            syncSeq: categories.syncSeq,
          });
        if (!row) throw new NotFoundException('Category not found');
        return row;
      });
    } catch (error) {
      if (isUniqueViolation(error, 'categories_org_name_unique'))
        throw new ConflictException('A category with this name already exists');
      throw error;
    }
  }

  // ---------- sync feed for the Android offline cache ----------

  /**
   * Changes after `since`, oldest first. Includes archived rows so devices can hide them.
   * Rows are bounded by the shop's committed `catalog_seq`, so nothing committed later with a lower
   * number can be skipped. Pass the returned `cursor` as the next `since` until `hasMore` is false.
   */
  async changes(member: MemberContext, since: number, limit: number) {
    const [org] = await this.db
      .select({ seq: organizations.catalogSeq })
      .from(organizations)
      .where(eq(organizations.id, member.organizationId));
    const upto = org.seq;
    if (since >= upto)
      return { products: [], categories: [], cursor: upto, hasMore: false };

    const [productRows, categoryRows] = await Promise.all([
      this.db
        .select()
        .from(products)
        .where(
          and(
            eq(products.organizationId, member.organizationId),
            gt(products.syncSeq, since),
            lte(products.syncSeq, upto),
          ),
        )
        .orderBy(asc(products.syncSeq))
        .limit(limit + 1),
      this.db
        .select({
          id: categories.id,
          name: categories.name,
          status: categories.status,
          syncSeq: categories.syncSeq,
        })
        .from(categories)
        .where(
          and(
            eq(categories.organizationId, member.organizationId),
            gt(categories.syncSeq, since),
            lte(categories.syncSeq, upto),
          ),
        )
        .orderBy(asc(categories.syncSeq))
        .limit(limit + 1),
    ]);

    // Merge by seq; never split one seq across pages.
    const merged = [
      ...productRows.map((r) => ({ seq: r.syncSeq, kind: 'p' as const, r })),
      ...categoryRows.map((r) => ({ seq: r.syncSeq, kind: 'c' as const, r })),
    ].sort((x, y) => x.seq - y.seq);
    let take = Math.min(limit, merged.length);
    while (take < merged.length && merged[take].seq === merged[take - 1].seq)
      take++;
    const page = merged.slice(0, take);
    const hasMore = merged.length > take;
    const cursor = hasMore ? page[page.length - 1].seq : upto;

    return {
      products: await this.withBarcodes(
        page.filter((x) => x.kind === 'p').map((x) => x.r as ProductRow),
        member,
      ),
      categories: page.filter((x) => x.kind === 'c').map((x) => x.r),
      cursor,
      hasMore,
    };
  }

  // ---------- helpers ----------

  /**
   * Runs a catalogue write in a transaction holding the shop's row lock, with the new sequence number.
   * Each product row is stamped at most once per write, so seqs are unique per table.
   */
  private write<T>(
    member: MemberContext,
    fn: (tx: Tx, seq: number) => Promise<T>,
  ): Promise<T> {
    return this.db.transaction(async (tx) => {
      const [org] = await tx
        .update(organizations)
        .set({ catalogSeq: sql`${organizations.catalogSeq} + 1` })
        .where(eq(organizations.id, member.organizationId))
        .returning({ seq: organizations.catalogSeq });
      try {
        return await fn(tx, org.seq);
      } catch (error) {
        if (isUniqueViolation(error, 'products_org_sku_unique'))
          throw new ConflictException('Another product already uses this SKU');
        throw error;
      }
    });
  }

  private normalizeAll(raw: string[]): string[] {
    const out = new Set<string>();
    for (const r of raw) {
      const b = normalizeBarcode(r);
      if (!b.ok) throw new BadRequestException(b.reason);
      out.add(b.value);
    }
    return [...out];
  }

  private async insertBarcodes(
    tx: Tx,
    organizationId: string,
    productId: string,
    values: string[],
  ) {
    if (values.length === 0) return;
    const taken = await tx
      .select({
        value: productBarcodes.value,
        productId: productBarcodes.productId,
        name: products.name,
      })
      .from(productBarcodes)
      .innerJoin(products, eq(products.id, productBarcodes.productId))
      .where(
        and(
          eq(productBarcodes.organizationId, organizationId),
          inArray(productBarcodes.value, values),
        ),
      );
    if (taken.length > 0) {
      throw new ConflictException({
        message: `Barcode ${taken[0].value} already belongs to "${taken[0].name}"`,
        details: { barcode: taken[0].value, productId: taken[0].productId },
      });
    }
    try {
      await tx
        .insert(productBarcodes)
        .values(values.map((value) => ({ organizationId, productId, value })));
    } catch (error) {
      // A concurrent request took it between the check and the insert.
      if (isUniqueViolation(error, 'product_barcodes_pkey'))
        throw new ConflictException(
          'This barcode already belongs to another product',
        );
      throw error;
    }
  }

  private async assertCategoryActive(
    tx: Tx,
    organizationId: string,
    categoryId: string,
  ) {
    const [cat] = await tx
      .select({ id: categories.id })
      .from(categories)
      .where(
        and(
          eq(categories.id, categoryId),
          eq(categories.organizationId, organizationId),
          eq(categories.status, 'active'),
        ),
      );
    if (!cat) throw new BadRequestException('Unknown or archived category');
  }

  private assertQuantityFitsUnit(
    unit: Unit,
    minStock: string | null | undefined,
  ) {
    if (
      minStock != null &&
      !DECIMAL_UNITS.has(unit) &&
      !isWholeQuantity(minStock)
    ) {
      throw new BadRequestException(
        `Minimum stock must be a whole number for unit "${unit}"`,
      );
    }
  }

  private async withBarcodes(
    rows: ProductRow[],
    member: MemberContext,
  ): Promise<ProductView[]> {
    if (rows.length === 0) return [];
    const codes = await this.db
      .select({
        productId: productBarcodes.productId,
        value: productBarcodes.value,
      })
      .from(productBarcodes)
      .where(
        and(
          eq(productBarcodes.organizationId, member.organizationId),
          inArray(
            productBarcodes.productId,
            rows.map((r) => r.id),
          ),
        ),
      )
      .orderBy(asc(productBarcodes.createdAt), asc(productBarcodes.value));
    const byProduct = new Map<string, string[]>();
    for (const c of codes)
      byProduct.set(c.productId, [
        ...(byProduct.get(c.productId) ?? []),
        c.value,
      ]);
    const showCost = canSeeCost(member);

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      sku: r.sku,
      categoryId: r.categoryId,
      unit: r.unit,
      decimalQuantity: DECIMAL_UNITS.has(r.unit),
      sellingPrice: r.sellingPrice,
      wholesalePrice: r.wholesalePrice,
      ...(showCost ? { purchaseCost: r.purchaseCost } : {}),
      minStock: r.minStock,
      status: r.status,
      version: r.version,
      barcodes: byProduct.get(r.id) ?? [],
      syncSeq: r.syncSeq,
      updatedAt: r.updatedAt,
    }));
  }
}
