import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { errorMessage } from '../api/client';
import type { Organization, OrganizationPatch, SaleDetail } from '../api/types';
import { useShop } from '../auth/session';
import { ReceiptView, type PaperWidth } from '../components/Receipt';
import { Badge, Card, Empty, ErrorBanner, Loading, PageHead, Segmented, useToast } from '../components/ui';
import { ago } from '../lib/dates';
import { useBranches, useOrganization, useTz } from '../lib/hooks';

/** A clearly fake sale used only to preview the receipt layout. */
const SAMPLE_SALE: SaleDetail = {
  id: 'sample',
  branchId: 'sample',
  deviceId: 'sample',
  clientTransactionId: 'sample',
  receiptNumber: 'B01-D01-000001',
  cashierMembershipId: 'sample',
  cashierUserId: 'sample',
  cashierName: 'Sample cashier',
  status: 'completed',
  currencyCode: 'PKR',
  subtotal: '740.00',
  discountTotal: '0.00',
  taxTotal: '0.00',
  grandTotal: '740.00',
  paidTotal: '740.00',
  changeDue: '260.00',
  flags: [],
  soldAt: new Date().toISOString(),
  receivedAt: new Date().toISOString(),
  items: [
    sampleLine(1, 'Sample item A', '2', '250.00', '500.00'),
    sampleLine(2, 'Sample item B', '3', '80.00', '240.00'),
  ],
  payments: [{ method: 'cash', amount: '740.00', tendered: '1000.00' }],
};

function sampleLine(lineNo: number, name: string, quantity: string, unitPrice: string, total: string) {
  return {
    id: `l${lineNo}`,
    lineNo,
    productId: 'sample',
    productName: name,
    sku: null,
    barcode: null,
    unit: 'piece',
    quantity,
    unitPrice,
    catalogPrice: unitPrice,
    amountEntered: null,
    subtotal: total,
    discountAmount: '0.00',
    taxAmount: '0.00',
    lineTotal: total,
  };
}

export function ReceiptsPage() {
  const { perms } = useShop();
  const org = useOrganization();
  return (
    <>
      <PageHead title="Printers and receipts" eyebrow="What prints on every bill" />
      {perms.has('organization.settings.manage') ? (
        org.isPending ? (
          <Loading />
        ) : org.isError ? (
          <ErrorBanner error={org.error} onRetry={() => void org.refetch()} />
        ) : (
          <ReceiptSettings org={org.data} />
        )
      ) : null}
      {perms.has('devices.manage') ? <DevicesCard /> : null}
    </>
  );
}

function ReceiptSettings({ org }: { org: Organization }) {
  const { shop, orgId } = useShop();
  const qc = useQueryClient();
  const tz = useTz();
  const [toast, showToast] = useToast();
  const [width, setWidth] = useState<PaperWidth>('58');
  const [f, setF] = useState({
    address: org.address ?? '',
    phone: org.phone ?? '',
    receiptFooter: org.receiptFooter ?? 'Thank you! Please visit again.',
    cashierDiscountLimitPct: org.cashierDiscountLimitPct !== undefined ? String(org.cashierDiscountLimitPct) : '5',
  });
  const pctOk = /^(100|[1-9]?\d)(\.\d{1,2})?$/.test(f.cashierDiscountLimitPct.trim());
  const phoneOk = !f.phone.trim() || /^\+?[0-9][0-9 -]{6,19}$/.test(f.phone.trim());
  const supported = org.receiptFooter !== undefined;

  const m = useMutation({
    mutationFn: () => {
      const patch: OrganizationPatch = {
        address: f.address.trim() || null,
        phone: f.phone.trim() || null,
        receiptFooter: f.receiptFooter.trim(),
        cashierDiscountLimitPct: f.cashierDiscountLimitPct.trim(),
      };
      return shop.updateOrganization(patch);
    },
    onSuccess: (updated) => {
      qc.setQueryData([orgId, 'organization'], updated);
      showToast('Receipt settings saved. Phones pick them up on their next sync.');
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (pctOk && phoneOk && !m.isPending) m.mutate();
  }

  return (
    <div className="cols-main-side mb">
      <Card title="Receipt details" sub="Printed at the top and bottom of every receipt.">
        {!supported ? (
          <div className="banner warn small">
            The server does not support receipt settings yet (Milestone 4). Saving may fail until it is updated.
          </div>
        ) : null}
        <form className="stack" onSubmit={submit} noValidate>
          <label className="field">
            <span>Shop name</span>
            <input className="input" value={org.name} disabled />
            <span className="hint">Change it in Shop settings.</span>
          </label>
          <label className="field">
            <span>Address</span>
            <input className="input" maxLength={300} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
          </label>
          <label className="field">
            <span>Phone</span>
            <input className="input" type="tel" maxLength={20} aria-invalid={!phoneOk} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
            {!phoneOk ? <span className="field-error">Enter a phone number like 042 1234567</span> : null}
          </label>
          <label className="field">
            <span>Footer message</span>
            <input className="input" maxLength={200} value={f.receiptFooter} onChange={(e) => setF({ ...f, receiptFooter: e.target.value })} />
          </label>
          <label className="field">
            <span>
              Cashier discount limit <span className="hint">(% of the bill; above this the sale is flagged for review)</span>
            </span>
            <input
              className="input"
              inputMode="decimal"
              aria-invalid={!pctOk}
              value={f.cashierDiscountLimitPct}
              onChange={(e) => setF({ ...f, cashierDiscountLimitPct: e.target.value.trim() })}
            />
            {!pctOk ? <span className="field-error">Enter a percentage from 0 to 100</span> : null}
          </label>
          {m.isError ? (
            <div className="banner error" role="alert">
              {errorMessage(m.error)}
            </div>
          ) : null}
          <div>
            <button type="submit" className="btn primary" disabled={!pctOk || !phoneOk || m.isPending}>
              {m.isPending ? 'Saving…' : 'Save receipt settings'}
            </button>
          </div>
        </form>
      </Card>
      <Card title="Preview" action={<Segmented<PaperWidth> label="Paper width" value={width} onChange={setWidth} options={[{ value: '58', label: '58 mm' }, { value: '80', label: '80 mm' }]} />}>
        <ReceiptView
          sale={SAMPLE_SALE}
          tz={tz}
          width={width}
          shop={{ name: org.name, address: f.address, phone: f.phone, footer: f.receiptFooter }}
        />
        <p className="small muted">Sample bill for layout only.</p>
      </Card>
      {toast}
    </div>
  );
}

function DevicesCard() {
  const { shop, orgId } = useShop();
  const branches = useBranches().data ?? [];
  const q = useQuery({ queryKey: [orgId, 'devices'], queryFn: () => shop.devices() });
  const branchName = new Map(branches.map((b) => [b.id, b.name]));
  return (
    <Card
      title="Phones and printers"
      sub="Receipt printers (Bluetooth, 58 or 80 mm) are paired on each phone in the app. Register a new phone from the app's owner sign-in."
      bodyless
    >
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorBanner error={q.error} onRetry={() => void q.refetch()} />
      ) : q.data.length === 0 ? (
        <Empty>No phones registered yet.</Empty>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Phone</th>
                <th scope="col">Branch</th>
                <th scope="col">Last seen</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {q.data.map((d) => (
                <tr key={d.id}>
                  <td className="strong">
                    {d.name} <span className="muted small">D{String(d.code).padStart(2, '0')}</span>
                  </td>
                  <td>{branchName.get(d.branchId) ?? '—'}</td>
                  <td>{ago(d.lastSeenAt)}</td>
                  <td>{d.revokedAt ? <Badge tone="neutral">Revoked</Badge> : <Badge tone="ok">Active</Badge>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
