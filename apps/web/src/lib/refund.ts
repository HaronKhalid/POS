import { fromPaisa, parseScaled, toPaisa } from './money';

/** round_half_up(a / b) for non-negative BigInts. */
function divHalfUp(a: bigint, b: bigint): bigint {
  return (a * 2n + b) / (2n * b);
}

/**
 * Preview of a partial refund per m4-contract §6: each line's refund is
 * round_half_up(lineTotal × q / quantity). Computed in integer paisa / thousandths; the server's
 * figure (including the "last unit gets the exact remainder" rule) is the one that counts.
 */
export function refundPreview(
  lines: { lineTotal: string; quantity: string }[],
  picks: (string | undefined)[],
): string {
  let total = 0n;
  lines.forEach((line, i) => {
    const q = picks[i];
    if (!q) return;
    const qty = parseScaled(line.quantity, 3);
    const pick = parseScaled(q, 3);
    if (qty <= 0n || pick <= 0n) return;
    if (pick >= qty) total += toPaisa(line.lineTotal);
    else total += divHalfUp(toPaisa(line.lineTotal) * pick, qty);
  });
  return fromPaisa(total);
}
