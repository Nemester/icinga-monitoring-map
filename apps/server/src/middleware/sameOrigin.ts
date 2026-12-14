import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError } from '../errors.js';

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF guard for state-changing API requests: browsers send Origin (and
 * Sec-Fetch-Site) on cross-site requests, including plain HTML form posts
 * that would otherwise carry cached Basic-auth credentials. Requests without
 * these headers (curl, scripts) are not browser-driven and pass.
 */
export function sameOrigin(req: Request, _res: Response, next: NextFunction): void {
  if (!SAFE.has(req.method) && isCrossSite(req)) {
    throw new ForbiddenError('Cross-origin requests are not allowed', 'cross_origin');
  }
  next();
}

function isCrossSite(req: Request): boolean {
  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site' || site === 'same-site') return true;
  const origin = req.headers.origin;
  if (!origin) return false;
  if (origin === 'null') return true; // sandboxed iframes, file:// pages
  try {
    const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;
    return new URL(origin).host !== host;
  } catch {
    return true;
  }
}
