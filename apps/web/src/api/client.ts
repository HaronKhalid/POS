import type { ApiErrorBody, TokenResponse } from './types';

/**
 * Browser session per m4-contract §2:
 * - the refresh token lives only in the httpOnly cookie `dtpos_rt` (set by the server; JS never sees it);
 * - the access token lives only in this object's memory (never localStorage/sessionStorage);
 * - refresh is single-flight: concurrent callers share one POST /auth/web/refresh;
 * - an API call that gets 401 refreshes once and retries once.
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  readonly requestId: string | undefined;

  constructor(status: number, code: string, message: string, details?: unknown, requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type QueryValue = string | number | boolean | null | undefined;

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
  signal?: AbortSignal;
}

export interface ApiClientOptions {
  baseUrl: string;
  fetch?: FetchLike;
  /** Clock, for tests. */
  now?: () => number;
  /** Refresh this many ms before expiry. */
  refreshSkewMs?: number;
}

const CSRF_HEADER = { 'X-Requested-With': 'dtpos-web' } as const;

export class ApiClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly now: () => number;
  private readonly skew: number;
  private accessToken: string | null = null;
  private expiresAt = 0;
  private refreshing: Promise<boolean> | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(opts: ApiClientOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, '');
    // Bind so a window.fetch reference keeps its receiver.
    this.fetchImpl = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.now = opts.now ?? (() => Date.now());
    this.skew = opts.refreshSkewMs ?? 30_000;
  }

  /** Called when the session ends (refresh failed or logout). */
  onSignedOut(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get isSignedIn(): boolean {
    return this.accessToken !== null;
  }

  /** The bearer token, for tests and for building one-off authenticated downloads. Never persist it. */
  get token(): string | null {
    return this.accessToken;
  }

  url(path: string, query?: Record<string, QueryValue>): string {
    const qs = new URLSearchParams();
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
      }
    }
    const s = qs.toString();
    return `${this.baseUrl}${path}${s ? `?${s}` : ''}`;
  }

  private setToken(t: TokenResponse) {
    this.accessToken = t.accessToken;
    this.expiresAt = this.now() + t.expiresIn * 1000;
  }

  private clearToken(notify: boolean) {
    const had = this.accessToken !== null;
    this.accessToken = null;
    this.expiresAt = 0;
    if (notify && had) for (const l of this.listeners) l();
  }

  async login(email: string, password: string): Promise<void> {
    const res = await this.fetchImpl(this.url('/auth/web/login'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json', ...CSRF_HEADER },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) throw await toApiError(res);
    this.setToken((await res.json()) as TokenResponse);
  }

  /**
   * Single-flight silent refresh using the httpOnly cookie. Resolves true when a new access token
   * was obtained. Never throws: a failed refresh just means "not signed in".
   */
  refresh(): Promise<boolean> {
    if (!this.refreshing) {
      this.refreshing = (async () => {
        try {
          const res = await this.fetchImpl(this.url('/auth/web/refresh'), {
            method: 'POST',
            credentials: 'include',
            headers: { ...CSRF_HEADER },
          });
          if (!res.ok) {
            this.clearToken(true);
            return false;
          }
          this.setToken((await res.json()) as TokenResponse);
          return true;
        } catch {
          // Network failure: keep whatever we had; the next call will try again.
          return false;
        } finally {
          this.refreshing = null;
        }
      })();
    }
    return this.refreshing;
  }

  async logout(): Promise<void> {
    try {
      await this.fetchImpl(this.url('/auth/web/logout'), {
        method: 'POST',
        credentials: 'include',
        headers: { ...CSRF_HEADER, ...this.authHeader() },
      });
    } finally {
      this.clearToken(true);
    }
  }

  private authHeader(): Record<string, string> {
    return this.accessToken ? { Authorization: `Bearer ${this.accessToken}` } : {};
  }

  private async ensureFresh(): Promise<void> {
    if (!this.accessToken || this.now() >= this.expiresAt - this.skew) await this.refresh();
  }

  /** Low-level authenticated fetch with refresh-before-expiry and one retry on 401. */
  async fetchAuthed(path: string, init: RequestInit & { query?: Record<string, QueryValue> } = {}): Promise<Response> {
    const { query, ...rest } = init;
    const url = this.url(path, query);
    const send = () =>
      this.fetchImpl(url, {
        ...rest,
        // Bearer only: API calls never need the cookie.
        credentials: 'omit',
        headers: { Accept: 'application/json', ...(rest.headers as Record<string, string>), ...this.authHeader() },
      });

    await this.ensureFresh();
    if (!this.accessToken) throw new ApiError(401, 'UNAUTHENTICATED', 'Please sign in again.');
    let res = await send();
    if (res.status === 401) {
      const ok = await this.refresh();
      if (ok) res = await send();
    }
    if (res.status === 401) this.clearToken(true);
    return res;
  }

  async request<T>(method: string, path: string, opts: RequestOptions = {}): Promise<T> {
    const headers: Record<string, string> = {};
    let body: string | undefined;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    const init: RequestInit & { query?: Record<string, QueryValue> } = { method, headers };
    if (body !== undefined) init.body = body;
    if (opts.query) init.query = opts.query;
    if (opts.signal) init.signal = opts.signal;
    const res = await this.fetchAuthed(path, init);
    if (!res.ok) throw await toApiError(res);
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  get<T>(path: string, query?: Record<string, QueryValue>, signal?: AbortSignal): Promise<T> {
    const opts: RequestOptions = {};
    if (query) opts.query = query;
    if (signal) opts.signal = signal;
    return this.request<T>('GET', path, opts);
  }
  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, { body });
  }
  patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PATCH', path, { body });
  }
  put<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PUT', path, { body });
  }

  /** Unauthenticated JSON POST (e.g. /auth/register). */
  async postPublic<T>(path: string, body: unknown): Promise<T> {
    const res = await this.fetchImpl(this.url(path), {
      method: 'POST',
      credentials: 'omit',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw await toApiError(res);
    return (await res.json()) as T;
  }
}

export async function toApiError(res: Response): Promise<ApiError> {
  let body: Partial<ApiErrorBody> | null = null;
  try {
    body = (await res.json()) as Partial<ApiErrorBody>;
  } catch {
    body = null;
  }
  const e = body?.error;
  const message =
    typeof e?.message === 'string' && e.message
      ? e.message
      : res.status === 429
        ? 'Too many attempts. Please wait a few minutes and try again.'
        : `Request failed (${res.status})`;
  return new ApiError(res.status, e?.code ?? `HTTP_${res.status}`, message, e?.details, e?.requestId);
}

/** A friendly message for any thrown value. */
export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.status === 0) return 'Cannot reach the server. Check your internet connection.';
    if (err.status === 403) return 'You do not have permission to do this.';
    return err.message;
  }
  if (err instanceof TypeError) return 'Cannot reach the server. Check your internet connection.';
  if (err instanceof Error) return err.message;
  return 'Something went wrong.';
}
