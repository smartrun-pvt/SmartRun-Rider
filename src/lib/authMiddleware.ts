import type { Request, Response, NextFunction } from 'express';
import { createSupabaseAnonClient, createSupabaseUserClient, getSupabaseAdmin } from './supabase';
import { ConfigError } from './env';
import { logger } from './logger';
import { resolvePartnerAccountStatus } from './partnerSecurity';
import type { DeliveryPartnerRow } from './types';

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null;
  const token = parts[1].trim();
  if (!token || token.length < 16 || token.length > 8192) return null;
  return token;
}

/**
 * Middleware: requireRider
 * 1. Verifies the Bearer JWT using supabase.auth.getUser(token).
 * 2. Loads the corresponding delivery_partners row via auth_user_id.
 * 3. Rejects unregistered, inactive, or suspended riders with 403.
 * 4. Attaches req.rider, req.accessToken, and req.supabaseUser (user-scoped client).
 */
export async function requireRider(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        success: false,
        error: 'Authentication required',
      });
      return;
    }

    const anonClient = createSupabaseAnonClient();
    const { data: userData, error: userError } = await anonClient.auth.getUser(token);

    if (userError || !userData?.user) {
      res.status(401).json({
        success: false,
        error: 'Invalid or expired session token',
      });
      return;
    }

    const authUserId = userData.user.id;
    const supabaseAdmin = getSupabaseAdmin();

    const { data: partner, error: partnerError } = await supabaseAdmin
      .from('delivery_partners')
      .select('*')
      .eq('auth_user_id', authUserId)
      .maybeSingle<DeliveryPartnerRow>();

    if (partnerError) {
      logger.error('Failed to load rider profile during requireRider', {
        authUserId,
        code: partnerError.code,
      });
      res.status(500).json({
        success: false,
        error: 'Failed to load rider profile',
      });
      return;
    }

    if (!partner) {
      res.status(403).json({
        success: false,
        error: 'Not registered, contact support',
      });
      return;
    }

    const accountStatus = resolvePartnerAccountStatus(partner);
    if (accountStatus === 'suspended') {
      res.status(403).json({
        success: false,
        error: 'Your partner account has been suspended. Contact support.',
        account_status: 'suspended',
        suspended_reason: partner.suspended_reason ?? null,
      });
      return;
    }

    if (partner.is_active === false) {
      res.status(403).json({
        success: false,
        error: 'Not registered, contact support',
      });
      return;
    }

    req.rider = partner;
    req.accessToken = token;
    req.supabaseUser = createSupabaseUserClient(token);
    next();
  } catch (err) {
    if (err instanceof ConfigError) {
      res.status(err.statusCode).json({
        success: false,
        error: 'Server configuration incomplete',
      });
      return;
    }
    logger.error('Unexpected error in requireRider middleware', {
      error: err instanceof Error ? err.message : 'unknown',
    });
    res.status(500).json({
      success: false,
      error: 'Authentication verification failed',
    });
  }
}
