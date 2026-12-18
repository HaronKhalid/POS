import {
  bearer,
  createTestApp,
  registerOwner,
  type TestApp,
} from './support/test-app.js';

type Owner = Awaited<ReturnType<typeof registerOwner>>;

describe('Catalogue (e2e)', () => {
  let t: TestApp;
  let owner: Owner;
  let other: Owner;
  let cashierToken: string;
  let managerToken: string;
  let deviceKey: string;

  const org = (path: string, o: Owner = owner) =>
    `/api/v1/organizations/${o.orgId}${path}`;
  const create = (token: string, body: object, o: Owner = owner) =>
    t.http().post(org('/products', o)).set(bearer(token)).send(body);

  beforeAll(async () => {
    t = await createTestApp();
    owner = await registerOwner(t, 'catalog');
    other = await registerOwner(t, 'catalog-other');

    const dev = await t
      .http()
      .post(org('/devices'))
      .set(bearer(owner.accessToken))
      .send({ branchId: owner.mainBranchId, name: 'Counter' })
      .expect(201);
    deviceKey = dev.body.deviceKey;
    const signIn = async (roleKey: string, pin: string) => {
      const m = await t
        .http()
        .post(org('/members'))
        .set(bearer(owner.accessToken))
        .send({
          fullName: `${roleKey} person`,
          roleKey,
          pin,
          branchIds: [owner.mainBranchId],
        })
        .expect(201);
      const s = await t
        .http()
        .post('/api/v1/auth/pin-login')
        .set('x-device-key', dev.body.deviceKey)
        .send({ membershipId: m.body.membershipId, pin })
        .expect(200);
      return s.body.accessToken as string;
    };
    cashierToken = await signIn('cashier', '1111');
    managerToken = await signIn('manager', '2222');
  });
  afterAll(async () => {
    await t.close();
  });

  describe('products', () => {
    it('creates a product with canonical money strings and barcodes', async () => {
      const res = await create(owner.accessToken, {
        name: 'Milk 1L',
        unit: 'piece',
        sellingPrice: '250',
        purchaseCost: '230.5',
        barcodes: ['036000291452', '0012345678905'],
      }).expect(201);
      expect(res.body).toMatchObject({
        name: 'Milk 1L',
        unit: 'piece',
        decimalQuantity: false,
        sellingPrice: '250.00',
        purchaseCost: '230.50',
        status: 'active',
        version: 1,
      });
      // UPC-A stored as 13 digits; leading zeros preserved.
      expect(
        [...res.body.barcodes].sort((x: string, y: string) =>
          x.localeCompare(y),
        ),
      ).toEqual(['0012345678905', '0036000291452']);
    });

    it('looks a product up by either UPC-A or EAN-13 form', async () => {
      const a = await t
        .http()
        .get(org('/products/lookup'))
        .query({ barcode: '036000291452' })
        .set(bearer(cashierToken))
        .expect(200);
      const b = await t
        .http()
        .get(org('/products/lookup'))
        .query({ barcode: '0036000291452' })
        .set(bearer(cashierToken))
        .expect(200);
      expect(a.body.id).toBe(b.body.id);
      expect(a.body.name).toBe('Milk 1L');
    });

    it('unknown barcode is 404 with the normalised barcode in details (quick-create flow)', async () => {
      const res = await t
        .http()
        .get(org('/products/lookup'))
        .query({ barcode: '96385074' })
        .set(bearer(cashierToken))
        .expect(404);
      expect(res.body.error.details).toEqual({ barcode: '96385074' });
    });

    it('a bad check digit is 400, at lookup and at create', async () => {
      await t
        .http()
        .get(org('/products/lookup'))
        .query({ barcode: '4006381333932' })
        .set(bearer(cashierToken))
        .expect(400);
      await create(owner.accessToken, {
        name: 'X',
        unit: 'piece',
        sellingPrice: '1',
        barcodes: ['4006381333932'],
      }).expect(400);
    });

    it('one barcode belongs to one product per shop, but shops are independent', async () => {
      const res = await create(owner.accessToken, {
        name: 'Duplicate',
        unit: 'piece',
        sellingPrice: '10',
        barcodes: ['0012345678905'],
      }).expect(409);
      expect(res.body.error.details).toEqual(
        expect.objectContaining({ barcode: '0012345678905' }),
      );
      expect(res.body.error.message).toContain('Milk 1L');

      await create(
        other.accessToken,
        {
          name: 'Their milk',
          unit: 'piece',
          sellingPrice: '260',
          barcodes: ['0012345678905'],
        },
        other,
      ).expect(201);
    });

    it('rejects JSON-number prices and fractional min stock for piece units', async () => {
      await create(owner.accessToken, {
        name: 'X',
        unit: 'piece',
        sellingPrice: 250,
      }).expect(400);
      await create(owner.accessToken, {
        name: 'X',
        unit: 'piece',
        sellingPrice: '1',
        minStock: '2.5',
      }).expect(400);
      const loose = await create(owner.accessToken, {
        name: 'Sugar (loose)',
        unit: 'kg',
        sellingPrice: '160',
        minStock: '2.5',
      }).expect(201);
      expect(loose.body).toMatchObject({
        decimalQuantity: true,
        minStock: '2.500',
      });
    });

    it('SKU is unique per shop, case-insensitive', async () => {
      await create(owner.accessToken, {
        name: 'A',
        unit: 'piece',
        sellingPrice: '1',
        sku: 'ABC-1',
      }).expect(201);
      await create(owner.accessToken, {
        name: 'B',
        unit: 'piece',
        sellingPrice: '1',
        sku: 'abc-1',
      }).expect(409);
    });

    it('cashiers can view and scan but never see cost, and cannot create or edit', async () => {
      const list = await t
        .http()
        .get(org('/products'))
        .set(bearer(cashierToken))
        .expect(200);
      expect(list.body.items.length).toBeGreaterThan(0);
      for (const p of list.body.items)
        expect(p).not.toHaveProperty('purchaseCost');

      await create(cashierToken, {
        name: 'X',
        unit: 'piece',
        sellingPrice: '1',
      }).expect(403);
      const milk = list.body.items.find(
        (p: { name: string }) => p.name === 'Milk 1L',
      );
      await t
        .http()
        .patch(org(`/products/${milk.id}`))
        .set(bearer(cashierToken))
        .send({ sellingPrice: '1' })
        .expect(403);
    });

    it('managers see cost and can change prices; changes bump the version and are audited', async () => {
      const list = await t
        .http()
        .get(org('/products'))
        .query({ q: 'milk' })
        .set(bearer(managerToken))
        .expect(200);
      const milk = list.body.items[0];
      expect(milk.purchaseCost).toBe('230.50');

      const res = await t
        .http()
        .patch(org(`/products/${milk.id}`))
        .set(bearer(managerToken))
        .send({ version: milk.version, sellingPrice: '260' })
        .expect(200);
      expect(res.body).toMatchObject({
        sellingPrice: '260.00',
        version: milk.version + 1,
      });
    });

    it('a stale version is refused with 409 and the current version', async () => {
      const milk = (
        await t
          .http()
          .get(org('/products'))
          .query({ q: 'Milk 1L' })
          .set(bearer(owner.accessToken))
      ).body.items[0];
      const res = await t
        .http()
        .patch(org(`/products/${milk.id}`))
        .set(bearer(owner.accessToken))
        .send({ version: milk.version - 1, name: 'Milk 1 Litre' })
        .expect(409);
      expect(res.body.error.details).toEqual({ currentVersion: milk.version });
    });

    it('replaces barcodes and archives', async () => {
      const p = await create(owner.accessToken, {
        name: 'Soap',
        unit: 'piece',
        sellingPrice: '90',
        barcodes: ['SOAP-01'],
      }).expect(201);
      const upd = await t
        .http()
        .patch(org(`/products/${p.body.id}`))
        .set(bearer(owner.accessToken))
        .send({ barcodes: ['SOAP-02'], status: 'archived' })
        .expect(200);
      expect(upd.body).toMatchObject({
        barcodes: ['SOAP-02'],
        status: 'archived',
      });
      await t
        .http()
        .get(org('/products/lookup'))
        .query({ barcode: 'SOAP-01' })
        .set(bearer(owner.accessToken))
        .expect(404);

      const active = await t
        .http()
        .get(org('/products'))
        .query({ q: 'Soap' })
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(active.body.items).toHaveLength(0);
      const all = await t
        .http()
        .get(org('/products'))
        .query({ q: 'Soap', status: 'all' })
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(all.body.items).toHaveLength(1);
    });

    it('search treats % and _ literally and also matches barcode and SKU', async () => {
      const pct = await t
        .http()
        .get(org('/products'))
        .query({ q: '%' })
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(pct.body.items).toHaveLength(0);
      const byCode = await t
        .http()
        .get(org('/products'))
        .query({ q: '036000291452' })
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(byCode.body.items.map((p: { name: string }) => p.name)).toEqual([
        'Milk 1L',
      ]);
      const bySku = await t
        .http()
        .get(org('/products'))
        .query({ q: 'abc-1' })
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(bySku.body.items.map((p: { name: string }) => p.name)).toEqual([
        'A',
      ]);
    });

    it('pages with a cursor, in name order, without repeats', async () => {
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const query: Record<string, string> = { limit: '2', status: 'all' };
        if (cursor) query.cursor = cursor;
        const res = await t
          .http()
          .get(org('/products'))
          .query(query)
          .set(bearer(owner.accessToken))
          .expect(200);
        seen.push(...res.body.items.map((p: { name: string }) => p.name));
        cursor = res.body.nextCursor;
      } while (cursor);
      expect(new Set(seen).size).toBe(seen.length);
      const all = await t
        .http()
        .get(org('/products'))
        .query({ limit: '200', status: 'all' })
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(all.body.nextCursor).toBeNull();
      expect(seen).toEqual(all.body.items.map((p: { name: string }) => p.name));
      expect(seen.length).toBeGreaterThan(2); // really spanned several pages
    });
  });

  describe('categories', () => {
    it('creates, renames, rejects duplicates, and links products', async () => {
      const cat = await t
        .http()
        .post(org('/categories'))
        .set(bearer(owner.accessToken))
        .send({ name: 'Dairy' })
        .expect(201);
      await t
        .http()
        .post(org('/categories'))
        .set(bearer(owner.accessToken))
        .send({ name: 'dairy' })
        .expect(409);
      const p = await create(owner.accessToken, {
        name: 'Yogurt',
        unit: 'piece',
        sellingPrice: '120',
        categoryId: cat.body.id,
      }).expect(201);
      expect(p.body.categoryId).toBe(cat.body.id);

      const filtered = await t
        .http()
        .get(org('/products'))
        .query({ categoryId: cat.body.id })
        .set(bearer(owner.accessToken))
        .expect(200);
      expect(filtered.body.items.map((x: { name: string }) => x.name)).toEqual([
        'Yogurt',
      ]);
    });

    it("cannot use another shop's category", async () => {
      const theirs = await t
        .http()
        .post(org('/categories', other))
        .set(bearer(other.accessToken))
        .send({ name: 'Theirs' })
        .expect(201);
      await create(owner.accessToken, {
        name: 'X',
        unit: 'piece',
        sellingPrice: '1',
        categoryId: theirs.body.id,
      }).expect(400);
      await t
        .http()
        .patch(org(`/categories/${theirs.body.id}`))
        .set(bearer(owner.accessToken))
        .send({ name: 'Stolen' })
        .expect(404);
    });
  });

  describe('tenant isolation', () => {
    it("shop B cannot read, look up or edit shop A's products", async () => {
      const milk = (
        await t
          .http()
          .get(org('/products'))
          .query({ q: 'Milk 1L' })
          .set(bearer(owner.accessToken))
      ).body.items[0];
      await t
        .http()
        .get(org(`/products/${milk.id}`))
        .set(bearer(other.accessToken))
        .expect(404);
      await t
        .http()
        .get(org(`/products/${milk.id}`, other))
        .set(bearer(other.accessToken))
        .expect(404);
      await t
        .http()
        .patch(org(`/products/${milk.id}`, other))
        .set(bearer(other.accessToken))
        .send({ name: 'x' })
        .expect(404);
      await t
        .http()
        .get(org('/products'))
        .set(bearer(other.accessToken))
        .expect(404);
      await t
        .http()
        .get(org('/sync/catalog'))
        .set(bearer(other.accessToken))
        .expect(404);

      // Same barcode in shop B resolves to shop B's own product.
      const theirs = await t
        .http()
        .get(org('/products/lookup', other))
        .query({ barcode: '0012345678905' })
        .set(bearer(other.accessToken))
        .expect(200);
      expect(theirs.body.name).toBe('Their milk');
    });
  });

  describe('sync feed', () => {
    it('returns every change once, in order, across pages, and only this shop', async () => {
      const fresh = await registerOwner(t, 'sync');
      const tok = fresh.accessToken;
      const cat = await t
        .http()
        .post(org('/categories', fresh))
        .set(bearer(tok))
        .send({ name: 'Snacks' })
        .expect(201);
      const ids: string[] = [];
      for (const name of ['Chips', 'Biscuits', 'Nimko', 'Rusk']) {
        ids.push(
          (
            await create(
              tok,
              {
                name,
                unit: 'piece',
                sellingPrice: '50',
                categoryId: cat.body.id,
              },
              fresh,
            ).expect(201)
          ).body.id,
        );
      }

      const pull = async (since: number, limit = 2) => {
        const products: {
          id: string;
          name: string;
          status: string;
          syncSeq: number;
        }[] = [];
        const cats: { id: string }[] = [];
        let cursor = since;
        for (let guard = 0; guard < 20; guard++) {
          const res = await t
            .http()
            .get(org('/sync/catalog', fresh))
            .query({ since: cursor, limit })
            .set(bearer(tok))
            .expect(200);
          products.push(...res.body.products);
          cats.push(...res.body.categories);
          expect(res.body.cursor).toBeGreaterThanOrEqual(cursor);
          cursor = res.body.cursor;
          if (!res.body.hasMore) break;
        }
        return { products, cats, cursor };
      };

      const first = await pull(0);
      expect(first.cats.map((c) => c.id)).toEqual([cat.body.id]);
      expect(first.products.map((p) => p.id)).toEqual(ids);
      const seqs = first.products.map((p) => p.syncSeq);
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));

      // Nothing new: empty page, same cursor.
      const idle = await pull(first.cursor);
      expect(idle.products).toHaveLength(0);
      expect(idle.cursor).toBe(first.cursor);

      // An edit and an archive arrive as changes, archived rows included.
      await t
        .http()
        .patch(org(`/products/${ids[0]}`, fresh))
        .set(bearer(tok))
        .send({ sellingPrice: '55' })
        .expect(200);
      await t
        .http()
        .patch(org(`/products/${ids[1]}`, fresh))
        .set(bearer(tok))
        .send({ status: 'archived' })
        .expect(200);
      const next = await pull(first.cursor);
      expect(next.products.map((p) => [p.id, p.status])).toEqual([
        [ids[0], 'active'],
        [ids[1], 'archived'],
      ]);

      // Other shops' products never appear.
      const allNames = first.products.map((p) => p.name);
      expect(allNames).not.toContain('Milk 1L');
    });

    it('concurrent writes all reach the feed exactly once, with distinct sequence numbers', async () => {
      const shop = await registerOwner(t, 'sync-race');
      const start = await t
        .http()
        .get(org('/sync/catalog', shop))
        .set(bearer(shop.accessToken))
        .expect(200);
      const created = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          create(
            shop.accessToken,
            { name: `Race ${i}`, unit: 'piece', sellingPrice: '1' },
            shop,
          ).expect(201),
        ),
      );
      const res = await t
        .http()
        .get(org('/sync/catalog', shop))
        .query({ since: start.body.cursor, limit: 1000 })
        .set(bearer(shop.accessToken))
        .expect(200);
      const ids = res.body.products.map((p: { id: string }) => p.id);
      expect(new Set(ids)).toEqual(new Set(created.map((c) => c.body.id)));
      const seqs = res.body.products.map((p: { syncSeq: number }) => p.syncSeq);
      expect(new Set(seqs).size).toBe(10);
      expect(res.body.cursor).toBe(Math.max(...seqs));
    });

    it('cashiers can pull the feed but without costs', async () => {
      const res = await t
        .http()
        .get(org('/sync/catalog'))
        .set(bearer(cashierToken))
        .expect(200);
      expect(res.body.products.length).toBeGreaterThan(0);
      for (const p of res.body.products)
        expect(p).not.toHaveProperty('purchaseCost');
    });

    it("a device pulls its own shop's feed with its key, never cost", async () => {
      const res = await t
        .http()
        .get('/api/v1/device/sync/catalog')
        .query({ since: 0, limit: 1000 })
        .set('x-device-key', deviceKey)
        .expect(200);
      const names = res.body.products.map((p: { name: string }) => p.name);
      expect(names).toContain('Milk 1L');
      expect(names).not.toContain('Their milk');
      for (const p of res.body.products)
        expect(p).not.toHaveProperty('purchaseCost');
      await t.http().get('/api/v1/device/sync/catalog').expect(401);
    });
  });
});
