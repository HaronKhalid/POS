import { randomUUID } from 'node:crypto';
import { bearer, registerOwner, type TestApp } from './test-app.js';

export type Owner = Awaited<ReturnType<typeof registerOwner>>;
export type Shop = Awaited<ReturnType<typeof setupShop>>;

/**
 * A shop ready for M4 tests: owner, one registered device, a cashier and a manager who signed in by PIN,
 * and two products with opening stock (milk: piece, Rs 250, cost 200; sugar: kg, Rs 160, cost 140).
 */
export async function setupShop(t: TestApp, label: string) {
  const owner = await registerOwner(t, label);
  const org = (path: string) => `/api/v1/organizations/${owner.orgId}${path}`;
  const asOwner = bearer(owner.accessToken);

  const dev = await t
    .http()
    .post(org('/devices'))
    .set(asOwner)
    .send({ branchId: owner.mainBranchId, name: 'Counter' })
    .expect(201);
  const deviceKey = dev.body.deviceKey as string;

  const member = async (
    roleKey: 'cashier' | 'manager',
    fullName: string,
    pin: string,
    phone?: string,
  ) => {
    const m = await t
      .http()
      .post(org('/members'))
      .set(asOwner)
      .send({
        fullName,
        roleKey,
        pin,
        branchIds: [owner.mainBranchId],
        ...(phone ? { phone } : {}),
      })
      .expect(201);
    const s = await t
      .http()
      .post('/api/v1/auth/pin-login')
      .set('x-device-key', deviceKey)
      .send({ membershipId: m.body.membershipId, pin })
      .expect(200);
    return {
      membershipId: m.body.membershipId as string,
      userId: m.body.userId as string,
      token: s.body.accessToken as string,
    };
  };
  const cashier = await member('cashier', `${label} Cashier`, '1111');
  const manager = await member('manager', `${label} Manager`, '2222');

  const product = async (body: object) =>
    (await t.http().post(org('/products')).set(asOwner).send(body).expect(201))
      .body.id as string;
  const milk = await product({
    name: 'Milk 1L',
    unit: 'piece',
    sellingPrice: '250',
  });
  const sugar = await product({
    name: 'Sugar',
    unit: 'kg',
    sellingPrice: '160',
  });
  await t
    .http()
    .post(org('/inventory/adjustments'))
    .set(asOwner)
    .send({
      clientOperationId: randomUUID(),
      branchId: owner.mainBranchId,
      items: [
        { productId: milk, type: 'opening', quantity: '100', unitCost: '200' },
        { productId: sugar, type: 'opening', quantity: '50', unitCost: '140' },
      ],
    })
    .expect(201);

  let receipt = 0;
  return {
    owner,
    org,
    deviceKey,
    cashier,
    manager,
    milk,
    sugar,
    nextReceipt: () => `B01-D01-${String(++receipt).padStart(6, '0')}`,
  };
}

/** A sale of `qty` milk at Rs 250, paid as given (default: all cash, exact). */
export function milkSale(
  shop: Shop,
  qty: number,
  payments?: object[],
  over: Record<string, unknown> = {},
) {
  const total = `${qty * 250}`;
  return {
    clientTransactionId: randomUUID(),
    receiptNumber: shop.nextReceipt(),
    cashierMembershipId: shop.cashier.membershipId,
    soldAt: new Date().toISOString(),
    items: [{ productId: shop.milk, quantity: `${qty}`, unitPrice: '250' }],
    payments: payments ?? [{ method: 'cash', amount: total, tendered: total }],
    totals: {
      subtotal: total,
      discountTotal: '0',
      taxTotal: '0',
      grandTotal: total,
      paidTotal: total,
      changeDue: '0',
    },
    ...over,
  };
}

export async function uploadSales(t: TestApp, shop: Shop, sales: unknown[]) {
  const res = await t
    .http()
    .post('/api/v1/device/sales')
    .set('x-device-key', shop.deviceKey)
    .send({ sales })
    .expect(200);
  return res.body.results as {
    status: string;
    saleId?: string;
    flags?: string[];
    errors?: string[];
  }[];
}

export async function putCustomer(
  t: TestApp,
  shop: Shop,
  body: Record<string, unknown> = {},
  token = shop.owner.accessToken,
) {
  const id = (body.id as string | undefined) ?? randomUUID();
  const res = await t
    .http()
    .put(shop.org(`/customers/${id}`))
    .set(bearer(token))
    .send({ name: 'Bilal', ...body, id: undefined })
    .expect(200);
  return res.body as {
    id: string;
    balance: string;
    syncSeq: number;
    creditLimit: string | null;
    [key: string]: unknown;
  };
}

/** Today's date in the shop (Asia/Karachi). */
export const karachiToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Karachi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
