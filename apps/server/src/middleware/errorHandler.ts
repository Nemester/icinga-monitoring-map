import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import type { ApiErrorBody } from '@icinga-monitoring-map/shared';
import { AppError } from '../errors.js';

/** The single error-handling middleware. */
export function errorHandler(log: Logger) {
  // Express recognises error handlers by their 4-argument signature.
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    let status = 500;
    let body: ApiErrorBody = { error: { code: 'internal_error', message: 'Internal server error' } };

    if (err instanceof AppError) {
      status = err.status;
      body = { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } };
    } else if (isHttpError(err) && err.status >= 400 && err.status < 500) {
      // body-parser errors: malformed JSON (400), too large (413), wrong charset (415)
      status = err.status;
      const code = err.type === 'entity.too.large' ? 'payload_too_large' : 'bad_request';
      body = {
        error: { code, message: err.type === 'entity.too.large' ? 'Request body too large' : 'Malformed request body' },
      };
    } else {
      log.error({ err, method: req.method, url: req.originalUrl }, 'Unhandled error');
    }

    if (res.headersSent) {
      res.end();
      return;
    }
    res.status(status).json(body);
  };
}

function isHttpError(err: unknown): err is { status: number; type?: string } {
  return typeof err === 'object' && err !== null && typeof (err as { status?: unknown }).status === 'number';
}
