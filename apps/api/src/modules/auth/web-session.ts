import type { Request, Response } from 'express';

/** Refresh-token cookie for the owner web app (M4 contract §2). */
export const WEB_REFRESH_COOKIE = 'dtpos_rt';
export const WEB_COOKIE_PATH = '/api/v1/auth/web';
/** CSRF guard for cookie-authenticated routes: a cross-site form cannot set this header. */
export const WEB_CSRF_HEADER_VALUE = 'dtpos-web';

const UNITS_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
  w: 604_800_000,
};

/** "30d", "15m", "3600" (seconds) → milliseconds. */
export function durationMs(value: string): number {
  const m = /^(\d+)\s*([smhdw])?$/.exec(value.trim());
  if (!m) throw new Error(`Unsupported duration: ${value}`);
  return Number(m[1]) * UNITS_MS[m[2] ?? 's'];
}

/** Reads one cookie from the Cookie header (no cookie-parser dependency). */
export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function cookieOptions(secure: boolean) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'strict' as const,
    path: WEB_COOKIE_PATH,
  };
}

export function setRefreshCookie(
  res: Response,
  token: string,
  maxAgeMs: number,
  secure: boolean,
) {
  res.cookie(WEB_REFRESH_COOKIE, token, {
    ...cookieOptions(secure),
    maxAge: maxAgeMs,
  });
}

export function clearRefreshCookie(res: Response, secure: boolean) {
  res.clearCookie(WEB_REFRESH_COOKIE, cookieOptions(secure));
}
