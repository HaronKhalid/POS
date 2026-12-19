import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { createHash } from 'node:crypto';
import {
  assertBranchAccess,
  assertOwnBranch,
  type MemberContext,
} from '../../access/member-context.js';
import {
  addDays,
  localDate,
  sqlOnLocalDate,
} from '../../common/business-day.js';
import { fromPaisa, toPaisa } from '../../common/money.js';
import {
  isUniqueViolation,
  type Database,
  type DbOrTx,
} from '../../db/database.js';
import {
  cashEntries,
  customerLedger,
  customers,
  dayCloses,
  memberships,
  salePayments,
  saleRefunds,
  sales,
  users,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import type { WriterContext } from '../customers/customers.service.js';
import {
  cashBookMath,
  denominationsTotal,
  hasDenominations,
} from './cash-math.js';
import type { DayCloseInput, DeviceCashEntryInput } from './cash.schemas.js';
import {
  afterCloseFlag,
  CLOCK_SKEW_MS,
  lockBranchExclusive,
  lockBranchShared,
  orgTimezone,
} from './day-close.helpers.js';

const TYPE_LABEL: Record<string, string> = {
  expense: 'Expense',
  supplier_payment: 'Supplier payment',
  owner_drawing: 'Owner drawing',
  other_out: 'Other money out',
  owner_added: 'Owner added cash',
  other_in: 'Other money in',
};
const CATEGORY_LABEL: Record<string, string> = {
  electricity: 'Electricity bill',
  rent: 'Rent',
  salary: 'Salary',
  tea_food: 'Tea / food',
  transport: 'Transport',
  repairs: 'Repairs',
  other: 'Other expense',
};
const METHOD_LABEL: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank',
  wallet: 'Wallet',
};

const sha256 = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');
const money = (column: unknown) =>
  sql<string>`coalesce(sum(${column}), 0)::numeric(14,2)::text`;

export type CashWriteResult =
  | { status: 'accepted' | 'duplicate'; id: string; flags: string[] }
  | { status: 'rejected'; id: string; errors: string[] };

export type CloseResult =
  | {
      status: 'accepted' | 'duplicate';
      id: string;
      flags: string[];
      close: Awaited<ReturnType<CashService['closeView']>>;
    }
  | { status: 'rejected'; id: string; errors: string[]; code: number };

/**
 * Cash book (roznamcha) and day close (M4 contract §4, §5). Business days are shop-timezone dates
 * (ADR-011); only drawer money counts toward what should be in the drawer.
 */
@Injectable()
export class CashService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  // ---------- money in / out ----------

  async recordFromMember(
    member: MemberContext,
    input: DeviceCashEntryInput & { branchId: string },
  ) {
    const flags: string[] = [];
    if (!member.permissions.has('cash.record')) {
      if (!member.permissions.has('cash.record_counter'))
        throw new ForbiddenException(
          'You do not have permission to record money in or out.',
        );
      flags.push('cashier_entry');
    }
    assertBranchAccess(member, input.branchId);
    const result = await this.record(
      {
        organizationId: member.organizationId,
        membershipId: member.membershipId,
        userId: member.userId,
        deviceId: null,
        flags,
      },
      input.branchId,
      input,
    );
    if (result.status === 'rejected')
      throw new ConflictException(result.errors.join('; '));
    return result;
  }

  /** Exactly once per entry id: same content → duplicate, different content → rejected. */
  async record(
    ctx: WriterContext,
    branchId: string,
    input: DeviceCashEntryInput,
  ): Promise<CashWriteResult> {
    const occurredAt = new Date(input.occurredAt);
    const payloadHash = sha256({
      branchId,
      direction: input.direction,
      type: input.type,
      category: input.category ?? null,
      supplierName: input.supplierName ?? null,
      amount: input.amount,
      source: input.source,
      note: input.note ?? null,
      occurredAt: occurredAt.toISOString(),
    });
    try {
      return await this.db.transaction(async (tx) => {
        if (!(await lockBranchShared(tx, ctx.organizationId, branchId)))
          throw new NotFoundException('Branch not found');
        const flags = new Set(ctx.flags);
        if (occurredAt.getTime() > Date.now() + CLOCK_SKEW_MS)
          flags.add('clock_skew');
        await afterCloseFlag(
          tx,
          ctx.organizationId,
          branchId,
          occurredAt,
          await orgTimezone(tx, ctx.organizationId),
          flags,
        );
        const flagList = [...flags].sort();
        await tx.insert(cashEntries).values({
          organizationId: ctx.organizationId,
          id: input.id,
          branchId,
          deviceId: ctx.deviceId,
          actorMembershipId: ctx.membershipId,
          direction: input.direction,
          type: input.type,
          category: input.category ?? null,
          supplierName: input.supplierName ?? null,
          amount: input.amount,
          source: input.source,
          note: input.note ?? null,
          occurredAt,
          flags: flagList,
          payloadHash,
        });
        return { status: 'accepted' as const, id: input.id, flags: flagList };
      });
    } catch (error) {
      if (!isUniqueViolation(error, 'cash_entries_pkey')) throw error;
      const [row] = await this.db
        .select({
          payloadHash: cashEntries.payloadHash,
          flags: cashEntries.flags,
        })
        .from(cashEntries)
        .where(
          and(
            eq(cashEntries.organizationId, ctx.organizationId),
            eq(cashEntries.id, input.id),
          ),
        );
      if (!row || row.payloadHash !== payloadHash)
        return {
          status: 'rejected',
          id: input.id,
          errors: ['This entry id was already used for a different entry'],
        };
      return { status: 'duplicate', id: input.id, flags: row.flags };
    }
  }

  // ---------- cash book ----------

  async cashBook(member: MemberContext, branchId: string, date: string) {
    await assertOwnBranch(this.db, member, branchId);
    const tz = await orgTimezone(this.db, member.organizationId);
    const book = await this.computeDay(
      this.db,
      member.organizationId,
      branchId,
      date,
      tz,
    );
    return {
      ...book.summary,
      entries: await this.entries(member.organizationId, branchId, date, tz),
      closed: await this.closeFor(member.organizationId, branchId, date),
    };
  }

  /** The figures of one branch-day, from the database (used by the cash book, day close and dashboard). */
  async computeDay(
    db: DbOrTx,
    organizationId: string,
    branchId: string,
    date: string,
    tz: string,
  ) {
    const [prev] = await db
      .select({ left: dayCloses.leftInDrawer })
      .from(dayCloses)
      .where(
        and(
          eq(dayCloses.organizationId, organizationId),
          eq(dayCloses.branchId, branchId),
          lt(dayCloses.businessDate, date),
        ),
      )
      .orderBy(desc(dayCloses.businessDate))
      .limit(1);

    const [salesRow] = await db
      .select({
        cash: sql<string>`coalesce(sum(${salePayments.amount}) filter (where ${salePayments.method} = 'cash'), 0)::numeric(14,2)::text`,
        cashBills: sql<number>`count(distinct ${sales.id}) filter (where ${salePayments.method} = 'cash')::int`,
        udhaar: sql<string>`coalesce(sum(${salePayments.amount}) filter (where ${salePayments.method} = 'udhaar'), 0)::numeric(14,2)::text`,
        udhaarBills: sql<number>`count(distinct ${sales.id}) filter (where ${salePayments.method} = 'udhaar')::int`,
      })
      .from(sales)
      .innerJoin(
        salePayments,
        and(
          eq(salePayments.organizationId, sales.organizationId),
          eq(salePayments.saleId, sales.id),
        ),
      )
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.branchId, branchId),
          sqlOnLocalDate(sales.soldAt, date, tz),
        ),
      );

    const [ledgerRow] = await db
      .select({
        receivedCash: sql<string>`coalesce(sum(${customerLedger.amount}) filter (where ${customerLedger.type} = 'payment' and ${customerLedger.method} = 'cash'), 0)::numeric(14,2)::text`,
        givenCash: sql<string>`coalesce(sum(${customerLedger.amount}) filter (where ${customerLedger.type} = 'manual_credit' and ${customerLedger.method} = 'cash'), 0)::numeric(14,2)::text`,
      })
      .from(customerLedger)
      .where(
        and(
          eq(customerLedger.organizationId, organizationId),
          eq(customerLedger.branchId, branchId),
          sqlOnLocalDate(customerLedger.occurredAt, date, tz),
        ),
      );

    const byType = (type: string, source: 'drawer' | 'bank' = 'drawer') =>
      sql<string>`coalesce(sum(${cashEntries.amount}) filter (where ${cashEntries.type} = ${type} and ${cashEntries.source} = ${source}), 0)::numeric(14,2)::text`;
    const [cashRow] = await db
      .select({
        expense: byType('expense'),
        supplier: byType('supplier_payment'),
        drawing: byType('owner_drawing'),
        otherOut: byType('other_out'),
        ownerAdded: byType('owner_added'),
        otherIn: byType('other_in'),
        bankIn: sql<string>`coalesce(sum(${cashEntries.amount}) filter (where ${cashEntries.direction} = 'in' and ${cashEntries.source} = 'bank'), 0)::numeric(14,2)::text`,
        bankOut: sql<string>`coalesce(sum(${cashEntries.amount}) filter (where ${cashEntries.direction} = 'out' and ${cashEntries.source} = 'bank'), 0)::numeric(14,2)::text`,
      })
      .from(cashEntries)
      .where(
        and(
          eq(cashEntries.organizationId, organizationId),
          eq(cashEntries.branchId, branchId),
          sqlOnLocalDate(cashEntries.occurredAt, date, tz),
        ),
      );

    const [refundRow] = await db
      .select({ cash: money(saleRefunds.cashAmount) })
      .from(saleRefunds)
      .where(
        and(
          eq(saleRefunds.organizationId, organizationId),
          eq(saleRefunds.branchId, branchId),
          sqlOnLocalDate(saleRefunds.createdAt, date, tz),
        ),
      );

    const totals = {
      opening: prev ? toPaisa(prev.left) : 0n,
      cashSales: toPaisa(salesRow.cash),
      udhaarReceivedCash: toPaisa(ledgerRow.receivedCash),
      udhaarGivenCash: toPaisa(ledgerRow.givenCash),
      ownerAdded: toPaisa(cashRow.ownerAdded),
      otherIn: toPaisa(cashRow.otherIn),
      expenses: toPaisa(cashRow.expense),
      supplierPayments: toPaisa(cashRow.supplier),
      ownerDrawings: toPaisa(cashRow.drawing),
      otherOut: toPaisa(cashRow.otherOut),
      cashRefunds: toPaisa(refundRow.cash),
    };
    const m = cashBookMath(totals);
    return {
      expectedPaisa: m.expected,
      summary: {
        date,
        branchId,
        opening: fromPaisa(totals.opening),
        cashSales: { amount: salesRow.cash, bills: salesRow.cashBills },
        udhaarReceivedCash: ledgerRow.receivedCash,
        soldOnUdhaar: { amount: salesRow.udhaar, bills: salesRow.udhaarBills },
        udhaarGivenCash: ledgerRow.givenCash,
        expenses: cashRow.expense,
        supplierPayments: cashRow.supplier,
        ownerDrawings: cashRow.drawing,
        ownerAdded: cashRow.ownerAdded,
        otherIn: cashRow.otherIn,
        otherOut: cashRow.otherOut,
        cashRefunds: refundRow.cash,
        bank: { in: cashRow.bankIn, out: cashRow.bankOut },
        moneyIn: fromPaisa(m.moneyIn),
        moneyOut: fromPaisa(m.moneyOut),
        expectedInDrawer: fromPaisa(m.expected),
      },
    };
  }

  private async entries(
    organizationId: string,
    branchId: string,
    date: string,
    tz: string,
  ) {
    const actor = (membershipColumn: unknown) =>
      sql<string>`(select u.full_name from ${memberships} m join ${users} u on u.id = m.user_id where m.organization_id = ${organizationId} and m.id = ${membershipColumn})`;

    const cash = await this.db
      .select({
        id: cashEntries.id,
        direction: cashEntries.direction,
        type: cashEntries.type,
        category: cashEntries.category,
        supplierName: cashEntries.supplierName,
        note: cashEntries.note,
        amount: cashEntries.amount,
        source: cashEntries.source,
        occurredAt: cashEntries.occurredAt,
        flags: cashEntries.flags,
        actorName: actor(cashEntries.actorMembershipId),
      })
      .from(cashEntries)
      .where(
        and(
          eq(cashEntries.organizationId, organizationId),
          eq(cashEntries.branchId, branchId),
          sqlOnLocalDate(cashEntries.occurredAt, date, tz),
        ),
      );
    const ledger = await this.db
      .select({
        id: customerLedger.id,
        type: customerLedger.type,
        amount: customerLedger.amount,
        method: customerLedger.method,
        occurredAt: customerLedger.occurredAt,
        flags: customerLedger.flags,
        customerName: customers.name,
        actorName: actor(customerLedger.actorMembershipId),
      })
      .from(customerLedger)
      .innerJoin(
        customers,
        and(
          eq(customers.organizationId, customerLedger.organizationId),
          eq(customers.id, customerLedger.customerId),
        ),
      )
      .where(
        and(
          eq(customerLedger.organizationId, organizationId),
          eq(customerLedger.branchId, branchId),
          sqlOnLocalDate(customerLedger.occurredAt, date, tz),
          sql`(${customerLedger.type} = 'payment' or (${customerLedger.type} = 'manual_credit' and ${customerLedger.method} = 'cash'))`,
        ),
      );
    const refunds = await this.db
      .select({
        id: saleRefunds.id,
        kind: saleRefunds.kind,
        amount: saleRefunds.cashAmount,
        occurredAt: saleRefunds.createdAt,
        flags: saleRefunds.flags,
        receiptNumber: sales.receiptNumber,
        actorName: users.fullName,
      })
      .from(saleRefunds)
      .innerJoin(sales, eq(sales.id, saleRefunds.saleId))
      .innerJoin(users, eq(users.id, saleRefunds.actorUserId))
      .where(
        and(
          eq(saleRefunds.organizationId, organizationId),
          eq(saleRefunds.branchId, branchId),
          sqlOnLocalDate(saleRefunds.createdAt, date, tz),
          sql`${saleRefunds.cashAmount} > 0`,
        ),
      );

    return [
      ...cash.map((e) => ({
        kind: 'cash_entry' as const,
        id: e.id,
        type: e.type,
        title:
          e.supplierName ??
          (e.category ? CATEGORY_LABEL[e.category] : TYPE_LABEL[e.type]),
        subtitle: [
          TYPE_LABEL[e.type],
          e.actorName,
          e.source === 'bank' ? 'Bank' : null,
        ]
          .filter(Boolean)
          .join(' · '),
        note: e.note,
        direction: e.direction,
        source: e.source,
        amount: e.amount,
        occurredAt: e.occurredAt,
        flags: e.flags,
      })),
      ...ledger.map((e) => ({
        kind:
          e.type === 'payment'
            ? ('customer_payment' as const)
            : ('customer_credit' as const),
        id: e.id,
        type: e.type,
        title: e.customerName,
        subtitle: [
          e.type === 'payment' ? 'Udhaar received' : 'Udhaar given in cash',
          e.method ? METHOD_LABEL[e.method] : null,
          e.actorName,
        ]
          .filter(Boolean)
          .join(' · '),
        note: null,
        direction: e.type === 'payment' ? ('in' as const) : ('out' as const),
        source: e.method === 'cash' ? 'drawer' : e.method,
        amount: e.amount,
        occurredAt: e.occurredAt,
        flags: e.flags,
      })),
      ...refunds.map((r) => ({
        kind: 'refund' as const,
        id: r.id,
        type: r.kind,
        title: `${r.kind === 'void' ? 'Void' : 'Refund'} ${r.receiptNumber}`,
        subtitle: [r.kind === 'void' ? 'Void' : 'Refund', r.actorName].join(
          ' · ',
        ),
        note: null,
        direction: 'out' as const,
        source: 'drawer',
        amount: r.amount,
        occurredAt: r.occurredAt,
        flags: r.flags,
      })),
    ].sort(
      (a, b) =>
        b.occurredAt.getTime() - a.occurredAt.getTime() ||
        b.id.localeCompare(a.id),
    );
  }

  // ---------- day close ----------

  async closeFromMember(member: MemberContext, input: DayCloseInput) {
    assertBranchAccess(member, input.branchId);
    const result = await this.close(
      {
        organizationId: member.organizationId,
        membershipId: member.membershipId,
        userId: member.userId,
        deviceId: null,
        flags: [],
      },
      input.branchId,
      input,
      false,
    );
    if (result.status === 'rejected') {
      if (result.code === 400)
        throw new BadRequestException(result.errors.join('; '));
      throw new ConflictException(result.errors.join('; '));
    }
    return { status: result.status, ...result.close };
  }

  /**
   * One close per branch and business date. The server recomputes `expected` under the branch lock.
   * Online, a difference without a reason is a 400 (the screen shows the server's figure). From an
   * offline phone, which could not see sales of other phones, it is accepted with `reason_missing`.
   */
  async close(
    ctx: WriterContext,
    branchId: string,
    input: Omit<DayCloseInput, 'branchId'>,
    fromDevice: boolean,
  ): Promise<CloseResult> {
    const reject = (code: number, ...errors: string[]): CloseResult => ({
      status: 'rejected',
      id: input.id,
      errors,
      code,
    });
    const counted = toPaisa(input.counted);
    const left = toPaisa(input.leftInDrawer);
    if (left > counted)
      return reject(400, 'leftInDrawer cannot be more than counted');
    if (
      hasDenominations(input.denominations) &&
      denominationsTotal(input.denominations) !== counted
    )
      return reject(
        400,
        `denominations add up to ${fromPaisa(denominationsTotal(input.denominations))}, not ${input.counted}`,
      );
    const tz = await orgTimezone(this.db, ctx.organizationId);
    if (input.businessDate > localDate(new Date(), tz))
      return reject(400, 'Cannot close a day that has not started yet');

    const payloadHash = sha256({
      branchId,
      businessDate: input.businessDate,
      counted: input.counted,
      denominations: input.denominations,
      leftInDrawer: input.leftInDrawer,
      reason: input.reason ?? null,
    });
    try {
      const outcome = await this.db.transaction(async (tx) => {
        if (!(await lockBranchExclusive(tx, ctx.organizationId, branchId)))
          throw new NotFoundException('Branch not found');
        const day = await this.computeDay(
          tx,
          ctx.organizationId,
          branchId,
          input.businessDate,
          tz,
        );
        const difference = counted - day.expectedPaisa;
        const flags = new Set(ctx.flags);
        if (difference !== 0n && !input.reason) {
          if (!fromDevice)
            return reject(
              400,
              `Counted ${input.counted} differs from expected ${fromPaisa(day.expectedPaisa)}: give a reason`,
            );
          flags.add('reason_missing');
        }
        await tx.insert(dayCloses).values({
          organizationId: ctx.organizationId,
          id: input.id,
          branchId,
          businessDate: input.businessDate,
          closedByMembershipId: ctx.membershipId,
          deviceId: ctx.deviceId,
          expected: fromPaisa(day.expectedPaisa),
          counted: input.counted,
          difference: fromPaisa(difference),
          leftInDrawer: input.leftInDrawer,
          denominations: input.denominations as Record<string, number | string>,
          reason: input.reason ?? null,
          flags: [...flags].sort(),
          payloadHash,
        });
        await this.audit.record(
          {
            organizationId: ctx.organizationId,
            actorUserId: ctx.userId,
            deviceId: ctx.deviceId,
            action: 'day.closed',
            entityType: 'day_close',
            entityId: input.id,
            metadata: {
              branchId,
              businessDate: input.businessDate,
              expected: fromPaisa(day.expectedPaisa),
              counted: input.counted,
              difference: fromPaisa(difference),
              leftInDrawer: input.leftInDrawer,
              flags: [...flags],
            },
          },
          tx,
        );
        return null;
      });
      if (outcome) return outcome;
      const close = await this.closeView(ctx.organizationId, input.id);
      return { status: 'accepted', id: input.id, flags: close.flags, close };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const [same] = await this.db
        .select({ payloadHash: dayCloses.payloadHash })
        .from(dayCloses)
        .where(
          and(
            eq(dayCloses.organizationId, ctx.organizationId),
            eq(dayCloses.id, input.id),
          ),
        );
      if (same?.payloadHash === payloadHash) {
        const close = await this.closeView(ctx.organizationId, input.id);
        return { status: 'duplicate', id: input.id, flags: close.flags, close };
      }
      if (same)
        return reject(
          409,
          'This close id was already used for a different close',
        );
      return reject(
        409,
        `${input.businessDate} is already closed for this branch`,
      );
    }
  }

  private closeColumns() {
    return {
      id: dayCloses.id,
      branchId: dayCloses.branchId,
      businessDate: dayCloses.businessDate,
      expected: dayCloses.expected,
      counted: dayCloses.counted,
      difference: dayCloses.difference,
      leftInDrawer: dayCloses.leftInDrawer,
      denominations: dayCloses.denominations,
      reason: dayCloses.reason,
      flags: dayCloses.flags,
      closedByName: users.fullName,
      deviceId: dayCloses.deviceId,
      createdAt: dayCloses.createdAt,
    };
  }

  private closesQuery() {
    return this.db
      .select(this.closeColumns())
      .from(dayCloses)
      .innerJoin(
        memberships,
        and(
          eq(memberships.organizationId, dayCloses.organizationId),
          eq(memberships.id, dayCloses.closedByMembershipId),
        ),
      )
      .innerJoin(users, eq(users.id, memberships.userId))
      .$dynamic();
  }

  async closeView(organizationId: string, id: string) {
    const [row] = await this.closesQuery().where(
      and(eq(dayCloses.organizationId, organizationId), eq(dayCloses.id, id)),
    );
    return row;
  }

  private async closeFor(
    organizationId: string,
    branchId: string,
    date: string,
  ) {
    const [row] = await this.closesQuery().where(
      and(
        eq(dayCloses.organizationId, organizationId),
        eq(dayCloses.branchId, branchId),
        eq(dayCloses.businessDate, date),
      ),
    );
    return row ?? null;
  }

  async listCloses(
    member: MemberContext,
    q: { branchId?: string; from?: string; to?: string },
  ) {
    if (q.branchId) await assertOwnBranch(this.db, member, q.branchId);
    const tz = await orgTimezone(this.db, member.organizationId);
    const to = q.to ?? localDate(new Date(), tz);
    const from = q.from ?? addDays(to, -30);
    const branchFilter = q.branchId
      ? eq(dayCloses.branchId, q.branchId)
      : member.allBranches
        ? undefined
        : member.branchIds.length > 0
          ? inArray(dayCloses.branchId, [...member.branchIds])
          : sql`false`;
    return this.closesQuery()
      .where(
        and(
          eq(dayCloses.organizationId, member.organizationId),
          branchFilter,
          gte(dayCloses.businessDate, from),
          lte(dayCloses.businessDate, to),
        ),
      )
      .orderBy(desc(dayCloses.businessDate), asc(dayCloses.branchId))
      .limit(400);
  }
}
