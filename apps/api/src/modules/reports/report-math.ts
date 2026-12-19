import { divHalfUp, divHalfUpSigned, fromPaisa } from '../../common/money.js';

/** (current − previous) ÷ previous × 100, one decimal, half-up; null when there is nothing to compare. */
export function changePct(
  currentPaisa: bigint,
  previousPaisa: bigint,
): string | null {
  if (previousPaisa <= 0n) return null;
  const tenths = divHalfUpSigned(
    (currentPaisa - previousPaisa) * 1000n,
    previousPaisa,
  );
  return formatTenths(tenths);
}

/** part ÷ whole × 100, one decimal; null when whole is not positive. */
export function pctOf(partPaisa: bigint, wholePaisa: bigint): string | null {
  if (wholePaisa <= 0n) return null;
  return formatTenths(divHalfUpSigned(partPaisa * 1000n, wholePaisa));
}

function formatTenths(tenths: bigint): string {
  const neg = tenths < 0n;
  const abs = neg ? -tenths : tenths;
  return `${neg ? '-' : ''}${abs / 10n}.${abs % 10n}`;
}

/** Average bill, half-up to the paisa; "0.00" when there are no bills. */
export function average(totalPaisa: bigint, count: number): string {
  if (count <= 0) return '0.00';
  return totalPaisa < 0n
    ? fromPaisa(-divHalfUp(-totalPaisa, BigInt(count)))
    : fromPaisa(divHalfUp(totalPaisa, BigInt(count)));
}
