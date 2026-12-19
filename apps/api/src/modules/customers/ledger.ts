import { and, eq, sql } from 'drizzle-orm';
import { fromPaisa, toPaisa, toPaisaSigned } from '../../common/money.js';
import type { Tx } from '../../db/database.js';
import {
  customerLedger,
  customers,
  organizations,
  type LedgerType,
  type PAYMENT_METHODS,
} from '../../db/schema.js';

/** "You gave" raises the balance; "you got" lowers it; an adjustment is signed (ADR-010). */
const GAVE = new Set<LedgerType>(['sale_credit', 'manual_credit']);
const GOT = new Set<LedgerType>(['payment', 'sale_return']);

/** Signed balance effect, in paisa, of a ledger amount (canonical string). */
export function ledgerDelta(type: LedgerType, amount: string): bigint {
  if (GAVE.has(type)) return toPaisa(amount);
  if (GOT.has(type)) return -toPaisa(amount);
  return toPaisaSigned(amount);
}

/**
 * Next value of the shop's customers feed sequence. Takes the organization row lock until commit,
 * so feed order equals commit order (the catalogue feed's pattern, ADR-010).
 */
export async function bumpCustomersSeq(
  tx: Tx,
  organizationId: string,
): Promise<number> {
  const [org] = await tx
    .update(organizations)
    .set({ customersSeq: sql`${organizations.customersSeq} + 1` })
    .where(eq(organizations.id, organizationId))
    .returning({ seq: organizations.customersSeq });
  return org.seq;
}

export class CustomerNotFoundError extends Error {
  constructor() {
    super('Unknown customer');
  }
}

export interface LedgerWrite {
  organizationId: string;
  id: string;
  customerId: string;
  branchId: string;
  deviceId?: string | null;
  actorMembershipId: string;
  type: LedgerType;
  /** Canonical; positive except for adjustments. */
  amount: string;
  method?: (typeof PAYMENT_METHODS)[number] | null;
  note?: string | null;
  saleId?: string | null;
  refundId?: string | null;
  occurredAt: Date;
  flags: Iterable<string>;
  payloadHash: string;
}

/**
 * Appends a ledger row and moves the customer's balance by the same amount, in the caller's
 * transaction. The customer row is updated in one statement (row lock until commit), so concurrent
 * entries for one customer serialise and the balance always equals Σ delta. Raises
 * `credit_limit_exceeded` when money given takes the balance over the customer's limit.
 * A reused ledger id fails with the `customer_ledger_pkey` unique violation (caller decides).
 */
export async function applyLedgerEntry(
  tx: Tx,
  e: LedgerWrite,
): Promise<{ balance: string; flags: string[] }> {
  const delta = ledgerDelta(e.type, e.amount);
  const seq = await bumpCustomersSeq(tx, e.organizationId);
  const [customer] = await tx
    .update(customers)
    .set({
      balance: sql`${customers.balance} + ${fromPaisa(delta)}::numeric`,
      syncSeq: seq,
      lastActivityAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(customers.organizationId, e.organizationId),
        eq(customers.id, e.customerId),
      ),
    )
    .returning({
      balance: customers.balance,
      creditLimit: customers.creditLimit,
    });
  if (!customer) throw new CustomerNotFoundError();

  const flags = new Set(e.flags);
  if (
    delta > 0n &&
    customer.creditLimit !== null &&
    toPaisaSigned(customer.balance) > toPaisa(customer.creditLimit)
  )
    flags.add('credit_limit_exceeded');
  const flagList = [...flags].sort();

  await tx.insert(customerLedger).values({
    organizationId: e.organizationId,
    id: e.id,
    customerId: e.customerId,
    branchId: e.branchId,
    deviceId: e.deviceId ?? null,
    actorMembershipId: e.actorMembershipId,
    type: e.type,
    amount: e.amount,
    delta: fromPaisa(delta),
    method: e.method ?? null,
    note: e.note ?? null,
    saleId: e.saleId ?? null,
    refundId: e.refundId ?? null,
    occurredAt: e.occurredAt,
    flags: flagList,
    payloadHash: e.payloadHash,
  });
  return { balance: customer.balance, flags: flagList };
}
