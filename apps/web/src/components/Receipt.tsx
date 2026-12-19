import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Branch, Organization, SaleDetail } from '../api/types';
import { dateTimeOf } from '../lib/dates';
import { decimalSign, formatMoney, formatQuantity, fromPaisa, toPaisa } from '../lib/money';

export type PaperWidth = '58' | '80';

export interface ReceiptShop {
  name: string;
  address?: string | null;
  phone?: string | null;
  footer?: string;
}

export function receiptShop(org: Organization | undefined, branch: Branch | undefined): ReceiptShop {
  return {
    name: org?.name ?? '',
    address: org?.address ?? branch?.address ?? null,
    phone: org?.phone ?? branch?.phone ?? null,
    footer: org?.receiptFooter ?? 'Thank you! Please visit again.',
  };
}

const money = (s: string) => formatMoney(s, { currency: false, decimals: 'always' });

function paymentLines(sale: SaleDetail): string[] {
  return sale.payments.map((p) => {
    const label = p.method === 'cash' ? 'Cash' : p.method === 'udhaar' ? 'Udhaar' : p.method;
    return `${label} ${money(p.method === 'cash' ? p.tendered : p.amount)}`;
  });
}

/** Plain-text receipt for WhatsApp (copied to the clipboard; never interpreted as HTML). */
export function whatsappText(sale: SaleDetail, shop: ReceiptShop, tz: string): string {
  const lines: string[] = [];
  lines.push(`*${shop.name}*`);
  if (shop.address) lines.push(shop.address);
  if (shop.phone) lines.push(shop.phone);
  lines.push('');
  lines.push(`Receipt ${sale.receiptNumber}`);
  lines.push(dateTimeOf(tz, sale.soldAt));
  lines.push('');
  for (const it of sale.items) {
    lines.push(`${it.productName}`);
    lines.push(`  ${formatQuantity(it.quantity, it.unit)} × ${money(it.unitPrice)} = ${money(it.lineTotal)}`);
  }
  lines.push('');
  if (decimalSign(sale.discountTotal) > 0) lines.push(`Discount: −${money(sale.discountTotal)}`);
  lines.push(`*Total: PKR ${money(sale.grandTotal)}*`);
  lines.push(...paymentLines(sale));
  if (decimalSign(sale.changeDue) > 0) lines.push(`Change: ${money(sale.changeDue)}`);
  const refunded = refundedTotal(sale);
  if (refunded) lines.push(`Refunded: ${money(refunded)}`);
  if (sale.status === 'voided') lines.push('VOID');
  lines.push('');
  if (shop.footer) lines.push(shop.footer);
  return lines.join('\n');
}

export function refundedTotal(sale: SaleDetail): string | null {
  const r = (sale.refunds ?? []).filter((x) => x.kind === 'refund');
  if (!r.length) return null;
  return fromPaisa(r.reduce((a, x) => a + toPaisa(x.amount), 0n));
}

export function ReceiptView({
  sale,
  shop,
  tz,
  width,
  copy,
}: {
  sale: SaleDetail;
  shop: ReceiptShop;
  tz: string;
  width: PaperWidth;
  copy?: boolean;
}) {
  const refunded = refundedTotal(sale);
  return (
    <div className={`receipt w${width}`} aria-label={`Receipt ${sale.receiptNumber}`}>
      <div className="c b">{shop.name}</div>
      {shop.address ? <div className="c">{shop.address}</div> : null}
      {shop.phone ? <div className="c">{shop.phone}</div> : null}
      {copy ? <div className="c b">*** COPY ***</div> : null}
      <hr />
      <div>{sale.receiptNumber}</div>
      <div>{dateTimeOf(tz, sale.soldAt)}</div>
      {sale.cashierName ? <div>Cashier: {sale.cashierName}</div> : null}
      <hr />
      {sale.items.map((it) => (
        <div key={it.lineNo}>
          <div>{it.productName}</div>
          <div className="row">
            <span>
              {formatQuantity(it.quantity, it.unit)} × {money(it.unitPrice)}
            </span>
            <span>{money(it.lineTotal)}</span>
          </div>
        </div>
      ))}
      <hr />
      {decimalSign(sale.discountTotal) > 0 ? (
        <div className="row">
          <span>Discount</span>
          <span>−{money(sale.discountTotal)}</span>
        </div>
      ) : null}
      <div className="row b">
        <span>TOTAL</span>
        <span>{money(sale.grandTotal)}</span>
      </div>
      {sale.payments.map((p, i) => (
        <div className="row" key={i}>
          <span>{p.method === 'cash' ? 'Cash' : p.method === 'udhaar' ? 'Udhaar' : p.method}</span>
          <span>{money(p.method === 'cash' ? p.tendered : p.amount)}</span>
        </div>
      ))}
      {decimalSign(sale.changeDue) > 0 ? (
        <div className="row">
          <span>Change</span>
          <span>{money(sale.changeDue)}</span>
        </div>
      ) : null}
      {refunded ? (
        <div className="row">
          <span>Refunded</span>
          <span>{money(refunded)}</span>
        </div>
      ) : null}
      {sale.status === 'voided' ? <div className="c b">VOID</div> : null}
      <hr />
      {shop.footer ? <div className="c">{shop.footer}</div> : null}
    </div>
  );
}

/**
 * Prints one receipt: renders it into a body-level portal that the print stylesheet shows alone
 * (at the chosen paper width), calls window.print(), then removes it.
 */
export function usePrintReceipt() {
  const [job, setJob] = useState<{ node: ReactNode; width: PaperWidth } | null>(null);
  useEffect(() => {
    if (!job) return;
    const done = () => setJob(null);
    window.addEventListener('afterprint', done, { once: true });
    // Let the portal paint first.
    const t = setTimeout(() => {
      window.print();
      // Some browsers do not fire afterprint; clear anyway.
      setTimeout(done, 500);
    }, 50);
    return () => {
      clearTimeout(t);
      window.removeEventListener('afterprint', done);
    };
  }, [job]);
  const portal = job ? createPortal(<div className={`print-root w${job.width}`}>{job.node}</div>, document.body) : null;
  return { portal, print: (node: ReactNode, width: PaperWidth) => setJob({ node, width }) };
}
