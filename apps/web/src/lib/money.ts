/**
 * Money and quantities travel as decimal strings ("48750.00", "1.250"), never JSON numbers (ADR-006).
 * Nothing here does arithmetic on JS floats: amounts are parsed into BigInt paisa (1/100 rupee),
 * and quantities into BigInt thousandths. The only float conversion is `toChartNumber`, which turns
 * an amount into a pixel-scale number for drawing a chart and is never used for money maths.
 */

const DECIMAL = /^(-)?(\d+)(?:\.(\d+))?$/;

/** Parses a decimal string into a scaled BigInt, rounding half up (away from zero) past `scale` digits. */
export function parseScaled(value: string, scale: number): bigint {
  const m = DECIMAL.exec(value.trim());
  if (!m) throw new RangeError(`Not a decimal string: ${JSON.stringify(value)}`);
  const [, neg, int = '0', frac = ''] = m;
  const kept = frac.slice(0, scale).padEnd(scale, '0');
  let n = BigInt(int + kept);
  const next = frac.charCodeAt(scale);
  if (!Number.isNaN(next) && next >= 53 /* '5' */) n += 1n;
  return neg && n !== 0n ? -n : n;
}

/** Formats a scaled BigInt back into a decimal string with exactly `scale` decimals. */
export function formatScaled(n: bigint, scale: number): string {
  const neg = n < 0n;
  const abs = (neg ? -n : n).toString().padStart(scale + 1, '0');
  const int = abs.slice(0, abs.length - scale);
  const frac = abs.slice(abs.length - scale);
  return `${neg ? '-' : ''}${int}${scale > 0 ? `.${frac}` : ''}`;
}

export const toPaisa = (amount: string): bigint => parseScaled(amount, 2);
export const fromPaisa = (paisa: bigint): string => formatScaled(paisa, 2);

/** True for a string the API accepts as money: non-negative, at most 2 decimals. */
export function isMoneyString(value: string): boolean {
  return /^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(value.trim());
}

/** True for a string the API accepts as a quantity: non-negative, at most 3 decimals. */
export function isQuantityString(value: string): boolean {
  return /^(0|[1-9]\d{0,8})(\.\d{1,3})?$/.test(value.trim());
}

function groupThousands(int: string): string {
  // Western grouping (48,750 / 1,234,567), as in the design.
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface MoneyFormatOptions {
  /** Show the "PKR" prefix (default true). */
  currency?: boolean;
  /** Always show 2 decimals; by default ".00" is dropped ("PKR 48,750"). */
  decimals?: 'auto' | 'always';
  /** Prefix positive values with "+". */
  signed?: boolean;
}

/** "48750.00" → "PKR 48,750"; "-315.5" → "−PKR 315.50". Accepts null/undefined → "—". */
export function formatMoney(
  amount: string | null | undefined,
  { currency = true, decimals = 'auto', signed = false }: MoneyFormatOptions = {},
): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  let paisa: bigint;
  try {
    paisa = toPaisa(amount);
  } catch {
    return '—';
  }
  const neg = paisa < 0n;
  const [int = '0', frac = '00'] = fromPaisa(neg ? -paisa : paisa).split('.');
  const body =
    groupThousands(int) + (decimals === 'always' || frac !== '00' ? `.${frac}` : '');
  const sign = neg ? '−' : signed && paisa > 0n ? '+' : '';
  return `${sign}${currency ? 'PKR ' : ''}${body}`;
}

/** Compact amount for chart axes and tight tiles: 950 → "950", 48750 → "48.8K", 1250000 → "1.25M". */
export function formatMoneyCompact(amount: string, { currency = false } = {}): string {
  const paisa = toPaisa(amount);
  const neg = paisa < 0n;
  const rupees = (neg ? -paisa : paisa) / 100n;
  const prefix = (neg ? '−' : '') + (currency ? 'PKR ' : '');
  const scaled = (value: bigint, unit: bigint, suffix: string) => {
    // Two decimals under 10 (1.25M), one above (48.8K); rounded half up, in integers.
    const digits = value / unit >= 10n ? 1 : 2;
    const factor = 10n ** BigInt(digits);
    const rounded = (value * factor + unit / 2n) / unit;
    const whole = rounded / factor;
    const frac = (rounded % factor).toString().padStart(digits, '0').replace(/0+$/, '');
    return `${prefix}${whole}${frac ? `.${frac}` : ''}${suffix}`;
  };
  if (rupees >= 1_000_000n) return scaled(rupees, 1_000_000n, 'M');
  if (rupees >= 10_000n) return scaled(rupees, 1_000n, 'K');
  return `${prefix}${groupThousands(rupees.toString())}`;
}

/** Converts an amount to a plain number for chart geometry only. Never use the result for money maths. */
export function toChartNumber(amount: string | null | undefined): number {
  if (!amount) return 0;
  try {
    return Number(toPaisa(amount)) / 100;
  } catch {
    return 0;
  }
}

/** Sum of decimal money strings, exact. */
export function sumMoney(amounts: readonly string[]): string {
  return fromPaisa(amounts.reduce((acc, a) => acc + toPaisa(a), 0n));
}

const UNIT_LABEL: Record<string, string> = {
  piece: 'pcs',
  pack: 'pack',
  dozen: 'dozen',
  carton: 'carton',
  kg: 'kg',
  g: 'g',
  litre: 'L',
  ml: 'ml',
  metre: 'm',
};

/** "1.250" kg → "1.25 kg"; "12.000" piece → "12 pcs". */
export function formatQuantity(quantity: string | null | undefined, unit?: string): string {
  if (quantity === null || quantity === undefined || quantity === '') return '—';
  let thousandths: bigint;
  try {
    thousandths = parseScaled(quantity, 3);
  } catch {
    return '—';
  }
  const neg = thousandths < 0n;
  const [int = '0', frac = ''] = formatScaled(neg ? -thousandths : thousandths, 3).split('.');
  const trimmed = frac.replace(/0+$/, '');
  const text = `${neg ? '−' : ''}${groupThousands(int)}${trimmed ? `.${trimmed}` : ''}`;
  return unit ? `${text} ${UNIT_LABEL[unit] ?? unit}` : text;
}

/** "12.0" → "+12.0%", "-3.5" → "−3.5%". */
export function formatPct(pct: string | null | undefined, { signed = true } = {}): string {
  if (pct === null || pct === undefined || pct === '') return '—';
  const t = pct.trim();
  if (t.startsWith('-')) return `−${t.slice(1)}%`;
  return `${signed && !/^0(\.0+)?$/.test(t) ? '+' : ''}${t}%`;
}

/** Sign of a decimal string without parsing to float: -1, 0 or 1. */
export function decimalSign(value: string | null | undefined): -1 | 0 | 1 {
  if (!value) return 0;
  const t = value.trim();
  if (/^-?0*(\.0*)?$/.test(t)) return 0;
  return t.startsWith('-') ? -1 : 1;
}
