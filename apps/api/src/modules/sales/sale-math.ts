import {
  fromMilli,
  fromPaisa,
  lineAmount,
  quantityForAmount,
  sum,
  toMilli,
  toPaisa,
} from '../../common/money.js';

/**
 * The checkout calculation (scratchpad §17, ADR-006), shared rules for device and server:
 *
 *   line_subtotal = round_half_up(quantity × unit_price)        (or the entered amount, sell-by-amount)
 *   line_total    = line_subtotal − line_discount                (0 ≤ discount ≤ subtotal)
 *   tax           = 0 in the MVP (no tax profiles yet)
 *   grand_total   = Σ line_total
 *   payments      = cash and/or udhaar (M4); Σ amount = grand_total; cash: tendered ≥ amount;
 *                   udhaar: tendered = amount; change = Σ cash (tendered − amount)
 *
 * The server recomputes everything; the client's totals must match exactly or the sale is rejected
 * (deterministic maths: a mismatch means a device bug, not a business event).
 */
export interface SaleLineInput {
  quantity: string;
  unitPrice: string;
  /** Sell-by-amount: the customer asked for this many rupees' worth. */
  amountEntered?: string;
  discountAmount: string;
}
export interface SalePaymentInput {
  method: 'cash' | 'udhaar';
  amount: string;
  tendered: string;
}
export interface SaleTotalsInput {
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  grandTotal: string;
  paidTotal: string;
  changeDue: string;
}

export interface ComputedLine {
  quantity: string;
  unitPrice: string;
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  lineTotal: string;
}
export interface ComputedSale {
  lines: ComputedLine[];
  totals: SaleTotalsInput;
}

export type SaleMathResult =
  { ok: true; sale: ComputedSale } | { ok: false; errors: string[] };

export function computeSale(
  lines: SaleLineInput[],
  payments: SalePaymentInput[],
  claimed: SaleTotalsInput,
): SaleMathResult {
  const errors: string[] = [];
  const computed: ComputedLine[] = [];
  const subtotals: bigint[] = [];
  const discounts: bigint[] = [];

  lines.forEach((line, i) => {
    const qty = toMilli(line.quantity);
    const price = toPaisa(line.unitPrice);
    const discount = toPaisa(line.discountAmount);
    if (qty <= 0n)
      errors.push(`items[${i}]: quantity must be greater than zero`);

    let subtotal: bigint;
    if (line.amountEntered !== undefined) {
      subtotal = toPaisa(line.amountEntered);
      if (price <= 0n) {
        errors.push(`items[${i}]: cannot sell by amount at a zero price`);
      } else if (quantityForAmount(subtotal, price) !== qty) {
        errors.push(
          `items[${i}]: quantity ${line.quantity} does not match amount ${line.amountEntered} at ${line.unitPrice} (expected ${fromMilli(quantityForAmount(subtotal, price))})`,
        );
      }
    } else {
      subtotal = lineAmount(qty, price);
    }
    if (discount > subtotal)
      errors.push(`items[${i}]: discount is larger than the line amount`);

    subtotals.push(subtotal);
    discounts.push(discount);
    computed.push({
      quantity: fromMilli(qty),
      unitPrice: fromPaisa(price),
      subtotal: fromPaisa(subtotal),
      discountAmount: fromPaisa(discount),
      taxAmount: '0.00',
      lineTotal: fromPaisa(subtotal - discount),
    });
  });

  const subtotal = sum(subtotals);
  const discountTotal = sum(discounts);
  const grandTotal = subtotal - discountTotal;

  let paid = 0n;
  let change = 0n;
  payments.forEach((p, i) => {
    const amount = toPaisa(p.amount);
    const tendered = toPaisa(p.tendered);
    if (amount <= 0n)
      errors.push(`payments[${i}]: amount must be greater than zero`);
    if (tendered < amount)
      errors.push(`payments[${i}]: tendered is less than amount`);
    if (p.method === 'udhaar' && tendered !== amount)
      errors.push(`payments[${i}]: udhaar tendered must equal amount`);
    paid += amount;
    change += tendered - amount;
  });
  if (paid !== grandTotal) {
    errors.push(
      `payments total ${fromPaisa(paid)} does not equal grand total ${fromPaisa(grandTotal)}`,
    );
  }

  const totals: SaleTotalsInput = {
    subtotal: fromPaisa(subtotal),
    discountTotal: fromPaisa(discountTotal),
    taxTotal: '0.00',
    grandTotal: fromPaisa(grandTotal),
    paidTotal: fromPaisa(paid),
    changeDue: fromPaisa(change),
  };
  // Compare canonical strings: computed values can be negative when the sale is already invalid.
  const canonical = (v: string) => {
    try {
      return fromPaisa(toPaisa(v));
    } catch {
      return `invalid:${v}`;
    }
  };
  for (const key of Object.keys(totals) as (keyof SaleTotalsInput)[]) {
    if (canonical(claimed[key]) !== totals[key]) {
      errors.push(
        `totals.${key}: device says ${claimed[key]}, server computes ${totals[key]}`,
      );
    }
  }

  return errors.length > 0
    ? { ok: false, errors }
    : { ok: true, sale: { lines: computed, totals } };
}
