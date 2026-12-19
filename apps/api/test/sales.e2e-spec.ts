import { randomUUID } from 'node:crypto';
import {
  bearer,
  createTestApp,
  registerOwner,
  type TestApp,
} from './support/test-app.js';

type Owner = Awaited<ReturnType<typeof registerOwner>>;

describe('Checkout, stock and sale upload (e2e)', () => {
  let t: TestApp;
  let owner: Owner;
  let deviceKey: string;
  let cashier: { membershipId: string; token: string };
  let milk: string; // piece, Rs 250
  let sugar: string; // kg, Rs 160
  let receiptSeq = 0;

  const org = (path: string, o: Owner = owner) =>
    `/api/v1/organizations/${o.orgId}${path}`;
  const nextReceipt = () => `B01-D01-${String(++receiptSeq).padStart(6, '0')}`;

  /** A valid two-line sale: milk ×2 @250 + 1.250 kg sugar sold as Rs 200, paid 800. */
  const sale = (over: Record<string, unknown> = {}) => ({
    clientTransactionId: randomUUID(),
    receiptNumber: nextReceipt(),
    cashierMembershipId: cashier.membershipId,
    soldAt: new Date().toISOString(),
    items: [
      {
        productId: milk,
        barcode: '0012345678905',
        quantity: '2',
        unitPrice: '250',
      },
      {
        productId: sugar,
        quantity: '1.250',
        unitPrice: '160',
        amountEntered: '200',
      },
    ],
    payments: [{ method: 'cash', amount: '700', tendered: '800' }],
    totals: {
      subtotal: '700',
      discountTotal: '0',
      taxTotal: '0',
      grandTotal: '700',
      paidTotal: '700',
      changeDue: '100',
    },
    ...over,
  });
  const upload = (sales: unknown[], key = deviceKey) =>
    t
      .http()
      .post('/api/v1/device/sales')
      .set('x-device-key', key)
      .send({ sales })
      .expect(200);
  const stock = async (o: Owner = owner, token = o.accessToken) => {
    const res = await t
      .http()
      .get(org('/inventory', o))
      .query({ branchId: o.mainBranchId })
      .set(bearer(token))
      .expect(200);
    return Object.fromEntries(
      res.body.map((r: { productId: string; quantity: string }) => [
        r.productId,
        r.quantity,
      ]),
    ) as Record<string, string>;
  };
  const adjust = (
    body: Record<string, unknown>,
    token = owner.accessToken,
    o: Owner = owner,
  ) =>
    t
      .http()
      .post(org('/inventory/adjustments', o))
      .set(bearer(token))
      .send({
        clientOperationId: randomUUID(),
        branchId: o.mainBranchId,
        ...body,
      });

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOwner(t, 'sales');
    const dev = await t
      .http()
      .post(org('/devices'))
      .set(bearer(owner.accessToken))
      .send({ branchId: owner.mainBranchId, name: 'Counter' })
      .expect(201);
    deviceKey = dev.body.deviceKey;
    const m = await t
      .http()
      .post(org('/members'))
      .set(bearer(owner.accessToken))
      .send({
        fullName: 'Ali',
        roleKey: 'cashier',
        pin: '1111',
        branchIds: [owner.mainBranchId],
      })
      .expect(201);
    const s = await t
      .http()
      .post('/api/v1/auth/pin-login')
      .set('x-device-key', deviceKey)
      .send({ membershipId: m.body.membershipId, pin: '1111' })
      .expect(200);
    cashier = { membershipId: m.body.membershipId, token: s.body.accessToken };

    const mk = async (body: object) =>
      (
        await t
          .http()
          .post(org('/products'))
          .set(bearer(owner.accessToken))
          .send(body)
          .expect(201)
      ).body.id as string;
    milk = await mk({
      name: 'Milk 1L',
      unit: 'piece',
      sellingPrice: '250',
      barcodes: ['0012345678905'],
    });
    sugar = await mk({ name: 'Sugar', unit: 'kg', sellingPrice: '160' });
  });
  afterAll(async () => {
    await t.close();
  });

  describe('stock adjustments', () => {
    it('records opening stock with cost and computes the weighted average', async () => {
      await adjust({
        items: [
          { productId: milk, type: 'opening', quantity: '10', unitCost: '200' },
          {
            productId: sugar,
            type: 'opening',
            quantity: '50',
            unitCost: '140',
          },
        ],
      }).expect(201);
      await adjust({
        items: [
          {
            productId: milk,
            type: 'purchase',
            quantity: '10',
            unitCost: '220',
          },
        ],
      }).expect(201);
      const res = await t
        .http()
        .get(org('/inventory'))
        .query({ branchId: owner.mainBranchId })
        .set(bearer(owner.accessToken))
        .expect(200);
      const m = res.body.find(
        (r: { productId: string }) => r.productId === milk,
      );
      expect(m).toMatchObject({ quantity: '20.000', avgCost: '210.0000' }); // (10×200 + 10×220) / 20
    });

    it('is idempotent on clientOperationId and refuses a reused id with different content', async () => {
      const clientOperationId = randomUUID();
      const body = {
        clientOperationId,
        items: [
          { productId: milk, type: 'damage', quantity: '-1', reason: 'Broken' },
        ],
      };
      const a = await adjust(body).expect(201);
      const b = await adjust(body).expect(201);
      expect(b.body).toMatchObject({
        adjustmentId: a.body.adjustmentId,
        duplicate: true,
      });
      await adjust({
        ...body,
        items: [{ ...body.items[0], quantity: '-2' }],
      }).expect(409);
      expect((await stock())[milk]).toBe('19.000');
    });

    it('enforces direction by type, whole pieces, and the adjust permission', async () => {
      await adjust({
        items: [{ productId: milk, type: 'damage', quantity: '1' }],
      }).expect(400);
      await adjust({
        items: [{ productId: milk, type: 'opening', quantity: '-1' }],
      }).expect(400);
      await adjust({
        items: [{ productId: milk, type: 'adjustment', quantity: '0.5' }],
      }).expect(400);
      await adjust(
        { items: [{ productId: milk, type: 'adjustment', quantity: '1' }] },
        cashier.token,
      ).expect(403);
    });

    it("cannot touch another shop's products", async () => {
      const other = await registerOwner(t, 'sales-other');
      await adjust(
        { items: [{ productId: milk, type: 'opening', quantity: '5' }] },
        other.accessToken,
        other,
      ).expect(400);
      await adjust(
        { items: [{ productId: milk, type: 'opening', quantity: '5' }] },
        other.accessToken,
      ).expect(404);
    });
  });

  describe('sale upload', () => {
    it('accepts a sale, takes stock out and snapshots price and cost', async () => {
      const before = await stock();
      const s = sale();
      const res = await upload([s]);
      expect(res.body.results).toEqual([
        {
          clientTransactionId: s.clientTransactionId,
          status: 'accepted',
          saleId: expect.any(String),
          flags: [],
        },
      ]);
      const after = await stock();
      expect(Number(after[milk])).toBe(Number(before[milk]) - 2);
      expect(after[sugar]).toBe('48.750');

      const detail = await t
        .http()
        .get(org(`/sales/${res.body.results[0].saleId}`))
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(detail.body).toMatchObject({
        receiptNumber: s.receiptNumber,
        grandTotal: '700.00',
        changeDue: '100.00',
        flags: [],
      });
      expect(detail.body.items[0]).toMatchObject({
        productName: 'Milk 1L',
        quantity: '2.000',
        lineTotal: '500.00',
        unitCost: '210.0000',
        barcode: '0012345678905',
      });
      expect(detail.body.items[1]).toMatchObject({
        quantity: '1.250',
        amountEntered: '200.00',
        lineTotal: '200.00',
      });
      expect(detail.body.payments).toEqual([
        {
          method: 'cash',
          amount: '700.00',
          tendered: '800.00',
          customerId: null,
        },
      ]);
    });

    it('a retried upload is recognised and never double-counts stock', async () => {
      const s = sale();
      const first = await upload([s]);
      const before = await stock();
      const again = await upload([s, s]);
      expect(
        again.body.results.map((r: { status: string }) => r.status),
      ).toEqual(['duplicate', 'duplicate']);
      expect(again.body.results[0].saleId).toBe(first.body.results[0].saleId);
      expect(await stock()).toEqual(before);
    });

    it('concurrent uploads of the same sale store it once', async () => {
      const s = sale();
      const before = await stock();
      const all = await Promise.all(
        Array.from({ length: 5 }, () => upload([s])),
      );
      const statuses = all
        .map((r) => r.body.results[0].status as string)
        .sort((a, b) => a.localeCompare(b));
      expect(statuses).toEqual([
        'accepted',
        'duplicate',
        'duplicate',
        'duplicate',
        'duplicate',
      ]);
      expect(new Set(all.map((r) => r.body.results[0].saleId)).size).toBe(1);
      expect(Number((await stock())[milk])).toBe(Number(before[milk]) - 2);
    });

    it('rejects a reused transaction id with different content, and a reused receipt number', async () => {
      const s = sale();
      await upload([s]);
      const tampered = await upload([
        {
          ...s,
          payments: [{ method: 'cash', amount: '700', tendered: '1000' }],
          totals: { ...s.totals, changeDue: '300' },
        },
      ]);
      expect(tampered.body.results[0]).toMatchObject({ status: 'rejected' });
      const sameReceipt = await upload([
        sale({ receiptNumber: s.receiptNumber }),
      ]);
      expect(sameReceipt.body.results[0].errors[0]).toContain('already used');
    });

    it('rejects wrong totals, bad sell-by-amount quantity and fractional pieces, without touching stock', async () => {
      const before = await stock();
      const s = sale();
      const res = await upload([
        { ...s, totals: { ...s.totals, grandTotal: '699' } },
        sale({
          items: [
            {
              productId: sugar,
              quantity: '1.300',
              unitPrice: '160',
              amountEntered: '200',
            },
          ],
          payments: [{ method: 'cash', amount: '200', tendered: '200' }],
          totals: {
            subtotal: '200',
            discountTotal: '0',
            taxTotal: '0',
            grandTotal: '200',
            paidTotal: '200',
            changeDue: '0',
          },
        }),
        sale({
          items: [{ productId: milk, quantity: '0.5', unitPrice: '250' }],
          payments: [{ method: 'cash', amount: '125', tendered: '125' }],
          totals: {
            subtotal: '125',
            discountTotal: '0',
            taxTotal: '0',
            grandTotal: '125',
            paidTotal: '125',
            changeDue: '0',
          },
        }),
        { clientTransactionId: 'not-a-uuid' },
      ]);
      expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(
        ['rejected', 'rejected', 'rejected', 'rejected'],
      );
      expect(res.body.results[0].errors.join()).toContain('totals.grandTotal');
      expect(res.body.results[2].errors.join()).toContain('whole');
      expect(await stock()).toEqual(before);
    });

    it('one bad sale in a batch does not block the others', async () => {
      const good = sale();
      const res = await upload([sale({ items: [] }), good]);
      expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(
        ['rejected', 'accepted'],
      );
    });

    it('accepts offline facts but flags them: old price, oversold stock, discount without permission', async () => {
      // The price changed after the device cached it.
      await t
        .http()
        .patch(org(`/products/${sugar}`))
        .set(bearer(owner.accessToken))
        .send({ sellingPrice: '170' })
        .expect(200);
      const res = await upload([
        sale({
          items: [
            {
              productId: sugar,
              quantity: '100',
              unitPrice: '160',
              discountAmount: '10',
            },
          ],
          payments: [{ method: 'cash', amount: '15990', tendered: '16000' }],
          totals: {
            subtotal: '16000',
            discountTotal: '10',
            taxTotal: '0',
            grandTotal: '15990',
            paidTotal: '15990',
            changeDue: '10',
          },
        }),
      ]);
      expect(res.body.results[0]).toMatchObject({
        status: 'accepted',
        // M4: a discount without sales.discount is also over the cashier limit.
        flags: [
          'discount_not_permitted',
          'discount_over_limit',
          'negative_stock',
          'price_mismatch',
        ],
      });
      expect(Number((await stock())[sugar])).toBeLessThan(0);

      const flagged = await t
        .http()
        .get(org('/sales'))
        .query({ flagged: 'true' })
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(flagged.body.items.map((s: { id: string }) => s.id)).toContain(
        res.body.results[0].saleId,
      );
    });

    it('refuses a receipt prefix from another device, an unknown cashier and bad device keys', async () => {
      const wrongPrefix = await upload([
        sale({ receiptNumber: 'B01-D09-000001' }),
      ]);
      expect(wrongPrefix.body.results[0].errors[0]).toContain('B01-D01-');
      const stranger = await upload([
        sale({ cashierMembershipId: randomUUID() }),
      ]);
      expect(stranger.body.results[0]).toMatchObject({ status: 'rejected' });
      await t
        .http()
        .post('/api/v1/device/sales')
        .send({ sales: [sale()] })
        .expect(401);
    });

    it("a device cannot sell another shop's products", async () => {
      const other = await registerOwner(t, 'sales-foreign');
      const theirs = (
        await t
          .http()
          .post(org('/products', other))
          .set(bearer(other.accessToken))
          .send({ name: 'Theirs', unit: 'piece', sellingPrice: '10' })
          .expect(201)
      ).body.id;
      const res = await upload([
        sale({
          items: [{ productId: theirs, quantity: '1', unitPrice: '10' }],
          payments: [{ method: 'cash', amount: '10', tendered: '10' }],
          totals: {
            subtotal: '10',
            discountTotal: '0',
            taxTotal: '0',
            grandTotal: '10',
            paidTotal: '10',
            changeDue: '0',
          },
        }),
      ]);
      expect(res.body.results[0].errors).toEqual(['items[0]: unknown product']);
    });
  });

  describe('sales history', () => {
    it('cashiers see only their own sales and never cost', async () => {
      const mine = await t
        .http()
        .get(org('/sales'))
        .set(bearer(cashier.token))
        .expect(200);
      expect(mine.body.items.length).toBeGreaterThan(0);
      const detail = await t
        .http()
        .get(org(`/sales/${mine.body.items[0].id}`))
        .set(bearer(cashier.token))
        .expect(200);
      for (const i of detail.body.items)
        expect(i).not.toHaveProperty('unitCost');
      const inv = await t
        .http()
        .get(org('/inventory'))
        .query({ branchId: owner.mainBranchId })
        .set(bearer(cashier.token))
        .expect(200);
      for (const r of inv.body) expect(r).not.toHaveProperty('avgCost');
    });

    it('summarises a period and pages the list', async () => {
      const from = new Date(Date.now() - 3600_000).toISOString();
      const to = new Date(Date.now() + 3600_000).toISOString();
      const sum = await t
        .http()
        .get(org('/sales/summary'))
        .query({ from, to })
        .set(bearer(owner.accessToken))
        .expect(200);
      const all = await t
        .http()
        .get(org('/sales'))
        .query({ limit: '200' })
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(sum.body.count).toBe(all.body.items.length);
      expect(sum.body.flagged).toBeGreaterThan(0);

      const seen: string[] = [];
      let before: string | null = null;
      do {
        const q: Record<string, string> = { limit: '2' };
        if (before) q.before = before;
        const page = await t
          .http()
          .get(org('/sales'))
          .query(q)
          .set(bearer(owner.accessToken))
          .expect(200);
        seen.push(...page.body.items.map((s: { id: string }) => s.id));
        before = page.body.nextBefore;
      } while (before);
      expect(seen).toEqual(all.body.items.map((s: { id: string }) => s.id));
    });

    it('the stock history shows each movement with its running balance', async () => {
      const res = await t
        .http()
        .get(org('/inventory/movements'))
        .query({ branchId: owner.mainBranchId, productId: milk, limit: '200' })
        .set(bearer(owner.accessToken))
        .expect(200);
      const oldestFirst = [...res.body.items].reverse();
      expect(
        oldestFirst.slice(0, 2).map((m: { type: string }) => m.type),
      ).toEqual(['opening', 'purchase']);
      let running = 0;
      for (const m of oldestFirst) {
        running += Number(m.quantityDelta);
        expect(Number(m.quantityAfter)).toBe(running);
      }
      expect((await stock())[milk]).toBe(running.toFixed(3));
    });

    it("another shop's owner sees none of this", async () => {
      const other = await registerOwner(t, 'sales-spy');
      const mine = await t
        .http()
        .get(org('/sales'))
        .set(bearer(owner.accessToken))
        .expect(200);
      await t
        .http()
        .get(org(`/sales/${mine.body.items[0].id}`, other))
        .set(bearer(other.accessToken))
        .expect(404);
      await t
        .http()
        .get(org('/sales'))
        .set(bearer(other.accessToken))
        .expect(404);
      const theirs = await t
        .http()
        .get(org('/sales', other))
        .set(bearer(other.accessToken))
        .expect(200);
      expect(theirs.body.items).toEqual([]);
    });
  });
});
