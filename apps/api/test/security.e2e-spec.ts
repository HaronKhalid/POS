import { randomUUID } from 'node:crypto';
import pg from 'pg';
import {
  bearer,
  createTestApp,
  registerOwner,
  type TestApp,
} from './support/test-app.js';

type Owner = Awaited<ReturnType<typeof registerOwner>>;

/**
 * Regression tests for the security review (docs/security/threat-model.md, findings SEC-xx).
 * Each test reproduces an attack that worked before the fix.
 */
describe('Security regressions (e2e)', () => {
  let t: TestApp;
  let a: Owner;
  let b: Owner;
  let deviceKey: string;
  let deviceId: string;
  let deviceCode: number;
  let cashier: string;
  let product: string;
  let receiptSeq = 0;

  const org = (path: string, o: Owner = a) =>
    `/api/v1/organizations/${o.orgId}${path}`;
  const pinLogin = (membershipId: string, pin: string, key = deviceKey) =>
    t
      .http()
      .post('/api/v1/auth/pin-login')
      .set('x-device-key', key)
      .send({ membershipId, pin });
  const addCashier = async (pin: string) => {
    const r = await t
      .http()
      .post(org('/members'))
      .set(bearer(a.accessToken))
      .send({ fullName: 'Cashier', roleKey: 'cashier', pin, allBranches: true })
      .expect(201);
    return r.body.membershipId as string;
  };
  const addDevice = async (name: string) => {
    const r = await t
      .http()
      .post(org('/devices'))
      .set(bearer(a.accessToken))
      .send({ branchId: a.mainBranchId, name })
      .expect(201);
    return {
      key: r.body.deviceKey as string,
      id: r.body.device.id as string,
      code: r.body.device.code as number,
    };
  };
  const sale = (unitPrice: string, items = 1) => {
    const total = (
      BigInt(unitPrice.replace('.', '')) * BigInt(items)
    ).toString();
    const money = `${total.slice(0, -2) || '0'}.${total.slice(-2).padStart(2, '0')}`;
    return {
      clientTransactionId: randomUUID(),
      receiptNumber: `B01-D${String(deviceCode).padStart(2, '0')}-${String(++receiptSeq).padStart(6, '0')}`,
      cashierMembershipId: cashier,
      soldAt: new Date().toISOString(),
      items: Array.from({ length: items }, () => ({
        productId: product,
        barcode: '5012345678900',
        quantity: '1',
        unitPrice,
      })),
      payments: [{ method: 'cash', amount: money, tendered: money }],
      totals: {
        subtotal: money,
        discountTotal: '0',
        taxTotal: '0',
        grandTotal: money,
        paidTotal: money,
        changeDue: '0',
      },
    };
  };

  beforeAll(async () => {
    t = await createTestApp();
    a = await registerOwner(t, 'sec-a');
    b = await registerOwner(t, 'sec-b');
    ({
      key: deviceKey,
      id: deviceId,
      code: deviceCode,
    } = await addDevice('Counter'));
    cashier = await addCashier('1234');
    const p = await t
      .http()
      .post(org('/products'))
      .set(bearer(a.accessToken))
      .send({ name: 'Tea', unit: 'piece', sellingPrice: '999999999999.99' })
      .expect(201);
    product = p.body.id;
  });
  afterAll(async () => {
    await t?.close();
  });

  describe('HTTP hardening (SEC-07, SEC-08)', () => {
    it('sends security headers and hides the framework', async () => {
      const r = await t.http().get('/api/v1/health').expect(200);
      expect(r.headers['x-powered-by']).toBeUndefined();
      expect(r.headers['x-content-type-options']).toBe('nosniff');
      expect(r.headers['x-frame-options']).toBe('DENY');
      expect(r.headers['content-security-policy']).toContain(
        "default-src 'none'",
      );
      expect(r.headers['strict-transport-security']).toContain('max-age=');
      expect(r.headers['referrer-policy']).toBe('no-referrer');
      expect(r.headers['cache-control']).toBe('no-store');
      expect(r.headers['access-control-allow-origin']).toBeUndefined();
    });

    it('refuses bodies over 100 kB on ordinary routes', async () => {
      const r = await t
        .http()
        .post('/api/v1/auth/login')
        .send({ email: 'a@example.test', password: 'x'.repeat(150_000) });
      expect(r.status).toBe(413);
    });

    it('accepts a full 50-sale batch over 100 kB on the sale upload route', async () => {
      const sales = Array.from({ length: 50 }, () => sale('10.00', 20));
      expect(JSON.stringify({ sales }).length).toBeGreaterThan(110_000);
      const r = await t
        .http()
        .post('/api/v1/device/sales')
        .set('x-device-key', deviceKey)
        .send({ sales })
        .expect(200);
      expect(
        r.body.results.every(
          (x: { status: string }) => x.status === 'accepted',
        ),
      ).toBe(true);
    });
  });

  describe('Inputs that used to cause 500s (SEC-09, SEC-10, SEC-11)', () => {
    it('rejects a device key whose id is not a UUID with 401', async () => {
      const key = `dtd_${'-'.repeat(36)}_${'a'.repeat(43)}`;
      await t.http().get('/api/v1/device').set('x-device-key', key).expect(401);
    });

    it('rejects a crafted product cursor with 400', async () => {
      const cursor = Buffer.from(JSON.stringify(['a', 'not-a-uuid'])).toString(
        'base64url',
      );
      await t
        .http()
        .get(org(`/products?cursor=${cursor}`))
        .set(bearer(a.accessToken))
        .expect(400);
    });

    it('sums sales beyond numeric(14,2) in the summary', async () => {
      const r = await t
        .http()
        .post('/api/v1/device/sales')
        .set('x-device-key', deviceKey)
        .send({ sales: [sale('999999999999.99'), sale('999999999999.99')] })
        .expect(200);
      expect(r.body.results.map((x: { status: string }) => x.status)).toEqual([
        'accepted',
        'accepted',
      ]);
      const s = await t
        .http()
        .get(
          org(
            '/sales/summary?from=2000-01-01T00:00:00Z&to=2100-01-01T00:00:00Z',
          ),
        )
        .set(bearer(a.accessToken))
        .expect(200);
      expect(BigInt(s.body.grandTotal.replace('.', ''))).toBeGreaterThan(
        199999999999998n,
      );
    });
  });

  describe('Branch ids from another shop (SEC-06)', () => {
    it('refuses stock adjustments and reads on another shop’s or a made-up branch', async () => {
      const own = await t
        .http()
        .post(org('/products', b))
        .set(bearer(b.accessToken))
        .send({ name: 'B item', unit: 'piece', sellingPrice: '1' })
        .expect(201);
      for (const branchId of [a.mainBranchId, randomUUID()]) {
        await t
          .http()
          .post(org('/inventory/adjustments', b))
          .set(bearer(b.accessToken))
          .send({
            clientOperationId: randomUUID(),
            branchId,
            items: [
              { productId: own.body.id, type: 'purchase', quantity: '5' },
            ],
          })
          .expect(404);
        await t
          .http()
          .get(org(`/inventory?branchId=${branchId}`, b))
          .set(bearer(b.accessToken))
          .expect(404);
        await t
          .http()
          .get(org(`/inventory/movements?branchId=${branchId}`, b))
          .set(bearer(b.accessToken))
          .expect(404);
      }
    });
  });

  describe('PIN brute force (SEC-04)', () => {
    it('verifies at most 5 PINs even when guesses arrive in parallel', async () => {
      const target = await addCashier('2468');
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          pinLogin(target, String(1000 + i)),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(5);
      expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(
        7,
      );
      // Still locked for the right PIN.
      await pinLogin(target, '2468').expect(429);
    });

    it('a correct PIN clears earlier wrong attempts', async () => {
      const target = await addCashier('1357');
      for (let i = 0; i < 4; i++) await pinLogin(target, '0000').expect(401);
      await pinLogin(target, '1357').expect(200);
      for (let i = 0; i < 4; i++) await pinLogin(target, '0000').expect(401);
      await pinLogin(target, '1357').expect(200);
    });
  });

  describe('PIN sessions are bound to their device (SEC-02, SEC-03)', () => {
    it('a revoked device’s PIN session stops working at once, access and refresh', async () => {
      const lost = await addDevice('Lost phone');
      const s = await pinLogin(cashier, '1234', lost.key).expect(200);
      await t
        .http()
        .get(org('/sales'))
        .set(bearer(s.body.accessToken))
        .expect(200);

      await t
        .http()
        .post(org(`/devices/${lost.id}/revoke`))
        .set(bearer(a.accessToken))
        .expect(204);

      await t
        .http()
        .get(org('/sales'))
        .set(bearer(s.body.accessToken))
        .expect(401);
      await t
        .http()
        .post('/api/v1/auth/refresh')
        .send({ refreshToken: s.body.refreshToken })
        .expect(401);
      // Password sessions and other devices are unaffected.
      await t.http().get(org('/sales')).set(bearer(a.accessToken)).expect(200);
      await pinLogin(cashier, '1234').expect(200);
    });

    it('a PIN session works only in the device’s shop', async () => {
      // The same person also belongs to shop B (inserted directly: the API has no invite flow yet).
      const client = new pg.Client({
        connectionString: process.env.DATABASE_URL,
      });
      await client.connect();
      try {
        const role = await client.query(
          `select id from roles where key = 'manager' and organization_id is null`,
        );
        const me = await t
          .http()
          .get('/api/v1/auth/me')
          .set(bearer(a.accessToken))
          .expect(200);
        await client.query(
          `insert into memberships (organization_id, user_id, role_id, all_branches) values ($1, $2, $3, true)`,
          [b.orgId, me.body.user.id, role.rows[0].id],
        );
      } finally {
        await client.end();
      }
      // Owner A sets a PIN and signs in on shop A's counter phone.
      await t
        .http()
        .put(org('/me/pin'))
        .set(bearer(a.accessToken))
        .send({ pin: '8642' })
        .expect(204);
      const s = await pinLogin(a.membershipId, '8642').expect(200);

      await t
        .http()
        .get(org('/branches', b))
        .set(bearer(a.accessToken))
        .expect(200); // password session: both shops
      await t
        .http()
        .get(org('/branches', b))
        .set(bearer(s.body.accessToken))
        .expect(404); // PIN session from shop A's phone: shop A only
      await t
        .http()
        .get(org('/branches'))
        .set(bearer(s.body.accessToken))
        .expect(200);
      const me = await t
        .http()
        .get('/api/v1/auth/me')
        .set(bearer(s.body.accessToken))
        .expect(200);
      expect(
        me.body.memberships.map(
          (m: { organization: { id: string } }) => m.organization.id,
        ),
      ).toEqual([a.orgId]);
      expect(me.body.user.pinDevice).toBeUndefined();
      expect(deviceId).toBeTruthy();
    });
  });
});
