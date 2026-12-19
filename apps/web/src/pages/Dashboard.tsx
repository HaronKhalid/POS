import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import type { DashboardReport } from '../api/types';
import { useShop } from '../auth/session';
import { ColumnChart } from '../components/charts/charts';
import { Icon } from '../components/Icon';
import { Card, Empty, ErrorBanner, Kpi, Loading, PageHead, SaleStatusBadge, Segmented, initials } from '../components/ui';
import { addDays, ago, dayIn, fullDate, longDay, timeOf, weekdayShort } from '../lib/dates';
import { useStockBranch, useTz } from '../lib/hooks';
import { decimalSign, formatMoney, formatPct, formatQuantity } from '../lib/money';
import { useCsvExport } from './exportCsv';

type DayChoice = 'today' | 'yesterday' | 'pick';

export function DashboardPage() {
  const { shop, orgId, branchQuery, perms } = useShop();
  const tz = useTz();
  const today = dayIn(tz);
  const [choice, setChoice] = useState<DayChoice>('today');
  const [picked, setPicked] = useState(today);
  const date = choice === 'today' ? today : choice === 'yesterday' ? addDays(today, -1) : picked;

  const q = useQuery({
    queryKey: [orgId, 'dashboard', branchQuery, date],
    queryFn: () => shop.dashboard({ branchId: branchQuery, date }),
    refetchInterval: choice === 'today' ? 60_000 : false,
  });
  const exportCsv = useCsvExport();

  return (
    <>
      <PageHead
        eyebrow={choice === 'today' ? fullDate(tz) : longDay(date)}
        title="Dashboard"
        actions={
          <>
            <Segmented<DayChoice>
              label="Day"
              value={choice}
              onChange={setChoice}
              options={[
                { value: 'today', label: 'Today' },
                { value: 'yesterday', label: 'Yesterday' },
                { value: 'pick', label: 'Pick a day' },
              ]}
            />
            {choice === 'pick' ? (
              <input
                className="input"
                type="date"
                aria-label="Day"
                value={picked}
                max={today}
                onChange={(e) => e.target.value && setPicked(e.target.value)}
              />
            ) : null}
            <button
              type="button"
              className="btn"
              disabled={exportCsv.busy}
              onClick={() => void exportCsv.run({ fromDay: date, toDay: date }, branchQuery)}
            >
              {exportCsv.busy ? 'Exporting…' : 'Export'}
            </button>
          </>
        }
      />
      {exportCsv.error ? <ErrorBanner error={exportCsv.error} /> : null}
      {q.isPending ? <Loading /> : q.isError ? <ErrorBanner error={q.error} onRetry={() => void q.refetch()} /> : (
        <DashboardBody data={q.data} asOf={q.dataUpdatedAt} date={date} tz={tz} canInventory={perms.has('inventory.view')} />
      )}
    </>
  );
}

function DevicesBanner({ devices, now }: { devices: DashboardReport['devices']; now: number }) {
  if (!devices.length) return null;
  const online = devices.filter((d) => d.lastSeenAt && now - new Date(d.lastSeenAt).getTime() < 10 * 60_000);
  const hint = devices.find((d) => d.pendingHint);
  const stale = devices.filter((d) => !online.includes(d));
  return (
    <div className="banner">
      <Icon name="sync" />
      <span className="grow">
        <strong>
          {online.length} of {devices.length} {devices.length === 1 ? 'device' : 'devices'} online.
        </strong>{' '}
        {hint ? `${hint.name}: ${hint.pendingHint}. ` : ''}
        {stale.length ? `${stale.map((d) => `${d.name} last seen ${ago(d.lastSeenAt, new Date(now))}`).join(', ')}.` : ''}
      </span>
    </div>
  );
}

function DashboardBody({
  data,
  asOf,
  date,
  tz,
  canInventory,
}: {
  data: DashboardReport;
  /** When the data was fetched (ms), used as "now" for online/last-seen. */
  asOf: number;
  date: string;
  tz: string;
  canInventory: boolean;
}) {
  const lowTotal = data.lowStock.low + data.lowStock.out;
  const sign = decimalSign(data.compare.netSalesChangePct);
  const chart = data.last7Days.map((d) => ({
    key: d.date,
    label: d.date === date ? (date === dayIn(tz) ? 'Today' : weekdayShort(d.date)) : weekdayShort(d.date),
    fullLabel: longDay(d.date),
    value: d.netSales,
    accent: d.date === date,
  }));
  const lastKey = chart.at(-1)?.key;

  return (
    <>
      <DevicesBanner devices={data.devices} now={asOf} />
      <div className="kpis">
        <Kpi
          label="Net sales"
          value={formatMoney(data.netSales)}
          sub={
            data.compare.netSalesChangePct !== null ? (
              <span className={sign < 0 ? 'neg' : 'pos'}>
                {sign < 0 ? '▼' : '▲'} {formatPct(data.compare.netSalesChangePct, { signed: false }).replace('−', '')} {data.compare.label}
              </span>
            ) : (
              data.compare.label
            )
          }
        />
        <Kpi
          label="Bills"
          value={<span className="num">{data.bills.toLocaleString('en-US')}</span>}
          sub={`${data.refunds.count} ${data.refunds.count === 1 ? 'refund' : 'refunds'} · ${data.voids} ${data.voids === 1 ? 'void' : 'voids'}`}
        />
        <Kpi label="Average bill" value={formatMoney(data.avgBill)} sub={`Discounts given ${formatMoney(data.discounts)}`} />
        {data.grossProfit !== undefined ? (
          <Kpi label="Gross profit" badge="Owner only" value={formatMoney(data.grossProfit)} sub="At recorded purchase cost" />
        ) : (
          <Kpi label="Cash in drawer" value={formatMoney(data.cashInDrawer)} sub={`Udhaar to collect ${formatMoney(data.udhaarToCollect.amount)}`} />
        )}
        <Kpi
          label="Low stock"
          tone={lowTotal > 0 ? 'warn' : undefined}
          value={`${lowTotal} ${lowTotal === 1 ? 'item' : 'items'}`}
          sub={lowTotal > 0 ? <Link to="/products?tab=low">Review and reorder →</Link> : 'All stocked'}
        />
      </div>

      <div className="cols-2-1">
        <Card title="Net sales, last 7 days" action={<Link to="/analysis" className="small">Open sales analysis</Link>}>
          {chart.length ? (
            <ColumnChart title="Net sales, last 7 days" data={chart} labelKeys={lastKey ? [lastKey] : []} />
          ) : (
            <Empty>No sales yet.</Empty>
          )}
        </Card>
        <Card title="Salespeople" sub={longDay(date)} action={<Link to="/employees" className="small">All employees</Link>}>
          {data.salespeople.length === 0 ? (
            <Empty>No sales on this day.</Empty>
          ) : (
            <ul className="stack" aria-label="Salespeople">
              {data.salespeople.map((p) => (
                <li key={p.userId} className="person-row">
                  <span className="avatar" aria-hidden="true">
                    {initials(p.name)}
                  </span>
                  <span className="grow">
                    <strong>{p.name}</strong>
                    <span className="small muted block">{p.bills} bills</span>
                  </span>
                  <span className="num strong">{formatMoney(p.netSales, { currency: false })}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="cols-1-1">
        <Card title="Recent sales" action={<Link to="/sales" className="small">All sales</Link>} bodyless>
          {data.recentSales.length === 0 ? (
            <Empty>No sales yet.</Empty>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">Receipt</th>
                    <th scope="col">Time</th>
                    <th scope="col">Salesperson</th>
                    <th scope="col">Payment</th>
                    <th scope="col" className="num">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.recentSales.map((s) => (
                    <tr key={s.id}>
                      <td className="strong nowrap">
                        <Link to={`/sales?sale=${encodeURIComponent(s.id)}`}>{s.receiptNumber}</Link>
                      </td>
                      <td className="nowrap">{timeOf(tz, s.soldAt)}</td>
                      <td>{s.cashierName}</td>
                      <td>
                        {s.paymentLabel} {s.status !== 'completed' ? <SaleStatusBadge status={s.status} /> : null}
                      </td>
                      <td className="num strong nowrap">{formatMoney(s.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <RunningLow names={data.lowStock.names} total={lowTotal} enabled={canInventory} />
      </div>
    </>
  );
}

function RunningLow({ names, total, enabled }: { names: string[]; total: number; enabled: boolean }) {
  const { shop, orgId } = useShop();
  const stock = useStockBranch();
  const q = useQuery({
    queryKey: [orgId, 'inventory', stock.branchId, 'low'],
    queryFn: () => shop.inventory(stock.branchId as string, true),
    enabled: enabled && !!stock.branchId,
  });
  const rows = q.data?.slice(0, 6);
  return (
    <Card
      title="Running low"
      sub={stock.isFallback && stock.name ? `Stock at ${stock.name}` : undefined}
      action={<Link to="/products?tab=low" className="small">All {total} items</Link>}
      bodyless
    >
      {rows ? (
        rows.length === 0 ? (
          <Empty>Nothing is running low.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col">Product</th>
                  <th scope="col" className="num">
                    In stock
                  </th>
                  <th scope="col" className="num">
                    Minimum
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.productId}>
                    <td className="strong">{r.name}</td>
                    <td className={`num strong ${decimalSign(r.quantity) <= 0 ? 'neg' : 'warn-text'}`}>
                      {formatQuantity(r.quantity)}
                    </td>
                    <td className="num">{formatQuantity(r.minStock)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : names.length ? (
        <ul className="card-body">
          {names.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      ) : (
        <Empty>Nothing is running low.</Empty>
      )}
    </Card>
  );
}
