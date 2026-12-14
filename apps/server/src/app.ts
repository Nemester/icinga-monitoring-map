import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';
import type { Config } from './config.js';
import { NotFoundError } from './errors.js';
import { authenticate } from './middleware/auth.js';
import { sameOrigin } from './middleware/sameOrigin.js';
import { errorHandler } from './middleware/errorHandler.js';
import { apiRoutes, publicRoutes, type Controllers } from './routes/index.js';

export interface AppDeps {
  config: Config;
  log: Logger;
  controllers: Controllers;
  /** Directory of the built frontend; served if it exists. */
  webDist?: string;
}

export const DEFAULT_WEB_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');

/** Builds the Express app: middleware, routes, static frontend, error handler. */
export function createApp({ config, log, controllers, webDist = DEFAULT_WEB_DIST }: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');

  app.use(
    helmet({
      // Over plain HTTP, upgrade-insecure-requests makes browsers fetch the
      // scripts and styles over https:// (and fail), and HSTS would pin the
      // host to HTTPS. Both only make sense when the app is served over TLS.
      contentSecurityPolicy: { directives: { upgradeInsecureRequests: config.https ? [] : null } },
      strictTransportSecurity: config.https,
    }),
  );
  app.use(
    pinoHttp({
      logger: log,
      // SSE requests stay open; log them on open instead of with a misleading duration.
      autoLogging: { ignore: (req) => req.url?.endsWith('/status/stream') ?? false },
      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      serializers: {
        req: (req: { method: string; url: string }) => ({ method: req.method, url: req.url }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', sameOrigin);

  app.use('/api', publicRoutes(controllers));
  app.use(authenticate(config));
  app.use('/api', apiRoutes(controllers));
  app.use('/api', () => {
    throw new NotFoundError('Unknown API endpoint');
  });

  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    app.use(express.static(webDist, { index: false, maxAge: '1h' }));
    // SPA fallback for client-side routes.
    app.get('/{*splat}', (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(webDist, 'index.html'));
    });
  }

  app.use(errorHandler(log));
  return app;
}
