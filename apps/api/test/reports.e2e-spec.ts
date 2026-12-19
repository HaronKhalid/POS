import { randomUUID } from 'node:crypto';
import {
  karachiToday,
  milkSale,
  putCustomer,
  setupShop,
  uploadSales,
  type Shop,
} from './support/shop.js';
import { bearer, createTestApp, type TestApp } from './support/test-app.js';

describe('Reports, settings and the discount limit (e2e)', () => {
  let t: TestApp;
  let shop: Shop;
  let other: Shop;
  let evil: string;
  const today = karachiToday();
  const dayStart = new Date(`${today}T00:00:00+05:00`).toISOString();
  const dayEnd = new Date(
    new Date(`${today}T00:00:00+05:00`).getTime() + 86_400_000,
  ).toISOString();

  const get = (path: string, query: object, token = shop.owner.accessToken) =>
    t.http().get(shop.org(path)).query(query).set(bearer(token));

  beforeAll(async () => {
    t = await createTestApp();
    shop = await setupShop(t, 'reports');
    other = await setupShop(t, 'reports-other');
    evil = (
      await t
        .http()
        .post(shop.org('/products'))
        .set(bearer(shop.owner.accessToken))
        .send({
          name: '=HYPERLINK("http://evil.example","x")',
          unit: 'piece',
          sellingPrice: '100',
        })
        .expect(201)
    ).body.id;
    const { id: customer } = await putCustomer(t, shop, { name: 'Reported' });
    // Today: 2 milk cash (500), 1 milk udhaar (250), 1 evil (100) cash; one void; one refund of 1 milk.
    const results = await uploadSales(t, shop, [
      milkSale(shop, 2),
      milkSale(shop, 1, [
        { method: 'udhaar', amount: '250', customerId: customer },
      ]),
      {
        ...milkSale(shop, 1),
        items: [{ productId: evil, quantity: '1', unitPrice: '100' }],
        payments: [{ method: 'cash', amount: '100', tendered: '100' }],
        totals: {
          subtotal: '100',
          discountTotal: '0',
          taxTotal: '0',
          grandTotal: '100',
          paidTotal: '100',
          changeDue: '0',
        },
      },
      milkSale(shop, 4),
    ]);
    expect(results.every((r) => r.status === 'accepted')).toBe(true);
    const refund = (saleId: string, body: object) =>
      t
        .http()
        .post(shop.org(`/sales/${saleId}/refund`))
        .set(bearer(shop.owner.accessToken))
        .send({ clientOperationId: randomUUID(), reason: 'test', ...body })
        .expect(200);
    await refund(results[3].saleId!, { kind: 'void' });
    await refund(results[0].saleId!, {
      kind: 'refund',
      items: [{ lineNo: 1, quantity: '1' }],
    });
  });
  afterAll(async () => {
    await t.close();
  });

  it('dashboard: net of refunds, voids apart, profit only for reports.view_profit', async () => {
    const res = await get('/reports/dashboard', { date: today }).expect(200);
    expect(res.body).toMatchObject({
      date: today,
      netSales: '600.00', // 500 + 250 + 100 − 250 refunded
      bills: 3,
      avgBill: '200.00',
      discounts: '0.00',
      refunds: { count: 1, amount: '250.00' },
      voids: 1,
      grossProfit: '200.00', // milk: 2 × (250 − 200); evil has no cost
      profitIncomplete: true,
      compare: { label: expect.stringMatching(/^vs last \w+day$/) },
      cashInDrawer: '350.00', // 500 + 100 + 1000 − 1000 voided − 250 refunded
      udhaarToCollect: { amount: '250.00', customers: 1 },
    });
    expect(res.body.last7Days).toHaveLength(7);
    expect(res.body.last7Days[6]).toEqual({ date: today, netSales: '600.00' });
    expect(res.body.topProducts[0]).toMatchObject({
      productId: shop.milk,
      quantity: '2.000',
      netSales: '500.00',
    });
    expect(res.body.recentSales).toHaveLength(4);
    expect(
      res.body.recentSales.map((s: { paymentLabel: string }) => s.paymentLabel),
    ).toContain('Udhaar');
    expect(res.body.salespeople).toEqual([
      expect.objectContaining({
        name: 'reports Cashier',
        bills: 3,
        netSales: '600.00',
      }),
    ]);
    expect(res.body.devices[0]).toMatchObject({
      name: 'Counter',
      pendingHint: null,
    });

    const manager = await get(
      '/reports/dashboard',
      { date: today },
      shop.manager.token,
    ).expect(200);
    expect(manager.body.netSales).toBe('600.00');
    expect(manager.body).not.toHaveProperty('grossProfit');
    await get('/reports/dashboard', { date: today }, shop.cashier.token).expect(
      403,
    );
    await get('/reports/dashboard', {
      branchId: other.owner.mainBranchId,
    }).expect(404);
  });

  it('sales analysis by period, hour, category, payment and salesperson', async () => {
    const res = await get('/reports/sales', {
      from: dayStart,
      to: dayEnd,
    }).expect(200);
    expect(res.body).toMatchObject({
      grossSales: '850.00',
      discounts: '0.00',
      returns: { amount: '250.00', count: 1 },
      netSales: '600.00',
      bills: 3,
      avgBill: '200.00',
      grossProfit: '200.00',
      grossMarginPct: '33.3',
      perDay: [{ date: today, netSales: '600.00' }],
      cashVsUdhaar: { cash: '350.00', udhaar: '250.00' },
      byCategory: [
        { categoryId: null, name: 'Uncategorised', netSales: '600.00' },
      ],
    });
    expect(res.body.byHour).toHaveLength(24);
    expect(res.body.bySalesperson[0]).toMatchObject({
      role: 'cashier',
      bills: 3,
      voids: 1,
    });
    expect(res.body.topProducts[0]).toHaveProperty('grossProfit');
    const manager = await get(
      '/reports/sales',
      { from: dayStart, to: dayEnd },
      shop.manager.token,
    ).expect(200);
    expect(manager.body).not.toHaveProperty('grossProfit');
    expect(manager.body.topProducts[0]).not.toHaveProperty('grossProfit');
    await get('/reports/sales', { from: dayEnd, to: dayStart }).expect(400);
    await get('/reports/sales', {
      from: '2020-01-01T00:00:00Z',
      to: '2026-01-01T00:00:00Z',
    }).expect(400);
  });

  it('CSV export: one row per line, formula injection neutralised, cost only with profit permission', async () => {
    const res = await get('/reports/sales.csv', { from: dayStart, to: dayEnd })
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.on('data', (c: Buffer) => (data += c.toString('utf8')));
        r.on('end', () => cb(null, data));
      })
      .expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/attachment/);
    const text = res.body as string;
    const lines = text.trim().split('\r\n');
    expect(lines[0].replace('\uFEFF', '')).toMatch(/^Date,Time,Receipt,Status/);
    expect(lines[0]).toMatch(/Gross profit$/);
    expect(lines).toHaveLength(5); // header + 4 sale lines (void included with its status)
    expect(text).toContain(`"'=HYPERLINK(""http://evil.example"",""x"")"`);
    expect(text).not.toMatch(/,=HYPERLINK/);
    expect(text).toContain(',voided,');

    const manager = await get(
      '/reports/sales.csv',
      { from: dayStart, to: dayEnd },
      shop.manager.token,
    )
      .buffer(true)
      .parse((r, cb) => {
        let data = '';
        r.on('data', (c: Buffer) => (data += c.toString('utf8')));
        r.on('end', () => cb(null, data));
      })
      .expect(200);
    expect((manager.body as string).split('\r\n')[0]).not.toMatch(/cost/i);
    await get(
      '/reports/sales.csv',
      { from: dayStart, to: dayEnd },
      shop.cashier.token,
    ).expect(403);
  });

  it('inventory summary: stock value at cost only with profit permission', async () => {
    const owner = await get('/inventory/summary', {
      branchId: shop.owner.mainBranchId,
    }).expect(200);
    // milk: 100 − 2 − 1 + 1 returned = 98 × 200 + sugar 50 × 140 = 26600
    expect(owner.body).toEqual({
      stockValueAtCost: '26600.00',
      low: 0,
      out: 1,
    });
    const manager = await get(
      '/inventory/summary',
      {},
      shop.manager.token,
    ).expect(200);
    expect(manager.body).toEqual({ low: 0, out: 1 });
    await get('/inventory/summary', {
      branchId: other.owner.mainBranchId,
    }).expect(404);
  });

  it('settings: receipt fields and discount limit, returned to the device; flags over-limit discounts', async () => {
    await t
      .http()
      .patch(shop.org(''))
      .set(bearer(shop.manager.token))
      .send({ receiptFooter: 'x' })
      .expect(403);
    await t
      .http()
      .patch(shop.org(''))
      .set(bearer(shop.owner.accessToken))
      .send({ cashierDiscountLimitPct: '101' })
      .expect(400);
    const res = await t
      .http()
      .patch(shop.org(''))
      .set(bearer(shop.owner.accessToken))
      .send({
        address: 'Shop 4, Main Bazaar',
        phone: '042-35761234',
        receiptFooter: 'Shukriya!',
        cashierDiscountLimitPct: '10',
      })
      .expect(200);
    expect(res.body).toMatchObject({
      phone: '+924235761234',
      cashierDiscountLimitPct: '10.00',
    });
    const device = await t
      .http()
      .get('/api/v1/device')
      .set('x-device-key', shop.deviceKey)
      .expect(200);
    expect(device.body.organization).toMatchObject({
      address: 'Shop 4, Main Bazaar',
      receiptFooter: 'Shukriya!',
      cashierDiscountLimitPct: '10.00',
    });

    // Managers have sales.discount and sales.discount_unlimited; cashiers have neither.
    const discounted = (cashierMembershipId: string, discount: string) => {
      const total = `${1000 - Number(discount)}`;
      return {
        ...milkSale(shop, 4),
        cashierMembershipId,
        items: [
          {
            productId: shop.milk,
            quantity: '4',
            unitPrice: '250',
            discountAmount: discount,
          },
        ],
        payments: [{ method: 'cash', amount: total, tendered: total }],
        totals: {
          subtotal: '1000',
          discountTotal: discount,
          taxTotal: '0',
          grandTotal: total,
          paidTotal: total,
          changeDue: '0',
        },
      };
    };
    const [withinLimit, cashierAny, managerBig] = await uploadSales(t, shop, [
      discounted(shop.manager.membershipId, '100'),
      discounted(shop.cashier.membershipId, '10'),
      discounted(shop.manager.membershipId, '300'),
    ]);
    expect(withinLimit.flags).toEqual([]);
    expect(cashierAny.flags).toEqual([
      'discount_not_permitted',
      'discount_over_limit',
    ]);
    expect(managerBig.flags).toEqual([]); // managers have sales.discount_unlimited
  });
});
