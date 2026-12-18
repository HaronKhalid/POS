import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Request, Response } from 'express';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    requestId: string;
    details: Record<string, unknown>;
  };
}

const STATUS_CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'INSUFFICIENT_PERMISSION',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION_FAILED',
  429: 'RATE_LIMITED',
};

/**
 * Converts every error into the envelope defined in scratchpad §18.
 * Unknown errors return a generic 500 so internals never leak to clients.
 */
@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(ApiExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();
    const header = req.headers['x-request-id'];
    const requestId =
      typeof header === 'string' && header.length <= 128
        ? header
        : randomUUID();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'An unexpected error occurred.';
    let details: Record<string, unknown> = {};
    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      // Services may attach machine-readable details: new ConflictException({ message, details }).
      const d =
        typeof r === 'object' && r !== null
          ? (r as { details?: unknown }).details
          : undefined;
      if (d && typeof d === 'object' && !Array.isArray(d))
        details = d as Record<string, unknown>;
      const raw =
        typeof r === 'string' ? r : (r as { message?: unknown }).message;
      message =
        typeof raw === 'string'
          ? raw
          : Array.isArray(raw)
            ? raw.filter((m): m is string => typeof m === 'string').join('; ')
            : exception.message;
    } else {
      this.logger.error(
        `Unhandled error [${requestId}]`,
        exception instanceof Error ? exception.stack : String(exception),
      );
    }

    const body: ApiErrorBody = {
      error: {
        code:
          STATUS_CODES[status] ??
          (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_FAILED'),
        message,
        requestId,
        details,
      },
    };
    res.setHeader('x-request-id', requestId);
    res.status(status).json(body);
  }
}
