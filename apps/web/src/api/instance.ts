import { ApiClient } from './client';

export const API_URL: string = import.meta.env.VITE_API_URL || 'http://localhost:3000/api/v1';

/**
 * True only in `vite dev` with VITE_DEMO=1. `import.meta.env.DEV` is replaced by `false` in production
 * builds, so the demo branch below is dead code there and the fixtures are not even bundled.
 */
export const DEMO_MODE: boolean = import.meta.env.DEV && import.meta.env.VITE_DEMO === '1';

export async function createApiClient(): Promise<ApiClient> {
  if (import.meta.env.DEV && import.meta.env.VITE_DEMO === '1') {
    const { createDemoFetch } = await import('../demo/demoFetch');
    return new ApiClient({ baseUrl: API_URL, fetch: createDemoFetch(API_URL) });
  }
  return new ApiClient({ baseUrl: API_URL });
}
