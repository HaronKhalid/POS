import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { DEMO_MODE } from './api/instance';
import { contentSecurityPolicy } from '../vite.config';
import { BRANCH, baseRoutes, json, renderApp } from './test/renderApp';

const OWNER_PERMS = [
  'sales.view_own', 'sales.view_all', 'sales.refund', 'sales.void', 'reports.view_sales', 'reports.view_profit',
  'products.view', 'products.create', 'products.update', 'prices.update', 'inventory.view', 'inventory.adjust', 'purchases.manage',
  'employees.manage', 'employees.invite', 'organization.settings.manage', 'branches.manage', 'devices.manage', 'subscription.manage',
];
const MANAGER_PERMS = ['sales.view_own', 'sales.view_branch', 'sales.refund', 'reports.view_sales', 'products.view', 'inventory.view', 'employees.manage', 'employees.invite'];

const dashboard = (withProfit: boolean) => ({
  netSales: '48750.00',
  bills: 132,
  avgBill: '369.00',
  discounts: '1240.00',
  refunds: { count: 2, amount: '315.00' },
  voids: 1,
  ...(withProfit ? { grossProfit: '9420.00' } : {}),
  compare: { label: 'vs last Tuesday', netSalesChangePct: '12.0' },
  cashInDrawer: '41310.00',
  udhaarToCollect: { amount: '8690.00', customers: 14 },
  last7Days: [
    { date: '2026-12-13', netSales: '38000.00' },
    { date: '2026-12-14', netSales: '48750.00' },
  ],
  lowStock: { low: 13, out: 1, names: ['Test Milk'] },
  topProducts: [],
  recentSales: [
    { id: 'sale-1', receiptNumber: 'B01-D01-000123', soldAt: '2026-12-14T15:30:00Z', cashierName: 'Test Cashier', paymentLabel: 'Cash', status: 'completed', total: '740.00' },
  ],
  salespeople: [{ userId: 'u2', name: 'Test Cashier', bills: 58, netSales: '21430.00' }],
  devices: [{ deviceId: 'd1', name: 'Counter 1', lastSeenAt: new Date().toISOString(), pendingHint: null }],
});

const inventoryLow = [{ productId: 'p1', name: 'Test Milk', unit: 'piece', status: 'active', minStock: '24.000', quantity: '4.000', low: true }];

describe('sign-in', () => {
  it('shows the sign-in page when there is no session, then signs in with the cookie flow', async () => {
    const user = userEvent.setup();
    let signedIn = false;
    const { calls } = renderApp({
      ...baseRoutes(OWNER_PERMS),
      'POST /auth/web/refresh': () => (signedIn ? json({ accessToken: 'AT', expiresIn: 900 }) : json({ error: { code: 'U', message: 'no' } }, 401)),
      'POST /auth/web/login': () => {
        signedIn = true;
        return json({ accessToken: 'AT', expiresIn: 900 });
      },
      'GET /org/reports/dashboard': () => json(dashboard(true)),
      'GET /org/inventory': () => json(inventoryLow),
    });
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Email'), 'owner@example.com');
    await user.type(screen.getByLabelText('Password'), 'secret123');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    const login = calls.find((c) => c.path === '/auth/web/login')!;
    expect(login.body).toEqual({ email: 'owner@example.com', password: 'secret123' });
    expect(login.init.credentials).toBe('include');
  });

  it('shows the server message on a wrong password', async () => {
    const user = userEvent.setup();
    renderApp({
      'POST /auth/web/refresh': () => json({ error: { code: 'U', message: 'no' } }, 401),
      'POST /auth/web/login': () => json({ error: { code: 'INVALID', message: 'Invalid email or password' } }, 401),
    });
    await user.type(await screen.findByLabelText('Email'), 'a@b.co');
    await user.type(screen.getByLabelText('Password'), 'wrongpass');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });
});

describe('dashboard and permission gating', () => {
  it('owner sees KPIs, gross profit and every nav item', async () => {
    renderApp(
      {
        ...baseRoutes(OWNER_PERMS),
        'GET /org/reports/dashboard': () => json(dashboard(true)),
        'GET /org/inventory': () => json(inventoryLow),
      },
      '/dashboard',
    );
    expect(await screen.findByText('PKR 48,750')).toBeInTheDocument();
    expect(screen.getByText('PKR 9,420')).toBeInTheDocument();
    expect(screen.getByText('14 items')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'B01-D01-000123' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Sections' });
    expect(within(nav).getByRole('link', { name: /Subscription/ })).toBeInTheDocument();
    expect(await screen.findByRole('cell', { name: 'Test Milk' })).toBeInTheDocument();
  });

  it('manager without profit permission never sees profit, settings or subscription', async () => {
    renderApp(
      {
        ...baseRoutes(MANAGER_PERMS, 'manager'),
        'GET /org/reports/dashboard': () => json(dashboard(false)),
        'GET /org/inventory': () => json(inventoryLow),
      },
      '/dashboard',
    );
    expect(await screen.findByText('PKR 48,750')).toBeInTheDocument();
    expect(screen.queryByText('Gross profit')).not.toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Sections' });
    expect(within(nav).queryByRole('link', { name: /Shop settings/ })).not.toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: /Subscription/ })).not.toBeInTheDocument();
  });

  it('blocks a page the member cannot use', async () => {
    renderApp({ ...baseRoutes(MANAGER_PERMS, 'manager') }, '/subscription');
    expect(await screen.findByText(/You do not have access to this page/)).toBeInTheDocument();
  });
});

describe('sales refund', () => {
  const saleDetail = {
    id: 'sale-1', branchId: BRANCH, deviceId: 'd1', clientTransactionId: 'ct', receiptNumber: 'B01-D01-000123',
    cashierMembershipId: 'm2', cashierUserId: 'u2', status: 'completed', currencyCode: 'PKR',
    subtotal: '740.00', discountTotal: '0.00', taxTotal: '0.00', grandTotal: '740.00', paidTotal: '740.00', changeDue: '260.00',
    flags: [], soldAt: '2026-12-14T15:30:00Z', receivedAt: '2026-12-14T15:30:20Z',
    items: [
      { id: 'i1', lineNo: 1, productId: 'p1', productName: 'Test Milk 1L', sku: null, barcode: null, unit: 'piece', quantity: '2.000', unitPrice: '250.00', catalogPrice: '250.00', amountEntered: null, subtotal: '500.00', discountAmount: '0.00', taxAmount: '0.00', lineTotal: '500.00' },
      { id: 'i2', lineNo: 2, productId: 'p2', productName: 'Test Biscuits', sku: null, barcode: null, unit: 'pack', quantity: '3.000', unitPrice: '80.00', catalogPrice: '80.00', amountEntered: null, subtotal: '240.00', discountAmount: '0.00', taxAmount: '0.00', lineTotal: '240.00' },
    ],
    payments: [{ method: 'cash', amount: '740.00', tendered: '1000.00' }],
    refunds: [],
  };

  it('requires a reason, then posts an idempotent refund', async () => {
    const user = userEvent.setup();
    const { calls } = renderApp(
      {
        ...baseRoutes(OWNER_PERMS),
        'GET /org/members': () => json([]),
        'GET /org/sales': () => json({ items: [{ ...saleDetail, items: undefined }], nextBefore: null }),
        'GET /org/sales/summary': () => json({ count: 1, grandTotal: '740.00', discountTotal: '0.00', cash: '740.00', flagged: 0 }),
        'GET /org/sales/sale-1': () => json(saleDetail),
        'POST /org/sales/sale-1/refund': () =>
          json({ ...saleDetail, status: 'refunded', refunds: [{ id: 'r1', kind: 'refund', amount: '740.00', reason: 'Expired', byName: 'Test Owner', at: '2026-12-14T16:00:00Z' }] }),
      },
      '/sales?sale=sale-1',
    );
    expect(await screen.findByText('Cash 1,000 · change 260')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Refund or void' }));
    const submit = await screen.findByRole('button', { name: 'Record refund' });
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText('Reason (required)'), 'Ex');
    expect(submit).toBeDisabled();
    await user.type(screen.getByLabelText('Reason (required)'), 'pired');
    expect(screen.getByText(/about PKR 740/)).toBeInTheDocument();
    await user.click(submit);
    await waitFor(() => expect(calls.some((c) => c.path === '/org/sales/sale-1/refund')).toBe(true));
    const post = calls.find((c) => c.path === '/org/sales/sale-1/refund')!;
    expect(post.body).toMatchObject({ kind: 'refund', reason: 'Expired' });
    expect((post.body as { clientOperationId: string }).clientOperationId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText(/Refunded PKR 740 by Test Owner/)).toBeInTheDocument();
  });

  it('partial refund previews the prorated amount and sends only chosen lines', async () => {
    const user = userEvent.setup();
    const { calls } = renderApp(
      {
        ...baseRoutes(OWNER_PERMS),
        'GET /org/members': () => json([]),
        'GET /org/sales': () => json({ items: [], nextBefore: null }),
        'GET /org/sales/summary': () => json({ count: 0, grandTotal: '0.00', discountTotal: '0.00', cash: '0.00', flagged: 0 }),
        'GET /org/sales/sale-1': () => json(saleDetail),
        'POST /org/sales/sale-1/refund': () => json({ ...saleDetail, status: 'partially_refunded' }),
      },
      '/sales?sale=sale-1',
    );
    await user.click(await screen.findByRole('button', { name: 'Refund or void' }));
    await user.click(screen.getByLabelText('Refund the whole sale'));
    await user.type(screen.getByLabelText(/Test Biscuits/), '1');
    await user.type(screen.getByLabelText('Reason (required)'), 'Broken pack');
    expect(screen.getByText(/about PKR 80/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Record refund' }));
    await waitFor(() => expect(calls.some((c) => c.path === '/org/sales/sale-1/refund')).toBe(true));
    expect(calls.find((c) => c.path === '/org/sales/sale-1/refund')!.body).toMatchObject({ items: [{ lineNo: 2, quantity: '1' }] });
  });
});

describe('employees', () => {
  it('builds the role matrix from GET /roles', async () => {
    renderApp(
      {
        ...baseRoutes(OWNER_PERMS),
        'GET /org/members': () =>
          json([
            { membershipId: 'm2', userId: 'u2', fullName: 'Test Cashier', email: null, phone: '+923331234448', roleKey: 'cashier', status: 'active', allBranches: false, hasPin: true, pinLocked: false, branchIds: [BRANCH], createdAt: '2026-01-01T00:00:00Z' },
          ]),
        'GET /org/roles': () =>
          json([
            { key: 'owner', name: 'Owner', permissions: ['sales.view_all', 'reports.view_profit', 'sales.create'], assignable: false },
            { key: 'cashier', name: 'Cashier', permissions: ['sales.create', 'sales.view_own'], assignable: true },
          ]),
      },
      '/employees',
    );
    expect(await screen.findByText('Test Cashier')).toBeInTheDocument();
    expect(screen.getByText('0333 •••• 448')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'Main Bazaar' })).toBeInTheDocument();
    const row = (await screen.findByRole('rowheader', { name: 'See profit and cost' })).closest('tr')!;
    expect(within(row).getByRole('img', { name: 'Yes' })).toBeInTheDocument();
    expect(within(row).getByRole('img', { name: 'No' })).toBeInTheDocument();
    expect(screen.getByText('Own only')).toBeInTheDocument();
  });
});

describe('build safety', () => {
  it('demo mode is off unless VITE_DEMO=1 in dev', () => {
    expect(DEMO_MODE).toBe(false);
  });
  it('CSP is strict: no inline or eval, API origin allowed', () => {
    const csp = contentSecurityPolicy('https://api.example.com/api/v1');
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain('connect-src \'self\' https://api.example.com');
    expect(csp).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(csp).toContain('upgrade-insecure-requests');
  });
});
