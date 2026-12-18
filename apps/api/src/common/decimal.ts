import { z } from 'zod';

/**
 * Money and quantity travel as decimal strings (ADR-006), never JSON numbers, and are stored as
 * PostgreSQL NUMERIC. These schemas validate the text and canonicalise it; no floating point.
 */
function decimalString(maxIntDigits: number, scale: number) {
  const pattern = new RegExp(
    `^(0|[1-9]\\d{0,${maxIntDigits - 1}})(\\.\\d{1,${scale}})?$`,
  );
  return z
    .string()
    .trim()
    .regex(
      pattern,
      `Must be a non-negative decimal string with at most ${scale} decimal places, e.g. "250.00"`,
    )
    .transform((v) => {
      const [int, frac = ''] = v.split('.');
      return `${int}.${frac.padEnd(scale, '0')}`;
    });
}

/** PKR amount: up to 12 integer digits, 2 decimals. Canonical form "250.00". */
export const moneySchema = decimalString(12, 2);

/** Quantity: up to 9 integer digits, 3 decimals. Canonical form "1.250". */
export const quantitySchema = decimalString(9, 3);

/** True when a canonical quantity has no fractional part ("5.000"). */
export const isWholeQuantity = (q: string) =>
  /\.0+$/.test(q) || !q.includes('.');
