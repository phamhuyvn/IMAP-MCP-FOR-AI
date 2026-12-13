import { pino, type Logger } from 'pino';

export function createLogger(level: string): Logger {
  return pino({
    level,
    // Defence in depth: nothing below should ever be passed to the logger in the first place.
    redact: {
      paths: ['authorization', 'cookie', 'password', 'token', '*.authorization', '*.cookie', '*.password', '*.token'],
      censor: '[redacted]',
    },
    serializers: {
      req: (req: { method?: string; url?: string; id?: string }) => ({
        method: req.method,
        path: req.url?.split('?')[0],
        id: req.id,
      }),
      err: (error: { name?: string; code?: string }) => ({ name: error.name, code: error.code }),
    },
  });
}
