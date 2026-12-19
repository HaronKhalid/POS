import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { errorMessage } from '../api/client';
import type { RefundInput, SaleDetail, SaleListItem } from '../api/types';
import { useShop } from '../auth/session';
import { ReceiptView, receiptShop, usePrintReceipt, whatsappText, type PaperWidth } from '../components/Receipt';
import {
  Card,
  Dialog,
  Empty,
  ErrorBanner,
  Loading,
  PageHead,
  SaleStatusBadge,
  SearchInput,
  useToast,
} from '../components/ui';
import { PRESET_LABEL, dateTimeOf, presetRange, rangeToQuery, timeOf, type RangePreset } from '../lib/dates';
import { newId, useBranches, useNameByUserId, useOrganization, useTz } from '../lib/hooks';
import { decimalSign, formatMoney, formatQuantity, isQuantityString, parseScaled } from '../lib/money';
import { refundPreview } from '../lib/refund';

const PAGE = 25;
const PRESETS: RangePreset[] = ['today', 'yesterday', '7d', '30d'];
type StatusFilter = 'any' | 'completed' | 'refunded' | 'voided' | 'flagged';

export function SalesPage() {
  const { shop, orgId, branchQuery } = useShop();
  const tz = useTz();
  const names = useNameByUserId();
  const [params, setParams] = useSearchParams();
  const selectedId = params.get('sale');
  const [preset, setPreset] = useState<RangePreset>('today');
  const [search, setSearch] = useState('');
  const [staff, setStaff] = useState('');
  const [status, setStatus] = useState<StatusFilter>('any');
  // Cursor stack: cursors[i] is the `before` for page i (undefined for the first page).
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const page = cursors.length - 1;

  const range = rangeToQuery(tz, presetRange(tz, preset));
  const resetPaging = () => setCursors([undefined]);

  const list = useQuery({
    queryKey: [orgId, 'sales', branchQuery, range.from, range.to, status === 'flagged', cursors[page]],
    queryFn: () =>
      shop.sales({
        branchId: branchQuery,
        ...range,
        flagged: status === 'flagged' ? true : undefined,
        limit: PAGE,
        before: cursors[page],
      }),
    placeholderData: keepPreviousData,
  });
  const summary = useQuery({
    queryKey: [orgId, 'sales-summary', branchQuery, range.from, range.to],
    queryFn: () => shop.salesSummary({ branchId: branchQuery, ...range }),
  });

  const cashierName = (s: SaleListItem) => s.cashierName ?? names.get(s.cashierUserId) ?? '—';
  const staffOptions = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of list.data?.items ?? []) m.set(s.cashierUserId, s.cashierName ?? names.get(s.cashierUserId) ?? 'Unknown');
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [list.data, names]);

  // Search, staff and status narrow the loaded page (the list API filters by date, branch and flags only).
  const rows = (list.data?.items ?? []).filter((s) => {
    if (search && !s.receiptNumber.toLowerCase().includes(search.trim().toLowerCase())) return false;
    if (staff && s.cashierUserId !== staff) return false;
    if (status === 'completed' && s.status !== 'completed') return false;
    if (status === 'refunded' && s.status !== 'refunded' && s.status !== 'partially_refunded') return false;
    if (status === 'voided' && s.status !== 'voided') return false;
    return true;
  });

  const select = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('sale', id);
    else next.delete('sale');
    setParams(next, { replace: true });
  };

  return (
    <>
      <PageHead
        eyebrow={
          summary.data
            ? `${PRESET_LABEL[preset]} · ${summary.data.count.toLocaleString('en-US')} bills · ${formatMoney(summary.data.grandTotal)}`
            : PRESET_LABEL[preset]
        }
        title="Sales"
        actions={
          <>
            <SearchInput value={search} onChange={setSearch} placeholder="Receipt number" label="Search by receipt number" />
            <select
              className="select"
              aria-label="Date range"
              value={preset}
              onChange={(e) => {
                setPreset(e.target.value as RangePreset);
                resetPaging();
              }}
            >
              {PRESETS.map((p) => (
                <option key={p} value={p}>
                  {PRESET_LABEL[p]}
                </option>
              ))}
            </select>
            <select className="select" aria-label="Salesperson" value={staff} onChange={(e) => setStaff(e.target.value)}>
              <option value="">All staff</option>
              {staffOptions.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select
              className="select"
              aria-label="Status"
              value={status}
              onChange={(e) => {
                setStatus(e.target.value as StatusFilter);
                resetPaging();
              }}
            >
              <option value="any">Any status</option>
              <option value="completed">Completed</option>
              <option value="refunded">Refunded</option>
              <option value="voided">Void</option>
              <option value="flagged">Needs review (flagged)</option>
            </select>
          </>
        }
      />
      <div className="cols-main-side">
        <Card bodyless>
          {list.isPending ? (
            <Loading />
          ) : list.isError ? (
            <ErrorBanner error={list.error} onRetry={() => void list.refetch()} />
          ) : rows.length === 0 ? (
            <Empty>No sales match these filters.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Receipt</th>
                    <th scope="col">Time</th>
                    <th scope="col">Salesperson</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="num">
                      Total (PKR)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => (
                    <tr
                      key={s.id}
                      className="clickable"
                      aria-selected={s.id === selectedId}
                      onClick={() => select(s.id)}
                    >
                      <td className="strong">
                        <button type="button" className="linkbtn" onClick={() => select(s.id)}>
                          {s.receiptNumber}
                        </button>
                      </td>
                      <td>{preset === 'today' || preset === 'yesterday' ? timeOf(tz, s.soldAt) : dateTimeOf(tz, s.soldAt)}</td>
                      <td>{cashierName(s)}</td>
                      <td>
                        <SaleStatusBadge status={s.status} />{' '}
                        {s.flags.length ? <span className="badge warn" title={s.flags.join(', ')}>Review</span> : null}
                      </td>
                      <td className="num strong">{formatMoney(s.grandTotal, { currency: false })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="table-foot">
            <span>
              Page {page + 1}
              {list.isFetching ? ' · loading…' : ''}
            </span>
            <span className="page-actions">
              <button type="button" className="btn" disabled={page === 0} onClick={() => setCursors((c) => c.slice(0, -1))}>
                Previous
              </button>
              <button
                type="button"
                className="btn"
                disabled={!list.data?.nextBefore}
                onClick={() => {
                  const next = list.data?.nextBefore;
                  if (next) setCursors((c) => [...c, next]);
                }}
              >
                Next
              </button>
            </span>
          </div>
        </Card>
        {selectedId ? <SaleDetailPanel saleId={selectedId} onClose={() => select(null)} /> : (
          <Card>
            <Empty>Choose a sale to see its items, payment and actions.</Empty>
          </Card>
        )}
      </div>
    </>
  );
}

function paymentSummary(sale: SaleDetail): string {
  const parts = sale.payments.map((p) =>
    p.method === 'cash'
      ? `Cash ${formatMoney(p.tendered, { currency: false })}`
      : `${p.method === 'udhaar' ? 'Udhaar' : p.method} ${formatMoney(p.amount, { currency: false })}`,
  );
  if (decimalSign(sale.changeDue) > 0) parts.push(`change ${formatMoney(sale.changeDue, { currency: false })}`);
  return parts.join(' · ') || '—';
}

export function SaleDetailPanel({ saleId, onClose }: { saleId: string; onClose: () => void }) {
  const { shop, orgId, perms } = useShop();
  const tz = useTz();
  const names = useNameByUserId();
  const org = useOrganization().data;
  const branches = useBranches().data;
  const [width, setWidth] = useState<PaperWidth>('58');
  const [refundOpen, setRefundOpen] = useState(false);
  const [toast, showToast] = useToast();
  const printer = usePrintReceipt();

  const q = useQuery({ queryKey: [orgId, 'sale', saleId], queryFn: () => shop.sale(saleId) });
  if (q.isPending) return <Card><Loading /></Card>;
  if (q.isError) return <Card><ErrorBanner error={q.error} onRetry={() => void q.refetch()} /></Card>;
  const sale = { ...q.data, cashierName: q.data.cashierName ?? names.get(q.data.cashierUserId) };
  const branch = branches?.find((b) => b.id === sale.branchId);
  const shopInfo = receiptShop(org, branch);
  const canRefund = perms.has('sales.refund') || perms.has('sales.void');
  const closed = sale.status === 'voided' || sale.status === 'refunded';
  const hasUdhaar = sale.payments.some((p) => p.method === 'udhaar');

  async function copyWhatsapp() {
    const text = whatsappText(sale, shopInfo, tz);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Receipt text copied. Paste it in WhatsApp.');
    } catch {
      showToast('Could not copy. Your browser blocked clipboard access.');
    }
  }

  return (
    <section className="card panel" aria-label={`Sale ${sale.receiptNumber}`}>
      <div className="panel-head">
        <div>
          <h2 className="num">{sale.receiptNumber}</h2>
          <div className="small muted">
            {dateTimeOf(tz, sale.soldAt)}
            {branch ? ` · ${branch.name}` : ''}
          </div>
        </div>
        <div className="page-actions">
          <SaleStatusBadge status={sale.status} />
          <button type="button" className="linkbtn small" onClick={onClose} aria-label="Close sale details">
            Close
          </button>
        </div>
      </div>
      {sale.flags.length ? (
        <div className="banner warn small">Flagged for review: {sale.flags.map((f) => f.replace(/_/g, ' ')).join(', ')}</div>
      ) : null}
      <div className="info-grid">
        <div className="info-cell">
          Salesperson<strong>{sale.cashierName ?? '—'}</strong>
        </div>
        <div className="info-cell">
          Customer<strong>{hasUdhaar ? 'Udhaar customer' : 'Walk-in'}</strong>
        </div>
        <div className="info-cell">
          Payment<strong>{paymentSummary(sale)}</strong>
        </div>
        <div className="info-cell">
          Sync<strong>Received {timeOf(tz, sale.receivedAt)}</strong>
        </div>
      </div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">Item</th>
              <th scope="col" className="num">Qty</th>
              <th scope="col" className="num">Price</th>
              <th scope="col" className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {sale.items.map((it) => (
              <tr key={it.lineNo}>
                <td>
                  {it.productName}
                  {decimalSign(it.discountAmount) > 0 ? (
                    <span className="block small muted">Discount {formatMoney(it.discountAmount, { currency: false })}</span>
                  ) : null}
                </td>
                <td className="num">{formatQuantity(it.quantity, it.unit === 'piece' ? undefined : it.unit)}</td>
                <td className="num">{formatMoney(it.unitPrice, { currency: false })}</td>
                <td className="num">{formatMoney(it.lineTotal, { currency: false })}</td>
              </tr>
            ))}
            <tr>
              <td className="strong" colSpan={3}>Total</td>
              <td className="num strong">{formatMoney(sale.grandTotal, { currency: false })}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="stack">
        <div className="page-actions" role="group" aria-label="Receipt">
          <label className="small">
            Paper{' '}
            <select className="select" value={width} onChange={(e) => setWidth(e.target.value as PaperWidth)} aria-label="Paper width">
              <option value="58">58 mm</option>
              <option value="80">80 mm</option>
            </select>
          </label>
          <button
            type="button"
            className="btn"
            onClick={() => printer.print(<ReceiptView sale={sale} shop={shopInfo} tz={tz} width={width} copy />, width)}
          >
            Reprint (copy)
          </button>
          <button type="button" className="btn" onClick={() => void copyWhatsapp()}>
            Copy WhatsApp text
          </button>
          {canRefund ? (
            <button type="button" className="btn danger" disabled={closed} onClick={() => setRefundOpen(true)}>
              Refund or void
            </button>
          ) : null}
        </div>
      </div>

      {sale.refunds?.length ? (
        <div className="stack">
          <h3>History</h3>
          <ul className="plain small muted">
            {sale.refunds.map((r) => (
              <li key={r.id}>
                {dateTimeOf(tz, r.at)} · {r.kind === 'void' ? 'Voided' : `Refunded ${formatMoney(r.amount)}`} by {r.byName}: “{r.reason}”
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {refundOpen ? <RefundDialog sale={sale} onClose={() => setRefundOpen(false)} onDone={(m) => showToast(m)} /> : null}
      {printer.portal}
      {toast}
    </section>
  );
}

function RefundDialog({ sale, onClose, onDone }: { sale: SaleDetail; onClose: () => void; onDone: (msg: string) => void }) {
  const { shop, orgId, perms } = useShop();
  const qc = useQueryClient();
  const canRefund = perms.has('sales.refund');
  const canVoid = perms.has('sales.void') && sale.status === 'completed';
  const [kind, setKind] = useState<'refund' | 'void'>(canRefund ? 'refund' : 'void');
  const [whole, setWhole] = useState(true);
  const [qty, setQty] = useState<string[]>(() => sale.items.map(() => ''));
  const [reason, setReason] = useState('');
  // One idempotency key per dialog: a retry after a network error cannot refund twice.
  const [opId] = useState(newId);

  const qtyErrors = qty.map((v, i) => {
    if (!v) return null;
    if (!isQuantityString(v)) return 'Not a valid quantity';
    const line = sale.items[i];
    if (!line) return null;
    if (parseScaled(v, 3) > parseScaled(line.quantity, 3)) return 'More than sold';
    if (['piece', 'pack', 'dozen', 'carton'].includes(line.unit) && !/^\d+(\.0+)?$/.test(v)) return 'Whole units only';
    return null;
  });
  const anyPicked = qty.some((v) => v && parseScaled(v, 3) > 0n);
  const partial = kind === 'refund' && !whole;
  const preview = partial
    ? refundPreview(sale.items, qty)
    : sale.grandTotal;
  const valid =
    reason.trim().length >= 3 && (!partial || (anyPicked && qtyErrors.every((e) => !e)));

  const m = useMutation({
    mutationFn: () => {
      const body: RefundInput = { clientOperationId: opId, reason: reason.trim(), kind };
      if (partial) {
        body.items = sale.items
          .map((it, i) => ({ lineNo: it.lineNo, quantity: qty[i] ?? '' }))
          .filter((x) => x.quantity && parseScaled(x.quantity, 3) > 0n);
      }
      return shop.refund(sale.id, body);
    },
    onSuccess: (updated) => {
      qc.setQueryData([orgId, 'sale', sale.id], updated);
      void qc.invalidateQueries({ queryKey: [orgId, 'sales'] });
      void qc.invalidateQueries({ queryKey: [orgId, 'sales-summary'] });
      void qc.invalidateQueries({ queryKey: [orgId, 'dashboard'] });
      onDone(kind === 'void' ? 'Sale voided.' : 'Refund recorded.');
      onClose();
    },
  });

  return (
    <Dialog open title={`Refund or void ${sale.receiptNumber}`} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !m.isPending) m.mutate();
        }}
      >
        <fieldset className="stack plain-fieldset">
          <legend className="field-label">What happened?</legend>
          {canRefund ? (
            <label className="radio-card">
              <input type="radio" name="kind" checked={kind === 'refund'} onChange={() => setKind('refund')} />
              Refund · the customer returned goods; stock goes back in
            </label>
          ) : null}
          {perms.has('sales.void') ? (
            <label className="radio-card">
              <input type="radio" name="kind" disabled={!canVoid} checked={kind === 'void'} onChange={() => setKind('void')} />
              Void · the whole bill was a mistake (same day only)
            </label>
          ) : null}
        </fieldset>
        {kind === 'refund' ? (
          <>
            <label className="checkbox">
              <input type="checkbox" checked={whole} onChange={(e) => setWhole(e.target.checked)} />
              Refund the whole sale
            </label>
            {!whole ? (
              <div className="stack">
                {sale.items.map((it, i) => (
                  <label className="field" key={it.lineNo}>
                    <span>
                      {it.productName} <span className="hint">(sold {formatQuantity(it.quantity, it.unit)})</span>
                    </span>
                    <input
                      className="input"
                      inputMode="decimal"
                      placeholder="0"
                      value={qty[i] ?? ''}
                      aria-invalid={!!qtyErrors[i]}
                      onChange={(e) => setQty((q) => q.map((v, j) => (j === i ? e.target.value.trim() : v)))}
                    />
                    {qtyErrors[i] ? <span className="field-error">{qtyErrors[i]}</span> : null}
                  </label>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
        <label className="field">
          <span>Reason (required)</span>
          <textarea
            className="textarea"
            rows={2}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Customer returned an expired packet"
          />
        </label>
        <div className="banner warn small">
          Money back: about {formatMoney(preview)}, paid the way the customer paid (cash back from the drawer, or taken off
          their udhaar). The server calculates the final amount.
        </div>
        {m.isError ? (
          <div className="banner error" role="alert">
            {errorMessage(m.error)}
          </div>
        ) : null}
        <div className="dialog-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn danger" disabled={!valid || m.isPending}>
            {m.isPending ? 'Saving…' : kind === 'void' ? 'Void sale' : 'Record refund'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
