import { INestApplication, StandardSchemaValidationPipe } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { ApiExceptionFilter } from './common/filters/api-exception.filter.js';
import type { Env } from './config/env.js';

const API_PREFIX = 'api/v1';

/**
 * JSON body limits. Everything is small except a device's sale batch: 50 sales of up to 200 lines
 * each (sales.schemas.ts) can legitimately be over a megabyte. A too-small limit there would leave a
 * phone's outbox stuck on 413 forever, so that one route gets more and every other route stays tight.
 */
export const JSON_LIMIT = '100kb';
export const SALE_BATCH_JSON_LIMIT = '2mb';
const LARGE_BODY_ROUTES = new Set([`/${API_PREFIX}/device/sales`]);

const isJson = (req: Request) =>
  /^application\/([\w.+-]+\+)?json\s*(;|$)/i.test(
    req.headers['content-type'] ?? '',
  );
const isLargeBodyRoute = (req: Request) =>
  LARGE_BODY_ROUTES.has((req.originalUrl ?? req.url).split('?')[0]);

/**
 * Security headers for a JSON-only API (what helmet would set, without the dependency). HSTS is
 * harmless over plain HTTP (browsers ignore it there) and protects the web portal once it is on HTTPS;
 * the reverse proxy may set it too (docs/security/hardening-guide.md).
 */
function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader(
    'Strict-Transport-Security',
    'max-age=31536000; includeSubDomains',
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  );
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=()',
  );
  // Responses carry tokens and shop data: never store them in shared or browser caches.
  res.setHeader('Cache-Control', 'no-store');
  next();
}

/**
 * `TRUST_PROXY` (env.ts): unset = trust nobody, so `req.ip` is the socket address and a client cannot
 * pick its own rate-limit bucket with `X-Forwarded-For`. Behind Caddy/nginx on the same host set it to
 * `loopback` (or the proxy's address), otherwise every client shares the proxy's single bucket.
 */
export function parseTrustProxy(
  raw: string | undefined,
): false | number | string {
  if (!raw || raw === 'false') return false;
  if (/^\d+$/.test(raw)) return Number(raw);
  return raw;
}

/** Shared app configuration, used by main.ts and by e2e tests so both behave identically. */
export function configureApp(app: INestApplication): void {
  const express = app as NestExpressApplication;
  express.disable('x-powered-by');
  express.set('trust proxy', parseTrustProxy(process.env.TRUST_PROXY));
  express.use(securityHeaders);
  // Registered before Nest's default parser, which then skips JSON (it sees ours already applied).
  express.useBodyParser('json', {
    limit: SALE_BATCH_JSON_LIMIT,
    type: (req) =>
      isLargeBodyRoute(req as unknown as Request) &&
      isJson(req as unknown as Request),
  });
  express.useBodyParser('json', {
    limit: JSON_LIMIT,
    type: (req) =>
      !isLargeBodyRoute(req as unknown as Request) &&
      isJson(req as unknown as Request),
  });

  app.setGlobalPrefix(API_PREFIX);
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.useGlobalFilters(new ApiExceptionFilter());

  // CORS (M4 contract §2): only allow-listed web origins, with credentials (the refresh cookie).
  // Requests without an Origin header (the Android app, curl) are not affected by CORS.
  const origins = new Set(
    app.get(ConfigService<Env, true>).get('WEB_ORIGINS', { infer: true }),
  );
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => callback(null, origin !== undefined && origins.has(origin)),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'Authorization',
      'Content-Type',
      'X-Requested-With',
      'X-Request-Id',
    ],
    exposedHeaders: ['X-Request-Id', 'Content-Disposition'],
    maxAge: 600,
  });
  app.enableShutdownHooks();
}
