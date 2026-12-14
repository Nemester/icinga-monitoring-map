import { pino, type Logger } from 'pino';

export function createLogger(level: string): Logger {
  return pino({
    level,
    base: { app: 'icinga-monitoring-map' },
    // Defence in depth: credentials are never logged, but redact common paths anyway.
    redact: {
      paths: ['req.headers.authorization', 'headers.authorization', '*.password', 'password', 'icingaPassword'],
      censor: '[redacted]',
    },
  });
}
