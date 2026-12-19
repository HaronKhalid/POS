/**
 * Exact money and quantity arithmetic (ADR-006). Never uses JS floating point.
 *
 * - Money is held as bigint paisa (1 PKR = 100 paisa): "250.50" ⇄ 25050n.
 * - Quantities are held as bigint thousandths: "1.250" ⇄ 1250n.
 * - Rounding is half-up (away from zero for the non-negative values used here).
 */

const MONEY = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/;
const QTY = /^(0|[1-9]\d*)(?:\.(\d{1,3}))?$/;
const SIGNED_QTY = /^-?(0|[1-9]\d*)(?:\.(\d{1,3}))?$/;

export function toPaisa(value: string): bigint {
  const m = MONEY.exec(value);
  if (!m) throw new Error(`Invalid money value: ${value}`);
  return BigInt(m[1]) * 100n + BigInt((m[2] ?? '').padEnd(2, '0'));
}

export function fromPaisa(paisa: bigint): string {
  const neg = paisa < 0n;
  const abs = neg ? -paisa : paisa;
  return `${neg ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`;
}

export function toMilli(value: string): bigint {
  if (!SIGNED_QTY.test(value)) throw new Error(`Invalid quantity: ${value}`);
  const neg = value.startsWith('-');
  const m = QTY.exec(neg ? value.slice(1) : value)!;
  const v = BigInt(m[1]) * 1000n + BigInt((m[2] ?? '').padEnd(3, '0'));
  return neg ? -v : v;
}

export function fromMilli(milli: bigint): string {
  const neg = milli < 0n;
  const abs = neg ? -milli : milli;
  return `${neg ? '-' : ''}${abs / 1000n}.${(abs % 1000n).toString().padStart(3, '0')}`;
}

/** Half-up division of non-negative bigints. */
export function divHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n)
    throw new Error('divHalfUp expects non-negative values');
  return (numerator * 2n + denominator) / (denominator * 2n);
}

/** Line amount in paisa: quantity (milli) × unit price (paisa), rounded half-up to the paisa. */
export function lineAmount(
  quantityMilli: bigint,
  unitPricePaisa: bigint,
): bigint {
  return divHalfUp(quantityMilli * unitPricePaisa, 1000n);
}

/** Sell-by-amount (ADR-006): "Rs 200 of sugar at Rs 160/kg" → 1.250 kg, rounded half-up to 3 dp. */
export function quantityForAmount(
  amountPaisa: bigint,
  unitPricePaisa: bigint,
): bigint {
  if (unitPricePaisa <= 0n)
    throw new Error('Unit price must be positive to sell by amount');
  return divHalfUp(amountPaisa * 1000n, unitPricePaisa);
}

export const sum = (values: bigint[]) => values.reduce((a, b) => a + b, 0n);

/** Signed money "-250.50" ⇄ -25050n (balances, adjustments). */
export function toPaisaSigned(value: string): bigint {
  return value.startsWith('-') ? -toPaisa(value.slice(1)) : toPaisa(value);
}

/** Half-up rounding of a signed fraction to an integer (away from zero on .5). */
export function divHalfUpSigned(
  numerator: bigint,
  denominator: bigint,
): bigint {
  if (denominator <= 0n) throw new Error('denominator must be positive');
  return numerator < 0n
    ? -divHalfUp(-numerator, denominator)
    : divHalfUp(numerator, denominator);
}
