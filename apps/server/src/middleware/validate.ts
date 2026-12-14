import type { NextFunction, Request, Response } from 'express';
import type { z } from 'zod';
import { ValidationError } from '../errors.js';

interface Schemas {
  body?: z.ZodType;
  query?: z.ZodType;
  params?: z.ZodType;
}

/**
 * Validates request parts with zod. Parsed values are stored in
 * res.locals.valid (Express 5 makes req.query read-only).
 */
export function validate(schemas: Schemas) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const valid: Record<string, unknown> = {};
    for (const part of ['params', 'query', 'body'] as const) {
      const schema = schemas[part];
      if (!schema) continue;
      const r = schema.safeParse(req[part] ?? {});
      if (!r.success) {
        const issues = r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
        const first = issues[0];
        throw new ValidationError(
          first ? `Invalid ${part}: ${first.path ? `${first.path}: ` : ''}${first.message}` : `Invalid ${part}`,
          issues,
        );
      }
      valid[part] = r.data;
    }
    res.locals.valid = valid;
    next();
  };
}

/** Typed accessor for validated input inside controllers. */
export function input<T>(res: Response, part: 'body' | 'query' | 'params'): T {
  return (res.locals.valid as Record<string, unknown>)[part] as T;
}
