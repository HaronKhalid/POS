import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, sql, type SQL } from 'drizzle-orm';
import {
  assertOwnBranch,
  canAccessBranch,
  type MemberContext,
} from '../../access/member-context.js';
import {
  addDays,
  datesBetween,
  localDate,
  weekdayOf,
  WEEKDAYS,
} from '../../common/business-day.js';
import { csvRow } from '../../common/csv.js';
import { fromPaisa, toPaisa } from '../../common/money.js';
import type { Database } from '../../db/database.js';
import { CashService } from '../cash/cash.service.js';
import { orgTimezone } from '../cash/day-close.helpers.js';
import { salesScope } from '../sales/sales-scope.js';
import { average, changePct, pctOf } from './report-math.js';

export interface ReportFilters {
  from: Date;
  to: Date;
  branchId?: string;
  cashierUserId?: string;
  categoryId?: string;
}

type Row = Record<string, unknown>;
const str = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number' ? String(v) : '0';
/** NUMERIC text (any scale) → paisa, half-up (away from zero) on the third decimal. */
function paisa(v: unknown): bigint {
  const s = str(v);
  const neg = s.startsWith('-');
  const [int, frac = ''] = (neg ? s.slice(1) : s).split('.');
  const two = BigInt(int || '0') * 100n + BigInt((frac + '00').slice(0, 2));
  const up = Number((frac + '000')[2]) >= 5 ? 1n : 0n;
  return neg ? -(two + up) : two + up;
}
const money = (v: unknown) => fromPaisa(paisa(v));

/** Report window guard: long ranges become slow and are never needed on these screens. */
const MAX_RANGE_MS = 367 * 86_400_000;
const MAX_CSV_LINES = 200_000;

/**
 * Read-only reports (M4 contract §8). Rules:
 * - sales visibility is the sales list's (view_all / view_branch / own);
 * - voided sales never count; refunds count as returns on the day they happen (ADR-011);
 * - days and hours are shop-timezone buckets;
 * - profit and cost only with `reports.view_profit`. Lines sold before any costed stock-in have no
 *   cost; `profitIncomplete` says so instead of guessing.
 */
@Injectable()
export class ReportsService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly cash: CashService,
  ) {}

  private canSeeProfit = (m: MemberContext) =>
    m.permissions.has('reports.view_profit');

  /** Signed line facts: sold lines (+) and refunded lines (−), each at the time it happened. */
  private facts(member: MemberContext, f: ReportFilters): SQL {
    const scope = and(...salesScope(member, f.branchId))!;
    const cashier = f.cashierUserId
      ? sql`and sales.cashier_user_id = ${f.cashierUserId}`
      : sql``;
    const category = (col: SQL) =>
      f.categoryId
        ? sql`and exists (select 1 from products p where p.organization_id = sales.organization_id and p.id = ${col} and p.category_id = ${f.categoryId})`
        : sql``;
    return sql`
      select 'sale' as kind, sales.id as sale_id, null::uuid as refund_id, sales.branch_id,
        sales.cashier_user_id, si.product_id, sales.sold_at as at,
        si.quantity as qty, si.subtotal as gross, si.discount_amount as discount,
        0::numeric as returns, si.line_total as net,
        si.unit_cost * si.quantity as cost, (si.unit_cost is null) as cost_unknown
      from sales
      join sale_items si on si.organization_id = sales.organization_id and si.sale_id = sales.id
      where ${scope} and sales.status <> 'voided'
        and sales.sold_at >= ${f.from} and sales.sold_at < ${f.to}
        ${cashier} ${category(sql`si.product_id`)}
      union all
      select 'return', sales.id, r.id, sales.branch_id,
        sales.cashier_user_id, ri.product_id, r.created_at,
        -ri.quantity, 0, 0, ri.amount, -ri.amount,
        -(ri.unit_cost * ri.quantity), (ri.unit_cost is null)
      from sale_refund_items ri
      join sale_refunds r on r.organization_id = ri.organization_id and r.id = ri.refund_id
      join sales on sales.organization_id = r.organization_id and sales.id = r.sale_id
      where ${scope} and r.kind = 'refund'
        and r.created_at >= ${f.from} and r.created_at < ${f.to}
        ${cashier} ${category(sql`ri.product_id`)}`;
  }

  private async rows(query: SQL): Promise<Row[]> {
    return (await this.db.execute<Row>(query)).rows;
  }

  private async totals(member: MemberContext, f: ReportFilters) {
    const [r] = await this.rows(sql`
      with f as (${this.facts(member, f)})
      select coalesce(sum(gross), 0)::text as gross, coalesce(sum(discount), 0)::text as discount,
        coalesce(sum(returns), 0)::text as returns, coalesce(sum(net), 0)::text as net,
        coalesce(sum(cost), 0)::text as cost, coalesce(bool_or(cost_unknown), false) as cost_unknown,
        count(distinct sale_id) filter (where kind = 'sale')::int as bills,
        count(distinct refund_id)::int as return_count
      from f`);
    const net = paisa(r.net);
    const cost = paisa(r.cost);
    return {
      gross: paisa(r.gross),
      discount: paisa(r.discount),
      returns: paisa(r.returns),
      returnCount: Number(r.return_count),
      net,
      cost,
      profit: net - cost,
      costUnknown: r.cost_unknown === true,
      bills: Number(r.bills),
    };
  }

  private async perDay(
    member: MemberContext,
    f: ReportFilters,
    tz: string,
  ): Promise<Map<string, bigint>> {
    const rows = await this.rows(sql`
      with f as (${this.facts(member, f)})
      select to_char((at at time zone ${tz})::date, 'YYYY-MM-DD') as day, sum(net)::text as net
      from f group by 1`);
    return new Map(rows.map((r) => [String(r.day), paisa(r.net)]));
  }

  private async topProducts(
    member: MemberContext,
    f: ReportFilters,
    limit: number,
    withProfit: boolean,
  ) {
    const rows = await this.rows(sql`
      with f as (${this.facts(member, f)})
      select f.product_id, p.name, p.unit, sum(f.qty)::numeric(14,3)::text as qty,
        sum(f.net)::text as net, coalesce(sum(f.cost), 0)::text as cost
      from f join products p on p.organization_id = ${member.organizationId} and p.id = f.product_id
      group by f.product_id, p.name, p.unit
      order by sum(f.net) desc, p.name
      limit ${limit}`);
    return rows.map((r) => ({
      productId: r.product_id as string,
      name: r.name as string,
      quantity: String(r.qty),
      unit: r.unit as string,
      netSales: money(r.net),
      ...(withProfit
        ? { grossProfit: fromPaisa(paisa(r.net) - paisa(r.cost)) }
        : {}),
    }));
  }

  private async bySalesperson(member: MemberContext, f: ReportFilters) {
    const rows = await this.rows(sql`
      with f as (${this.facts(member, f)}),
      agg as (
        select cashier_user_id, count(distinct sale_id) filter (where kind = 'sale')::int as bills,
          sum(net)::text as net, sum(discount)::text as discount
        from f group by cashier_user_id
      ),
      voids as (
        select sales.cashier_user_id, count(*)::int as voids from sales
        where ${and(...salesScope(member, f.branchId))!} and sales.status = 'voided'
          and sales.sold_at >= ${f.from} and sales.sold_at < ${f.to}
          ${f.cashierUserId ? sql`and sales.cashier_user_id = ${f.cashierUserId}` : sql``}
        group by sales.cashier_user_id
      )
      select coalesce(agg.cashier_user_id, voids.cashier_user_id) as user_id, u.full_name as name,
        (select r.key from memberships m join roles r on r.id = m.role_id
          where m.organization_id = ${member.organizationId} and m.user_id = u.id) as role,
        coalesce(agg.bills, 0) as bills, coalesce(agg.net, '0') as net,
        coalesce(agg.discount, '0') as discount, coalesce(voids.voids, 0) as voids
      from agg full join voids on voids.cashier_user_id = agg.cashier_user_id
      join users u on u.id = coalesce(agg.cashier_user_id, voids.cashier_user_id)
      order by coalesce(agg.net, '0')::numeric desc, u.full_name`);
    return rows.map((r) => ({
      userId: r.user_id as string,
      name: r.name as string,
      role: (r.role as string | null) ?? null,
      bills: Number(r.bills),
      netSales: money(r.net),
      avgBill: average(paisa(r.net), Number(r.bills)),
      discounts: money(r.discount),
      voids: Number(r.voids),
    }));
  }

  private checkRange(from: Date, to: Date) {
    if (!(from < to)) throw new BadRequestException('from must be before to');
    if (to.getTime() - from.getTime() > MAX_RANGE_MS)
      throw new BadRequestException('The period can be at most one year');
  }

  // ---------- GET /reports/sales ----------

  async sales(
    member: MemberContext,
    q: {
      from: string;
      to: string;
      branchId?: string;
      cashierUserId?: string;
      categoryId?: string;
    },
  ) {
    const f: ReportFilters = {
      ...q,
      from: new Date(q.from),
      to: new Date(q.to),
    };
    this.checkRange(f.from, f.to);
    if (q.branchId) await assertOwnBranch(this.db, member, q.branchId);
    const tz = await orgTimezone(this.db, member.organizationId);
    const profit = this.canSeeProfit(member);
    const length = f.to.getTime() - f.from.getTime();
    const prevFilters = {
      ...f,
      from: new Date(f.from.getTime() - length),
      to: f.from,
    };

    const [t, prev, days] = await Promise.all([
      this.totals(member, f),
      this.totals(member, prevFilters),
      this.perDay(member, f, tz),
    ]);

    const firstDay = localDate(f.from, tz);
    const lastDay = localDate(new Date(f.to.getTime() - 1), tz);
    const dayList = datesBetween(firstDay, lastDay);
    const perDay = dayList.map((date) => ({
      date,
      netSales: fromPaisa(days.get(date) ?? 0n),
    }));
    const weekdayTotals = new Map<string, bigint>();
    for (const [date, net] of days)
      weekdayTotals.set(
        weekdayOf(date),
        (weekdayTotals.get(weekdayOf(date)) ?? 0n) + net,
      );
    let busiestWeekday: string | null = null;
    for (const w of WEEKDAYS) {
      const v = weekdayTotals.get(w) ?? 0n;
      if (v > 0n && (!busiestWeekday || v > weekdayTotals.get(busiestWeekday)!))
        busiestWeekday = w;
    }

    const categories = await this.rows(sql`
      with f as (${this.facts(member, f)})
      select p.category_id, c.name, sum(f.net)::text as net
      from f join products p on p.organization_id = ${member.organizationId} and p.id = f.product_id
      left join categories c on c.organization_id = p.organization_id and c.id = p.category_id
      group by p.category_id, c.name
      order by sum(f.net) desc`);
    const hours = await this.rows(sql`
      with f as (${this.facts(member, f)})
      select extract(hour from at at time zone ${tz})::int as hour, sum(net)::text as net
      from f group by 1`);
    const hourNet = new Map(hours.map((h) => [Number(h.hour), paisa(h.net)]));
    const dayCount = BigInt(Math.max(dayList.length, 1));

    const [pay] = await this.rows(sql`
      select
        coalesce((select sum(sp.amount) from sales join sale_payments sp
          on sp.organization_id = sales.organization_id and sp.sale_id = sales.id
          where ${and(...salesScope(member, f.branchId))!} and sales.status <> 'voided'
            and sales.sold_at >= ${f.from} and sales.sold_at < ${f.to}
            ${f.cashierUserId ? sql`and sales.cashier_user_id = ${f.cashierUserId}` : sql``}
            and sp.method = 'cash'), 0)::text as cash,
        coalesce((select sum(sp.amount) from sales join sale_payments sp
          on sp.organization_id = sales.organization_id and sp.sale_id = sales.id
          where ${and(...salesScope(member, f.branchId))!} and sales.status <> 'voided'
            and sales.sold_at >= ${f.from} and sales.sold_at < ${f.to}
            ${f.cashierUserId ? sql`and sales.cashier_user_id = ${f.cashierUserId}` : sql``}
            and sp.method = 'udhaar'), 0)::text as udhaar,
        coalesce((select sum(r.cash_amount) from sale_refunds r join sales
          on sales.organization_id = r.organization_id and sales.id = r.sale_id
          where ${and(...salesScope(member, f.branchId))!} and r.kind = 'refund'
            and r.created_at >= ${f.from} and r.created_at < ${f.to}
            ${f.cashierUserId ? sql`and sales.cashier_user_id = ${f.cashierUserId}` : sql``}), 0)::text as cash_back,
        coalesce((select sum(r.udhaar_amount) from sale_refunds r join sales
          on sales.organization_id = r.organization_id and sales.id = r.sale_id
          where ${and(...salesScope(member, f.branchId))!} and r.kind = 'refund'
            and r.created_at >= ${f.from} and r.created_at < ${f.to}
            ${f.cashierUserId ? sql`and sales.cashier_user_id = ${f.cashierUserId}` : sql``}), 0)::text as udhaar_back`);

    return {
      from: f.from.toISOString(),
      to: f.to.toISOString(),
      grossSales: fromPaisa(t.gross),
      discounts: fromPaisa(t.discount),
      returns: { amount: fromPaisa(t.returns), count: t.returnCount },
      netSales: fromPaisa(t.net),
      bills: t.bills,
      avgBill: average(t.net, t.bills),
      ...(profit
        ? {
            grossProfit: fromPaisa(t.profit),
            grossMarginPct: pctOf(t.profit, t.net),
            profitIncomplete: t.costUnknown,
          }
        : {}),
      compare: { netSalesChangePct: changePct(t.net, prev.net) },
      perDay,
      busiestWeekday,
      byCategory: categories.map((c) => ({
        categoryId: (c.category_id as string | null) ?? null,
        name: (c.name as string | null) ?? 'Uncategorised',
        netSales: money(c.net),
      })),
      byHour: Array.from({ length: 24 }, (_, hour) => {
        const net = hourNet.get(hour) ?? 0n;
        return {
          hour,
          avgNetSales: average(net, Number(dayCount)),
        };
      }),
      cashVsUdhaar: {
        cash: fromPaisa(paisa(pay.cash) - paisa(pay.cash_back)),
        udhaar: fromPaisa(paisa(pay.udhaar) - paisa(pay.udhaar_back)),
      },
      topProducts: await this.topProducts(member, f, 10, profit),
      bySalesperson: await this.bySalesperson(member, f),
    };
  }

  // ---------- GET /reports/dashboard ----------

  async dashboard(
    member: MemberContext,
    q: { branchId?: string; date?: string },
  ) {
    if (q.branchId) await assertOwnBranch(this.db, member, q.branchId);
    const tz = await orgTimezone(this.db, member.organizationId);
    const date = q.date ?? localDate(new Date(), tz);
    const dayRange = async (d: string, days = 1) => {
      const [r] = await this.rows(sql`select
        ((${d}::date)::timestamp at time zone ${tz}) as from,
        ((${addDays(d, days)}::date)::timestamp at time zone ${tz}) as to`);
      return { from: new Date(r.from as string), to: new Date(r.to as string) };
    };
    const today = await dayRange(date);
    const lastWeek = await dayRange(addDays(date, -7));
    const week = await dayRange(addDays(date, -6), 7);
    const f: ReportFilters = { ...today, branchId: q.branchId };
    const profit = this.canSeeProfit(member);

    const [t, prev, days] = await Promise.all([
      this.totals(member, f),
      this.totals(member, { ...f, ...lastWeek }),
      this.perDay(member, { ...f, ...week }, tz),
    ]);
    const scope = and(...salesScope(member, q.branchId))!;

    const [voids] = await this.rows(sql`
      select count(*)::int as n from sales where ${scope} and sales.status = 'voided'
        and sales.sold_at >= ${today.from} and sales.sold_at < ${today.to}`);

    const branchIds = await this.branchIds(member, q.branchId);

    let cashInDrawer: string | null = null;
    if (member.permissions.has('cash.view')) {
      let total = 0n;
      for (const b of branchIds)
        total += (
          await this.cash.computeDay(
            this.db,
            member.organizationId,
            b,
            date,
            tz,
          )
        ).expectedPaisa;
      cashInDrawer = fromPaisa(total);
    }

    let udhaarToCollect: { amount: string; customers: number } | null = null;
    if (member.permissions.has('customers.view')) {
      const [u] = await this.rows(sql`
        select coalesce(sum(balance), 0)::numeric(14,2)::text as amount, count(*)::int as n
        from customers where organization_id = ${member.organizationId}
          and status = 'active' and balance > 0`);
      udhaarToCollect = { amount: String(u.amount), customers: Number(u.n) };
    }

    let lowStock: { low: number; out: number; names: string[] } | null = null;
    if (member.permissions.has('inventory.view') && branchIds.length > 0) {
      lowStock = await this.stockAlerts(member.organizationId, branchIds);
    }

    const recent = await this.rows(sql`
      select sales.id, sales.receipt_number, sales.sold_at, sales.status,
        sales.grand_total::text as total, u.full_name as cashier_name,
        (select array_agg(distinct sp.method) from sale_payments sp
          where sp.organization_id = sales.organization_id and sp.sale_id = sales.id) as methods
      from sales join users u on u.id = sales.cashier_user_id
      where ${scope} and sales.sold_at >= ${today.from} and sales.sold_at < ${today.to}
      order by sales.sold_at desc, sales.id desc limit 10`);

    const devices = await this.rows(sql`
      select id, name, last_seen_at from devices
      where organization_id = ${member.organizationId} and revoked_at is null
        and branch_id in (${sql.join(
          (branchIds.length > 0 ? branchIds : [member.organizationId]).map(
            (b) => sql`${b}::uuid`,
          ),
          sql`, `,
        )})
      order by name`);

    const salespeople = await this.bySalesperson(member, f);
    return {
      date,
      netSales: fromPaisa(t.net),
      bills: t.bills,
      avgBill: average(t.net, t.bills),
      discounts: fromPaisa(t.discount),
      refunds: { count: t.returnCount, amount: fromPaisa(t.returns) },
      voids: Number(voids.n),
      ...(profit
        ? {
            grossProfit: fromPaisa(t.profit),
            profitIncomplete: t.costUnknown,
          }
        : {}),
      compare: {
        label: `vs last ${weekdayOf(date)}`,
        netSalesChangePct: changePct(t.net, prev.net),
      },
      cashInDrawer,
      udhaarToCollect,
      last7Days: datesBetween(addDays(date, -6), date).map((d) => ({
        date: d,
        netSales: fromPaisa(days.get(d) ?? 0n),
      })),
      lowStock,
      topProducts: await this.topProducts(member, f, 5, false),
      recentSales: recent.map((r) => {
        const methods = (r.methods as string[] | null) ?? [];
        return {
          id: r.id as string,
          receiptNumber: r.receipt_number as string,
          soldAt: new Date(r.sold_at as string),
          cashierName: r.cashier_name as string,
          paymentLabel:
            methods.length > 1
              ? 'Mixed'
              : methods[0] === 'udhaar'
                ? 'Udhaar'
                : 'Cash',
          status: r.status as string,
          total: String(r.total),
        };
      }),
      salespeople: salespeople.map((s) => ({
        userId: s.userId,
        name: s.name,
        bills: s.bills,
        netSales: s.netSales,
      })),
      devices: devices.map((d) => ({
        deviceId: d.id as string,
        name: d.name as string,
        lastSeenAt: d.last_seen_at ? new Date(d.last_seen_at as string) : null,
        pendingHint: null,
      })),
    };
  }

  /** The branches a report covers: the one asked for, or every branch the member can access. */
  private async branchIds(member: MemberContext, branchId?: string) {
    if (branchId) {
      if (!canAccessBranch(member, branchId)) return [];
      return [branchId];
    }
    const rows = await this.rows(sql`
      select id from branches where organization_id = ${member.organizationId} and status = 'active'
      order by code`);
    return rows
      .map((r) => r.id as string)
      .filter((id) => canAccessBranch(member, id));
  }

  /** Low = at or under minimum stock but above zero; out = zero or less (tracked products only). */
  private async stockAlerts(organizationId: string, branchIds: string[]) {
    const rows = await this.rows(sql`
      select p.name, coalesce(ib.quantity, 0) <= 0 as out
      from products p
      cross join unnest(${sql`array[${sql.join(
        branchIds.map((b) => sql`${b}::uuid`),
        sql`, `,
      )}]`}) as b(branch_id)
      left join inventory_balances ib on ib.branch_id = b.branch_id and ib.product_id = p.id
      where p.organization_id = ${organizationId} and p.status = 'active'
        and (ib.product_id is not null or p.min_stock is not null)
        and (coalesce(ib.quantity, 0) <= 0
          or (p.min_stock is not null and coalesce(ib.quantity, 0) <= p.min_stock))
      order by 2 desc, p.name`);
    return {
      low: rows.filter((r) => !r.out).length,
      out: rows.filter((r) => r.out).length,
      names: [...new Set(rows.map((r) => r.name as string))].slice(0, 5),
    };
  }

  // ---------- GET /reports/sales.csv ----------

  /**
   * One row per sale line, RFC 4180, formula-injection safe. Voided sales are included with their
   * status. Checks run before the first byte is sent, then rows stream in pages.
   */
  async salesCsv(
    member: MemberContext,
    q: {
      from: string;
      to: string;
      branchId?: string;
      cashierUserId?: string;
      categoryId?: string;
    },
  ): Promise<AsyncGenerator<string>> {
    const from = new Date(q.from);
    const to = new Date(q.to);
    this.checkRange(from, to);
    if (q.branchId) await assertOwnBranch(this.db, member, q.branchId);
    const scope = and(...salesScope(member, q.branchId))!;
    const [count] = await this.rows(sql`
      select count(*)::int as n from sales
      join sale_items si on si.organization_id = sales.organization_id and si.sale_id = sales.id
      where ${scope} and sales.sold_at >= ${from} and sales.sold_at < ${to}`);
    if (Number(count.n) > MAX_CSV_LINES)
      throw new BadRequestException(
        `More than ${MAX_CSV_LINES} lines: choose a shorter period`,
      );
    const tz = await orgTimezone(this.db, member.organizationId);
    return this.csvRows(member, q, from, to, tz);
  }

  private async *csvRows(
    member: MemberContext,
    q: { branchId?: string; cashierUserId?: string; categoryId?: string },
    from: Date,
    to: Date,
    tz: string,
  ): AsyncGenerator<string> {
    const profit = this.canSeeProfit(member);
    const header = [
      'Date',
      'Time',
      'Receipt',
      'Status',
      'Branch',
      'Cashier',
      'Payment',
      'Customer',
      'Line',
      'Product',
      'SKU',
      'Barcode',
      'Category',
      'Quantity',
      'Unit',
      'Unit price',
      'Subtotal',
      'Discount',
      'Line total',
      'Refunded quantity',
      'Refunded amount',
      ...(profit ? ['Unit cost', 'Line cost', 'Gross profit'] : []),
    ];
    yield '\uFEFF' + csvRow(header); // BOM: Excel then reads Urdu names as UTF-8

    const scope = and(...salesScope(member, q.branchId))!;
    const pageSize = 2000;
    let after: [string, string, number] | null = null;
    for (;;) {
      const rows = await this.rows(sql`
        select to_char(sales.sold_at at time zone ${tz}, 'YYYY-MM-DD') as day,
          to_char(sales.sold_at at time zone ${tz}, 'HH24:MI') as time,
          sales.sold_at::text as sold_at_raw, sales.id as sale_id,
          sales.receipt_number, sales.status, b.name as branch, u.full_name as cashier,
          (select string_agg(distinct sp.method, '+') from sale_payments sp
            where sp.organization_id = sales.organization_id and sp.sale_id = sales.id) as payment,
          c.name as customer, si.line_no, si.product_name, si.sku, si.barcode, cat.name as category,
          si.quantity::text as quantity, si.unit, si.unit_price::text as unit_price,
          si.subtotal::text as subtotal, si.discount_amount::text as discount,
          si.line_total::text as line_total, si.refunded_quantity::text as refunded_quantity,
          si.refunded_amount::text as refunded_amount, si.unit_cost::text as unit_cost,
          round(si.unit_cost * si.quantity, 2)::text as line_cost
        from sales
        join sale_items si on si.organization_id = sales.organization_id and si.sale_id = sales.id
        join branches b on b.organization_id = sales.organization_id and b.id = sales.branch_id
        join users u on u.id = sales.cashier_user_id
        left join customers c on c.organization_id = sales.organization_id and c.id = sales.customer_id
        left join products p on p.organization_id = si.organization_id and p.id = si.product_id
        left join categories cat on cat.organization_id = p.organization_id and cat.id = p.category_id
        where ${scope} and sales.sold_at >= ${from} and sales.sold_at < ${to}
          ${q.cashierUserId ? sql`and sales.cashier_user_id = ${q.cashierUserId}` : sql``}
          ${q.categoryId ? sql`and p.category_id = ${q.categoryId}` : sql``}
          ${after ? sql`and (sales.sold_at, sales.id, si.line_no) > (${after[0]}::timestamptz, ${after[1]}::uuid, ${after[2]})` : sql``}
        order by sales.sold_at, sales.id, si.line_no
        limit ${pageSize}`);
      for (const r of rows) {
        const lineCost = r.line_cost as string | null;
        yield csvRow([
          r.day,
          r.time,
          r.receipt_number,
          r.status,
          r.branch,
          r.cashier,
          ((r.payment as string | null) ?? '')
            .split('+')
            .map((m) => (m === 'udhaar' ? 'Udhaar' : m === 'cash' ? 'Cash' : m))
            .join(' + '),
          r.customer,
          r.line_no,
          r.product_name,
          r.sku,
          r.barcode,
          r.category,
          r.quantity,
          r.unit,
          r.unit_price,
          r.subtotal,
          r.discount,
          r.line_total,
          r.refunded_quantity,
          r.refunded_amount,
          ...(profit
            ? [
                r.unit_cost,
                lineCost,
                lineCost === null
                  ? null
                  : fromPaisa(
                      toPaisa(r.line_total as string) - paisa(lineCost),
                    ),
              ]
            : []),
        ]);
      }
      if (rows.length < pageSize) return;
      const last = rows[rows.length - 1];
      after = [
        last.sold_at_raw as string,
        last.sale_id as string,
        Number(last.line_no),
      ];
    }
  }
}
