import { randomUUID } from 'node:crypto';
import {
  karachiToday,
  milkSale,
  setupShop,
  type Shop,
} from './support/shop.js';
import { bearer, createTestApp, type TestApp } from './support/test-app.js';

type OpResult = {
  opId: string | null;
  status: string;
  id?: string;
  flags: string[];
  errors: string[];
};

describe('Device sync push (e2e)', () => {
  let t: TestApp;
  let shop: Shop;
  let other: Shop;

  const push = async (operations: unknown[], key = shop.deviceKey) =>
    (
      await t
        .http()
        .post('/api/v1/device/sync/push')
        .set('x-device-key', key)
        .send({ operations })
        .expect(200)
    ).body.results as OpResult[];
  const op = (
    type: string,
    payload: unknown,
    actorMembershipId: string = shop.cashier.membershipId,
  ) => ({ opId: randomUUID(), type, actorMembershipId, payload });

  beforeAll(async () => {
    t = await createTestApp();
    shop = await setupShop(t, 'push');
    other = await setupShop(t, 'push-other');
  });
  afterAll(async () => {
    await t.close();
  });

  it('runs one outbox in order: customer, udhaar sale, payment, cash entry; a retry is all duplicates', async () => {
    const customerId = randomUUID();
    const ops = [
      op('customer.upsert', {
        id: customerId,
        name: 'Offline Khan',
        phone: '03211234567',
      }),
      op(
        'sale.create',
        milkSale(shop, 2, [{ method: 'udhaar', amount: '500', customerId }]),
      ),
      op('ledger.entry', {
        id: randomUUID(),
        customerId,
        type: 'payment',
        amount: '200',
        method: 'cash',
        occurredAt: new Date().toISOString(),
      }),
      op('cash.entry', {
        id: randomUUID(),
        direction: 'out',
        type: 'expense',
        category: 'tea_food',
        amount: '60',
        source: 'drawer',
        occurredAt: new Date().toISOString(),
      }),
    ];
    const first = await push(ops);
    expect(first.map((r) => [r.status, r.flags])).toEqual([
      ['accepted', []],
      ['accepted', []],
      ['accepted', []],
      ['accepted', ['cashier_entry']],
    ]);
    expect(first.map((r) => r.opId)).toEqual(ops.map((o) => o.opId));
    expect(first[0].id).toBe(customerId);

    const again = await push(ops);
    expect(again.map((r) => r.status)).toEqual([
      'duplicate',
      'duplicate',
      'duplicate',
      'duplicate',
    ]);
    expect(again[1].id).toBe(first[1].id);

    const c = await t
      .http()
      .get(shop.org(`/customers/${customerId}`))
      .set(bearer(shop.owner.accessToken))
      .expect(200);
    expect(c.body).toMatchObject({ balance: '300.00', phone: '+923211234567' });
  });

  it('rejects tampered retries, bad shapes, unknown customers and strangers', async () => {
    const entry = {
      id: randomUUID(),
      customerId: randomUUID(),
      type: 'payment',
      amount: '10',
      method: 'cash',
      occurredAt: new Date().toISOString(),
    };
    const customer = op('customer.upsert', {
      id: entry.customerId,
      name: 'X',
    });
    const [, unknown] = await push([
      { opId: 'not-a-uuid', type: 'cash.entry', payload: {} },
      op('ledger.entry', { ...entry, customerId: randomUUID() }),
    ]);
    expect(unknown.status).toBe('rejected');
    const [bad] = await push([{ opId: 'x', type: 'nope' }]);
    expect(bad).toMatchObject({ opId: 'x', status: 'rejected' });

    const [, ok] = await push([customer, op('ledger.entry', entry)]);
    expect(ok.status).toBe('accepted');
    const [tampered] = await push([
      op('ledger.entry', { ...entry, amount: '11' }),
    ]);
    expect(tampered.status).toBe('rejected');

    // An actor from another shop is refused; so is a missing actor.
    const [stranger, noActor] = await push([
      op(
        'customer.upsert',
        { id: randomUUID(), name: 'Y' },
        other.cashier.membershipId,
      ),
      { opId: randomUUID(), type: 'cash.entry', payload: {} },
    ]);
    expect(stranger.status).toBe('rejected');
    expect(noActor.status).toBe('rejected');
  });

  it('flags not_permitted for a disabled member, and rejects a day close without cash.close', async () => {
    const m = await t
      .http()
      .post(shop.org('/members'))
      .set(bearer(shop.owner.accessToken))
      .send({
        fullName: 'Gone',
        roleKey: 'cashier',
        pin: '4444',
        branchIds: [shop.owner.mainBranchId],
      })
      .expect(201);
    await t
      .http()
      .patch(shop.org(`/members/${m.body.membershipId}`))
      .set(bearer(shop.owner.accessToken))
      .send({ status: 'disabled' })
      .expect(204);
    const [late] = await push([
      op(
        'customer.upsert',
        { id: randomUUID(), name: 'Late entry' },
        m.body.membershipId,
      ),
    ]);
    expect(late).toMatchObject({
      status: 'accepted',
      flags: ['not_permitted'],
    });

    const close = {
      id: randomUUID(),
      businessDate: karachiToday(),
      counted: '0',
      leftInDrawer: '0',
    };
    const [denied] = await push([op('day.close', close)]);
    expect(denied.status).toBe('rejected');
    expect(denied.errors.join()).toMatch(/not_permitted/);

    // A manager's offline close is accepted even when the server sees a difference: flagged reason_missing.
    const [closed] = await push([
      op('day.close', close, shop.manager.membershipId),
    ]);
    expect(closed.status).toBe('accepted');
    expect(closed.flags).toEqual(['reason_missing']);
    const [dup] = await push([
      op('day.close', close, shop.manager.membershipId),
    ]);
    expect(dup.status).toBe('duplicate');
  });

  it('needs a valid device key and at most 100 operations', async () => {
    await t
      .http()
      .post('/api/v1/device/sync/push')
      .send({ operations: [op('cash.entry', {})] })
      .expect(401);
    await t
      .http()
      .post('/api/v1/device/sync/push')
      .set('x-device-key', shop.deviceKey)
      .send({ operations: Array.from({ length: 101 }, () => ({})) })
      .expect(400);
  });
});
