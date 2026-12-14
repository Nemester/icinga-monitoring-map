import { createHash, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import type { Role } from '@icinga-monitoring-map/shared';
import type { Config } from '../config.js';
import { ForbiddenError, UnauthorizedError } from '../errors.js';

const REALM = 'Basic realm="Icinga Monitoring Map", charset="UTF-8"';

function safeEqual(a: string, b: string): boolean {
  // Hash first so lengths match and timing does not leak length.
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * Sets res.locals.role. AUTH_MODE=none: everyone is an editor (auth is
 * expected to happen at a reverse proxy). AUTH_MODE=basic: checks the
 * configured editor/viewer accounts.
 */
export function authenticate(config: Config) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (config.authMode === 'none') {
      res.locals.role = 'editor' satisfies Role;
      res.locals.user = config.authUserHeader ? cleanUser(req.headers[config.authUserHeader]) : null;
      return next();
    }
    const header = req.headers.authorization ?? '';
    const m = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(header);
    let role: Role | null = null;
    let user: string | null = null;
    if (m) {
      const decoded = Buffer.from(m[1]!, 'base64').toString('utf8');
      const sep = decoded.indexOf(':');
      const name = sep >= 0 ? decoded.slice(0, sep) : decoded;
      const pass = sep >= 0 ? decoded.slice(sep + 1) : '';
      // Evaluate both comparisons to keep timing uniform.
      const isEditor = safeEqual(name, config.editorUser ?? '') && safeEqual(pass, config.editorPassword ?? '');
      const isViewer =
        !!config.viewerUser && safeEqual(name, config.viewerUser) && safeEqual(pass, config.viewerPassword ?? '');
      role = isEditor ? 'editor' : isViewer ? 'viewer' : null;
      if (role) user = cleanUser(name);
    }
    if (!role) {
      res.setHeader('WWW-Authenticate', REALM);
      throw new UnauthorizedError();
    }
    res.locals.role = role;
    res.locals.user = user;
    next();
  };
}

/** Sanitises a user name for display in the version history. */
function cleanUser(v: string | string[] | undefined): string | null {
  const raw = Array.isArray(v) ? v[0] : v;
  if (!raw) return null;
  // Drop control characters (code points below 0x20 and DEL).
  const s = [...raw]
    .filter((c) => c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) !== 0x7f)
    .join('')
    .trim();
  return s ? s.slice(0, 200) : null;
}

/** The authenticated user name, if known. */
export function currentUser(res: Response): string | null {
  return (res.locals.user as string | null | undefined) ?? null;
}

/** Editor-only routes: viewers get 403. */
export function requireEditor(_req: Request, res: Response, next: NextFunction): void {
  if (res.locals.role !== 'editor') throw new ForbiddenError('Editor role required');
  next();
}
