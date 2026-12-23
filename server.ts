import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { ConfigError, getServerEnv } from './src/lib/env';
import { logger } from './src/lib/logger';
import { createApiRouter } from './src/lib/routes';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const env = getServerEnv();
  const app = express();

  app.disable('x-powered-by');
  // Required on Google Cloud Run behind Google Front End proxy so rate limiting reads client IP accurately
  app.set('trust proxy', 1);

  // Baseline security headers (intentionally omitting X-Frame-Options to remain iframe-compatible)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self)');
    next();
  });

  // Strict origin-checked CORS for /api (never wildcard '*' on authenticated endpoints)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin) {
      const forwardedHost = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host || '';
      let isSameHost = false;
      try {
        isSameHost = Boolean(forwardedHost) && new URL(origin).host === forwardedHost;
      } catch {
        isSameHost = false;
      }

      const isAllowed = isSameHost || env.allowedOrigins.includes(origin);
      if (isAllowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With');
        res.setHeader('Access-Control-Max-Age', '600');
      } else if (req.method === 'OPTIONS') {
        res.status(403).json({ success: false, error: 'Origin not allowed' });
        return;
      }
    }

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    next();
  });

  // Strict JSON body parsing with bounded payload size
  app.use('/api', express.json({ limit: '64kb' }));

  // Health & readiness probes for Google Cloud Run
  const healthHandler = (_req: Request, res: Response) => {
    res.status(200).json({
      status: 'ok',
      service: 'smartrun-partner-app',
      timestamp: new Date().toISOString(),
      uptime: Math.round(process.uptime() * 10) / 10,
    });
  };
  app.get('/health', healthHandler);
  app.get('/healthz', healthHandler);

  // Mount rate-limited, Zod-validated Rider Backend API
  app.use('/api', createApiRouter());

  // Centralized error handler (handles malformed JSON, missing env config, and unexpected faults safely)
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    if (err instanceof SyntaxError && 'status' in err && (err as { status?: number }).status === 400) {
      res.status(400).json({
        success: false,
        error: 'Malformed JSON request body',
      });
      return;
    }

    if (err instanceof ConfigError) {
      logger.error('Missing server secret/configuration', {
        path: req.path,
        error: err.message,
      });
      res.status(err.statusCode).json({
        success: false,
        error: 'Server configuration incomplete',
      });
      return;
    }

    logger.error('Unhandled API server error', {
      path: req.path,
      method: req.method,
      error: err instanceof Error ? err.message : 'unknown_error',
    });

    res.status(500).json({
      success: false,
      error: 'Internal server error',
    });
  });

  // Mount Vite dev middleware in development; serve pre-built static bundle in production
  if (!env.isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distPath, 'index.html');
    app.use(express.static(distPath, { maxAge: '1h' }));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(indexHtmlPath);
    });
  }

  const server = app.listen(env.port, env.host, () => {
    logger.info('SmartRun Rider server started', {
      host: env.host,
      port: env.port,
      nodeEnv: env.nodeEnv,
    });
  });

  // Graceful container shutdown for Cloud Run SIGTERM
  const shutdown = (signal: string) => {
    logger.info('Received shutdown signal, draining connections', { signal });
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  logger.error('Fatal server startup error', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
