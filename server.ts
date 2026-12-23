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
      const rawForwardedHost = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host || '';
      const forwardedHost = rawForwardedHost.split(',')[0].trim();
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
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Requested-With, Idempotency-Key, X-Client-Type');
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

  // Readiness probe for Cloud Run startup/traffic routing (verifies required config & shallow DB reachability)
  app.get('/readyz', async (_req: Request, res: Response) => {
    const missingEnv: string[] = [];
    if (!process.env.SUPABASE_URL?.trim()) missingEnv.push('SUPABASE_URL');
    if (!process.env.SUPABASE_ANON_KEY?.trim()) missingEnv.push('SUPABASE_ANON_KEY');
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()) missingEnv.push('SUPABASE_SERVICE_ROLE_KEY');
    if (!process.env.FIREBASE_SERVICE_ACCOUNT?.trim()) missingEnv.push('FIREBASE_SERVICE_ACCOUNT');

    const rawSecret = (process.env.SESSION_SECRET || '').trim();
    const sessionSecretOk = !env.isProduction || rawSecret.length >= 32;
    if (!sessionSecretOk) missingEnv.push('SESSION_SECRET (min 32 chars)');

    if (missingEnv.length > 0) {
      res.status(503).json({
        status: 'not_ready',
        service: 'smartrun-partner-app',
        checks: {
          envConfigured: false,
          databaseReachable: false,
          sessionSecretValid: sessionSecretOk,
        },
        missingEnv,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    try {
      const { getSupabaseAdmin } = await import('./src/lib/supabase');
      const supabaseAdmin = getSupabaseAdmin();
      const { error } = await supabaseAdmin
        .from('delivery_partners')
        .select('id', { head: true, count: 'exact' })
        .limit(1);

      if (error) {
        logger.error('Readiness DB probe failed', { code: error.code });
        res.status(503).json({
          status: 'not_ready',
          service: 'smartrun-partner-app',
          checks: {
            envConfigured: true,
            databaseReachable: false,
            sessionSecretValid: true,
          },
          timestamp: new Date().toISOString(),
        });
        return;
      }

      res.status(200).json({
        status: 'ready',
        service: 'smartrun-partner-app',
        checks: {
          envConfigured: true,
          databaseReachable: true,
          sessionSecretValid: true,
        },
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      logger.error('Readiness probe exception', {
        error: err instanceof Error ? err.message : 'unknown_error',
      });
      res.status(503).json({
        status: 'not_ready',
        service: 'smartrun-partner-app',
        checks: {
          envConfigured: true,
          databaseReachable: false,
          sessionSecretValid: true,
        },
        timestamp: new Date().toISOString(),
      });
    }
  });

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
    app.use(
      express.static(distPath, {
        maxAge: '1h',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(`${path.sep}sw.js`) || filePath.endsWith(`${path.sep}manifest.json`)) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache');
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
