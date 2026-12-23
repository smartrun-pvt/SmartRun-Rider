import crypto from 'crypto';

export interface ServerEnv {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  host: string;
  appUrl: string;
  allowedOrigins: string[];
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  supabaseAnonKey: string;
  sessionSecret: string;
  firebaseServiceAccount: string;
}

// Ephemeral in-memory fallback only used in local dev if SESSION_SECRET is unset
const EPHEMERAL_DEV_SESSION_SECRET = crypto.randomBytes(32).toString('hex');

export function getServerEnv(): ServerEnv {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';
  const defaultPort = isProduction ? 8080 : 3000;
  const parsedPort = Number(process.env.PORT);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : defaultPort;

  const appUrl = (process.env.APP_URL || '').trim();
  const extraOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const allowedOrigins = Array.from(
    new Set([
      ...(appUrl ? [appUrl] : []),
      ...extraOrigins,
      ...(!isProduction ? ['http://localhost:3000', 'http://127.0.0.1:3000'] : []),
    ])
  );

  const rawSessionSecret = (process.env.SESSION_SECRET || '').trim();
  if (isProduction && rawSessionSecret.length < 32) {
    throw new ConfigError(
      'Missing or weak SESSION_SECRET in production (minimum 32 characters required)'
    );
  }

  return {
    nodeEnv,
    isProduction,
    port,
    host: '0.0.0.0',
    appUrl,
    allowedOrigins,
    supabaseUrl: (process.env.SUPABASE_URL || '').trim(),
    supabaseServiceRoleKey: (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim(),
    supabaseAnonKey: (process.env.SUPABASE_ANON_KEY || '').trim(),
    sessionSecret: rawSessionSecret || EPHEMERAL_DEV_SESSION_SECRET,
    firebaseServiceAccount: (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim(),
  };
}

export class ConfigError extends Error {
  public readonly statusCode = 503;
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function requireSupabaseEnv(): {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  supabaseAnonKey: string;
} {
  const env = getServerEnv();
  const missing: string[] = [];
  if (!env.supabaseUrl) missing.push('SUPABASE_URL');
  if (!env.supabaseServiceRoleKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!env.supabaseAnonKey) missing.push('SUPABASE_ANON_KEY');

  if (missing.length > 0) {
    throw new ConfigError(`Missing required server environment configuration: ${missing.join(', ')}`);
  }

  return {
    supabaseUrl: env.supabaseUrl,
    supabaseServiceRoleKey: env.supabaseServiceRoleKey,
    supabaseAnonKey: env.supabaseAnonKey,
  };
}

export function requireFirebaseServiceAccount(): string {
  const env = getServerEnv();
  if (!env.firebaseServiceAccount) {
    throw new ConfigError('Missing required server environment configuration: FIREBASE_SERVICE_ACCOUNT');
  }
  return env.firebaseServiceAccount;
}
