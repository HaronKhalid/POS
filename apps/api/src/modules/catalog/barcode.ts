/**
 * Barcode normalisation (scratchpad §21). Barcodes are always strings: leading zeros matter.
 *
 * - Numeric GTIN-8 / UPC-A (12) / EAN-13 codes must have a valid check digit.
 * - UPC-A is stored as its 13-digit EAN form ("0" + code), so a scanner that reports either
 *   form finds the same product.
 * - Other numeric lengths and alphanumeric codes (Code 128, shop-printed labels) are kept as
 *   trimmed text, 1–64 printable ASCII characters, no check digit.
 */
export type BarcodeResult =
  { ok: true; value: string } | { ok: false; reason: string };

const PRINTABLE = /^[\x21-\x7e]{1,64}$/;

/** GS1 mod-10 check digit validation for any GTIN length. */
export function hasValidGtinCheckDigit(digits: string): boolean {
  let sum = 0;
  const body = digits.slice(0, -1);
  for (let i = 0; i < body.length; i++) {
    const n = body.charCodeAt(body.length - 1 - i) - 48;
    sum += i % 2 === 0 ? n * 3 : n;
  }
  const check = (10 - (sum % 10)) % 10;
  return check === digits.charCodeAt(digits.length - 1) - 48;
}

export function normalizeBarcode(input: string): BarcodeResult {
  const value = input.trim();
  if (!PRINTABLE.test(value)) {
    return {
      ok: false,
      reason: 'Barcode must be 1–64 printable characters without spaces',
    };
  }
  if (/^\d+$/.test(value) && [8, 12, 13].includes(value.length)) {
    if (!hasValidGtinCheckDigit(value))
      return { ok: false, reason: `Invalid check digit in barcode ${value}` };
    return { ok: true, value: value.length === 12 ? `0${value}` : value };
  }
  return { ok: true, value };
}
