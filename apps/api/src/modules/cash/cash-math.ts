import { toPaisa } from '../../common/money.js';
import { NOTE_VALUES } from './cash.schemas.js';

/** Paisa totals that make up one business day of a branch's drawer. */
export interface CashDayTotals {
  opening: bigint;
  cashSales: bigint;
  udhaarReceivedCash: bigint;
  udhaarGivenCash: bigint;
  ownerAdded: bigint;
  otherIn: bigint;
  expenses: bigint;
  supplierPayments: bigint;
  ownerDrawings: bigint;
  otherOut: bigint;
  cashRefunds: bigint;
}

/**
 * The cash book's arithmetic (M4 contract §4). Only drawer money counts; bank entries do not.
 *   moneyIn  = cash sales + udhaar received in cash + owner added + other in
 *   moneyOut = expenses + supplier payments + owner drawings + other out + udhaar given in cash + cash refunds
 *   expected = opening + moneyIn − moneyOut
 */
export function cashBookMath(t: CashDayTotals) {
  const moneyIn = t.cashSales + t.udhaarReceivedCash + t.ownerAdded + t.otherIn;
  const moneyOut =
    t.expenses +
    t.supplierPayments +
    t.ownerDrawings +
    t.otherOut +
    t.udhaarGivenCash +
    t.cashRefunds;
  return { moneyIn, moneyOut, expected: t.opening + moneyIn - moneyOut };
}

/** Σ note × count + coins, in paisa. */
export function denominationsTotal(d: Record<string, unknown>): bigint {
  let total = 0n;
  for (const note of NOTE_VALUES) {
    const count = d[note];
    if (typeof count === 'number') total += BigInt(note) * 100n * BigInt(count);
  }
  if (typeof d.coins === 'string') total += toPaisa(d.coins);
  return total;
}

export const hasDenominations = (d: Record<string, unknown>) =>
  Object.values(d).some((v) => v !== undefined);
