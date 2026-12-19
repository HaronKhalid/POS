import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { ApiClient } from '../api/client';
import { App } from '../App';
import { SessionProvider } from '../auth/session';

export const BASE = 'http://api.test/api/v1';
export const ORG = '11111111-1111-4111-8111-111111111111';
export const BRANCH = '22222222-2222-4222-8222-222222222222';

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

export type Routes = Record<string, (body: unknown, url: URL) => Response>;

/**
 * A mocked fetch keyed by "METHOD /path" (path after the API base, with the organization prefix
 * shortened to "/org"). Unknown routes are 404 so tests notice unexpected calls.
 */
export function mockApi(routes: Routes) {
  const calls: { method: string; path: string; body: unknown; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const path = url.pathname.replace('/api/v1', '').replace(`/organizations/${ORG}`, '/org');
    const method = (init.method ?? 'GET').toUpperCase();
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body, init });
    const h = routes[`${method} ${path}`];
    if (!h) return json({ error: { code: 'NOT_FOUND', message: `no mock for ${method} ${path}` } }, 404);
    return h(body, url);
  });
  return { fetchFn, calls };
}

export function me(permissions: string[], roleKey = 'owner') {
  return {
    user: { id: 'user-1', email: 'owner@example.com', fullName: 'Test Owner', phone: null },
    memberships: [
      {
        membershipId: 'mem-1',
        organization: { id: ORG, name: 'Test Shop' },
        role: { key: roleKey, name: roleKey[0]!.toUpperCase() + roleKey.slice(1) },
        permissions,
        allBranches: true,
        branchIds: [],
        hasPin: true,
      },
    ],
  };
}

export const baseRoutes = (permissions: string[], roleKey = 'owner'): Routes => ({
  'POST /auth/web/refresh': () => json({ accessToken: 'AT', expiresIn: 900 }),
  'GET /auth/me': () => json(me(permissions, roleKey)),
  'GET /org': () =>
    json({ id: ORG, name: 'Test Shop', currencyCode: 'PKR', timezone: 'Asia/Karachi', status: 'active', createdAt: '2026-01-01T00:00:00Z' }),
  'GET /org/branches': () =>
    json([{ id: BRANCH, code: 1, name: 'Main Bazaar', address: null, phone: null, status: 'active', createdAt: '2026-01-01T00:00:00Z' }]),
});

export function renderApp(routes: Routes, path = '/') {
  const { fetchFn, calls } = mockApi(routes);
  const api = new ApiClient({ baseUrl: BASE, fetch: fetchFn });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <SessionProvider api={api}>
          <App />
        </SessionProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { ...utils, calls, api };
}
