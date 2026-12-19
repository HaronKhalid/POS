import {
  divHalfUp,
  fromMilli,
  fromPaisa,
  toMilli,
  toPaisa,
} from '../../common/money.js';
import { DECIMAL_UNITS, type Unit } from '../../db/schema.js';

export interface RefundableLine {
  lineNo: number;
  productId: string;
  unit: string;
  quantity: string;
  lineTotal: string;
  refundedQuantity: string;
  refundedAmount: string;
  unitCost: string | null;
}

export interface PlannedRefundLine {
  lineNo: number;
  productId: string;
  quantity: string;
  amount: string;
  unitCost: string | null;
  /** True when this refund returns the line's last remaining quantity. */
  completesLine: boolean;
}

export type RefundPlan =
  | { ok: true; lines: PlannedRefundLine[]; totalPaisa: bigint }
  | { ok: false; errors: string[] };

/**
 * Which quantities and amounts a refund gives back (M4 contract §6):
 * - no `requested` lines: everything not yet refunded;
 * - a partial line: round_half_up(lineTotal × q ÷ quantity), never more than what is left of the line;
 * - the last remaining quantity of a line gets exactly what is left of its total, so a line refunded
 *   in several steps always adds up to its lineTotal, to the paisa.
 */
export function planRefund(
  lines: RefundableLine[],
  requested?: { lineNo: number; quantity: string }[],
): RefundPlan {
  const errors: string[] = [];
  const byNo = new Map(lines.map((l) => [l.lineNo, l]));
  const remainingQty = (l: RefundableLine) =>
    toMilli(l.quantity) - toMilli(l.refundedQuantity);

  const wanted: { line: RefundableLine; qty: bigint }[] = [];
  if (!requested) {
    for (const l of lines)
      if (remainingQty(l) > 0n) wanted.push({ line: l, qty: remainingQty(l) });
  } else {
    const seen = new Set<number>();
    requested.forEach((r, i) => {
      const line = byNo.get(r.lineNo);
      if (!line) return errors.push(`items[${i}]: no line ${r.lineNo}`);
      if (seen.has(r.lineNo))
        return errors.push(`items[${i}]: line ${r.lineNo} is listed twice`);
      seen.add(r.lineNo);
      const qty = toMilli(r.quantity);
      if (qty <= 0n)
        return errors.push(`items[${i}]: quantity must be greater than zero`);
      if (!DECIMAL_UNITS.has(line.unit as Unit) && qty % 1000n !== 0n)
        return errors.push(
          `items[${i}]: quantity must be whole for unit "${line.unit}"`,
        );
      if (qty > remainingQty(line))
        return errors.push(
          `items[${i}]: only ${fromMilli(remainingQty(line))} of line ${r.lineNo} can still be refunded`,
        );
      wanted.push({ line, qty });
    });
  }
  if (errors.length > 0) return { ok: false, errors };
  if (wanted.length === 0)
    return { ok: false, errors: ['Nothing left to refund on this sale'] };

  let total = 0n;
  const planned = wanted
    .sort((a, b) => a.line.lineNo - b.line.lineNo)
    .map(({ line, qty }) => {
      const lineTotal = toPaisa(line.lineTotal);
      const left = lineTotal - toPaisa(line.refundedAmount);
      const completes = qty === remainingQty(line);
      const prorated = divHalfUp(lineTotal * qty, toMilli(line.quantity));
      const amount = completes ? left : prorated < left ? prorated : left;
      total += amount;
      return {
        lineNo: line.lineNo,
        productId: line.productId,
        quantity: fromMilli(qty),
        amount: fromPaisa(amount),
        unitCost: line.unitCost,
        completesLine: completes,
      };
    });
  return { ok: true, lines: planned, totalPaisa: total };
}

/**
 * Splits money given back between the customer's khata and the cash drawer. Udhaar first: a customer
 * who still owes on this bill gets the debt reduced before any cash leaves the drawer (ADR-010).
 */
export function splitRefund(
  totalPaisa: bigint,
  udhaarPaidPaisa: bigint,
  udhaarRefundedPaisa: bigint,
): { udhaar: bigint; cash: bigint } {
  const udhaarLeft = udhaarPaidPaisa - udhaarRefundedPaisa;
  const udhaar =
    udhaarLeft <= 0n ? 0n : totalPaisa < udhaarLeft ? totalPaisa : udhaarLeft;
  return { udhaar, cash: totalPaisa - udhaar };
}
