import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { SalesReport } from '../api/types';
import { useShop } from '../auth/session';
import { AreaChart, BarList, ColumnChart } from '../components/charts/charts';
import { Card, Empty, ErrorBanner, Kpi, Loading, PageHead } from '../components/ui';
import { PRESET_LABEL, dayMonth, hourLabel, longDay, presetRange, rangeToQuery, type DayRange, type RangePreset } from '../lib/dates';
import { useBranches, useCategories, useTz } from '../lib/hooks';
import { decimalSign, formatMoney, formatPct, formatQuantity, toPaisa } from '../lib/money';
import { useCsvExport } from './exportCsv';

const PRESETS: RangePreset[] = ['7d', '30d', '90d'];

/** a / b as a percentage with one decimal, in integers ("2.5"). */
export function sharePct(a: string, b: string): string | null {
  const pa = toPaisa(a);
  const pb = toPaisa(b);
  if (pb <= 0n) return null;
  const tenths = (pa * 2000n + pb) / (2n * pb); // round half up of pa*1000/pb
  return `${tenths / 10n}.${tenths % 10n}`;
}

export function SalesAnalysisPage() {
  const { shop, orgId, branchQuery, branchId } = useShop();
  const tz = useTz();
  const branches = useBranches().data;
  const categories = useCategories().data ?? [];
  const [preset, setPreset] = useState<RangePreset | 'custom'>('30d');
  const [custom, setCustom] = useState<DayRange>(() => presetRange(tz, '30d'));
  const [cashier, setCashier] = useState('');
  const [category, setCategory] = useState('');
  const range = preset === 'custom' ? custom : presetRange(tz, preset);
  const query = {
    ...rangeToQuery(tz, range),
    ...(branchQuery ? { branchId: branchQuery } : {}),
    ...(cashier ? { cashierUserId: cashier } : {}),
    ...(category ? { categoryId: category } : {}),
  };
  const q = useQuery({
    queryKey: [orgId, 'report-sales', query],
    queryFn: () => shop.salesReport(query),
    placeholderData: keepPreviousData,
  });
  const exportCsv = useCsvExport();
  const branchName = branches?.find((b) => b.id === branchId)?.name ?? 'All branches';

  return (
    <>
      <PageHead
        eyebrow={`${branchName} · ${longDay(range.fromDay)} to ${longDay(range.toDay)}`}
        title="Sales analysis"
        actions={
          <>
            <select
              className="select"
              aria-label="Date range"
              value={preset}
              onChange={(e) => setPreset(e.target.value as RangePreset | 'custom')}
            >
              {PRESETS.map((p) => (
                <option key={p} value={p}>
                  {PRESET_LABEL[p]}
                </option>
              ))}
              <option value="custom">Custom…</option>
            </select>
            {preset === 'custom' ? (
              <>
                <input
                  className="input"
                  type="date"
                  aria-label="From"
                  value={custom.fromDay}
                  max={custom.toDay}
                  onChange={(e) => e.target.value && setCustom((c) => ({ ...c, fromDay: e.target.value }))}
                />
                <input
                  className="input"
                  type="date"
                  aria-label="To"
                  value={custom.toDay}
                  min={custom.fromDay}
                  onChange={(e) => e.target.value && setCustom((c) => ({ ...c, toDay: e.target.value }))}
                />
              </>
            ) : null}
            <select className="select" aria-label="Salesperson" value={cashier} onChange={(e) => setCashier(e.target.value)}>
              <option value="">All salespeople</option>
              {(q.data?.bySalesperson ?? []).map((p) => (
                <option key={p.userId} value={p.userId}>
                  {p.name}
                </option>
              ))}
            </select>
            <select className="select" aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {categories
                .filter((c) => c.status === 'active')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
            <button
              type="button"
              className="btn primary"
              disabled={exportCsv.busy}
              onClick={() =>
                void exportCsv.run(range, branchQuery, {
                  ...(cashier ? { cashierUserId: cashier } : {}),
                  ...(category ? { categoryId: category } : {}),
                })
              }
            >
              {exportCsv.busy ? 'Exporting…' : 'Export CSV'}
            </button>
          </>
        }
      />
      {exportCsv.error ? <ErrorBanner error={exportCsv.error} /> : null}
      {q.isPending ? (
        <Loading />
      ) : q.isError ? (
        <ErrorBanner error={q.error} onRetry={() => void q.refetch()} />
      ) : (
        <div className={q.isPlaceholderData ? 'refetching' : undefined}>
          <AnalysisBody r={q.data} />
        </div>
      )}
    </>
  );
}

function AnalysisBody({ r }: { r: SalesReport }) {
  const sign = decimalSign(r.compare.netSalesChangePct);
  const discountShare = sharePct(r.discounts, r.grossSales);
  const byHour = [...r.byHour].sort((a, b) => a.hour - b.hour);
  const topHours = [...byHour]
    .sort((a, b) => (toPaisa(b.avgNetSales) > toPaisa(a.avgNetSales) ? 1 : -1))
    .slice(0, 2)
    .filter((h) => decimalSign(h.avgNetSales) > 0)
    .map((h) => h.hour);
  const showProfit = r.topProducts.some((p) => p.grossProfit !== undefined);

  return (
    <>
      <div className="kpis">
        <Kpi label="Gross sales" value={formatMoney(r.grossSales)} sub={`${r.bills.toLocaleString('en-US')} bills`} />
        <Kpi label="Discounts" value={formatMoney(r.discounts)} sub={discountShare ? `${discountShare}% of gross` : undefined} />
        <Kpi label="Returns" value={formatMoney(r.returns.amount)} sub={`${r.returns.count} ${r.returns.count === 1 ? 'refund' : 'refunds'}`} />
        <Kpi
          label="Net sales"
          value={formatMoney(r.netSales)}
          sub={
            r.compare.netSalesChangePct !== null ? (
              <span className={sign < 0 ? 'neg' : 'pos'}>
                {sign < 0 ? '▼' : '▲'} {formatPct(r.compare.netSalesChangePct, { signed: false }).replace('−', '')} vs previous period
              </span>
            ) : undefined
          }
        />
        {r.grossProfit !== undefined ? (
          <Kpi
            label="Gross profit"
            badge="Owner only"
            value={formatMoney(r.grossProfit)}
            sub={r.grossMarginPct ? `${r.grossMarginPct}% margin, at recorded cost` : 'At recorded cost'}
          />
        ) : null}
      </div>
      <p className="small muted">
        Net sales = gross sales − discounts − returns.
        {r.grossProfit !== undefined
          ? ' Gross profit uses the purchase cost recorded for each item; it is not net profit, which also needs your expenses.'
          : ''}
      </p>

      <Card title="Net sales per day" action={r.busiestWeekday ? <span className="small muted">{r.busiestWeekday}s are your busiest day</span> : undefined} className="mb">
        {r.perDay.length ? (
          <AreaChart
            title="Net sales per day"
            data={r.perDay.map((d) => ({ key: d.date, label: dayMonth(d.date), fullLabel: longDay(d.date), value: d.netSales }))}
          />
        ) : (
          <Empty>No sales in this period.</Empty>
        )}
      </Card>

      <div className="cols-1-1">
        <Card title="Net sales by category (PKR)">
          {r.byCategory.length ? (
            <BarList
              title="Net sales by category"
              rows={r.byCategory.map((c) => ({ key: c.categoryId ?? 'none', label: c.name, value: c.netSales }))}
            />
          ) : (
            <Empty>No sales in this period.</Empty>
          )}
        </Card>
        <Card title="Busy hours" action={<span className="small muted">Average per day</span>}>
          {byHour.length ? (
            <ColumnChart
              title="Average net sales by hour of day"
              valueHeader="Average net sales"
              height={180}
              tickLabelEvery={3}
              data={byHour.map((h) => ({
                key: String(h.hour),
                label: hourLabel(h.hour),
                fullLabel: `${hourLabel(h.hour)}–${hourLabel((h.hour + 1) % 24)}`,
                value: h.avgNetSales,
                accent: topHours.includes(h.hour),
              }))}
            />
          ) : (
            <Empty>No sales in this period.</Empty>
          )}
        </Card>
      </div>

      <div className="cols-1-1">
        <Card title="Top products" bodyless>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col" className="num">Sold</th>
                  <th scope="col" className="num">Net sales</th>
                  {showProfit ? <th scope="col" className="num">Gross profit</th> : null}
                </tr>
              </thead>
              <tbody>
                {r.topProducts.map((p) => (
                  <tr key={p.productId}>
                    <td className="strong">{p.name}</td>
                    <td className="num">{formatQuantity(p.quantity, p.unit === 'piece' ? undefined : p.unit)}</td>
                    <td className="num strong">{formatMoney(p.netSales, { currency: false })}</td>
                    {showProfit ? <td className="num">{formatMoney(p.grossProfit, { currency: false })}</td> : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.topProducts.length === 0 ? <Empty>No sales in this period.</Empty> : null}
        </Card>
        <Card title="By salesperson" bodyless>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col" className="num">Bills</th>
                  <th scope="col" className="num">Net sales</th>
                  <th scope="col" className="num">Avg bill</th>
                  <th scope="col" className="num">Discounts</th>
                  <th scope="col" className="num">Voids</th>
                </tr>
              </thead>
              <tbody>
                {r.bySalesperson.map((p) => (
                  <tr key={p.userId}>
                    <td>
                      <span className="strong">{p.name}</span>
                      <span className="block small muted">{p.role}</span>
                    </td>
                    <td className="num">{p.bills.toLocaleString('en-US')}</td>
                    <td className="num strong">{formatMoney(p.netSales, { currency: false })}</td>
                    <td className="num">{formatMoney(p.avgBill, { currency: false })}</td>
                    <td className="num">{formatMoney(p.discounts, { currency: false })}</td>
                    <td className="num">{p.voids}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {r.bySalesperson.length === 0 ? <Empty>No sales in this period.</Empty> : null}
        </Card>
      </div>
      <p className="small muted">
        Cash {formatMoney(r.cashVsUdhaar.cash)} · Udhaar {formatMoney(r.cashVsUdhaar.udhaar)}
      </p>
    </>
  );
}
