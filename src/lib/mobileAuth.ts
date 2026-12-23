import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { encryptSensitiveValue, decryptSensitiveValue } from './partnerSecurity';
import { logger } from './logger';

export type MobileClientType = 'web' | 'native';
export type MobilePlatform = 'android' | 'ios' | 'web';

export const NATIVE_REFRESH_TOKEN_BYTES = 48;
export const NATIVE_REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

function isMissingSessionTableError(err: { code?: string | null } | null | undefined): boolean {
  return err?.code === '42P01' || err?.code === 'PGRST205';
}

/**
 * Resolves whether an incoming auth request explicitly opted into native mobile token delivery.
 * Browser clients default to 'web' so HttpOnly cookie + CSRF protections remain unchanged.
 */
export function resolveAuthClientType(params: {
  headerValue?: string | string[] | undefined;
  bodyValue?: unknown;
}): MobileClientType {
  const rawHeader = Array.isArray(params.headerValue) ? params.headerValue[0] : params.headerValue;
  const candidate = String(rawHeader ?? params.bodyValue ?? '').trim().toLowerCase();
  return candidate === 'native' ? 'native' : 'web';
}

/**
 * Normalizes optional device identifier supplied by native clients (strict length/charset).
 */
export function sanitizeDeviceId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9._:-]/g, '');
  if (cleaned.length < 4 || cleaned.length > 128) return null;
  return cleaned;
}

/**
 * Normalizes platform string for mobile session records.
 */
export function sanitizeMobilePlatform(raw: unknown): MobilePlatform {
  const val = String(raw ?? '').trim().toLowerCase();
  if (val === 'ios') return 'ios';
  if (val === 'web') return 'web';
  return 'android';
}

/**
 * Generates a high-entropy opaque refresh token plus its SHA-256 database lookup hash.
 * Plaintext token is returned ONLY once to the native client for Android Keystore storage.
 */
export function generateOpaqueRefreshToken(): { token: string; tokenHash: string } {
  const token = `sr_rt_${crypto.randomBytes(NATIVE_REFRESH_TOKEN_BYTES).toString('base64url')}`;
  return { token, tokenHash: hashRefreshToken(token) };
}

export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(`smartrun-refresh:${token.trim()}`).digest('hex');
}

export function timingSafeTokenHashEqual(expectedHex: string, candidateToken: string): boolean {
  const candidateHex = hashRefreshToken(candidateToken);
  const a = Buffer.from(expectedHex, 'hex');
  const b = Buffer.from(candidateHex, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Evaluates whether a stored refresh session row is eligible for rotation.
 */
export function evaluateRefreshSessionValidity(
  row: {
    revoked_at?: string | null;
    expires_at?: string | null;
  } | null,
  nowMs = Date.now()
): { valid: true } | { valid: false; reason: 'NOT_FOUND' | 'REVOKED' | 'EXPIRED' } {
  if (!row) return { valid: false, reason: 'NOT_FOUND' };
  if (row.revoked_at) return { valid: false, reason: 'REVOKED' };
  const expMs = row.expires_at ? new Date(row.expires_at).getTime() : NaN;
  if (!Number.isFinite(expMs) || expMs <= nowMs) return { valid: false, reason: 'EXPIRED' };
  return { valid: true };
}

export interface IssuedNativeSession {
  refreshToken: string;
  expiresAt: string;
  sessionId: string | null;
  persisted: boolean;
}

/**
 * Persists a hashed native refresh token wrapping the encrypted Supabase refresh token.
 * Falls back cleanly if the Phase 0 SQL migration has not yet been applied in staging.
 */
export async function issueNativeRefreshSession(params: {
  supabaseAdmin: SupabaseClient;
  partnerId: string;
  authUserId: string;
  supabaseRefreshToken: string;
  sessionSecret: string;
  deviceId?: string | null;
  platform?: MobilePlatform;
  ttlSeconds?: number;
}): Promise<IssuedNativeSession> {
  const { token, tokenHash } = generateOpaqueRefreshToken();
  const ttl = params.ttlSeconds ?? NATIVE_REFRESH_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();
  const encryptedSupabaseToken = encryptSensitiveValue(params.supabaseRefreshToken, params.sessionSecret);

  try {
    const { data, error } = await params.supabaseAdmin
      .from('partner_refresh_sessions')
      .insert({
        partner_id: params.partnerId,
        auth_user_id: params.authUserId,
        device_id: params.deviceId ?? null,
        platform: params.platform ?? 'android',
        token_hash: tokenHash,
        supabase_refresh_token_encrypted: encryptedSupabaseToken,
        expires_at: expiresAt,
      })
      .select('id')
      .single();

    if (error) {
      if (isMissingSessionTableError(error)) {
        logger.warn('partner_refresh_sessions migration pending; returning raw Supabase refresh token fallback', {
          partnerId: params.partnerId,
        });
        return {
          refreshToken: params.supabaseRefreshToken,
          expiresAt,
          sessionId: null,
          persisted: false,
        };
      }
      logger.error('Failed inserting native refresh session', {
        partnerId: params.partnerId,
        code: error.code,
      });
      throw new Error('Could not persist native refresh session');
    }

    return {
      refreshToken: token,
      expiresAt,
      sessionId: typeof data?.id === 'string' ? data.id : null,
      persisted: true,
    };
  } catch (err) {
    if (err instanceof Error && err.message === 'Could not persist native refresh session') {
      throw err;
    }
    throw new Error('Could not persist native refresh session');
  }
}

export interface ConsumedNativeSession {
  mode: 'managed' | 'legacy_fallback';
  sessionId?: string;
  partnerId?: string;
  authUserId?: string;
  deviceId?: string | null;
  platform?: MobilePlatform;
  supabaseRefreshToken: string;
}

/**
 * Resolves an incoming native refresh token against partner_refresh_sessions.
 * If the presented token was already rotated/revoked, rejects immediately.
 */
export async function lookupNativeRefreshSession(params: {
  supabaseAdmin: SupabaseClient;
  presentedToken: string;
  sessionSecret: string;
}): Promise<{ ok: true; session: ConsumedNativeSession } | { ok: false; reason: 'NOT_FOUND' | 'REVOKED' | 'EXPIRED' | 'DECRYPT_FAILED' }> {
  const token = params.presentedToken.trim();
  if (!token) return { ok: false, reason: 'NOT_FOUND' };

  // Support pre-migration opaque Supabase tokens only if they don't carry our managed sr_rt_ prefix
  if (!token.startsWith('sr_rt_')) {
    return { ok: true, session: { mode: 'legacy_fallback', supabaseRefreshToken: token } };
  }

  const tokenHash = hashRefreshToken(token);
  const { data, error } = await params.supabaseAdmin
    .from('partner_refresh_sessions')
    .select('id, partner_id, auth_user_id, device_id, platform, token_hash, supabase_refresh_token_encrypted, expires_at, revoked_at')
    .eq('token_hash', tokenHash)
    .maybeSingle();

  if (error) {
    if (isMissingSessionTableError(error)) {
      return { ok: false, reason: 'NOT_FOUND' };
    }
    logger.error('Failed querying partner_refresh_sessions', { code: error.code });
    return { ok: false, reason: 'NOT_FOUND' };
  }

  const check = evaluateRefreshSessionValidity(data as { revoked_at?: string | null; expires_at?: string | null } | null);
  if (!check.valid) return { ok: false, reason: check.reason };

  const row = data as {
    id: string;
    partner_id: string;
    auth_user_id: string;
    device_id: string | null;
    platform: MobilePlatform;
    token_hash: string;
    supabase_refresh_token_encrypted: string;
  };

  if (!timingSafeTokenHashEqual(row.token_hash, token)) {
    return { ok: false, reason: 'NOT_FOUND' };
  }

  try {
    const supabaseRefreshToken = decryptSensitiveValue(row.supabase_refresh_token_encrypted, params.sessionSecret);
    return {
      ok: true,
      session: {
        mode: 'managed',
        sessionId: row.id,
        partnerId: row.partner_id,
        authUserId: row.auth_user_id,
        deviceId: row.device_id,
        platform: row.platform,
        supabaseRefreshToken,
      },
    };
  } catch {
    logger.error('Failed decrypting native refresh session payload (check SESSION_SECRET rotation)', {
      sessionId: row.id,
      partnerId: row.partner_id,
    });
    return { ok: false, reason: 'DECRYPT_FAILED' };
  }
}

/**
 * Atomically revokes a single native refresh session by id (used during rotation and logout).
 */
export async function revokeNativeRefreshSessionById(params: {
  supabaseAdmin: SupabaseClient;
  sessionId: string;
  reason: string;
}): Promise<void> {
  const { error } = await params.supabaseAdmin
    .from('partner_refresh_sessions')
    .update({
      revoked_at: new Date().toISOString(),
      revoked_reason: params.reason.slice(0, 80),
    })
    .eq('id', params.sessionId)
    .is('revoked_at', null);

  if (error && !isMissingSessionTableError(error)) {
    logger.warn('Failed revoking native refresh session', { sessionId: params.sessionId, code: error.code });
  }
}

/**
 * Revokes a native refresh session by raw token (best-effort during logout).
 */
export async function revokeNativeRefreshSessionByToken(params: {
  supabaseAdmin: SupabaseClient;
  presentedToken: string;
  reason: string;
}): Promise<void> {
  const token = params.presentedToken.trim();
  if (!token.startsWith('sr_rt_')) return;

  const { error } = await params.supabaseAdmin
    .from('partner_refresh_sessions')
    .update({
      revoked_at: new Date().toISOString(),
      revoked_reason: params.reason.slice(0, 80),
    })
    .eq('token_hash', hashRefreshToken(token))
    .is('revoked_at', null);

  if (error && !isMissingSessionTableError(error)) {
    logger.warn('Failed revoking native refresh token on logout', { code: error.code });
  }
}

/**
 * Revokes all active native refresh sessions for a partner (e.g. account delete / suspension).
 */
export async function revokeAllPartnerRefreshSessions(params: {
  supabaseAdmin: SupabaseClient;
  partnerId: string;
  reason: string;
}): Promise<void> {
  const { error } = await params.supabaseAdmin
    .from('partner_refresh_sessions')
    .update({
      revoked_at: new Date().toISOString(),
      revoked_reason: params.reason.slice(0, 80),
    })
    .eq('partner_id', params.partnerId)
    .is('revoked_at', null);

  if (error && !isMissingSessionTableError(error)) {
    logger.warn('Failed revoking all partner native sessions', { partnerId: params.partnerId, code: error.code });
  }
}
