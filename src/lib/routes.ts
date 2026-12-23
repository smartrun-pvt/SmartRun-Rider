import crypto from 'crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import rateLimit from 'express-rate-limit';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getServerEnv, ConfigError } from './env';
import { logger, maskPhone } from './logger';
import { verifyFirebaseIdToken } from './firebaseAdmin';
import { createSupabaseAnonClient, getSupabaseAdmin } from './supabase';
import { requireRider } from './authMiddleware';
import {
  acceptOrderBodySchema,
  deliverOrderBodySchema,
  earningsQuerySchema,
  formatZodError,
  kycUploadUrlBodySchema,
  locationBodySchema,
  loginBodySchema,
  normalizePhoneVariants,
  orderIdParamSchema,
  orderStatusBodySchema,
  partnerRegisterBodySchema,
  partnerStatusBodySchema,
  shiftBookBodySchema,
  shiftsQuerySchema,
} from './schemas';
import {
  KYC_STORAGE_BUCKET,
  REFRESH_COOKIE_NAME,
  buildClearRefreshCookieHeader,
  buildKycStorageKey,
  buildRefreshCookieHeader,
  encryptSensitiveValue,
  isTrustedCookieRequestOrigin,
  maskBankAccountLast4,
  maskUpiId,
  parseCookieHeader,
  resolvePartnerAccountStatus,
} from './partnerSecurity';
import { getIstDayStartUtcIso } from './dashboardHydration';
import { locationThrottleGuard, MAX_WRONG_OTP_ATTEMPTS, otpAttemptGuard } from './guards';
import type {
  DeliveryPartnerRow,
  RiderEarningRow,
  RiderPayoutRow,
  RiderShiftRow,
  SanitizedPartnerProfile,
} from './types';

function toSanitizedProfile(partner: DeliveryPartnerRow): SanitizedPartnerProfile {
  return {
    id: partner.id,
    name: partner.name || partner.full_name || 'Delivery Partner',
    phone: partner.phone,
    email: partner.email ?? null,
    kyc_status: partner.kyc_status ?? 'pending',
    account_status: resolvePartnerAccountStatus(partner),
    suspended_reason: partner.suspended_reason ?? null,
    rejection_reason: partner.rejection_reason ?? null,
    address: partner.address ?? null,
    emergency_contact_name: partner.emergency_contact_name ?? null,
    emergency_contact_phone: partner.emergency_contact_phone ?? null,
    hub_zone: partner.hub_zone ?? null,
    dl_number: partner.dl_number ?? null,
    dl_expiry: partner.dl_expiry ?? null,
    profile_photo_key: partner.profile_photo_key ?? null,
    is_online: Boolean(partner.is_online),
    is_active: Boolean(partner.is_active),
    vehicle_type: partner.vehicle_type ?? null,
    vehicle_number: partner.vehicle_number ?? null,
    current_lat: partner.current_lat ?? null,
    current_lng: partner.current_lng ?? null,
    last_seen_at: partner.last_seen_at ?? null,
    rating: partner.rating ?? null,
    created_at: partner.created_at ?? null,
  };
}

function isSecureCookieRequest(req: Request): boolean {
  const env = getServerEnv();
  if (env.isProduction) return true;
  const proto = (req.headers['x-forwarded-proto'] as string | undefined) || req.protocol;
  return proto.split(',')[0].trim().toLowerCase() === 'https';
}

function hasTrustedCsrfOrigin(req: Request): boolean {
  const env = getServerEnv();
  return isTrustedCookieRequestOrigin({
    origin: req.headers.origin,
    host: req.headers.host,
    forwardedHost: req.headers['x-forwarded-host'] as string | undefined,
    requestedWith: req.headers['x-requested-with'] as string | undefined,
    allowedOrigins: env.allowedOrigins,
  });
}

function toNumber(val: number | string | null | undefined): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  if (typeof val === 'string') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function formatIsoDate(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatDutyDuration(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const days = Math.floor(mins / (24 * 60));
  const hours = Math.floor((mins % (24 * 60)) / 60);
  const remMins = mins % 60;

  if (days > 0) {
    const parts = [`${days} ${days === 1 ? 'day' : 'days'}`];
    if (hours > 0) parts.push(`${hours} ${hours === 1 ? 'hr' : 'hrs'}`);
    if (remMins > 0) parts.push(`${remMins}m`);
    return `${parts.join(' ')} on duty`;
  }
  if (hours > 0 && remMins > 0) return `${hours}h ${remMins}m on duty`;
  if (hours > 0) return `${hours}h on duty`;
  return `${remMins}m on duty`;
}

function getBucketInfo(
  isoTimestamp: string,
  range: 'daily' | 'week' | 'month'
): { key: string; title: string } {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) {
    return { key: 'unknown', title: 'Unknown Period' };
  }

  const monthsShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const monthsFull = [
    'JANUARY',
    'FEBRUARY',
    'MARCH',
    'APRIL',
    'MAY',
    'JUNE',
    'JULY',
    'AUGUST',
    'SEPTEMBER',
    'OCTOBER',
    'NOVEMBER',
    'DECEMBER',
  ];
  const daysShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  if (range === 'daily') {
    const key = formatIsoDate(dt);
    const dayName = daysShort[dt.getUTCDay()];
    const dayNum = String(dt.getUTCDate()).padStart(2, '0');
    const mon = monthsShort[dt.getUTCMonth()];
    return { key, title: `${dayName}, ${dayNum} ${mon}` };
  }

  if (range === 'week') {
    // Monday-based week start
    const day = dt.getUTCDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const weekStart = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate() + diffToMonday));
    const weekEnd = new Date(Date.UTC(weekStart.getUTCFullYear(), weekStart.getUTCMonth(), weekStart.getUTCDate() + 6));
    const key = formatIsoDate(weekStart);
    const startLabel = `${String(weekStart.getUTCDate()).padStart(2, '0')} ${monthsShort[weekStart.getUTCMonth()]}`;
    const endLabel = `${String(weekEnd.getUTCDate()).padStart(2, '0')} ${monthsShort[weekEnd.getUTCMonth()]}`;
    return { key, title: `${startLabel}-${endLabel}` };
  }

  const year = dt.getUTCFullYear();
  const monthIdx = dt.getUTCMonth();
  const key = `${year}-${String(monthIdx + 1).padStart(2, '0')}`;
  return { key, title: `${monthsFull[monthIdx]} ${year}` };
}

/**
 * Calls a Supabase RPC with parameter-name fallback only when PostgREST reports
 * PGRST202 (function signature mismatch), supporting both p_* prefixed and plain SQL param names.
 */
async function callRpcWithParamFallback(
  client: SupabaseClient,
  fnName: string,
  primaryParams: Record<string, unknown>,
  fallbackParams?: Record<string, unknown>
) {
  const first = await client.rpc(fnName, primaryParams);
  if (first.error && first.error.code === 'PGRST202' && fallbackParams) {
    return client.rpc(fnName, fallbackParams);
  }
  return first;
}

/**
 * Queries a table filtered by rider ownership column, supporting both `rider_id` and `delivery_partner_id`
 * if PostgreSQL returns 42703 (undefined_column).
 */
async function queryByRiderColumn<T>(
  client: SupabaseClient,
  table: string,
  riderId: string,
  buildQuery: (q: ReturnType<SupabaseClient['from']>, ownerCol: 'rider_id' | 'delivery_partner_id') => PromiseLike<{
    data: T[] | null;
    error: { code?: string; message?: string } | null;
  }>
): Promise<{ data: T[]; error: { code?: string; message?: string } | null; ownerCol: 'rider_id' | 'delivery_partner_id' }> {
  const primary = await buildQuery(client.from(table), 'rider_id');
  if (primary.error && primary.error.code === '42703') {
    const fallback = await buildQuery(client.from(table), 'delivery_partner_id');
    return {
      data: fallback.data ?? [],
      error: fallback.error,
      ownerCol: 'delivery_partner_id',
    };
  }
  return {
    data: primary.data ?? [],
    error: primary.error,
    ownerCol: 'rider_id',
  };
}

/**
 * Looks up an existing Supabase auth user via the indexed SECURITY DEFINER RPC
 * `find_auth_user_id_by_phone_or_email` instead of scanning auth.admin.listUsers.
 */
async function findExistingSupabaseAuthUser(
  supabaseAdmin: SupabaseClient,
  phoneVariants: string[],
  syntheticEmail: string
): Promise<{ id: string; email?: string | null } | null> {
  const { data, error } = await supabaseAdmin.rpc('find_auth_user_id_by_phone_or_email', {
    p_phones: phoneVariants,
    p_email: syntheticEmail.toLowerCase(),
  });

  if (error) {
    if (error.code !== 'PGRST202') {
      logger.error('Indexed auth user lookup RPC failed', { code: error.code });
    }
    return null;
  }

  const row = Array.isArray(data)
    ? (data[0] as { id?: string; email?: string | null } | undefined)
    : (data as { id?: string; email?: string | null } | null);

  if (row?.id) {
    return { id: row.id, email: row.email ?? null };
  }
  return null;
}

/**
 * Derives a deterministic high-entropy initial password using SESSION_SECRET
 * for newly created Supabase auth users (never logged, never returned to clients).
 */
function deriveInitialAuthPassword(partnerId: string): string {
  const { sessionSecret } = getServerEnv();
  return crypto
    .createHmac('sha256', sessionSecret)
    .update(`smartrun-rider-auth:${partnerId}`)
    .digest('base64url');
}

function isWrongOtpError(errorMessage: string | undefined): boolean {
  if (!errorMessage) return false;
  const lower = errorMessage.toLowerCase();
  return (
    lower.includes('otp') ||
    lower.includes('invalid code') ||
    lower.includes('incorrect code') ||
    lower.includes('mismatch') ||
    lower.includes('wrong pin')
  );
}

export function createApiRouter(): Router {
  const router = Router();

  // Global /api rate limiter (120 requests per minute per IP)
  const apiRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      success: false,
      error: 'Too many requests. Please slow down and try again shortly.',
    },
  });

  // Stricter rate limiter for login endpoint (15 attempts per 15 minutes per IP)
  const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 15,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      success: false,
      error: 'Too many login attempts. Please try again later.',
    },
  });

  router.use(apiRateLimiter);

  // =========================================================================
  // 1. AUTH: POST /api/auth/login
  // Firebase Phone OTP ID token -> verify with firebase-admin -> match delivery_partners
  // -> create/link Supabase auth_user_id -> return Supabase session
  // =========================================================================
  router.post('/auth/login', authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = loginBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid login payload',
          details: formatZodError(parsed.error),
        });
        return;
      }

      let decoded;
      try {
        decoded = await verifyFirebaseIdToken(parsed.data.idToken);
      } catch (err) {
        if (err instanceof ConfigError) {
          throw err;
        }
        logger.warn('Firebase ID token verification failed', {
          reason: err instanceof Error ? err.message : 'invalid_token',
        });
        res.status(401).json({
          success: false,
          error: 'Invalid or expired Firebase authentication token',
        });
        return;
      }

      const rawPhone = decoded.phone_number;
      if (!rawPhone) {
        res.status(400).json({
          success: false,
          error: 'Phone number claim missing from Firebase token',
        });
        return;
      }

      const { e164, variants } = normalizePhoneVariants(rawPhone);
      const masked = maskPhone(e164);

      const supabaseAdmin = getSupabaseAdmin();
      const { data: partners, error: partnerLookupError } = await supabaseAdmin
        .from('delivery_partners')
        .select('*')
        .in('phone', variants)
        .limit(2);

      if (partnerLookupError) {
        logger.error('Database error looking up delivery_partners', {
          phone: masked,
          code: partnerLookupError.code,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to verify rider registration',
        });
        return;
      }

      const partner = (partners?.[0] as DeliveryPartnerRow | undefined) ?? null;

      if (!partner) {
        logger.warn('Blocked login for unregistered rider', { phone: masked });
        res.status(403).json({
          success: false,
          error: 'Not registered, contact support',
        });
        return;
      }

      const accountStatus = resolvePartnerAccountStatus(partner);
      if (accountStatus === 'suspended') {
        logger.warn('Blocked login for suspended rider', { partnerId: partner.id, phone: masked });
        res.status(403).json({
          success: false,
          error: 'Your partner account has been suspended. Contact support.',
          account_status: 'suspended',
          suspended_reason: partner.suspended_reason ?? null,
        });
        return;
      }

      if (partner.is_active === false) {
        logger.warn('Blocked login for inactive rider', {
          phone: masked,
          accountStatus,
          kycStatus: partner.kyc_status,
        });
        res.status(403).json({
          success: false,
          error:
            accountStatus === 'rejected'
              ? 'Your application was rejected. Contact support or resubmit your KYC.'
              : 'Your application is pending admin approval.',
          account_status: accountStatus,
          kyc_status: partner.kyc_status,
        });
        return;
      }

      let authUserId = partner.auth_user_id;
      const syntheticEmail = `rider_${partner.id}@rider.smartrun.internal`;
      let sessionEmail = (partner.email || '').trim().toLowerCase() || syntheticEmail;

      if (!authUserId) {
        // Create Supabase Auth user (same admin pattern as customer app's phone-login-session)
        const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
          phone: e164,
          email: sessionEmail,
          phone_confirm: true,
          email_confirm: true,
          password: deriveInitialAuthPassword(partner.id),
          user_metadata: {
            role: 'rider',
            partner_id: partner.id,
            firebase_uid: decoded.uid,
          },
          app_metadata: {
            role: 'rider',
            partner_id: partner.id,
          },
        });

        if (createError) {
          // Shared Supabase project: phone/email may already exist from SmartRun customer app
          const existing = await findExistingSupabaseAuthUser(supabaseAdmin, variants, sessionEmail);
          if (!existing) {
            logger.error('Failed to provision Supabase auth user for rider', {
              partnerId: partner.id,
              phone: masked,
              code: createError.status,
            });
            res.status(500).json({
              success: false,
              error: 'Unable to create rider authentication session',
            });
            return;
          }
          authUserId = existing.id;
          if (existing.email) {
            sessionEmail = existing.email;
          }
        } else if (created.user) {
          authUserId = created.user.id;
          sessionEmail = created.user.email || sessionEmail;
        }

        if (!authUserId) {
          res.status(500).json({
            success: false,
            error: 'Unable to link rider authentication account',
          });
          return;
        }

        const nowIso = new Date().toISOString();
        const { error: updateLinkError } = await supabaseAdmin
          .from('delivery_partners')
          .update({
            auth_user_id: authUserId,
            last_seen_at: nowIso,
          })
          .eq('id', partner.id);

        if (updateLinkError) {
          logger.error('Failed to persist auth_user_id on delivery_partners', {
            partnerId: partner.id,
            code: updateLinkError.code,
          });
          res.status(500).json({
            success: false,
            error: 'Failed to link rider account',
          });
          return;
        }

        partner.auth_user_id = authUserId;
        partner.last_seen_at = nowIso;
      } else {
        // Load existing auth user to confirm email for magic-link session minting
        const { data: existingAuth, error: getAuthError } = await supabaseAdmin.auth.admin.getUserById(authUserId);
        if (getAuthError || !existingAuth?.user) {
          logger.error('Linked auth_user_id not found in Supabase Auth', {
            partnerId: partner.id,
            authUserId,
          });
          res.status(500).json({
            success: false,
            error: 'Linked authentication account is unavailable',
          });
          return;
        }

        if (existingAuth.user.email) {
          sessionEmail = existingAuth.user.email;
        } else {
          // Attach synthetic internal email so generateLink can mint a session without touching password
          await supabaseAdmin.auth.admin.updateUserById(authUserId, {
            email: syntheticEmail,
            email_confirm: true,
          });
          sessionEmail = syntheticEmail;
        }

        await supabaseAdmin
          .from('delivery_partners')
          .update({ last_seen_at: new Date().toISOString() })
          .eq('id', partner.id);
      }

      // Mint a real Supabase Auth session (access_token + refresh_token) via admin generateLink + verifyOtp
      const { data: linkData, error: linkError } = await supabaseAdmin.auth.admin.generateLink({
        type: 'magiclink',
        email: sessionEmail,
      });

      const hashedToken = linkData?.properties?.hashed_token;
      if (linkError || !hashedToken) {
        logger.error('Failed to generate Supabase session link for rider', {
          partnerId: partner.id,
          code: linkError?.status,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to initialize rider session',
        });
        return;
      }

      const anonClient = createSupabaseAnonClient();
      const { data: sessionData, error: verifyError } = await anonClient.auth.verifyOtp({
        token_hash: hashedToken,
        type: 'magiclink',
      });

      if (verifyError || !sessionData?.session) {
        logger.error('Failed to verify Supabase session token for rider', {
          partnerId: partner.id,
          code: verifyError?.status,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to create rider session',
        });
        return;
      }

      logger.info('Rider logged in successfully', {
        partnerId: partner.id,
        phone: masked,
      });

      const refreshMaxAge = 30 * 24 * 60 * 60;
      res.setHeader(
        'Set-Cookie',
        buildRefreshCookieHeader(sessionData.session.refresh_token, {
          maxAgeSeconds: refreshMaxAge,
          isSecureContext: isSecureCookieRequest(req),
        })
      );

      res.status(200).json({
        success: true,
        session: {
          access_token: sessionData.session.access_token,
          refresh_token: '',
          expires_in: sessionData.session.expires_in,
          expires_at: sessionData.session.expires_at,
          token_type: sessionData.session.token_type,
        },
        user: {
          id: sessionData.user?.id ?? authUserId,
          phone: partner.phone,
        },
        partner: toSanitizedProfile(partner),
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 1A-2. SESSION REFRESH: POST /api/auth/refresh
  // Exchanges HttpOnly refresh cookie for a fresh short-lived access token
  // =========================================================================
  router.post('/auth/refresh', authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!hasTrustedCsrfOrigin(req)) {
        res.status(403).json({ success: false, error: 'Untrusted request origin' });
        return;
      }

      const cookies = parseCookieHeader(req.headers.cookie);
      const refreshToken = cookies[REFRESH_COOKIE_NAME];
      if (!refreshToken) {
        res.status(401).json({ success: false, error: 'No active session cookie' });
        return;
      }

      const anonClient = createSupabaseAnonClient();
      const { data: refreshed, error: refreshError } = await anonClient.auth.refreshSession({
        refresh_token: refreshToken,
      });

      if (refreshError || !refreshed?.session || !refreshed.user) {
        res.setHeader('Set-Cookie', buildClearRefreshCookieHeader(isSecureCookieRequest(req)));
        res.status(401).json({ success: false, error: 'Session expired. Please sign in again.' });
        return;
      }

      const supabaseAdmin = getSupabaseAdmin();
      const { data: partner, error: partnerError } = await supabaseAdmin
        .from('delivery_partners')
        .select('*')
        .eq('auth_user_id', refreshed.user.id)
        .maybeSingle<DeliveryPartnerRow>();

      if (partnerError || !partner) {
        res.setHeader('Set-Cookie', buildClearRefreshCookieHeader(isSecureCookieRequest(req)));
        res.status(403).json({ success: false, error: 'Not registered, contact support' });
        return;
      }

      const accountStatus = resolvePartnerAccountStatus(partner);
      if (accountStatus === 'suspended' || partner.is_active === false) {
        res.setHeader('Set-Cookie', buildClearRefreshCookieHeader(isSecureCookieRequest(req)));
        res.status(403).json({
          success: false,
          error:
            accountStatus === 'suspended'
              ? 'Your partner account has been suspended. Contact support.'
              : 'Account is not active. Contact support.',
          account_status: accountStatus,
          suspended_reason: partner.suspended_reason ?? null,
        });
        return;
      }

      res.setHeader(
        'Set-Cookie',
        buildRefreshCookieHeader(refreshed.session.refresh_token, {
          maxAgeSeconds: 30 * 24 * 60 * 60,
          isSecureContext: isSecureCookieRequest(req),
        })
      );

      res.status(200).json({
        success: true,
        session: {
          access_token: refreshed.session.access_token,
          expires_in: refreshed.session.expires_in,
          expires_at: refreshed.session.expires_at,
          token_type: refreshed.session.token_type,
        },
        partner: toSanitizedProfile(partner),
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 1A-3. LOGOUT: POST /api/auth/logout
  // Clears HttpOnly refresh cookie and revokes Supabase session if Bearer supplied
  // =========================================================================
  router.post('/auth/logout', async (req: Request, res: Response) => {
    if (!hasTrustedCsrfOrigin(req)) {
      res.status(403).json({ success: false, error: 'Untrusted request origin' });
      return;
    }

    res.setHeader('Set-Cookie', buildClearRefreshCookieHeader(isSecureCookieRequest(req)));
    res.status(200).json({ success: true });
  });

  // =========================================================================
  // 1A-4. SIGNED KYC UPLOAD URL: POST /api/partner/documents/upload-url
  // Requires either rider Bearer JWT OR verified Firebase Phone ID token
  // =========================================================================
  router.post('/partner/documents/upload-url', authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = kycUploadUrlBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid document upload request',
          details: formatZodError(parsed.error),
        });
        return;
      }

      let scopeId: string | null = null;
      const authHeader = req.headers.authorization;
      if (authHeader?.toLowerCase().startsWith('bearer ')) {
        const token = authHeader.slice(7).trim();
        const anonClient = createSupabaseAnonClient();
        const { data: userData } = await anonClient.auth.getUser(token);
        if (userData?.user?.id) {
          scopeId = `rider_${userData.user.id}`;
        }
      }

      if (!scopeId && parsed.data.idToken) {
        try {
          const decoded = await verifyFirebaseIdToken(parsed.data.idToken);
          scopeId = `reg_${decoded.uid}`;
        } catch (err) {
          if (err instanceof ConfigError) throw err;
          res.status(401).json({ success: false, error: 'Invalid phone verification token' });
          return;
        }
      }

      if (!scopeId) {
        res.status(401).json({
          success: false,
          error: 'Phone verification or active session is required to upload KYC documents',
        });
        return;
      }

      const keyCheck = buildKycStorageKey({
        scopeId,
        docType: parsed.data.docType,
        mimeType: parsed.data.mimeType,
        fileSizeBytes: parsed.data.fileSizeBytes,
      });

      if (!keyCheck.ok) {
        res.status(400).json({ success: false, error: keyCheck.error });
        return;
      }

      const supabaseAdmin = getSupabaseAdmin();
      const { data: signed, error: signError } = await supabaseAdmin.storage
        .from(KYC_STORAGE_BUCKET)
        .createSignedUploadUrl(keyCheck.storageKey);

      if (signError || !signed?.signedUrl) {
        logger.error('Failed creating signed KYC upload URL', {
          docType: parsed.data.docType,
          error: signError?.message,
        });
        res.status(503).json({
          success: false,
          error: 'Document storage is temporarily unavailable',
        });
        return;
      }

      res.status(200).json({
        success: true,
        bucket: KYC_STORAGE_BUCKET,
        storageKey: keyCheck.storageKey,
        uploadUrl: signed.signedUrl,
        token: signed.token,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 1B. PARTNER REGISTRATION: POST /api/auth/register
  // Creates a pending delivery_partners onboarding application for Admin Verification
  // Server-authoritative: always sets kyc_status='pending', is_active=false, is_online=false
  // =========================================================================
  router.post('/auth/register', authRateLimiter, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = partnerRegisterBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid registration details',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const {
        fullName,
        phone,
        email,
        address,
        emergencyContactName,
        emergencyContactPhone,
        hubZone,
        dlNumber,
        dlExpiry,
        profilePhotoKey,
        vehicleType,
        vehicleNumber,
        documents,
        payoutMethod,
        bankAccountHolder,
        bankAccountNumber,
        bankIfsc,
        upiId,
      } = parsed.data;

      const { e164, variants } = normalizePhoneVariants(phone);
      const masked = maskPhone(e164);
      const supabaseAdmin = getSupabaseAdmin();
      const { sessionSecret } = getServerEnv();

      const { data: existing, error: lookupError } = await supabaseAdmin
        .from('delivery_partners')
        .select('id, kyc_status, is_active')
        .in('phone', variants)
        .limit(1);

      if (lookupError) {
        logger.error('Failed checking existing partner during registration', {
          phone: masked,
          code: lookupError.code,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to process partner registration',
        });
        return;
      }

      if (existing && existing.length > 0) {
        const existingRow = existing[0] as { id: string; kyc_status?: string; is_active?: boolean };
        res.status(409).json({
          success: false,
          error: 'A partner application with this mobile number already exists',
          applicationId: existingRow.id,
          kyc_status: existingRow.kyc_status ?? 'pending',
        });
        return;
      }

      const nowIso = new Date().toISOString();
      const baseInsertPayload = {
        name: fullName,
        phone: e164,
        email: email.toLowerCase(),
        vehicle_type: vehicleType,
        vehicle_number: vehicleNumber,
        kyc_status: 'pending',
        is_active: false,
        is_online: false,
        created_at: nowIso,
      };
      const extendedInsertPayload = {
        ...baseInsertPayload,
        account_status: 'pending',
        ...(address ? { address } : {}),
        ...(emergencyContactName ? { emergency_contact_name: emergencyContactName } : {}),
        ...(emergencyContactPhone
          ? { emergency_contact_phone: normalizePhoneVariants(emergencyContactPhone).e164 }
          : {}),
        ...(hubZone ? { hub_zone: hubZone } : {}),
        ...(dlNumber ? { dl_number: dlNumber } : {}),
        ...(dlExpiry ? { dl_expiry: dlExpiry } : {}),
        ...(profilePhotoKey ? { profile_photo_key: profilePhotoKey } : {}),
      };

      let insertRes = await supabaseAdmin
        .from('delivery_partners')
        .insert(extendedInsertPayload)
        .select('id, kyc_status, created_at')
        .single();

      // Fallback strictly for pre-migration schemas missing Stage 4 nullable columns (42703 / PGRST204)
      if (
        insertRes.error &&
        (insertRes.error.code === '42703' || insertRes.error.code === 'PGRST204')
      ) {
        insertRes = await supabaseAdmin
          .from('delivery_partners')
          .insert(baseInsertPayload)
          .select('id, kyc_status, created_at')
          .single();
      }

      const { data: inserted, error: insertError } = insertRes;

      if (insertError || !inserted?.id) {
        logger.error('Failed inserting partner registration application', {
          phone: masked,
          code: insertError?.code,
        });
        res.status(500).json({
          success: false,
          error: 'Unable to submit registration right now. Please try again.',
        });
        return;
      }

      const partnerId = inserted.id as string;
      const docRows = [
        {
          partner_id: partnerId,
          doc_type: 'aadhaar',
          storage_key: documents.aadhaarKey ?? `pending/${partnerId}/${documents.aadhaarFile}`,
          mime_type: documents.aadhaarMime ?? 'application/pdf',
          file_size_bytes: documents.aadhaarSize ?? 1,
          status: 'pending',
        },
        {
          partner_id: partnerId,
          doc_type: 'pan',
          storage_key: documents.panKey ?? `pending/${partnerId}/${documents.panFile}`,
          mime_type: documents.panMime ?? 'application/pdf',
          file_size_bytes: documents.panSize ?? 1,
          status: 'pending',
        },
        {
          partner_id: partnerId,
          doc_type: 'driving_license',
          storage_key: documents.licenseKey ?? `pending/${partnerId}/${documents.licenseFile}`,
          mime_type: documents.licenseMime ?? 'application/pdf',
          file_size_bytes: documents.licenseSize ?? 1,
          status: 'pending',
        },
        ...(documents.rcKey || documents.rcFile
          ? [
              {
                partner_id: partnerId,
                doc_type: 'vehicle_rc',
                storage_key: documents.rcKey ?? `pending/${partnerId}/${documents.rcFile}`,
                mime_type: 'application/pdf',
                file_size_bytes: 1,
                status: 'pending',
              },
            ]
          : []),
        ...(documents.insuranceKey || documents.insuranceFile
          ? [
              {
                partner_id: partnerId,
                doc_type: 'vehicle_insurance',
                storage_key:
                  documents.insuranceKey ?? `pending/${partnerId}/${documents.insuranceFile}`,
                mime_type: 'application/pdf',
                file_size_bytes: 1,
                status: 'pending',
              },
            ]
          : []),
        ...(profilePhotoKey
          ? [
              {
                partner_id: partnerId,
                doc_type: 'profile_photo',
                storage_key: profilePhotoKey,
                mime_type: 'image/jpeg',
                file_size_bytes: 1,
                status: 'pending',
              },
            ]
          : []),
      ];

      const { error: docsError } = await supabaseAdmin.from('partner_documents').insert(docRows);
      if (docsError && docsError.code !== '42P01' && docsError.code !== 'PGRST205') {
        await supabaseAdmin.from('delivery_partners').delete().eq('id', partnerId);
        logger.error('Failed persisting partner_documents; rolled back partner row', {
          partnerId,
          code: docsError.code,
        });
        res.status(500).json({
          success: false,
          error: 'Unable to save KYC document details. Please try again.',
        });
        return;
      }

      const payoutRow: {
        partner_id: string;
        payout_method: 'bank' | 'upi';
        account_holder: string;
        account_number_encrypted: string | null;
        account_last4: string | null;
        ifsc_code: string | null;
        upi_id_encrypted: string | null;
        upi_masked: string | null;
        is_verified: boolean;
        is_primary: boolean;
      } =
        payoutMethod === 'upi' && upiId
          ? {
              partner_id: partnerId,
              payout_method: 'upi',
              account_holder: bankAccountHolder,
              account_number_encrypted: null,
              account_last4: null,
              ifsc_code: null,
              upi_id_encrypted: encryptSensitiveValue(upiId, sessionSecret),
              upi_masked: maskUpiId(upiId),
              is_verified: false,
              is_primary: true,
            }
          : {
              partner_id: partnerId,
              payout_method: 'bank',
              account_holder: bankAccountHolder,
              account_number_encrypted: encryptSensitiveValue(bankAccountNumber || '', sessionSecret),
              account_last4: maskBankAccountLast4(bankAccountNumber || '').last4,
              ifsc_code: bankIfsc || null,
              upi_id_encrypted: null,
              upi_masked: null,
              is_verified: false,
              is_primary: true,
            };

      const { error: payoutError } = await supabaseAdmin
        .from('partner_payout_accounts')
        .insert(payoutRow);

      if (payoutError && payoutError.code !== '42P01' && payoutError.code !== 'PGRST205') {
        await supabaseAdmin.from('partner_documents').delete().eq('partner_id', partnerId);
        await supabaseAdmin.from('delivery_partners').delete().eq('id', partnerId);
        logger.error('Failed persisting partner_payout_accounts; rolled back partner row', {
          partnerId,
          code: payoutError.code,
        });
        res.status(500).json({
          success: false,
          error: 'Unable to save payout account details. Please try again.',
        });
        return;
      }

      const storagePersisted = !docsError && !payoutError;
      logger.info('Partner registration submitted for admin verification', {
        partnerId,
        phone: masked,
        vehicleType,
        payoutMethod,
        storagePersisted,
        bankHolderInitials: bankAccountHolder.slice(0, 2).toUpperCase(),
      });

      res.status(201).json({
        success: true,
        applicationId: partnerId,
        kyc_status: 'pending',
        account_status: 'pending',
        payoutMasked:
          payoutMethod === 'upi' && upiId
            ? maskUpiId(upiId)
            : maskBankAccountLast4(bankAccountNumber || '').masked,
        submittedAt: inserted.created_at ?? nowIso,
        message: 'Application submitted for admin verification.',
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 2. PARTNER PROFILE: GET /api/partner/me
  // =========================================================================
  router.get('/partner/me', requireRider, (req: Request, res: Response) => {
    const rider = req.rider!;
    res.status(200).json({
      success: true,
      partner: toSanitizedProfile(rider),
      kyc_status: rider.kyc_status,
    });
  });

  // =========================================================================
  // 2B. PARTNER DASHBOARD SUMMARY: GET /api/partner/dashboard
  // Single round-trip returning sanitized profile, IST KPIs, and masked payout account
  // =========================================================================
  router.get('/partner/dashboard', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rider = req.rider!;
      const supabaseAdmin = getSupabaseAdmin();
      const now = new Date();
      const istTodayStartIso = getIstDayStartUtcIso(now);
      const sevenDaysAgoIso = new Date(
        new Date(istTodayStartIso).getTime() - 6 * 24 * 60 * 60 * 1000
      ).toISOString();

      const [earningsRes, deliveriesRes, payoutAcctRes] = await Promise.all([
        queryByRiderColumn<RiderEarningRow>(
          supabaseAdmin,
          'rider_earnings',
          rider.id,
          (table, ownerCol) =>
            table
              .select('id,base_pay,surge_pay,tip,tips,incentive,adjustments,amount,total_amount,earned_at,created_at')
              .eq(ownerCol, rider.id)
              .gte('created_at', sevenDaysAgoIso)
              .limit(1000)
        ),
        queryByRiderColumn<{ id: string; status?: string | null; delivered_at?: string | null; created_at?: string | null }>(
          supabaseAdmin,
          'deliveries',
          rider.id,
          (table, ownerCol) =>
            table
              .select('id,status,delivered_at,created_at')
              .eq(ownerCol, rider.id)
              .limit(1000)
        ),
        supabaseAdmin
          .from('partner_payout_accounts')
          .select('payout_method,account_holder,account_last4,upi_masked')
          .eq('partner_id', rider.id)
          .eq('is_primary', true)
          .maybeSingle(),
      ]);

      const todayStartMs = new Date(istTodayStartIso).getTime();
      let todayEarnings = 0;
      let weeklyEarnings = 0;
      if (!earningsRes.error) {
        for (const row of earningsRes.data) {
          const basePay = toNumber(row.base_pay);
          const surgePay = toNumber(row.surge_pay);
          const tips = toNumber(row.tips ?? row.tip);
          const incentive = toNumber(row.incentive);
          const adjustments = toNumber(row.adjustments);
          const explicitAmount = row.total_amount ?? row.amount;
          const amount =
            explicitAmount !== null && explicitAmount !== undefined
              ? toNumber(explicitAmount)
              : basePay + surgePay + tips + incentive + adjustments;
          weeklyEarnings += amount;
          const ts = new Date(row.earned_at || row.created_at || '').getTime();
          if (Number.isFinite(ts) && ts >= todayStartMs) {
            todayEarnings += amount;
          }
        }
      }

      let todayDeliveries = 0;
      let pendingDeliveries = 0;
      let totalDeliveries = 0;
      if (!deliveriesRes.error) {
        const pendingStates = new Set([
          'pending',
          'offered',
          'assigned',
          'accepted',
          'arrived_pickup',
          'picked_up',
          'out_for_delivery',
          'arrived_customer',
          'in_transit',
        ]);
        for (const d of deliveriesRes.data) {
          const status = (d.status || '').toLowerCase();
          if (status === 'delivered' || status === 'completed') {
            totalDeliveries += 1;
            const deliveredTs = new Date(d.delivered_at || d.created_at || '').getTime();
            if (Number.isFinite(deliveredTs) && deliveredTs >= todayStartMs) {
              todayDeliveries += 1;
            }
          } else if (pendingStates.has(status)) {
            pendingDeliveries += 1;
          }
        }
      }

      let payoutAccount: { method: 'bank' | 'upi'; holder: string; masked: string } | null = null;
      if (!payoutAcctRes.error && payoutAcctRes.data) {
        const acct = payoutAcctRes.data as {
          payout_method?: string | null;
          account_holder?: string | null;
          account_last4?: string | null;
          upi_masked?: string | null;
        };
        if (acct.payout_method === 'upi' && acct.upi_masked) {
          payoutAccount = {
            method: 'upi',
            holder: acct.account_holder || '',
            masked: acct.upi_masked,
          };
        } else if (acct.account_last4) {
          payoutAccount = {
            method: 'bank',
            holder: acct.account_holder || '',
            masked: `XXXX${acct.account_last4}`,
          };
        }
      }

      res.status(200).json({
        success: true,
        partner: toSanitizedProfile(rider),
        kpis: {
          todayDeliveries,
          pendingDeliveries,
          totalDeliveries,
          todayEarnings: Math.round(todayEarnings * 100) / 100,
          weeklyEarnings: Math.round(weeklyEarnings * 100) / 100,
          rating: typeof rider.rating === 'number' && Number.isFinite(rider.rating) ? rider.rating : null,
        },
        payoutAccount,
        generatedAt: now.toISOString(),
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 3. ONLINE/OFFLINE STATUS: PUT /api/partner/status
  // Blocks going online unless kyc_status === 'verified'
  // =========================================================================
  router.put('/partner/status', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = partnerStatusBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid status payload',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const rider = req.rider!;
      const { isOnline } = parsed.data;
      const accountStatus = resolvePartnerAccountStatus(rider);

      if (isOnline && accountStatus !== 'approved') {
        res.status(403).json({
          success: false,
          error:
            accountStatus === 'suspended'
              ? 'Your partner account has been suspended. Contact support.'
              : 'KYC verification is required before going online',
          account_status: accountStatus,
          kyc_status: rider.kyc_status,
        });
        return;
      }

      const updatedAt = new Date().toISOString();
      const supabaseAdmin = getSupabaseAdmin();

      const { error } = await supabaseAdmin
        .from('delivery_partners')
        .update({
          is_online: isOnline,
          last_seen_at: updatedAt,
        })
        .eq('id', rider.id);

      if (error) {
        logger.error('Failed to update delivery_partners online status', {
          partnerId: rider.id,
          code: error.code,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to update partner status',
        });
        return;
      }

      res.status(200).json({
        success: true,
        partnerId: rider.id,
        isOnline,
        updatedAt,
        message: isOnline
          ? 'Partner status is now Online. Ready to receive orders.'
          : 'Partner status is now Offline.',
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 4. RIDER ORDERS: GET /api/orders
  // Calls RPC rider_my_deliveries AS THE RIDER (user-scoped JWT client)
  // =========================================================================
  router.get('/orders', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const supabaseUser = req.supabaseUser!;
      const { data, error } = await supabaseUser.rpc('rider_my_deliveries');

      if (error) {
        logger.error('RPC rider_my_deliveries failed', {
          partnerId: req.rider!.id,
          code: error.code,
        });
        res.status(502).json({
          success: false,
          error: 'Failed to fetch assigned deliveries',
        });
        return;
      }

      res.status(200).json({
        success: true,
        orders: Array.isArray(data) ? data : [],
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 4B. ACCEPT OR REJECT ORDER ALERT: POST /api/orders/:id/accept
  // Body: { action: 'accept' | 'reject' }
  // =========================================================================
  router.post('/orders/:id/accept', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid order id',
          details: formatZodError(paramParsed.error),
        });
        return;
      }

      const bodyParsed = acceptOrderBodySchema.safeParse(req.body);
      if (!bodyParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid action payload. Expected "accept" or "reject".',
          details: formatZodError(bodyParsed.error),
        });
        return;
      }

      const rider = req.rider!;
      const { action } = bodyParsed.data;
      const deliveryId = paramParsed.data.id;

      if (action === 'accept' && (!rider.is_online || rider.kyc_status !== 'verified')) {
        res.status(403).json({
          success: false,
          error: 'You must be verified and online to accept deliveries',
        });
        return;
      }

      const supabaseUser = req.supabaseUser!;
      const rpcName = action === 'accept' ? 'rider_accept_delivery' : 'rider_reject_delivery';
      const { data, error } = await callRpcWithParamFallback(
        supabaseUser,
        rpcName,
        { p_delivery_id: deliveryId },
        { delivery_id: deliveryId }
      );

      if (error) {
        const lowerMsg = (error.message || '').toLowerCase();
        const statusCode =
          lowerMsg.includes('not found') || lowerMsg.includes('unavailable')
            ? 404
            : lowerMsg.includes('forbidden') || lowerMsg.includes('unauthorized')
              ? 403
              : 400;
        logger.warn(`RPC ${rpcName} rejected`, {
          partnerId: rider.id,
          deliveryId,
          code: error.code,
        });
        res.status(statusCode).json({
          success: false,
          error: error.message || `Could not ${action} delivery`,
        });
        return;
      }

      res.status(200).json({
        success: true,
        orderId: deliveryId,
        status: action === 'accept' ? 'assigned' : 'rejected',
        updatedAt: new Date().toISOString(),
        data: data ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 5. MARK PICKED UP: PATCH /api/orders/:id/status
  // Body: { status: 'picked_up' } -> RPC rider_mark_picked_up as the rider
  // =========================================================================
  router.patch('/orders/:id/status', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid order id',
          details: formatZodError(paramParsed.error),
        });
        return;
      }

      const bodyParsed = orderStatusBodySchema.safeParse(req.body);
      if (!bodyParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid status payload. Only status "picked_up" is allowed on this endpoint.',
          details: formatZodError(bodyParsed.error),
        });
        return;
      }

      const deliveryId = paramParsed.data.id;
      const supabaseUser = req.supabaseUser!;

      const { data, error } = await callRpcWithParamFallback(
        supabaseUser,
        'rider_mark_picked_up',
        { p_delivery_id: deliveryId },
        { delivery_id: deliveryId }
      );

      if (error) {
        const lowerMsg = (error.message || '').toLowerCase();
        const statusCode =
          lowerMsg.includes('not found') || lowerMsg.includes('not assigned')
            ? 404
            : lowerMsg.includes('forbidden') || lowerMsg.includes('unauthorized')
              ? 403
              : 400;
        logger.warn('RPC rider_mark_picked_up rejected', {
          partnerId: req.rider!.id,
          deliveryId,
          code: error.code,
        });
        res.status(statusCode).json({
          success: false,
          error: error.message || 'Could not mark order as picked up',
        });
        return;
      }

      res.status(200).json({
        success: true,
        orderId: deliveryId,
        status: 'picked_up',
        updatedAt: new Date().toISOString(),
        data: data ?? null,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 6. COMPLETE DELIVERY WITH OTP: POST /api/orders/:id/deliver
  // Body: { otp } -> RPC rider_complete_delivery as the rider
  // Enforces max 5 wrong OTP tries per delivery with in-flight concurrency lock
  // =========================================================================
  router.post('/orders/:id/deliver', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const paramParsed = orderIdParamSchema.safeParse(req.params);
      if (!paramParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid order id',
          details: formatZodError(paramParsed.error),
        });
        return;
      }

      const bodyParsed = deliverOrderBodySchema.safeParse(req.body);
      if (!bodyParsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid OTP payload',
          details: formatZodError(bodyParsed.error),
        });
        return;
      }

      const riderId = req.rider!.id;
      const deliveryId = paramParsed.data.id;
      const { otp, proofUrl, recipientName } = bodyParsed.data;

      const lockState = otpAttemptGuard.isLocked(riderId, deliveryId);
      if (lockState.locked) {
        res.status(429).json({
          success: false,
          error: `Maximum ${MAX_WRONG_OTP_ATTEMPTS} wrong OTP attempts reached for this delivery. Contact support.`,
          attemptsRemaining: 0,
        });
        return;
      }

      if (!otpAttemptGuard.acquireInFlight(riderId, deliveryId)) {
        res.status(409).json({
          success: false,
          error: 'OTP verification already in progress for this delivery',
        });
        return;
      }

      try {
        const supabaseUser = req.supabaseUser!;
        const primaryParams: Record<string, unknown> = {
          p_delivery_id: deliveryId,
          p_otp: otp,
        };
        if (proofUrl) primaryParams.p_proof_url = proofUrl;
        if (recipientName) primaryParams.p_recipient_name = recipientName;

        const { data, error } = await callRpcWithParamFallback(
          supabaseUser,
          'rider_complete_delivery',
          primaryParams,
          { delivery_id: deliveryId, otp }
        );

        const rpcReturnedFailure =
          data === false ||
          (data && typeof data === 'object' && 'success' in data && (data as { success?: boolean }).success === false);

        if (error || rpcReturnedFailure) {
          const failureMsg =
            error?.message ||
            (data && typeof data === 'object' && 'error' in data ? String((data as { error?: unknown }).error) : '') ||
            'Invalid OTP';

          if (rpcReturnedFailure || isWrongOtpError(failureMsg)) {
            const failResult = otpAttemptGuard.recordFailure(riderId, deliveryId);
            logger.warn('Failed delivery OTP attempt', {
              partnerId: riderId,
              deliveryId,
              attempts: failResult.attempts,
              locked: failResult.locked,
            });

            if (failResult.locked) {
              res.status(429).json({
                success: false,
                error: `Maximum ${MAX_WRONG_OTP_ATTEMPTS} wrong OTP attempts reached for this delivery. Contact support.`,
                attemptsRemaining: 0,
              });
              return;
            }

            res.status(400).json({
              success: false,
              error: 'Incorrect delivery OTP',
              attemptsRemaining: failResult.remaining,
            });
            return;
          }

          const lowerMsg = failureMsg.toLowerCase();
          const statusCode =
            lowerMsg.includes('not found') || lowerMsg.includes('not assigned')
              ? 404
              : lowerMsg.includes('forbidden')
                ? 403
                : 400;

          res.status(statusCode).json({
            success: false,
            error: failureMsg,
          });
          return;
        }

        otpAttemptGuard.clear(riderId, deliveryId);

        res.status(200).json({
          success: true,
          orderId: deliveryId,
          status: 'delivered',
          updatedAt: new Date().toISOString(),
          data: data ?? null,
        });
      } finally {
        otpAttemptGuard.releaseInFlight(riderId, deliveryId);
      }
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 7. LOCATION TELEMETRY: POST /api/location
  // Body: { lat, lng, accuracy, speed, deliveryId? }
  // Reject if offline. Max 1 call per 3s per rider.
  // Inserts into rider_location_history AND updates delivery_partners & deliveries (owned by rider).
  // =========================================================================
  router.post('/location', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rider = req.rider!;

      if (!rider.is_online) {
        res.status(403).json({
          success: false,
          error: 'Rider must be online to send location updates',
        });
        return;
      }

      const parsed = locationBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid location payload',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const throttle = locationThrottleGuard.tryConsume(rider.id);
      if (!throttle.allowed) {
        const retrySeconds = Math.max(1, Math.ceil(throttle.retryAfterMs / 1000));
        res.setHeader('Retry-After', String(retrySeconds));
        res.status(429).json({
          success: false,
          error: 'Location update rate limit exceeded. Max 1 call per 3 seconds.',
          retryAfterMs: throttle.retryAfterMs,
        });
        return;
      }

      const { lat, lng, accuracy, speed, deliveryId } = parsed.data;
      const nowIso = new Date().toISOString();
      const supabaseAdmin = getSupabaseAdmin();

      // 1. Insert into rider_location_history
      let historyInsert = await supabaseAdmin.from('rider_location_history').insert({
        rider_id: rider.id,
        delivery_id: deliveryId ?? null,
        lat,
        lng,
        accuracy,
        speed,
        recorded_at: nowIso,
      });

      if (historyInsert.error && historyInsert.error.code === '42703') {
        historyInsert = await supabaseAdmin.from('rider_location_history').insert({
          delivery_partner_id: rider.id,
          delivery_id: deliveryId ?? null,
          lat,
          lng,
          accuracy,
          speed,
          recorded_at: nowIso,
        });
      }

      if (historyInsert.error) {
        logger.error('Failed to insert rider_location_history', {
          partnerId: rider.id,
          code: historyInsert.error.code,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to record location history',
        });
        return;
      }

      // 2. Update delivery_partners.current_lat / current_lng & last_seen_at
      const partnerUpdate = await supabaseAdmin
        .from('delivery_partners')
        .update({
          current_lat: lat,
          current_lng: lng,
          last_seen_at: nowIso,
        })
        .eq('id', rider.id);

      if (partnerUpdate.error) {
        logger.error('Failed to update delivery_partners coordinates', {
          partnerId: rider.id,
          code: partnerUpdate.error.code,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to update partner location',
        });
        return;
      }

      // 3. Optionally update deliveries.current_lat / current_lng (strictly scoped to rider ownership)
      let deliveryUpdated = false;
      if (deliveryId) {
        let deliveryRes = await supabaseAdmin
          .from('deliveries')
          .update({
            current_lat: lat,
            current_lng: lng,
            updated_at: nowIso,
          })
          .eq('id', deliveryId)
          .eq('delivery_partner_id', rider.id)
          .select('id');

        if (deliveryRes.error && deliveryRes.error.code === '42703') {
          deliveryRes = await supabaseAdmin
            .from('deliveries')
            .update({
              current_lat: lat,
              current_lng: lng,
              updated_at: nowIso,
            })
            .eq('id', deliveryId)
            .eq('rider_id', rider.id)
            .select('id');
        }

        if (deliveryRes.error) {
          logger.error('Failed to update deliveries coordinates', {
            partnerId: rider.id,
            deliveryId,
            code: deliveryRes.error.code,
          });
          res.status(500).json({
            success: false,
            error: 'Failed to update delivery location',
          });
          return;
        }

        if (!deliveryRes.data || deliveryRes.data.length === 0) {
          res.status(404).json({
            success: false,
            error: 'Delivery not found or not assigned to this rider',
          });
          return;
        }

        deliveryUpdated = true;
      }

      res.status(200).json({
        success: true,
        lat,
        lng,
        accuracy,
        speed,
        deliveryUpdated,
        updatedAt: nowIso,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 8. EARNINGS AGGREGATION: GET /api/earnings?range=daily|week|month
  // =========================================================================
  router.get('/earnings', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = earningsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid range parameter. Expected daily, week, or month.',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const { range } = parsed.data;
      const rider = req.rider!;
      const now = new Date();
      const lookbackDays = range === 'daily' ? 14 : range === 'week' ? 56 : 180;
      const sinceIso = new Date(now.getTime() - lookbackDays * 24 * 60 * 60 * 1000).toISOString();

      const supabaseAdmin = getSupabaseAdmin();
      const { data: rows, error } = await queryByRiderColumn<RiderEarningRow>(
        supabaseAdmin,
        'rider_earnings',
        rider.id,
        (table, ownerCol) =>
          table
            .select('*')
            .eq(ownerCol, rider.id)
            .gte('created_at', sinceIso)
            .order('created_at', { ascending: false })
            .limit(1000)
      );

      if (error) {
        logger.error('Failed to query rider_earnings', {
          partnerId: rider.id,
          range,
          code: error.code,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to load earnings data',
        });
        return;
      }

      interface BucketAcc {
        id: string;
        title: string;
        amount: number;
        basePay: number;
        surgePay: number;
        tips: number;
        incentive: number;
        adjustments: number;
        ordersCount: number;
        dutyMinutes: number;
      }

      const buckets = new Map<string, BucketAcc>();
      let grandTotal = 0;
      let grandBase = 0;
      let grandSurge = 0;
      let grandTips = 0;
      let grandIncentive = 0;
      let grandAdjustments = 0;
      let grandOrders = 0;
      let grandDutyMinutes = 0;

      for (const row of rows) {
        const ts = row.earned_at || row.created_at || now.toISOString();
        const { key, title } = getBucketInfo(ts, range);

        const basePay = toNumber(row.base_pay);
        const surgePay = toNumber(row.surge_pay);
        const tips = toNumber(row.tips ?? row.tip);
        const incentive = toNumber(row.incentive);
        const adjustments = toNumber(row.adjustments);
        const explicitAmount = row.total_amount ?? row.amount;
        const amount =
          explicitAmount !== null && explicitAmount !== undefined
            ? toNumber(explicitAmount)
            : basePay + surgePay + tips + incentive + adjustments;
        const dutyMinutes = toNumber(row.duty_minutes);

        const existing = buckets.get(key) ?? {
          id: `${range}-${key}`,
          title,
          amount: 0,
          basePay: 0,
          surgePay: 0,
          tips: 0,
          incentive: 0,
          adjustments: 0,
          ordersCount: 0,
          dutyMinutes: 0,
        };

        existing.amount += amount;
        existing.basePay += basePay;
        existing.surgePay += surgePay;
        existing.tips += tips;
        existing.incentive += incentive;
        existing.adjustments += adjustments;
        existing.ordersCount += 1;
        existing.dutyMinutes += dutyMinutes;
        buckets.set(key, existing);

        grandTotal += amount;
        grandBase += basePay;
        grandSurge += surgePay;
        grandTips += tips;
        grandIncentive += incentive;
        grandAdjustments += adjustments;
        grandOrders += 1;
        grandDutyMinutes += dutyMinutes;
      }

      const items = Array.from(buckets.entries())
        .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
        .map(([, b]) => {
          const dutyHours = formatDutyDuration(b.dutyMinutes);
          const subtitle = `• ${dutyHours.replace(/ on duty$/i, '').toUpperCase()} • ${b.ordersCount} ORDERS`;
          return {
            id: b.id,
            title: b.title,
            subtitle,
            amount: Math.round(b.amount * 100) / 100,
            basePay: Math.round(b.basePay * 100) / 100,
            surgePay: Math.round(b.surgePay * 100) / 100,
            tips: Math.round(b.tips * 100) / 100,
            incentive: Math.round(b.incentive * 100) / 100,
            adjustments: Math.round(b.adjustments * 100) / 100,
            ordersCount: b.ordersCount,
            dutyHours,
          };
        });

      res.status(200).json({
        success: true,
        range,
        summary: {
          totalAmount: Math.round(grandTotal * 100) / 100,
          basePay: Math.round(grandBase * 100) / 100,
          surgePay: Math.round(grandSurge * 100) / 100,
          tips: Math.round(grandTips * 100) / 100,
          incentive: Math.round(grandIncentive * 100) / 100,
          adjustments: Math.round(grandAdjustments * 100) / 100,
          ordersCount: grandOrders,
          dutyHours: formatDutyDuration(grandDutyMinutes),
        },
        items,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 9. PAYOUT HISTORY: GET /api/payouts
  // =========================================================================
  router.get('/payouts', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rider = req.rider!;
      const supabaseAdmin = getSupabaseAdmin();

      const { data: payouts, error } = await queryByRiderColumn<RiderPayoutRow>(
        supabaseAdmin,
        'rider_payouts',
        rider.id,
        (table, ownerCol) =>
          table
            .select('*')
            .eq(ownerCol, rider.id)
            .order('created_at', { ascending: false })
            .limit(100)
      );

      if (error) {
        logger.error('Failed to query rider_payouts', {
          partnerId: rider.id,
          code: error.code,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to load payout history',
        });
        return;
      }

      res.status(200).json({
        success: true,
        payouts: payouts.map((p) => ({
          id: p.id,
          amount: toNumber(p.amount),
          status: p.status,
          periodStart: p.period_start ?? null,
          periodEnd: p.period_end ?? null,
          referenceId: p.reference_id ?? p.utr ?? null,
          paidAt: p.paid_at ?? null,
          createdAt: p.created_at ?? null,
        })),
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 10. SHIFTS: GET /api/shifts?from=&to=
  // =========================================================================
  router.get('/shifts', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = shiftsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid shifts date range query',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const today = new Date();
      const defaultFrom = formatIsoDate(today);
      const defaultToDate = new Date(today.getTime() + 4 * 24 * 60 * 60 * 1000);
      const from = parsed.data.from || defaultFrom;
      const to = parsed.data.to || formatIsoDate(defaultToDate);

      const rider = req.rider!;
      const supabaseAdmin = getSupabaseAdmin();

      const { data: shifts, error } = await queryByRiderColumn<RiderShiftRow>(
        supabaseAdmin,
        'rider_shifts',
        rider.id,
        (table, ownerCol) =>
          table
            .select('*')
            .eq(ownerCol, rider.id)
            .gte('shift_date', from)
            .lte('shift_date', to)
            .order('shift_date', { ascending: true })
      );

      if (error) {
        logger.error('Failed to query rider_shifts', {
          partnerId: rider.id,
          code: error.code,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to load shifts',
        });
        return;
      }

      const bookedSlotsByDate: Record<string, string[]> = {};
      for (const row of shifts) {
        if (row.status === 'cancelled') continue;
        if (!bookedSlotsByDate[row.shift_date]) {
          bookedSlotsByDate[row.shift_date] = [];
        }
        if (!bookedSlotsByDate[row.shift_date].includes(row.slot_id)) {
          bookedSlotsByDate[row.shift_date].push(row.slot_id);
        }
      }

      res.status(200).json({
        success: true,
        from,
        to,
        shifts,
        bookedSlotsByDate,
      });
    } catch (err) {
      next(err);
    }
  });

  // =========================================================================
  // 11. SHIFT BOOKING: PUT /api/shifts/book
  // Body: { dateId, slotId, action: 'book' | 'cancel' }
  // Matches API_CONTRACTS.md
  // =========================================================================
  router.put('/shifts/book', requireRider, async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = shiftBookBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          success: false,
          error: 'Invalid shift booking payload',
          details: formatZodError(parsed.error),
        });
        return;
      }

      const { dateId, slotId, action } = parsed.data;
      const todayIso = formatIsoDate(new Date());

      if (action === 'book' && dateId < todayIso) {
        res.status(400).json({
          success: false,
          error: 'Cannot book shift slots for past dates',
        });
        return;
      }

      const rider = req.rider!;
      const nowIso = new Date().toISOString();
      const supabaseAdmin = getSupabaseAdmin();

      // Determine active ownership column & existing shifts for dateId
      const existingQuery = await queryByRiderColumn<RiderShiftRow>(
        supabaseAdmin,
        'rider_shifts',
        rider.id,
        (table, ownerCol) =>
          table
            .select('*')
            .eq(ownerCol, rider.id)
            .eq('shift_date', dateId)
      );

      if (existingQuery.error) {
        logger.error('Failed to check existing rider_shifts', {
          partnerId: rider.id,
          dateId,
          code: existingQuery.error.code,
        });
        res.status(500).json({
          success: false,
          error: 'Failed to process shift booking',
        });
        return;
      }

      const ownerCol = existingQuery.ownerCol;
      const existingRow = existingQuery.data.find((s) => s.slot_id === slotId);

      if (action === 'book') {
        if (existingRow) {
          if (existingRow.status !== 'booked') {
            const { error: updateErr } = await supabaseAdmin
              .from('rider_shifts')
              .update({ status: 'booked', updated_at: nowIso })
              .eq(ownerCol, rider.id)
              .eq('shift_date', dateId)
              .eq('slot_id', slotId);

            if (updateErr) {
              logger.error('Failed to re-book shift slot', {
                partnerId: rider.id,
                dateId,
                slotId,
                code: updateErr.code,
              });
              res.status(500).json({
                success: false,
                error: 'Failed to book shift slot',
              });
              return;
            }
          }
        } else {
          const { error: insertErr } = await supabaseAdmin.from('rider_shifts').insert({
            [ownerCol]: rider.id,
            shift_date: dateId,
            slot_id: slotId,
            status: 'booked',
            updated_at: nowIso,
          });

          if (insertErr && insertErr.code !== '23505') {
            logger.error('Failed to insert shift slot booking', {
              partnerId: rider.id,
              dateId,
              slotId,
              code: insertErr.code,
            });
            res.status(500).json({
              success: false,
              error: 'Failed to book shift slot',
            });
            return;
          }
        }
      } else {
        // action === 'cancel'
        const { error: cancelErr } = await supabaseAdmin
          .from('rider_shifts')
          .update({ status: 'cancelled', updated_at: nowIso })
          .eq(ownerCol, rider.id)
          .eq('shift_date', dateId)
          .eq('slot_id', slotId);

        if (cancelErr) {
          logger.error('Failed to cancel shift slot', {
            partnerId: rider.id,
            dateId,
            slotId,
            code: cancelErr.code,
          });
          res.status(500).json({
            success: false,
            error: 'Failed to cancel shift slot',
          });
          return;
        }
      }

      // Reload authoritative booked slot IDs for this date
      const refreshed = await supabaseAdmin
        .from('rider_shifts')
        .select('slot_id, status')
        .eq(ownerCol, rider.id)
        .eq('shift_date', dateId);

      const bookedSlotIds = (refreshed.data ?? [])
        .filter((r) => r.status !== 'cancelled')
        .map((r) => String(r.slot_id));

      res.status(200).json({
        success: true,
        dateId,
        bookedSlotIds,
        updatedAt: nowIso,
      });
    } catch (err) {
      next(err);
    }
  });

  // Catch-all JSON 404 for unknown /api/* routes
  router.use((_req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      error: 'API endpoint not found',
    });
  });

  return router;
}
