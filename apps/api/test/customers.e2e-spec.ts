import { randomUUID } from 'node:crypto';
import {
  milkSale,
  putCustomer,
  setupShop,
  uploadSales,
  type Shop,
} from './support/shop.js';
import { bearer, createTestApp, type TestApp } from './support/test-app.js';

describe('Customers and udhaar (e2e)', () => {
  let t: TestApp;
  let shop: Shop;
  let other: Shop;

  const entry = (
    customerId: string,
    body: Record<string, unknown>,
    token = shop.owner.accessToken,
  ) =>
    t
      .http()
      .post(shop.org(`/customers/${customerId}/ledger`))
      .set(bearer(token))
      .send({
        id: randomUUID(),
        occurredAt: new Date().toISOString(),
        ...body,
      });
  const getCustomer = async (id: string, s = shop) =>
    (
      await t
        .http()
        .get(s.org(`/customers/${id}`))
        .set(bearer(s.owner.accessToken))
        .expect(200)
    ).body;

  beforeAll(async () => {
    t = await createTestApp();
    shop = await setupShop(t, 'khata');
    other = await setupShop(t, 'khata-other');
  });
  afterAll(async () => {
    await t.close();
  });

  it('upserts a customer by client id; a retry changes nothing; phones become E.164', async () => {
    const id = randomUUID();
    const a = await putCustomer(t, shop, {
      id,
      name: 'Bilal',
      phone: '0300-1234567',
      address: 'Gali 4',
    });
    expect(a).toMatchObject({
      id,
      phone: '+923001234567',
      balance: '0.00',
      creditLimit: null,
    });
    const b = await putCustomer(t, shop, {
      id,
      name: 'Bilal',
      phone: '+923001234567',
      address: 'Gali 4',
    });
    expect(b.syncSeq).toBe(a.syncSeq); // nothing changed
    const c = await putCustomer(t, shop, { id, name: 'Bilal Bhai' });
    expect(c).toMatchObject({ name: 'Bilal Bhai', address: 'Gali 4' }); // omitted = kept
  });

  it('credit limits need customers.credit_limit (a cashier may add customers, not limits)', async () => {
    const id = randomUUID();
    await t
      .http()
      .put(shop.org(`/customers/${id}`))
      .set(bearer(shop.cashier.token))
      .send({ name: 'Asif', creditLimit: '500' })
      .expect(403);
    await putCustomer(t, shop, { id, name: 'Asif' }, shop.cashier.token);
    const m = await putCustomer(
      t,
      shop,
      { id, name: 'Asif', creditLimit: '500' },
      shop.manager.token,
    );
    expect(m.creditLimit).toBe('500.00');
  });

  it('records you gave / you got with exact balances; idempotent, tampered retry is 409', async () => {
    const { id } = await putCustomer(t, shop, { name: 'Saima' });
    const gave = {
      id: randomUUID(),
      type: 'manual_credit',
      amount: '1200.50',
      occurredAt: '2026-12-01T10:00:00+05:00',
    };
    const r1 = await entry(id, gave).expect(201);
    expect(r1.body).toMatchObject({ status: 'accepted', balance: '1200.50' });
    // Same id, same instant written differently: still the same entry.
    const dup = await entry(id, {
      ...gave,
      occurredAt: '2026-12-01T05:00:00Z',
    }).expect(201);
    expect(dup.body).toMatchObject({ status: 'duplicate', balance: '1200.50' });
    await entry(id, { ...gave, amount: '1' }).expect(409);
    await entry(id, { ...gave, id: randomUUID(), amount: '1200.50' }).expect(
      201,
    );

    const paid = await entry(id, {
      type: 'payment',
      amount: '401',
      method: 'cash',
    }).expect(201);
    expect(paid.body.balance).toBe('2000.00');
    await entry(id, { type: 'payment', amount: '10' }).expect(400); // method required
    await entry(id, { type: 'payment', amount: '-10', method: 'cash' }).expect(
      400,
    );

    const detail = await getCustomer(id);
    expect(detail.balance).toBe('2000.00');
    expect(detail.ledger.map((l: { type: string }) => l.type)).toEqual([
      'payment',
      'manual_credit',
      'manual_credit',
    ]);
    expect(detail.ledger[0]).toMatchObject({
      method: 'cash',
      amount: '401.00',
      actorName: 'khata owner',
    });
  });

  it('adjustments are owner-only and signed; they are audited', async () => {
    const { id } = await putCustomer(t, shop, { name: 'Adjusted' });
    await entry(
      id,
      { type: 'adjustment', amount: '-50' },
      shop.manager.token,
    ).expect(403);
    await entry(id, { type: 'adjustment', amount: '0' }).expect(400);
    const r = await entry(id, {
      type: 'adjustment',
      amount: '-50',
      note: 'Old khata',
    }).expect(201);
    expect(r.body.balance).toBe('-50.00'); // advance held
  });

  it('lists with totals, owing filter, sorts and a cursor', async () => {
    const res = await t
      .http()
      .get(shop.org('/customers'))
      .query({ sort: 'balance_desc', limit: 2 })
      .set(bearer(shop.cashier.token))
      .expect(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items[0].balance).toBe('2000.00');
    expect(res.body.totals).toMatchObject({
      toCollect: '2000.00',
      advanceHeld: '50.00',
      customersOwing: 1,
    });
    const next = await t
      .http()
      .get(shop.org('/customers'))
      .query({ sort: 'balance_desc', limit: 2, cursor: res.body.nextCursor })
      .set(bearer(shop.cashier.token))
      .expect(200);
    const seen = [...res.body.items, ...next.body.items].map(
      (c: { id: string }) => c.id,
    );
    expect(new Set(seen).size).toBe(seen.length);
    const owing = await t
      .http()
      .get(shop.org('/customers'))
      .query({ owing: 'true', q: 'sai' })
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    expect(owing.body.items.map((c: { name: string }) => c.name)).toEqual([
      'Saima',
    ]);
    await t
      .http()
      .get(shop.org('/customers'))
      .query({ cursor: 'garbage' })
      .set(bearer(shop.owner.accessToken))
      .expect(400);
  });

  it('statement: opening, running balance, closing', async () => {
    const { id } = await putCustomer(t, shop, { name: 'Statement' });
    await entry(id, {
      type: 'manual_credit',
      amount: '100',
      occurredAt: '2026-11-15T10:00:00+05:00',
    }).expect(201);
    await entry(id, {
      type: 'manual_credit',
      amount: '300',
      occurredAt: '2026-12-02T10:00:00+05:00',
    }).expect(201);
    await entry(id, {
      type: 'payment',
      method: 'wallet',
      amount: '150',
      occurredAt: '2026-12-03T10:00:00+05:00',
    }).expect(201);
    const s = await t
      .http()
      .get(shop.org(`/customers/${id}/statement`))
      .query({ from: '2026-12-01', to: '2026-12-31' })
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    expect(s.body).toMatchObject({
      opening: '100.00',
      totalGave: '300.00',
      totalGot: '150.00',
      closing: '250.00',
    });
    expect(s.body.rows.map((r: { balance: string }) => r.balance)).toEqual([
      '400.00',
      '250.00',
    ]);
  });

  it('udhaar sale raises the balance, mixed payment allowed, over-limit flagged, unknown customer rejected', async () => {
    const { id } = await putCustomer(t, shop, {
      name: 'Limited',
      creditLimit: '600',
    });
    const [a, b, c, d] = await uploadSales(t, shop, [
      milkSale(shop, 2, [{ method: 'udhaar', amount: '500', customerId: id }]),
      milkSale(
        shop,
        2,
        [
          { method: 'cash', amount: '300', tendered: '500' },
          { method: 'udhaar', amount: '200', tendered: '200', customerId: id },
        ],
        {
          totals: {
            subtotal: '500',
            discountTotal: '0',
            taxTotal: '0',
            grandTotal: '500',
            paidTotal: '500',
            changeDue: '200',
          },
        },
      ),
      milkSale(shop, 1, [
        { method: 'udhaar', amount: '250', customerId: randomUUID() },
      ]),
      milkSale(shop, 1, [
        { method: 'udhaar', amount: '100', customerId: id },
        { method: 'udhaar', amount: '150', customerId: id },
      ]),
    ]);
    expect(a).toMatchObject({ status: 'accepted', flags: [] });
    expect(b).toMatchObject({
      status: 'accepted',
      flags: ['credit_limit_exceeded'],
    });
    expect(c.status).toBe('rejected');
    expect(c.errors?.join()).toMatch(/unknown customer/);
    expect(d.status).toBe('rejected');
    const detail = await getCustomer(id);
    expect(detail.balance).toBe('700.00');
    const credit = detail.ledger.find(
      (l: { saleId: string }) => l.saleId === b.saleId,
    );
    expect(credit).toMatchObject({ type: 'sale_credit', amount: '200.00' });
    expect(credit.receiptNumber).toMatch(/^B01-D01-/);

    const sale = await t
      .http()
      .get(shop.org(`/sales/${b.saleId}`))
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    expect(sale.body.customer).toEqual({ id, name: 'Limited' });
    expect(sale.body.flags).toEqual(['credit_limit_exceeded']);
  });

  it('concurrent udhaar sales on one customer keep the balance exact', async () => {
    const { id } = await putCustomer(t, shop, { name: 'Busy' });
    const sales = Array.from({ length: 12 }, () =>
      milkSale(shop, 1, [{ method: 'udhaar', amount: '250', customerId: id }]),
    );
    const results = await Promise.all(
      sales.map((s) => uploadSales(t, shop, [s])),
    );
    expect(results.every(([r]) => r.status === 'accepted')).toBe(true);
    // Retrying them all at once: duplicates, balance unchanged.
    const again = await Promise.all(
      sales.map((s) => uploadSales(t, shop, [s])),
    );
    expect(again.every(([r]) => r.status === 'duplicate')).toBe(true);
    const detail = await getCustomer(id);
    expect(detail.balance).toBe('3000.00');
    expect(detail.ledger).toHaveLength(12);
  });

  it('the device feed returns changed customers with balances, in order, by cursor', async () => {
    const page1 = await t
      .http()
      .get('/api/v1/device/sync/customers')
      .query({ since: 0, limit: 3 })
      .set('x-device-key', shop.deviceKey)
      .expect(200);
    expect(page1.body.customers).toHaveLength(3);
    expect(page1.body.hasMore).toBe(true);
    let cursor = page1.body.cursor as number;
    let hasMore = true;
    const all = [...page1.body.customers];
    while (hasMore) {
      const p = await t
        .http()
        .get('/api/v1/device/sync/customers')
        .query({ since: cursor, limit: 3 })
        .set('x-device-key', shop.deviceKey)
        .expect(200);
      all.push(...p.body.customers);
      cursor = p.body.cursor;
      hasMore = p.body.hasMore;
    }
    const busy = all.find((c: { name: string }) => c.name === 'Busy');
    expect(busy.balance).toBe('3000.00');
    const seqs = all.map((c: { syncSeq: number }) => c.syncSeq);
    expect([...seqs].sort((x, y) => x - y)).toEqual(seqs);
    const none = await t
      .http()
      .get('/api/v1/device/sync/customers')
      .query({ since: cursor })
      .set('x-device-key', shop.deviceKey)
      .expect(200);
    expect(none.body).toMatchObject({ customers: [], hasMore: false });
    await t.http().get('/api/v1/device/sync/customers').expect(401);
  });

  it('tenant isolation: another shop gets 404 and its own customer with the same id stays separate', async () => {
    const { id } = await putCustomer(t, shop, { name: 'Mine' });
    await t
      .http()
      .get(other.org(`/customers/${id}`))
      .set(bearer(other.owner.accessToken))
      .expect(404);
    await t
      .http()
      .get(shop.org(`/customers/${id}`))
      .set(bearer(other.owner.accessToken))
      .expect(404); // not a member of shop
    await t
      .http()
      .post(other.org(`/customers/${id}/ledger`))
      .set(bearer(other.owner.accessToken))
      .send({
        id: randomUUID(),
        type: 'manual_credit',
        amount: '10',
        occurredAt: new Date().toISOString(),
      })
      .expect(404);
    // Same client id in the other shop: its own row, ours untouched.
    await putCustomer(t, other, { id, name: 'Theirs' });
    expect((await getCustomer(id)).name).toBe('Mine');
    expect((await getCustomer(id, other)).name).toBe('Theirs');
    // A sale on the other shop's device cannot use our customer… it uses theirs.
    const [r] = await uploadSales(t, other, [
      milkSale(other, 1, [{ method: 'udhaar', amount: '250', customerId: id }]),
    ]);
    expect(r.status).toBe('accepted');
    expect((await getCustomer(id)).balance).toBe('0.00');
    expect((await getCustomer(id, other)).balance).toBe('250.00');
  });
});
