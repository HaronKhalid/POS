/**
 * DEMO MODE ONLY (vite dev with VITE_DEMO=1). Never bundled in production builds: it is loaded via a
 * dynamic import inside an `import.meta.env.DEV` branch (src/api/instance.ts).
 *
 * A fake `fetch` that answers the web portal's API calls with clearly fake sample data shaped like
 * docs/api/*.md and m4-contract.md, so the UI can be viewed without the backend. State lives in
 * memory and resets on reload.
 */
import type {
  Branch,
  Category,
  DashboardReport,
  Device,
  Member,
  Organization,
  Product,
  Role,
  SaleDetail,
  SaleListItem,
  SalesReport,
  StockBalance,
  StockMovement,
} from '../api/types';
import { fromPaisa, parseScaled, formatScaled, toPaisa } from '../lib/money';

// ---------------------------------------------------------------- seeded random

let seed = 20261219;
function rand(): number {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
}
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)] as T;
const id = (prefix: string, n: number) =>
  `${prefix.padEnd(8, '0').slice(0, 8)}-0000-4000-8000-${String(n).padStart(12, '0')}`;

// ---------------------------------------------------------------- fixtures

const ORG_ID = id('0a0a0a0a', 1);
const NOW = new Date();

const org: Organization = {
  id: ORG_ID,
  name: 'Demo Store (sample data)',
  currencyCode: 'PKR',
  timezone: 'Asia/Karachi',
  status: 'active',
  createdAt: '2026-01-01T00:00:00Z',
  address: 'Sample address, Demo Town',
  phone: '0300 0000000',
  receiptFooter: 'Thank you! Please visit again.',
  cashierDiscountLimitPct: '5',
};

const branches: Branch[] = [
  { id: id('b1', 1), code: 1, name: 'Demo Branch A', address: 'Sample Street 1', phone: null, status: 'active', createdAt: '2026-01-01T00:00:00Z' },
  { id: id('b1', 2), code: 2, name: 'Demo Branch B', address: 'Sample Street 2', phone: null, status: 'active', createdAt: '2026-03-01T00:00:00Z' },
];

const ROLE_PERMS: Record<string, string[]> = {
  owner: [
    'sales.create', 'sales.view_own', 'sales.discount', 'sales.view_branch', 'sales.view_all', 'sales.void', 'sales.refund',
    'products.view', 'products.create', 'products.update', 'prices.update', 'inventory.view', 'inventory.adjust',
    'purchases.manage', 'customers.view', 'customers.manage', 'customers.credit_limit', 'cash.view', 'cash.record', 'cash.close',
    'expenses.manage', 'reports.view_sales', 'reports.view_profit', 'employees.invite', 'employees.manage', 'devices.manage',
    'branches.manage', 'subscription.manage', 'organization.settings.manage',
  ],
  manager: [
    'sales.create', 'sales.view_own', 'sales.view_branch', 'sales.discount', 'sales.void', 'sales.refund', 'products.view',
    'products.create', 'products.update', 'prices.update', 'inventory.view', 'inventory.adjust', 'purchases.manage',
    'customers.view', 'customers.manage', 'customers.credit_limit', 'cash.view', 'cash.record', 'cash.close', 'expenses.manage',
    'reports.view_sales', 'employees.invite', 'employees.manage', 'devices.manage',
  ],
  cashier: ['sales.create', 'sales.view_own', 'products.view', 'inventory.view', 'customers.view', 'customers.manage', 'cash.record_counter'],
};
const roles: Role[] = [
  { key: 'owner', name: 'Owner', permissions: ROLE_PERMS.owner!, assignable: false },
  { key: 'manager', name: 'Manager', permissions: ROLE_PERMS.manager!, assignable: true },
  { key: 'cashier', name: 'Cashier', permissions: ROLE_PERMS.cashier!, assignable: true },
];

const OWNER_USER = id('u0', 1);
const members: Member[] = [
  member(1, 'Demo Owner', 'owner', null, true, []),
  member(2, 'Demo Manager', 'manager', '+923000000002', false, [branches[0]!.id]),
  member(3, 'Demo Cashier One', 'cashier', '+923000000003', false, [branches[0]!.id]),
  member(4, 'Demo Cashier Two', 'cashier', '+923000000004', false, [branches[0]!.id]),
  member(5, 'Demo Cashier Three', 'cashier', '+923000000005', false, [branches[1]!.id]),
];
function member(n: number, fullName: string, roleKey: string, phone: string | null, allBranches: boolean, branchIds: string[]): Member {
  return {
    membershipId: id('m0', n),
    userId: n === 1 ? OWNER_USER : id('u0', n),
    fullName,
    email: n === 1 ? 'owner@example.com' : null,
    phone,
    roleKey,
    status: 'active',
    allBranches,
    hasPin: true,
    pinLocked: false,
    branchIds,
    createdAt: '2026-01-01T00:00:00Z',
  };
}
const sellers = members.slice(1, 4);

const categories: Category[] = ['Grocery', 'Dairy', 'Tea and drinks', 'Biscuits and snacks', 'Cleaning', 'Spices'].map(
  (name, i) => ({ id: id('c0', i + 1), name, status: 'active', syncSeq: i + 1 }),
);

const PRODUCT_SEED: [string, number, string, string, string, string | null][] = [
  // name, category index, unit, cost, price, minStock
  ['Sample Milk 1L', 1, 'piece', '228.00', '250.00', '24.000'],
  ['Sample Biscuits', 3, 'pack', '66.00', '80.00', '20.000'],
  ['Sample Tea 190g', 2, 'pack', '368.00', '420.00', '20.000'],
  ['Sample Sugar (loose)', 0, 'kg', '148.00', '160.00', '20.000'],
  ['Sample Detergent 500g', 4, 'pack', '345.00', '390.00', '10.000'],
  ['Sample Spice Mix', 5, 'pack', '112.00', '130.00', '10.000'],
  ['Sample Cooking Oil 1L', 0, 'piece', '555.00', '610.00', '12.000'],
  ['Sample Water 1.5L', 2, 'piece', '82.00', '100.00', '24.000'],
  ['Sample Rice (loose)', 0, 'kg', '290.00', '320.00', '25.000'],
  ['Sample Yogurt 500g', 1, 'piece', '140.00', '160.00', '10.000'],
  ['Sample Soap', 4, 'piece', '95.00', '115.00', '12.000'],
  ['Sample Juice 250ml', 2, 'piece', '45.00', '60.00', '24.000'],
];

const products: Product[] = PRODUCT_SEED.map(([name, cat, unit, cost, price, min], i) => ({
  id: id('p0', i + 1),
  name,
  sku: `DEMO-${String(i + 1).padStart(3, '0')}`,
  categoryId: categories[cat]!.id,
  unit: unit as Product['unit'],
  decimalQuantity: unit === 'kg',
  sellingPrice: price,
  wholesalePrice: null,
  purchaseCost: cost,
  minStock: min,
  status: 'active',
  version: 1,
  barcodes: unit === 'kg' ? [] : [`200000000${String(i + 1).padStart(3, '0')}${(i * 7) % 10}`],
  syncSeq: i + 1,
  updatedAt: '2026-12-01T00:00:00Z',
}));

/** quantity in thousandths per branch:product */
const stock = new Map<string, bigint>();
const movements: StockMovement[] = [];
let movementSeq = 1;
for (const b of branches) {
  products.forEach((p, i) => {
    const q = BigInt([4, 86, 9, 7500, 32, 54, 6, 0, 40000, 18, 25, 60][i] ?? 10) * (p.unit === 'kg' ? 1n : 1000n);
    stock.set(`${b.id}:${p.id}`, q);
    movements.push({
      id: id('mv', movementSeq++),
      productId: p.id,
      productName: p.name,
      type: 'opening',
      quantityDelta: formatScaled(q > 0n ? q : 1000n, 3),
      quantityAfter: formatScaled(q, 3),
      unitCost: p.purchaseCost ?? null,
      sourceType: 'adjustment',
      sourceId: id('ad', movementSeq),
      reason: 'Opening stock (sample)',
      actorUserId: OWNER_USER,
      createdAt: '2026-12-01T09:00:00Z',
    });
  });
}

// Sales over the last 30 days, newest first.
const sales: SaleDetail[] = [];
(() => {
  let n = 1;
  for (let day = 29; day >= 0; day--) {
    const count = 6 + Math.floor(rand() * 8);
    for (let k = 0; k < count; k++) {
      const at = new Date(NOW.getTime() - day * 86_400_000);
      at.setUTCHours(3 + Math.floor(rand() * 15), Math.floor(rand() * 60), 0, 0);
      if (at > NOW) continue;
      const seller = pick(sellers);
      const lines = 1 + Math.floor(rand() * 4);
      const items = Array.from({ length: lines }, (_, li) => {
        const p = pick(products);
        const qty = p.unit === 'kg' ? `${1 + Math.floor(rand() * 3)}.${pick(['000', '500', '250'])}` : String(1 + Math.floor(rand() * 4));
        const sub = (toPaisa(p.sellingPrice) * parseScaled(qty, 3) + 500n) / 1000n;
        return {
          id: id('si', n * 10 + li),
          lineNo: li + 1,
          productId: p.id,
          productName: p.name,
          sku: p.sku,
          barcode: p.barcodes[0] ?? null,
          unit: p.unit,
          quantity: formatScaled(parseScaled(qty, 3), 3),
          unitPrice: p.sellingPrice,
          catalogPrice: p.sellingPrice,
          unitCost: p.purchaseCost ?? null,
          amountEntered: null,
          subtotal: fromPaisa(sub),
          discountAmount: '0.00',
          taxAmount: '0.00',
          lineTotal: fromPaisa(sub),
        };
      });
      const total = items.reduce((a, it) => a + toPaisa(it.lineTotal), 0n);
      const tendered = ((total + 9999n) / 10000n) * 10000n;
      const branch = seller.branchIds[0] ?? branches[0]!.id;
      sales.push({
        id: id('5a', n),
        branchId: branch,
        deviceId: id('d0', sellers.indexOf(seller) + 1),
        clientTransactionId: id('ct', n),
        receiptNumber: `B01-D0${sellers.indexOf(seller) + 1}-${String(n).padStart(6, '0')}`,
        cashierMembershipId: seller.membershipId,
        cashierUserId: seller.userId,
        status: rand() < 0.02 ? 'voided' : 'completed',
        currencyCode: 'PKR',
        subtotal: fromPaisa(total),
        discountTotal: '0.00',
        taxTotal: '0.00',
        grandTotal: fromPaisa(total),
        paidTotal: fromPaisa(total),
        changeDue: fromPaisa(tendered - total),
        flags: rand() < 0.04 ? ['price_mismatch'] : [],
        soldAt: at.toISOString(),
        receivedAt: new Date(at.getTime() + 20_000).toISOString(),
        items,
        payments: [{ method: 'cash', amount: fromPaisa(total), tendered: fromPaisa(tendered) }],
        refunds: [],
      });
      n++;
    }
  }
  sales.sort((a, b) => (a.soldAt < b.soldAt ? 1 : -1));
})();

const devices: Device[] = sellers.map((s, i) => ({
  id: id('d0', i + 1),
  branchId: s.branchIds[0] ?? branches[0]!.id,
  code: i + 1,
  name: `Demo counter ${i + 1}`,
  lastSeenAt: new Date(NOW.getTime() - (i === 1 ? 6 : 1) * 60_000).toISOString(),
  revokedAt: null,
  createdAt: '2026-01-01T00:00:00Z',
}));

// ---------------------------------------------------------------- helpers

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const fail = (status: number, message: string) =>
  json({ error: { code: `HTTP_${status}`, message, requestId: 'demo' } }, status);

const tzDay = (iso: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: org.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
const tzHour = (iso: string) =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: org.timezone, hour: '2-digit', hourCycle: 'h23' }).format(new Date(iso)));

const nameOf = (userId: string) => members.find((m) => m.userId === userId)?.fullName ?? 'Unknown';
const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);
const netOf = (s: SaleDetail) =>
  s.status === 'voided' ? 0n : toPaisa(s.grandTotal) - sum((s.refunds ?? []).filter((r) => r.kind === 'refund').map((r) => toPaisa(r.amount)));

function inRange(s: SaleDetail, q: URLSearchParams) {
  const from = q.get('from');
  const to = q.get('to');
  const branchId = q.get('branchId');
  if (from && new Date(s.soldAt) < new Date(from)) return false;
  if (to && new Date(s.soldAt) >= new Date(to)) return false;
  if (branchId && s.branchId !== branchId) return false;
  if (q.get('cashierUserId') && s.cashierUserId !== q.get('cashierUserId')) return false;
  return true;
}

const listItem = (s: SaleDetail): SaleListItem => ({
  id: s.id,
  receiptNumber: s.receiptNumber,
  branchId: s.branchId,
  deviceId: s.deviceId,
  cashierUserId: s.cashierUserId,
  status: s.status,
  grandTotal: s.grandTotal,
  flags: s.flags,
  soldAt: s.soldAt,
  receivedAt: s.receivedAt,
});

function balances(branchId: string, lowOnly: boolean): StockBalance[] {
  return products
    .filter((p) => p.status === 'active')
    .map((p) => {
      const q = stock.get(`${branchId}:${p.id}`) ?? 0n;
      const low = p.minStock !== null && q <= parseScaled(p.minStock, 3);
      return { productId: p.id, name: p.name, unit: p.unit, status: p.status, minStock: p.minStock, quantity: formatScaled(q, 3), low, avgCost: p.purchaseCost ?? null };
    })
    .filter((b) => !lowOnly || b.low);
}

function dashboard(q: URLSearchParams): DashboardReport {
  const date = q.get('date') ?? tzDay(NOW.toISOString());
  const branchId = q.get('branchId');
  const scoped = sales.filter((s) => !branchId || s.branchId === branchId);
  const today = scoped.filter((s) => tzDay(s.soldAt) === date);
  const completed = today.filter((s) => s.status !== 'voided');
  const net = sum(completed.map(netOf));
  const bills = completed.length;
  const days: { date: string; netSales: string }[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(new Date(`${date}T12:00:00Z`).getTime() - i * 86_400_000).toISOString().slice(0, 10);
    days.push({ date: d, netSales: fromPaisa(sum(scoped.filter((s) => tzDay(s.soldAt) === d).map(netOf))) });
  }
  const lowList = balances(branchId ?? branches[0]!.id, true);
  const people = new Map<string, { bills: number; net: bigint }>();
  for (const s of completed) {
    const p = people.get(s.cashierUserId) ?? { bills: 0, net: 0n };
    p.bills++;
    p.net += netOf(s);
    people.set(s.cashierUserId, p);
  }
  const cost = sum(completed.flatMap((s) => s.items.map((it) => (toPaisa(it.unitCost ?? '0') * parseScaled(it.quantity, 3)) / 1000n)));
  return {
    netSales: fromPaisa(net),
    bills,
    avgBill: fromPaisa(bills ? net / BigInt(bills) : 0n),
    discounts: '0.00',
    refunds: { count: today.filter((s) => s.refunds?.length).length, amount: '0.00' },
    voids: today.filter((s) => s.status === 'voided').length,
    grossProfit: fromPaisa(net - cost),
    compare: { label: 'vs same day last week', netSalesChangePct: '12.0' },
    cashInDrawer: fromPaisa(net),
    udhaarToCollect: { amount: '0.00', customers: 0 },
    last7Days: days,
    lowStock: { low: lowList.filter((b) => parseScaled(b.quantity, 3) > 0n).length, out: lowList.filter((b) => parseScaled(b.quantity, 3) <= 0n).length, names: lowList.slice(0, 5).map((b) => b.name) },
    topProducts: [],
    recentSales: today.slice(0, 6).map((s) => ({
      id: s.id,
      receiptNumber: s.receiptNumber,
      soldAt: s.soldAt,
      cashierName: nameOf(s.cashierUserId),
      paymentLabel: 'Cash',
      status: s.status,
      total: s.grandTotal,
    })),
    salespeople: [...people.entries()]
      .map(([userId, p]) => ({ userId, name: nameOf(userId), bills: p.bills, netSales: fromPaisa(p.net) }))
      .sort((a, b) => (toPaisa(b.netSales) > toPaisa(a.netSales) ? 1 : -1)),
    devices: devices.map((d, i) => ({ deviceId: d.id, name: d.name, lastSeenAt: d.lastSeenAt, pendingHint: i === 1 ? '2 sales waiting to sync' : null })),
  };
}

function salesReport(q: URLSearchParams): SalesReport {
  const categoryId = q.get('categoryId');
  const scoped = sales.filter((s) => inRange(s, q) && s.status !== 'voided');
  const lines = scoped.flatMap((s) =>
    s.items
      .filter((it) => !categoryId || products.find((p) => p.id === it.productId)?.categoryId === categoryId)
      .map((it) => ({ s, it })),
  );
  const gross = sum(lines.map(({ it }) => toPaisa(it.lineTotal)));
  const cost = sum(lines.map(({ it }) => (toPaisa(it.unitCost ?? '0') * parseScaled(it.quantity, 3)) / 1000n));
  const refunds = scoped.flatMap((s) => (s.refunds ?? []).filter((r) => r.kind === 'refund'));
  const returns = sum(refunds.map((r) => toPaisa(r.amount)));
  const net = gross - returns;
  const bills = new Set(lines.map(({ s }) => s.id)).size;
  const perDayMap = new Map<string, bigint>();
  const byCat = new Map<string, bigint>();
  const byHour = new Map<number, bigint>();
  const byProduct = new Map<string, { qty: bigint; net: bigint; cost: bigint; unit: string; name: string }>();
  const byPerson = new Map<string, { bills: Set<string>; net: bigint }>();
  for (const { s, it } of lines) {
    const amt = toPaisa(it.lineTotal);
    const d = tzDay(s.soldAt);
    perDayMap.set(d, (perDayMap.get(d) ?? 0n) + amt);
    const cat = products.find((p) => p.id === it.productId)?.categoryId ?? 'none';
    byCat.set(cat, (byCat.get(cat) ?? 0n) + amt);
    const h = tzHour(s.soldAt);
    byHour.set(h, (byHour.get(h) ?? 0n) + amt);
    const bp = byProduct.get(it.productId) ?? { qty: 0n, net: 0n, cost: 0n, unit: it.unit, name: it.productName };
    bp.qty += parseScaled(it.quantity, 3);
    bp.net += amt;
    bp.cost += (toPaisa(it.unitCost ?? '0') * parseScaled(it.quantity, 3)) / 1000n;
    byProduct.set(it.productId, bp);
    const pp = byPerson.get(s.cashierUserId) ?? { bills: new Set<string>(), net: 0n };
    pp.bills.add(s.id);
    pp.net += amt;
    byPerson.set(s.cashierUserId, pp);
  }
  const from = q.get('from') ?? NOW.toISOString();
  const to = q.get('to') ?? NOW.toISOString();
  const perDay: { date: string; netSales: string }[] = [];
  for (let t = new Date(from).getTime() + 12 * 3_600_000; t < new Date(to).getTime(); t += 86_400_000) {
    const d = tzDay(new Date(t).toISOString());
    perDay.push({ date: d, netSales: fromPaisa(perDayMap.get(d) ?? 0n) });
  }
  const dayCount = BigInt(Math.max(1, perDay.length));
  return {
    grossSales: fromPaisa(gross),
    discounts: '0.00',
    returns: { amount: fromPaisa(returns), count: refunds.length },
    netSales: fromPaisa(net),
    bills,
    avgBill: fromPaisa(bills ? net / BigInt(bills) : 0n),
    grossProfit: fromPaisa(net - cost),
    grossMarginPct: gross > 0n ? `${((net - cost) * 1000n) / gross / 10n}.${(((net - cost) * 1000n) / gross) % 10n}` : '0.0',
    compare: { netSalesChangePct: '9.0' },
    perDay,
    busiestWeekday: 'Saturday',
    byCategory: [...byCat.entries()]
      .map(([cid, v]) => ({ categoryId: cid, name: categories.find((c) => c.id === cid)?.name ?? 'Other', netSales: fromPaisa(v) }))
      .sort((a, b) => (toPaisa(b.netSales) > toPaisa(a.netSales) ? 1 : -1)),
    byHour: Array.from({ length: 16 }, (_, i) => i + 8).map((hour) => ({ hour, avgNetSales: fromPaisa((byHour.get(hour) ?? 0n) / dayCount) })),
    cashVsUdhaar: { cash: fromPaisa(net), udhaar: '0.00' },
    topProducts: [...byProduct.entries()]
      .map(([productId, v]) => ({ productId, name: v.name, quantity: formatScaled(v.qty, 3), unit: v.unit, netSales: fromPaisa(v.net), grossProfit: fromPaisa(v.net - v.cost) }))
      .sort((a, b) => (toPaisa(b.netSales) > toPaisa(a.netSales) ? 1 : -1))
      .slice(0, 10),
    bySalesperson: [...byPerson.entries()].map(([userId, v]) => ({
      userId,
      name: nameOf(userId),
      role: members.find((m) => m.userId === userId)?.roleKey === 'manager' ? 'Manager' : 'Cashier',
      bills: v.bills.size,
      netSales: fromPaisa(v.net),
      avgBill: fromPaisa(v.bills.size ? v.net / BigInt(v.bills.size) : 0n),
      discounts: '0.00',
      voids: 0,
    })),
  };
}

// ---------------------------------------------------------------- router

export function createDemoFetch(baseUrl: string) {
  // Start signed in so the sample shop opens straight away; "Sign out" shows the sign-in page.
  let signedIn = true;
  let n = 1000;
  const base = new URL(baseUrl).pathname.replace(/\/+$/, '');

  return async function demoFetch(input: string, init: RequestInit = {}): Promise<Response> {
    await new Promise((r) => setTimeout(r, 120));
    const url = new URL(input);
    const path = url.pathname.slice(base.length);
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
    const q = url.searchParams;
    const token = () => json({ accessToken: `demo-token-${++n}`, expiresIn: 900 });

    if (path === '/auth/web/login' || path === '/auth/register') {
      signedIn = true;
      return path === '/auth/register' ? json({ accessToken: 'x', expiresIn: 900, refreshToken: 'x' }, 201) : token();
    }
    if (path === '/auth/web/refresh') return signedIn ? token() : fail(401, 'No session');
    if (path === '/auth/web/logout') {
      signedIn = false;
      return new Response(null, { status: 204 });
    }
    if (!signedIn) return fail(401, 'Unauthorized');
    if (path === '/auth/me') {
      return json({
        user: { id: OWNER_USER, email: 'owner@example.com', fullName: 'Demo Owner', phone: null },
        memberships: [
          {
            membershipId: members[0]!.membershipId,
            organization: { id: ORG_ID, name: org.name },
            role: { key: 'owner', name: 'Owner' },
            permissions: ROLE_PERMS.owner,
            allBranches: true,
            branchIds: [],
            hasPin: true,
          },
        ],
      });
    }

    const prefix = `/organizations/${ORG_ID}`;
    if (!path.startsWith(prefix)) return fail(404, 'Not found');
    const p = path.slice(prefix.length);
    let m: RegExpExecArray | null;

    if (p === '' && method === 'GET') return json(org);
    if (p === '' && method === 'PATCH') {
      Object.assign(org, body);
      return json(org);
    }
    if (p === '/branches' && method === 'GET') return json(branches);
    if (p === '/branches' && method === 'POST') {
      const b: Branch = { id: id('b1', branches.length + 1), code: branches.length + 1, name: String(body.name), address: (body.address as string) ?? null, phone: (body.phone as string) ?? null, status: 'active', createdAt: new Date().toISOString() };
      branches.push(b);
      return json(b, 201);
    }
    if ((m = /^\/branches\/([^/]+)$/.exec(p)) && method === 'PATCH') {
      const b = branches.find((x) => x.id === m![1]);
      if (!b) return fail(404, 'Branch not found');
      Object.assign(b, body);
      return json(b);
    }
    if (p === '/devices') return json(devices);
    if (p === '/roles') return json(roles);
    if (p === '/members' && method === 'GET') return json(members);
    if (p === '/members' && method === 'POST') {
      const mm = member(members.length + 1, String(body.fullName), String(body.roleKey), (body.phone as string) ?? null, !!body.allBranches, (body.branchIds as string[]) ?? []);
      members.push(mm);
      return json(mm, 201);
    }
    if ((m = /^\/members\/([^/]+)$/.exec(p)) && method === 'PATCH') {
      const mm = members.find((x) => x.membershipId === m![1]);
      if (!mm) return fail(404, 'Member not found');
      const { pin: _pin, ...rest } = body;
      Object.assign(mm, rest);
      return json(mm);
    }
    if (p === '/categories' && method === 'GET') return json(categories);
    if (p === '/categories' && method === 'POST') {
      if (categories.some((c) => c.name.toLowerCase() === String(body.name).toLowerCase())) return fail(409, 'A category with this name already exists');
      const c: Category = { id: id('c0', categories.length + 1), name: String(body.name), status: 'active', syncSeq: ++n };
      categories.push(c);
      return json(c, 201);
    }
    if ((m = /^\/categories\/([^/]+)$/.exec(p)) && method === 'PATCH') {
      const c = categories.find((x) => x.id === m![1]);
      if (!c) return fail(404, 'Category not found');
      Object.assign(c, body);
      return json(c);
    }
    if (p === '/products' && method === 'GET') {
      const term = (q.get('q') ?? '').toLowerCase();
      const status = q.get('status') ?? 'active';
      const items = products
        .filter((x) => status === 'all' || x.status === status)
        .filter((x) => !q.get('categoryId') || x.categoryId === q.get('categoryId'))
        .filter((x) => !term || x.name.toLowerCase().includes(term) || x.sku?.toLowerCase() === term || x.barcodes.includes(term))
        .sort((a, b) => a.name.localeCompare(b.name));
      return json({ items, nextCursor: null });
    }
    if (p === '/products' && method === 'POST') {
      const unit = body.unit as Product['unit'];
      const prod: Product = {
        id: id('p0', products.length + 1),
        name: String(body.name),
        sku: (body.sku as string) ?? null,
        categoryId: (body.categoryId as string) ?? null,
        unit,
        decimalQuantity: ['kg', 'g', 'litre', 'ml', 'metre'].includes(unit),
        sellingPrice: String(body.sellingPrice),
        wholesalePrice: null,
        purchaseCost: (body.purchaseCost as string) ?? null,
        minStock: (body.minStock as string) ?? null,
        status: 'active',
        version: 1,
        barcodes: (body.barcodes as string[]) ?? [],
        syncSeq: ++n,
        updatedAt: new Date().toISOString(),
      };
      products.push(prod);
      return json(prod, 201);
    }
    if ((m = /^\/products\/([^/]+)$/.exec(p)) && method === 'PATCH') {
      const prod = products.find((x) => x.id === m![1]);
      if (!prod) return fail(404, 'Product not found');
      if (body.version !== undefined && body.version !== prod.version) return fail(409, 'This product was changed by someone else');
      const { version: _v, ...rest } = body;
      Object.assign(prod, rest, { version: prod.version + 1, updatedAt: new Date().toISOString() });
      prod.decimalQuantity = ['kg', 'g', 'litre', 'ml', 'metre'].includes(prod.unit);
      return json(prod);
    }
    if (p === '/inventory') return json(balances(q.get('branchId') ?? branches[0]!.id, q.get('lowOnly') === 'true'));
    if (p === '/inventory/summary') {
      const b = balances(q.get('branchId') ?? branches[0]!.id, false);
      return json({ stockValueAtCost: '3200000.00', low: b.filter((x) => x.low && parseScaled(x.quantity, 3) > 0n).length, out: b.filter((x) => parseScaled(x.quantity, 3) <= 0n).length });
    }
    if (p === '/inventory/movements') {
      const items = movements.filter((x) => !q.get('productId') || x.productId === q.get('productId')).slice().reverse();
      return json({ items: items.slice(0, 50), nextBefore: null });
    }
    if (p === '/inventory/adjustments' && method === 'POST') {
      const branchId = String(body.branchId);
      const items = body.items as { productId: string; type: string; quantity: string; reason?: string; unitCost?: string }[];
      const out = items.map((it) => {
        const key = `${branchId}:${it.productId}`;
        const after = (stock.get(key) ?? 0n) + parseScaled(it.quantity, 3);
        stock.set(key, after);
        movements.push({
          id: id('mv', movementSeq++),
          productId: it.productId,
          productName: products.find((x) => x.id === it.productId)?.name ?? '?',
          type: it.type as StockMovement['type'],
          quantityDelta: formatScaled(parseScaled(it.quantity, 3), 3),
          quantityAfter: formatScaled(after, 3),
          unitCost: it.unitCost ?? null,
          sourceType: 'adjustment',
          sourceId: String(body.clientOperationId),
          reason: it.reason ?? (body.note as string) ?? null,
          actorUserId: OWNER_USER,
          createdAt: new Date().toISOString(),
        });
        return { productId: it.productId, quantityAfter: formatScaled(after, 3) };
      });
      return json({ adjustmentId: id('ad', ++n), items: out }, 201);
    }
    if (p === '/sales' && method === 'GET') {
      let list = sales.filter((s) => inRange(s, q));
      if (q.get('flagged') === 'true') list = list.filter((s) => s.flags.length);
      const before = q.get('before');
      if (before) list = list.slice(list.findIndex((s) => s.id === before) + 1);
      const limit = Number(q.get('limit') ?? 50);
      const page = list.slice(0, limit);
      return json({ items: page.map(listItem), nextBefore: list.length > limit ? (page.at(-1)?.id ?? null) : null });
    }
    if (p === '/sales/summary') {
      const list = sales.filter((s) => inRange(s, q) && s.status !== 'voided');
      const total = fromPaisa(sum(list.map((s) => toPaisa(s.grandTotal))));
      return json({ count: list.length, grandTotal: total, discountTotal: '0.00', cash: total, flagged: list.filter((s) => s.flags.length).length });
    }
    if ((m = /^\/sales\/([^/]+)$/.exec(p))) {
      const s = sales.find((x) => x.id === m![1]);
      return s ? json(s) : fail(404, 'Sale not found');
    }
    if ((m = /^\/sales\/([^/]+)\/refund$/.exec(p)) && method === 'POST') {
      const s = sales.find((x) => x.id === m![1]);
      if (!s) return fail(404, 'Sale not found');
      const kind = body.kind as 'refund' | 'void';
      const items = body.items as { lineNo: number; quantity: string }[] | undefined;
      let amount = toPaisa(s.grandTotal);
      if (kind === 'refund' && items?.length) {
        amount = sum(
          items.map((x) => {
            const line = s.items.find((l) => l.lineNo === x.lineNo)!;
            return (toPaisa(line.lineTotal) * parseScaled(x.quantity, 3) * 2n + parseScaled(line.quantity, 3)) / (2n * parseScaled(line.quantity, 3));
          }),
        );
      }
      s.refunds = [...(s.refunds ?? []), { id: id('rf', ++n), kind, amount: fromPaisa(amount), reason: String(body.reason), byName: 'Demo Owner', at: new Date().toISOString() }];
      s.status = kind === 'void' ? 'voided' : items?.length ? 'partially_refunded' : 'refunded';
      return json(s);
    }
    if (p === '/reports/dashboard') return json(dashboard(q));
    if (p === '/reports/sales') return json(salesReport(q));
    if (p === '/reports/sales.csv') {
      const rows = sales.filter((s) => inRange(s, q)).flatMap((s) => s.items.map((it) => [s.receiptNumber, s.soldAt, it.productName, it.quantity, it.lineTotal]));
      const csv = ['receipt,soldAt,product,quantity,lineTotal', ...rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))].join('\r\n');
      return new Response(csv, { status: 200, headers: { 'Content-Type': 'text/csv' } });
    }
    return fail(404, `Demo mode has no fixture for ${method} ${p}`);
  };
}
