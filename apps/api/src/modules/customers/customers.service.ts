import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { createHash } from 'node:crypto';
import {
  assertBranchAccess,
  type MemberContext,
} from '../../access/member-context.js';
import { addDays, localDate, sqlDayStart } from '../../common/business-day.js';
import { fromPaisa, toPaisaSigned } from '../../common/money.js';
import { isUniqueViolation, type Database } from '../../db/database.js';
import {
  branches,
  customerLedger,
  customers,
  memberships,
  organizations,
  sales,
  users,
  type LedgerType,
  type PAYMENT_METHODS,
} from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import {
  afterCloseFlag,
  CLOCK_SKEW_MS,
  lockBranchShared,
  orgTimezone,
} from '../cash/day-close.helpers.js';
import {
  applyLedgerEntry,
  bumpCustomersSeq,
  CustomerNotFoundError,
} from './ledger.js';
import type {
  CustomerUpsert,
  ListCustomersQuery,
} from './customers.schemas.js';

type CustomerRow = typeof customers.$inferSelect;

export interface CustomerView {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  balance: string;
  creditLimit: string | null;
  status: 'active' | 'archived';
  flags: string[];
  lastActivityAt: Date;
  syncSeq: number;
  updatedAt: Date;
}

const view = (r: CustomerRow): CustomerView => ({
  id: r.id,
  name: r.name,
  phone: r.phone,
  address: r.address,
  balance: r.balance,
  creditLimit: r.creditLimit,
  status: r.status,
  flags: r.flags,
  lastActivityAt: r.lastActivityAt,
  syncSeq: r.syncSeq,
  updatedAt: r.updatedAt,
});

/** Who writes, and from where: a signed-in member (web/phone online) or a device op on behalf of one. */
export interface WriterContext {
  organizationId: string;
  membershipId: string;
  userId: string | null;
  deviceId: string | null;
  /** Review flags decided by the caller (not_permitted, cashier_entry, ...). */
  flags: string[];
}

export interface EntryInput {
  id: string;
  customerId: string;
  branchId: string;
  type: Extract<LedgerType, 'manual_credit' | 'payment' | 'adjustment'>;
  amount: string;
  method?: (typeof PAYMENT_METHODS)[number];
  note?: string;
  occurredAt: string;
}

export type WriteStatus = 'accepted' | 'duplicate';

const encodeCursor = (v: unknown[]) =>
  Buffer.from(JSON.stringify(v)).toString('base64url');
/** A cursor is two strings: the sort key and the id. */
function decodeCursor(cursor: string): [string, string] {
  try {
    const v: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString());
    if (
      Array.isArray(v) &&
      v.length === 2 &&
      v.every((x) => typeof x === 'string' && x.length <= 200) &&
      /^[0-9a-f-]{36}$/i.test(v[1] as string)
    )
      return v as [string, string];
  } catch {
    /* fall through */
  }
  throw new BadRequestException('Invalid cursor');
}
const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const sha256 = (v: unknown) =>
  createHash('sha256').update(JSON.stringify(v)).digest('hex');

/**
 * Customers and the udhaar ledger (M4 contract §3, ADR-010). Customer ids and ledger ids are made on
 * the phone; both are unique per shop, so retries are safe and another shop's ids never collide.
 */
@Injectable()
export class CustomersService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  // ---------- customers ----------

  /**
   * Creates or edits a customer by its client id. Omitted fields are kept, null clears.
   * `duplicate` when nothing changed (a retry). Credit limits need `customers.credit_limit`,
   * checked by the caller. Archived customers stay archived unless `status` says otherwise.
   */
  async upsert(
    ctx: WriterContext,
    input: CustomerUpsert,
  ): Promise<{ status: WriteStatus; customer: CustomerView }> {
    return this.db.transaction(async (tx) => {
      // Organization lock first (feed order = commit order), then the customer row.
      const seq = await bumpCustomersSeq(tx, ctx.organizationId);
      const [existing] = await tx
        .select()
        .from(customers)
        .where(
          and(
            eq(customers.organizationId, ctx.organizationId),
            eq(customers.id, input.id),
          ),
        )
        .for('update');

      if (!existing) {
        const [row] = await tx
          .insert(customers)
          .values({
            organizationId: ctx.organizationId,
            id: input.id,
            name: input.name,
            phone: input.phone ?? null,
            address: input.address ?? null,
            creditLimit: input.creditLimit ?? null,
            status: input.status ?? 'active',
            flags: [...new Set(ctx.flags)].sort(),
            syncSeq: seq,
            createdByMembershipId: ctx.membershipId,
          })
          .returning();
        await this.audit.record(
          {
            organizationId: ctx.organizationId,
            actorUserId: ctx.userId,
            deviceId: ctx.deviceId,
            action: 'customer.created',
            entityType: 'customer',
            entityId: input.id,
            metadata: {
              flags: ctx.flags,
              ...(input.creditLimit != null
                ? { creditLimit: input.creditLimit }
                : {}),
            },
          },
          tx,
        );
        return { status: 'accepted' as const, customer: view(row) };
      }

      const next = {
        name: input.name,
        phone: input.phone === undefined ? existing.phone : input.phone,
        address: input.address === undefined ? existing.address : input.address,
        creditLimit:
          input.creditLimit === undefined
            ? existing.creditLimit
            : input.creditLimit,
        status: input.status ?? existing.status,
      };
      const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
        (k) => next[k] !== existing[k],
      );
      if (changed.length === 0)
        return { status: 'duplicate' as const, customer: view(existing) };

      const [row] = await tx
        .update(customers)
        .set({
          ...next,
          flags: [...new Set([...existing.flags, ...ctx.flags])].sort(),
          syncSeq: seq,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(customers.organizationId, ctx.organizationId),
            eq(customers.id, input.id),
          ),
        )
        .returning();
      if (changed.includes('creditLimit')) {
        await this.audit.record(
          {
            organizationId: ctx.organizationId,
            actorUserId: ctx.userId,
            deviceId: ctx.deviceId,
            action: 'customer.credit_limit_changed',
            entityType: 'customer',
            entityId: input.id,
            metadata: { from: existing.creditLimit, to: next.creditLimit },
          },
          tx,
        );
      }
      await this.audit.record(
        {
          organizationId: ctx.organizationId,
          actorUserId: ctx.userId,
          deviceId: ctx.deviceId,
          action: 'customer.updated',
          entityType: 'customer',
          entityId: input.id,
          metadata: { fields: changed, flags: ctx.flags },
        },
        tx,
      );
      return { status: 'accepted' as const, customer: view(row) };
    });
  }

  async putFromMember(
    member: MemberContext,
    id: string,
    input: Omit<CustomerUpsert, 'id'>,
  ) {
    if (
      input.creditLimit !== undefined &&
      !member.permissions.has('customers.credit_limit')
    )
      throw new ForbiddenException('You cannot set credit limits');
    const result = await this.upsert(
      {
        organizationId: member.organizationId,
        membershipId: member.membershipId,
        userId: member.userId,
        deviceId: null,
        flags: [],
      },
      { ...input, id },
    );
    return result.customer;
  }

  async list(member: MemberContext, q: ListCustomersQuery) {
    const conds: (SQL | undefined)[] = [
      eq(customers.organizationId, member.organizationId),
    ];
    if (q.status !== 'all') conds.push(eq(customers.status, q.status));
    if (q.owing) conds.push(gt(customers.balance, '0'));
    if (q.q) {
      const digits = q.q.replace(/\D/g, '');
      conds.push(
        or(
          ilike(customers.name, `%${escapeLike(q.q)}%`),
          ilike(customers.address, `%${escapeLike(q.q)}%`),
          digits.length >= 3
            ? // Match the national part too: "0300 123" finds +92300123….
              sql`${customers.phone} like ${`%${digits.replace(/^0+/, '')}%`}`
            : undefined,
        ),
      );
    }

    let order: SQL[];
    let keyOf: (r: CustomerRow) => unknown[];
    if (q.sort === 'balance_desc') {
      order = [desc(customers.balance), asc(customers.id)];
      keyOf = (r) => [r.balance, r.id];
      if (q.cursor) {
        const [b, id] = decodeCursor(q.cursor);
        if (!/^-?\d{1,12}\.\d{2}$/.test(b))
          throw new BadRequestException('Invalid cursor');
        conds.push(
          sql`(${customers.balance} < ${b}::numeric or (${customers.balance} = ${b}::numeric and ${customers.id} > ${id}::uuid))`,
        );
      }
    } else if (q.sort === 'recent') {
      order = [desc(customers.lastActivityAt), asc(customers.id)];
      keyOf = (r) => [r.lastActivityAt.toISOString(), r.id];
      if (q.cursor) {
        const [at, id] = decodeCursor(q.cursor);
        if (Number.isNaN(Date.parse(at)))
          throw new BadRequestException('Invalid cursor');
        conds.push(
          sql`(${customers.lastActivityAt} < ${at}::timestamptz or (${customers.lastActivityAt} = ${at}::timestamptz and ${customers.id} > ${id}::uuid))`,
        );
      }
    } else {
      order = [asc(sql`lower(${customers.name})`), asc(customers.id)];
      keyOf = (r) => [r.name.toLowerCase(), r.id];
      if (q.cursor) {
        const [n, id] = decodeCursor(q.cursor);
        conds.push(
          sql`(lower(${customers.name}), ${customers.id}) > (${n}, ${id}::uuid)`,
        );
      }
    }

    const rows = await this.db
      .select()
      .from(customers)
      .where(and(...conds))
      .orderBy(...order)
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);

    const [totals] = await this.db
      .select({
        toCollect: sql<string>`coalesce(sum(${customers.balance}) filter (where ${customers.balance} > 0), 0)::numeric(14,2)::text`,
        advanceHeld: sql<string>`(-coalesce(sum(${customers.balance}) filter (where ${customers.balance} < 0), 0))::numeric(14,2)::text`,
        customersOwing: sql<number>`count(*) filter (where ${customers.balance} > 0)::int`,
      })
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, member.organizationId),
          eq(customers.status, 'active'),
        ),
      );

    return {
      items: page.map((r) => ({
        id: r.id,
        name: r.name,
        phone: r.phone,
        address: r.address,
        balance: r.balance,
        creditLimit: r.creditLimit,
        status: r.status,
        lastActivityAt: r.lastActivityAt,
      })),
      nextCursor:
        rows.length > q.limit && last ? encodeCursor(keyOf(last)) : null,
      totals,
    };
  }

  private async findCustomer(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(customers)
      .where(
        and(eq(customers.organizationId, organizationId), eq(customers.id, id)),
      );
    if (!row) throw new NotFoundException('Customer not found');
    return row;
  }

  private ledgerColumns() {
    return {
      id: customerLedger.id,
      type: customerLedger.type,
      amount: customerLedger.amount,
      delta: customerLedger.delta,
      method: customerLedger.method,
      note: customerLedger.note,
      saleId: customerLedger.saleId,
      receiptNumber: sales.receiptNumber,
      branchId: customerLedger.branchId,
      occurredAt: customerLedger.occurredAt,
      flags: customerLedger.flags,
      actorName: users.fullName,
    };
  }

  private ledgerQuery(organizationId: string, customerId: string) {
    return this.db
      .select(this.ledgerColumns())
      .from(customerLedger)
      .innerJoin(
        memberships,
        and(
          eq(memberships.organizationId, customerLedger.organizationId),
          eq(memberships.id, customerLedger.actorMembershipId),
        ),
      )
      .innerJoin(users, eq(users.id, memberships.userId))
      .leftJoin(
        sales,
        and(
          eq(sales.organizationId, customerLedger.organizationId),
          eq(sales.id, customerLedger.saleId),
        ),
      )
      .$dynamic()
      .where(
        and(
          eq(customerLedger.organizationId, organizationId),
          eq(customerLedger.customerId, customerId),
        ),
      );
  }

  async get(
    member: MemberContext,
    id: string,
    q: { limit: number; before?: string },
  ) {
    const customer = await this.findCustomer(member.organizationId, id);
    const conds: SQL[] = [
      eq(customerLedger.organizationId, member.organizationId),
      eq(customerLedger.customerId, id),
    ];
    if (q.before) {
      const [at, entryId] = decodeCursor(q.before);
      if (Number.isNaN(Date.parse(at)))
        throw new BadRequestException('Invalid cursor');
      conds.push(
        sql`(${customerLedger.occurredAt}, ${customerLedger.id}) < (${at}::timestamptz, ${entryId}::uuid)`,
      );
    }
    const rows = await this.ledgerQuery(member.organizationId, id)
      .where(and(...conds))
      .orderBy(desc(customerLedger.occurredAt), desc(customerLedger.id))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const last = page.at(-1);
    return {
      ...view(customer),
      ledger: page,
      nextBefore:
        rows.length > q.limit && last
          ? encodeCursor([last.occurredAt.toISOString(), last.id])
          : null,
    };
  }

  /** For "Share statement": opening balance, the rows with a running balance, closing balance. */
  async statement(
    member: MemberContext,
    id: string,
    q: { from?: string; to?: string },
  ) {
    const customer = await this.findCustomer(member.organizationId, id);
    const [org] = await this.db
      .select({
        name: organizations.name,
        phone: organizations.phone,
        address: organizations.address,
        timezone: organizations.timezone,
      })
      .from(organizations)
      .where(eq(organizations.id, member.organizationId));
    const tz = org.timezone;
    const to = q.to ?? localDate(new Date(), tz);
    const from = q.from ?? addDays(to, -29);
    const start = sqlDayStart(from, tz);
    const end = sqlDayStart(addDays(to, 1), tz);

    const [opening] = await this.db
      .select({
        sum: sql<string>`coalesce(sum(${customerLedger.delta}), 0)::numeric(14,2)::text`,
      })
      .from(customerLedger)
      .where(
        and(
          eq(customerLedger.organizationId, member.organizationId),
          eq(customerLedger.customerId, id),
          sql`${customerLedger.occurredAt} < ${start}`,
        ),
      );
    const rows = await this.ledgerQuery(member.organizationId, id)
      .where(
        and(
          eq(customerLedger.organizationId, member.organizationId),
          eq(customerLedger.customerId, id),
          sql`${customerLedger.occurredAt} >= ${start}`,
          sql`${customerLedger.occurredAt} < ${end}`,
        ),
      )
      .orderBy(asc(customerLedger.occurredAt), asc(customerLedger.id))
      .limit(2001);
    if (rows.length > 2000)
      throw new BadRequestException(
        'Too many entries for one statement: choose a shorter period',
      );

    let running = toPaisaSigned(opening.sum);
    let gave = 0n;
    let got = 0n;
    const withBalance = rows.map((r) => {
      const d = toPaisaSigned(r.delta);
      running += d;
      if (d > 0n) gave += d;
      else got -= d;
      return { ...r, balance: fromPaisa(running) };
    });
    return {
      organization: { name: org.name, phone: org.phone, address: org.address },
      customer: view(customer),
      from,
      to,
      opening: opening.sum,
      totalGave: fromPaisa(gave),
      totalGot: fromPaisa(got),
      closing: fromPaisa(running),
      rows: withBalance,
    };
  }

  // ---------- ledger entries ----------

  /** Resolves the branch of a web/online entry: the given one, or the caller's only branch. */
  async resolveBranch(member: MemberContext, branchId?: string) {
    if (branchId) {
      assertBranchAccess(member, branchId);
      return branchId;
    }
    const rows = await this.db
      .select({ id: branches.id })
      .from(branches)
      .where(
        and(
          eq(branches.organizationId, member.organizationId),
          eq(branches.status, 'active'),
          member.allBranches
            ? undefined
            : member.branchIds.length > 0
              ? inArray(branches.id, [...member.branchIds])
              : sql`false`,
        ),
      )
      .limit(2);
    if (rows.length !== 1)
      throw new BadRequestException(
        'branchId is required: you have access to more than one branch',
      );
    return rows[0].id;
  }

  async addEntryFromMember(
    member: MemberContext,
    customerId: string,
    input: Omit<EntryInput, 'customerId' | 'branchId'> & { branchId?: string },
  ) {
    if (
      input.type === 'adjustment' &&
      !member.permissions.has('customers.adjust')
    )
      throw new ForbiddenException(
        'Only the owner can adjust a customer balance',
      );
    const branchId = await this.resolveBranch(member, input.branchId);
    const result = await this.addEntry(
      {
        organizationId: member.organizationId,
        membershipId: member.membershipId,
        userId: member.userId,
        deviceId: null,
        flags: [],
      },
      { ...input, customerId, branchId },
    );
    if (result.status === 'rejected')
      throw new ConflictException(result.errors.join('; '));
    if (result.status === 'not_found')
      throw new NotFoundException('Customer not found');
    return result;
  }

  /**
   * Records "you gave" / "you got" / an adjustment. Exactly once per ledger id: a retry with the same
   * content is `duplicate`; the id reused for different content is `rejected`.
   */
  async addEntry(
    ctx: WriterContext,
    input: EntryInput,
  ): Promise<
    | {
        status: WriteStatus;
        id: string;
        balance: string;
        flags: string[];
      }
    | { status: 'rejected'; id: string; errors: string[] }
    | { status: 'not_found'; id: string }
  > {
    const occurredAt = new Date(input.occurredAt);
    const payloadHash = sha256({
      customerId: input.customerId,
      branchId: input.branchId,
      type: input.type,
      amount: input.amount,
      method: input.method ?? null,
      note: input.note ?? null,
      occurredAt: occurredAt.toISOString(),
    });
    try {
      return await this.db.transaction(async (tx) => {
        if (!(await lockBranchShared(tx, ctx.organizationId, input.branchId)))
          throw new NotFoundException('Branch not found');
        const flags = new Set(ctx.flags);
        if (occurredAt.getTime() > Date.now() + CLOCK_SKEW_MS)
          flags.add('clock_skew');
        await afterCloseFlag(
          tx,
          ctx.organizationId,
          input.branchId,
          occurredAt,
          await orgTimezone(tx, ctx.organizationId),
          flags,
        );
        const r = await applyLedgerEntry(tx, {
          organizationId: ctx.organizationId,
          id: input.id,
          customerId: input.customerId,
          branchId: input.branchId,
          deviceId: ctx.deviceId,
          actorMembershipId: ctx.membershipId,
          type: input.type,
          amount: input.amount,
          method: input.method ?? null,
          note: input.note ?? null,
          occurredAt,
          flags,
          payloadHash,
        });
        if (input.type === 'adjustment')
          await this.audit.record(
            {
              organizationId: ctx.organizationId,
              actorUserId: ctx.userId,
              deviceId: ctx.deviceId,
              action: 'customer.balance_adjusted',
              entityType: 'customer',
              entityId: input.customerId,
              metadata: {
                ledgerId: input.id,
                amount: input.amount,
                note: input.note ?? null,
              },
            },
            tx,
          );
        return {
          status: 'accepted' as const,
          id: input.id,
          balance: r.balance,
          flags: r.flags,
        };
      });
    } catch (error) {
      if (error instanceof CustomerNotFoundError)
        return { status: 'not_found', id: input.id };
      if (!isUniqueViolation(error, 'customer_ledger_pkey')) throw error;
      return this.existingEntry(ctx.organizationId, input.id, payloadHash);
    }
  }

  private async existingEntry(
    organizationId: string,
    id: string,
    payloadHash: string,
  ) {
    const [row] = await this.db
      .select({
        payloadHash: customerLedger.payloadHash,
        flags: customerLedger.flags,
        balance: customers.balance,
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
          eq(customerLedger.id, id),
        ),
      );
    if (!row || row.payloadHash !== payloadHash)
      return {
        status: 'rejected' as const,
        id,
        errors: ['This ledger id was already used for a different entry'],
      };
    return {
      status: 'duplicate' as const,
      id,
      balance: row.balance,
      flags: row.flags,
    };
  }

  // ---------- device feed ----------

  /**
   * Customers changed after `since` (balances included), oldest first, bounded by the committed
   * `customers_seq` like the catalogue feed: nothing committed later with a lower number is skipped.
   */
  async changes(organizationId: string, since: number, limit: number) {
    const [org] = await this.db
      .select({ seq: organizations.customersSeq })
      .from(organizations)
      .where(eq(organizations.id, organizationId));
    const upto = org.seq;
    if (since >= upto) return { customers: [], cursor: upto, hasMore: false };
    const rows = await this.db
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.organizationId, organizationId),
          gt(customers.syncSeq, since),
          lte(customers.syncSeq, upto),
        ),
      )
      .orderBy(asc(customers.syncSeq))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const hasMore = rows.length > limit;
    return {
      customers: page.map(view),
      cursor: hasMore ? page[page.length - 1].syncSeq : upto,
      hasMore,
    };
  }
}
