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

describe('Cash book and day close (e2e)', () => {
  let t: TestApp;
  let shop: Shop;
  let other: Shop;
  const today = karachiToday();

  const cashEntry = (
    body: Record<string, unknown>,
    token = shop.owner.accessToken,
    s = shop,
  ) =>
    t
      .http()
      .post(s.org('/cash-entries'))
      .set(bearer(token))
      .send({
        id: randomUUID(),
        branchId: s.owner.mainBranchId,
        direction: 'out',
        type: 'expense',
        source: 'drawer',
        occurredAt: new Date().toISOString(),
        ...body,
      });
  const book = async (date: string, token = shop.owner.accessToken) =>
    (
      await t
        .http()
        .get(shop.org('/cash-book'))
        .query({ branchId: shop.owner.mainBranchId, date })
        .set(bearer(token))
        .expect(200)
    ).body;
  const close = (
    body: Record<string, unknown>,
    token = shop.owner.accessToken,
  ) =>
    t
      .http()
      .post(shop.org('/day-closes'))
      .set(bearer(token))
      .send({
        id: randomUUID(),
        branchId: shop.owner.mainBranchId,
        denominations: {},
        leftInDrawer: '0',
        ...body,
      });

  beforeAll(async () => {
    t = await createTestApp();
    shop = await setupShop(t, 'cash');
    other = await setupShop(t, 'cash-other');
  });
  afterAll(async () => {
    await t.close();
  });

  it('records money in/out once per id; a cashier entry is flagged; bad shapes are 400', async () => {
    const body = { id: randomUUID(), amount: '30', category: 'electricity' };
    const a = await cashEntry(body).expect(201);
    expect(a.body).toMatchObject({ status: 'accepted', flags: [] });
    const b = await cashEntry({ ...body, occurredAt: undefined }).expect(400);
    expect(b.body.error.code).toBe('BAD_REQUEST');
    const fixed = {
      id: randomUUID(),
      amount: '200',
      direction: 'in',
      type: 'owner_added',
      occurredAt: new Date().toISOString(),
    };
    await cashEntry(fixed).expect(201);
    expect((await cashEntry(fixed).expect(201)).body.status).toBe('duplicate');
    await cashEntry({ ...fixed, amount: '201' }).expect(409);

    const c = await cashEntry(
      { type: 'other_out', amount: '20' },
      shop.cashier.token,
    ).expect(201);
    expect(c.body.flags).toEqual(['cashier_entry']);
    await cashEntry({
      type: 'supplier_payment',
      supplierName: 'Nestle wala',
      amount: '1000',
      source: 'bank',
    }).expect(201);

    await cashEntry({ direction: 'in', type: 'expense', amount: '1' }).expect(
      400,
    );
    await cashEntry({ type: 'rent', amount: '1' }).expect(400);
    await cashEntry({
      type: 'other_out',
      category: 'rent',
      amount: '1',
    }).expect(400);
    await cashEntry({ amount: '0' }).expect(400);
  });

  it('computes the day: sales, udhaar, entries, bank excluded', async () => {
    const { id: customer } = await putCustomer(t, shop, { name: 'Naveed' });
    const results = await uploadSales(t, shop, [
      milkSale(shop, 2),
      milkSale(shop, 1, [
        { method: 'udhaar', amount: '250', customerId: customer },
      ]),
    ]);
    expect(results.map((r) => r.status)).toEqual(['accepted', 'accepted']);
    const ledger = (body: object) =>
      t
        .http()
        .post(shop.org(`/customers/${customer}/ledger`))
        .set(bearer(shop.owner.accessToken))
        .send({
          id: randomUUID(),
          occurredAt: new Date().toISOString(),
          branchId: shop.owner.mainBranchId,
          ...body,
        })
        .expect(201);
    await ledger({ type: 'payment', method: 'cash', amount: '100' });
    await ledger({ type: 'payment', method: 'bank', amount: '50' });
    await ledger({ type: 'manual_credit', method: 'cash', amount: '40' });

    const b = await book(today);
    expect(b).toMatchObject({
      date: today,
      opening: '0.00',
      cashSales: { amount: '500.00', bills: 1 },
      soldOnUdhaar: { amount: '250.00', bills: 1 },
      udhaarReceivedCash: '100.00',
      udhaarGivenCash: '40.00',
      expenses: '30.00',
      supplierPayments: '0.00', // paid from the bank
      ownerAdded: '200.00',
      otherOut: '20.00',
      cashRefunds: '0.00',
      bank: { in: '0.00', out: '1000.00' },
      moneyIn: '800.00',
      moneyOut: '90.00',
      expectedInDrawer: '710.00',
      closed: null,
    });
    expect(b.entries).toHaveLength(7);
    expect(
      b.entries.find((e: { title: string }) => e.title === 'Electricity bill'),
    ).toMatchObject({ kind: 'cash_entry', direction: 'out', amount: '30.00' });
    expect(
      b.entries.filter((e: { kind: string }) => e.kind === 'customer_payment'),
    ).toHaveLength(2);
  });

  it('only cash.view may read the cash book; other shops get 404', async () => {
    await t
      .http()
      .get(shop.org('/cash-book'))
      .query({ branchId: shop.owner.mainBranchId, date: today })
      .set(bearer(shop.cashier.token))
      .expect(403);
    await book(today, shop.manager.token);
    await t
      .http()
      .get(other.org('/cash-book'))
      .query({ branchId: shop.owner.mainBranchId, date: today })
      .set(bearer(other.owner.accessToken))
      .expect(404);
    await cashEntry(
      { amount: '5', branchId: shop.owner.mainBranchId },
      other.owner.accessToken,
      other,
    ).expect(404);
  });

  it('closes the day: server recomputes expected, needs a reason for a difference, retries are duplicates', async () => {
    await close({ businessDate: today, counted: '700' }).expect(400); // 10 short, no reason
    await close({
      businessDate: today,
      counted: '710',
      denominations: { '500': 1, '100': 1 },
    }).expect(400); // notes add up to 600
    await close(
      { businessDate: today, counted: '710' },
      shop.cashier.token,
    ).expect(403);
    const body = {
      id: randomUUID(),
      businessDate: today,
      counted: '710',
      denominations: { '500': 1, '100': 2, '10': 1 },
      leftInDrawer: '500',
    };
    const a = await close(body).expect(201);
    expect(a.body).toMatchObject({
      status: 'accepted',
      expected: '710.00',
      counted: '710.00',
      difference: '0.00',
      leftInDrawer: '500.00',
      closedByName: 'cash owner',
    });
    expect((await close(body).expect(201)).body.status).toBe('duplicate');
    await close({ ...body, id: randomUUID() }).expect(409); // already closed
    await close({ ...body, leftInDrawer: '400' }).expect(409); // id reused
    expect((await book(today)).closed).toMatchObject({ id: body.id });
  });

  it('flags writes on a closed day after_close, and still accepts them', async () => {
    const [sale] = await uploadSales(t, shop, [milkSale(shop, 1)]);
    expect(sale).toMatchObject({ status: 'accepted', flags: ['after_close'] });
    const e = await cashEntry({ amount: '5' }).expect(201);
    expect(e.body.flags).toEqual(['after_close']);
  });

  it('concurrent closes of one day: exactly one wins', async () => {
    const date = '2026-12-10';
    const attempts = await Promise.all(
      Array.from({ length: 5 }, () =>
        close({ businessDate: date, counted: '0', leftInDrawer: '0' }),
      ),
    );
    expect(attempts.filter((r) => r.status === 201)).toHaveLength(1);
    expect(attempts.filter((r) => r.status === 409)).toHaveLength(4);
    await close({ businessDate: '2999-01-01', counted: '0' }).expect(400);
  });

  it('the next day opens with what was left in the drawer; days are Asia/Karachi dates', async () => {
    // A sale at 23:30 on the 11th in Karachi is 18:30 UTC: it belongs to the 11th.
    const late = milkSale(shop, 4, undefined, {
      soldAt: '2026-12-11T23:30:00+05:00',
    });
    // 00:30 on the 12th in Karachi is still the 11th in UTC: it belongs to the 12th.
    const early = milkSale(shop, 1, undefined, {
      soldAt: '2026-12-11T19:30:00Z',
    });
    expect(
      (await uploadSales(t, shop, [late, early])).map((r) => r.status),
    ).toEqual(['accepted', 'accepted']);
    await close({
      businessDate: '2026-12-11',
      counted: '1000',
      leftInDrawer: '300',
    }).expect(201);
    const eleventh = await book('2026-12-11');
    expect(eleventh.cashSales).toEqual({ amount: '1000.00', bills: 1 });
    const twelfth = await book('2026-12-12');
    expect(twelfth).toMatchObject({
      opening: '300.00',
      cashSales: { amount: '250.00', bills: 1 },
      expectedInDrawer: '550.00',
    });
    const closes = await t
      .http()
      .get(shop.org('/day-closes'))
      .query({ branchId: shop.owner.mainBranchId, from: '2026-12-01' })
      .set(bearer(shop.manager.token))
      .expect(200);
    expect(
      closes.body.map((c: { businessDate: string }) => c.businessDate),
    ).toEqual([today, '2026-12-11', '2026-12-10']);
  });
});
