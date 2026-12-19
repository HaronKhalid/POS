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

describe('Refunds and voids (e2e)', () => {
  let t: TestApp;
  let shop: Shop;
  let other: Shop;

  const refund = (
    saleId: string,
    body: Record<string, unknown>,
    token = shop.manager.token,
    s = shop,
  ) =>
    t
      .http()
      .post(s.org(`/sales/${saleId}/refund`))
      .set(bearer(token))
      .send({
        clientOperationId: randomUUID(),
        reason: 'Customer returned it',
        kind: 'refund',
        ...body,
      });
  const stockOf = async (productId: string) => {
    const res = await t
      .http()
      .get(shop.org('/inventory'))
      .query({ branchId: shop.owner.mainBranchId })
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    return res.body.find(
      (r: { productId: string }) => r.productId === productId,
    ).quantity as string;
  };
  /** 3 milk @250 with Rs 50 off (line total 700) + 1.5 kg sugar @160 (240): 940 cash. */
  const discountedSale = () => ({
    ...milkSale(shop, 3),
    items: [
      {
        productId: shop.milk,
        quantity: '3',
        unitPrice: '250',
        discountAmount: '50',
      },
      { productId: shop.sugar, quantity: '1.5', unitPrice: '160' },
    ],
    payments: [{ method: 'cash', amount: '940', tendered: '1000' }],
    totals: {
      subtotal: '990',
      discountTotal: '50',
      taxTotal: '0',
      grandTotal: '940',
      paidTotal: '940',
      changeDue: '60',
    },
  });

  beforeAll(async () => {
    t = await createTestApp();
    shop = await setupShop(t, 'refunds');
    other = await setupShop(t, 'refunds-other');
  });
  afterAll(async () => {
    await t.close();
  });

  it('refunds part of a sale: prorated amounts, stock back in, last unit gets the remainder', async () => {
    const [sale] = await uploadSales(t, shop, [discountedSale()]);
    expect(sale.status).toBe('accepted');
    const saleId = sale.saleId!;
    const milkBefore = await stockOf(shop.milk);

    await refund(saleId, {}, shop.cashier.token).expect(403);
    await refund(saleId, { items: [{ lineNo: 1, quantity: '4' }] }).expect(400);
    await refund(saleId, { items: [{ lineNo: 1, quantity: '0.5' }] }).expect(
      400,
    );
    await refund(saleId, { reason: 'no' }).expect(400);

    const op = {
      clientOperationId: randomUUID(),
      items: [{ lineNo: 1, quantity: '1' }],
    };
    const first = await refund(saleId, op).expect(200);
    expect(first.body).toMatchObject({
      status: 'partially_refunded',
      refundedTotal: '233.33',
    });
    expect(first.body.refunds).toHaveLength(1);
    expect(first.body.refunds[0]).toMatchObject({
      kind: 'refund',
      amount: '233.33',
      cashAmount: '233.33',
      udhaarAmount: '0.00',
      byName: 'refunds Manager',
      items: [{ lineNo: 1, quantity: '1.000', amount: '233.33' }],
    });
    expect(Number(await stockOf(shop.milk))).toBe(Number(milkBefore) + 1);

    // A retry is harmless; the same id for something else is refused.
    const again = await refund(saleId, op).expect(200);
    expect(again.body.refunds).toHaveLength(1);
    await refund(saleId, {
      ...op,
      items: [{ lineNo: 1, quantity: '2' }],
    }).expect(409);

    await refund(saleId, { items: [{ lineNo: 1, quantity: '1' }] }).expect(200);
    const last = await refund(saleId, {
      items: [{ lineNo: 1, quantity: '1' }],
    }).expect(200);
    expect(
      last.body.items.find((i: { lineNo: number }) => i.lineNo === 1),
    ).toMatchObject({ refundedQuantity: '3.000', refundedAmount: '700.00' });
    expect(last.body.refunds.map((r: { amount: string }) => r.amount)).toEqual([
      '233.33',
      '233.33',
      '233.34',
    ]);
    expect(last.body.status).toBe('partially_refunded'); // sugar is left

    const rest = await refund(saleId, {}).expect(200);
    expect(rest.body).toMatchObject({
      status: 'refunded',
      refundedTotal: '940.00',
    });
    await refund(saleId, {}).expect(409);
    await refund(saleId, { kind: 'void' }).expect(409);

    const moves = await t
      .http()
      .get(shop.org('/inventory/movements'))
      .query({ branchId: shop.owner.mainBranchId, productId: shop.sugar })
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    expect(moves.body.items[0]).toMatchObject({
      type: 'return',
      quantityDelta: '1.500',
      unitCost: '140.0000',
      sourceType: 'refund',
    });
  });

  it('voids only a whole sale, on its own business day, before any refund', async () => {
    const [a, b] = await uploadSales(t, shop, [
      milkSale(shop, 2),
      milkSale(shop, 2),
    ]);
    await refund(a.saleId!, {
      kind: 'void',
      items: [{ lineNo: 1, quantity: '1' }],
    }).expect(400);
    const v = await refund(a.saleId!, { kind: 'void' }).expect(200);
    expect(v.body).toMatchObject({ status: 'voided', refundedTotal: '500.00' });
    await refund(a.saleId!, { kind: 'void' }).expect(409);

    await refund(b.saleId!, { items: [{ lineNo: 1, quantity: '1' }] }).expect(
      200,
    );
    await refund(b.saleId!, { kind: 'void' }).expect(409);

    // Yesterday's sale (in Karachi) cannot be voided; it can be refunded.
    const [old] = await uploadSales(t, shop, [
      milkSale(shop, 1, undefined, {
        soldAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
      }),
    ]);
    await refund(old.saleId!, { kind: 'void' }).expect(409);
    await refund(old.saleId!, { kind: 'void' }, shop.cashier.token).expect(403);
  });

  it('gives udhaar back to the khata first, then cash; the cash book counts cash refunds', async () => {
    const { id: customer } = await putCustomer(t, shop, { name: 'Returner' });
    const [mixed] = await uploadSales(t, shop, [
      milkSale(
        shop,
        2,
        [
          { method: 'cash', amount: '300', tendered: '300' },
          { method: 'udhaar', amount: '200', customerId: customer },
        ],
        {},
      ),
    ]);
    expect(mixed.status).toBe('accepted');
    const before = await t
      .http()
      .get(shop.org('/cash-book'))
      .query({ branchId: shop.owner.mainBranchId, date: karachiToday() })
      .set(bearer(shop.owner.accessToken))
      .expect(200);

    const r1 = await refund(mixed.saleId!, {
      items: [{ lineNo: 1, quantity: '1' }],
    }).expect(200);
    expect(r1.body.refunds[0]).toMatchObject({
      amount: '250.00',
      udhaarAmount: '200.00',
      cashAmount: '50.00',
    });
    const c = await t
      .http()
      .get(shop.org(`/customers/${customer}`))
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    expect(c.body.balance).toBe('0.00');
    expect(c.body.ledger[0]).toMatchObject({
      type: 'sale_return',
      amount: '200.00',
      saleId: mixed.saleId,
    });

    const r2 = await refund(mixed.saleId!, {}).expect(200);
    expect(r2.body.refunds[1]).toMatchObject({
      udhaarAmount: '0.00',
      cashAmount: '250.00',
    });

    const after = await t
      .http()
      .get(shop.org('/cash-book'))
      .query({ branchId: shop.owner.mainBranchId, date: karachiToday() })
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    const delta =
      Number(after.body.cashRefunds) - Number(before.body.cashRefunds);
    expect(delta).toBe(300);
    expect(
      after.body.entries.filter((e: { kind: string }) => e.kind === 'refund')
        .length,
    ).toBeGreaterThanOrEqual(2);
  });

  it('another shop cannot see or refund our sale', async () => {
    const [s] = await uploadSales(t, shop, [milkSale(shop, 1)]);
    await refund(s.saleId!, {}, other.owner.accessToken, other).expect(404);
    await t
      .http()
      .post(shop.org(`/sales/${s.saleId}/refund`))
      .set(bearer(other.owner.accessToken))
      .send({ clientOperationId: randomUUID(), reason: 'xxx', kind: 'refund' })
      .expect(404);
  });

  it('concurrent refunds of the same lines never give back more than was sold', async () => {
    const [s] = await uploadSales(t, shop, [milkSale(shop, 2)]);
    const attempts = await Promise.all(
      Array.from({ length: 4 }, () =>
        refund(s.saleId!, { items: [{ lineNo: 1, quantity: '1' }] }),
      ),
    );
    expect(attempts.filter((r) => r.status === 200)).toHaveLength(2);
    expect(attempts.filter((r) => r.status === 409)).toHaveLength(2); // already fully refunded
    const detail = await t
      .http()
      .get(shop.org(`/sales/${s.saleId}`))
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    expect(detail.body).toMatchObject({
      status: 'refunded',
      refundedTotal: '500.00',
    });
    const list = await t
      .http()
      .get(shop.org('/sales'))
      .query({
        status: 'refunded',
        cashierUserId: shop.cashier.userId,
        q: detail.body.receiptNumber.slice(-6),
      })
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    expect(list.body.items).toEqual([
      expect.objectContaining({
        id: s.saleId,
        cashierName: 'refunds Cashier',
        itemCount: 1,
        paymentMethods: ['cash'],
      }),
    ]);
  });
});
