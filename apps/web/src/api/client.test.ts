import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from './client';

const BASE = 'http://api.test/api/v1';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function mockFetch(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    return handler(url, init);
  });
  return { fn, calls };
}

const headersOf = (init: RequestInit) => (init.headers ?? {}) as Record<string, string>;

describe('ApiClient web session', () => {
  // Node 26 may expose a stub localStorage without methods; check the jsdom window's storage if present.
  const storages = () => [window.localStorage, window.sessionStorage].filter((s) => s && typeof s.clear === 'function');
  beforeEach(() => {
    for (const s of storages()) s.clear();
  });

  it('logs in with the cookie flow and keeps the access token only in memory', async () => {
    const { fn, calls } = mockFetch(() => json({ accessToken: 'AT1', expiresIn: 900 }));
    const api = new ApiClient({ baseUrl: BASE, fetch: fn });
    await api.login('owner@example.com', 'secret123');
    expect(calls[0]!.url).toBe(`${BASE}/auth/web/login`);
    expect(calls[0]!.init.credentials).toBe('include');
    expect(api.token).toBe('AT1');
    for (const s of storages()) expect(s.length).toBe(0);
  });

  it('refresh sends the CSRF header with credentials and is single-flight', async () => {
    let resolve!: (r: Response) => void;
    const { fn, calls } = mockFetch(() => new Promise<Response>((r) => (resolve = r)));
    const api = new ApiClient({ baseUrl: BASE, fetch: fn });
    const a = api.refresh();
    const b = api.refresh();
    const c = api.refresh();
    resolve(json({ accessToken: 'AT2', expiresIn: 900 }));
    expect(await Promise.all([a, b, c])).toEqual([true, true, true]);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(calls[0]!.url).toBe(`${BASE}/auth/web/refresh`);
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.credentials).toBe('include');
    expect(headersOf(calls[0]!.init)['X-Requested-With']).toBe('dtpos-web');
    expect(api.token).toBe('AT2');
  });

  it('concurrent 401s trigger one refresh and every request retries once', async () => {
    let refreshes = 0;
    const { fn, calls } = mockFetch((url, init) => {
      if (url.endsWith('/auth/web/refresh')) {
        refreshes++;
        return json({ accessToken: `NEW${refreshes}`, expiresIn: 900 });
      }
      const auth = headersOf(init).Authorization;
      return auth === 'Bearer NEW1' ? json({ ok: url }) : json({ error: { code: 'UNAUTHORIZED', message: 'expired' } }, 401);
    });
    // Seed a stale token by logging in against a handler that returns OLD.
    const api2 = new ApiClient({
      baseUrl: BASE,
      fetch: async (url, init) => (url.endsWith('/auth/web/login') ? json({ accessToken: 'OLD', expiresIn: 900 }) : fn(url, init)),
    });
    await api2.login('a@b.c', 'x');
    const results = await Promise.all([api2.get('/one'), api2.get('/two'), api2.get('/three')]);
    expect(results).toEqual([{ ok: `${BASE}/one` }, { ok: `${BASE}/two` }, { ok: `${BASE}/three` }]);
    expect(refreshes).toBe(1);
    // Bearer calls never send cookies.
    const apiCalls = calls.filter((c) => !c.url.includes('/auth/'));
    expect(apiCalls.every((c) => c.init.credentials === 'omit')).toBe(true);
  });

  it('signs out when refresh fails after a 401', async () => {
    const { fn } = mockFetch((url) =>
      url.endsWith('/auth/web/login')
        ? json({ accessToken: 'AT', expiresIn: 900 })
        : json({ error: { code: 'UNAUTHORIZED', message: 'nope' } }, 401),
    );
    const api = new ApiClient({ baseUrl: BASE, fetch: fn });
    const signedOut = vi.fn();
    api.onSignedOut(signedOut);
    await api.login('a@b.c', 'x');
    await expect(api.get('/x')).rejects.toBeInstanceOf(ApiError);
    expect(signedOut).toHaveBeenCalledTimes(1);
    expect(api.isSignedIn).toBe(false);
  });

  it('refreshes before the access token expires', async () => {
    let now = 1_000_000;
    const { fn, calls } = mockFetch((url) => {
      if (url.endsWith('/auth/web/login')) return json({ accessToken: 'A', expiresIn: 60 });
      if (url.endsWith('/auth/web/refresh')) return json({ accessToken: 'B', expiresIn: 60 });
      return json({});
    });
    const api = new ApiClient({ baseUrl: BASE, fetch: fn, now: () => now, refreshSkewMs: 10_000 });
    await api.login('a@b.c', 'x');
    await api.get('/x');
    expect(calls.filter((c) => c.url.endsWith('/refresh'))).toHaveLength(0);
    now += 55_000; // within the 10 s skew of expiry
    await api.get('/x');
    expect(calls.filter((c) => c.url.endsWith('/refresh'))).toHaveLength(1);
    expect(headersOf(calls.at(-1)!.init).Authorization).toBe('Bearer B');
  });

  it('does not call the API without a session', async () => {
    const { fn, calls } = mockFetch(() => json({ error: { code: 'X', message: 'no cookie' } }, 401));
    const api = new ApiClient({ baseUrl: BASE, fetch: fn });
    await expect(api.get('/x')).rejects.toMatchObject({ status: 401 });
    expect(calls.map((c) => c.url)).toEqual([`${BASE}/auth/web/refresh`]);
  });

  it('parses the error envelope', async () => {
    const { fn } = mockFetch((url) =>
      url.endsWith('/auth/web/login')
        ? json({ error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password', requestId: 'r1' } }, 401)
        : json({}),
    );
    const api = new ApiClient({ baseUrl: BASE, fetch: fn });
    const err = await api.login('a@b.c', 'bad').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid email or password', requestId: 'r1' });
  });

  it('builds query strings and skips empty values', () => {
    const api = new ApiClient({ baseUrl: `${BASE}/`, fetch: vi.fn() });
    expect(api.url('/sales', { branchId: undefined, from: '2026-12-15T00:00:00+05:00', flagged: true, q: '' })).toBe(
      `${BASE}/sales?from=2026-12-15T00%3A00%3A00%2B05%3A00&flagged=true`,
    );
  });

  it('logout revokes and clears the token even if the call fails', async () => {
    const { fn, calls } = mockFetch((url) => {
      if (url.endsWith('/auth/web/login')) return json({ accessToken: 'A', expiresIn: 900 });
      throw new TypeError('network');
    });
    const api = new ApiClient({ baseUrl: BASE, fetch: fn });
    await api.login('a@b.c', 'x');
    await expect(api.logout()).rejects.toThrow();
    expect(api.isSignedIn).toBe(false);
    expect(calls.at(-1)!.init.credentials).toBe('include');
  });
});
