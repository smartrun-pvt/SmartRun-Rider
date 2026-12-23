import crypto from 'crypto';

export type PartnerAccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export type KycDocType =
  | 'aadhaar'
  | 'pan'
  | 'driving_license'
  | 'vehicle_rc'
  | 'vehicle_insurance'
  | 'profile_photo';

export const REFRESH_COOKIE_NAME = 'smartrun_refresh';
export const MAX_KYC_FILE_BYTES = 5 * 1024 * 1024;
export const KYC_STORAGE_BUCKET = 'partner-kyc-docs';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

const IMAGE_ONLY_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALL_KYC_MIME_TYPES = new Set(Object.keys(MIME_TO_EXT));

function deriveAesKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(`smartrun-aes256:${secret}`).digest();
}

/**
 * Encrypts sensitive PII (bank account number, UPI ID) using AES-256-GCM.
 * Format: v1:<iv_b64url>:<authTag_b64url>:<ciphertext_b64url>
 */
export function encryptSensitiveValue(plaintext: string, secret: string): string {
  const key = deriveAesKey(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${authTag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

/**
 * Decrypts values created by encryptSensitiveValue. Throws on tampering or wrong key.
 */
export function decryptSensitiveValue(payload: string, secret: string): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('Invalid encrypted payload format');
  }
  const [, ivB64, tagB64, ctB64] = parts;
  const key = deriveAesKey(secret);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(ctB64, 'base64url')),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskBankAccountLast4(accountNumber: string): { last4: string; masked: string } {
  const digits = accountNumber.replace(/\D/g, '');
  const last4 = digits.slice(-4);
  return { last4, masked: last4 ? `•••• •••• ${last4}` : '••••' };
}

export function maskUpiId(upiId: string): string {
  const trimmed = upiId.trim().toLowerCase();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 0) return '***';
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}`;
}

/**
 * Parses a Cookie request header safely without external dependencies.
 */
export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader || typeof cookieHeader !== 'string') return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

/**
 * Builds an HttpOnly refresh cookie compatible with sandboxed HTTPS iframes (Cloud Run / AI Studio).
 * Uses Secure; SameSite=None; Partitioned on HTTPS/production; SameSite=Lax on plain localhost dev.
 */
export function buildRefreshCookieHeader(
  token: string,
  options: { maxAgeSeconds: number; isSecureContext: boolean }
): string {
  const encoded = encodeURIComponent(token);
  const maxAge = Math.max(0, Math.floor(options.maxAgeSeconds));
  const attrs = [
    `${REFRESH_COOKIE_NAME}=${encoded}`,
    'HttpOnly',
    'Path=/api/auth',
    `Max-Age=${maxAge}`,
  ];
  if (options.isSecureContext) {
    attrs.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    attrs.push('SameSite=Lax');
  }
  return attrs.join('; ');
}

export function buildClearRefreshCookieHeader(isSecureContext: boolean): string {
  return buildRefreshCookieHeader('', { maxAgeSeconds: 0, isSecureContext });
}

/**
 * Verifies CSRF protection for cookie-authenticated POST/PUT/PATCH/DELETE routes:
 * requires either an Origin matching X-Forwarded-Host / Host / allowedOrigins,
 * OR a matching custom header (X-Requested-With: SmartRunRider) when Origin is omitted.
 */
export function isTrustedCookieRequestOrigin(params: {
  origin?: string;
  host?: string;
  forwardedHost?: string;
  requestedWith?: string;
  allowedOrigins: string[];
}): boolean {
  const origin = params.origin?.trim();
  if (origin) {
    const targetHost = (params.forwardedHost || params.host || '').trim();
    try {
      const parsedOrigin = new URL(origin);
      if (targetHost && parsedOrigin.host === targetHost) {
        return true;
      }
    } catch {
      return false;
    }
    return params.allowedOrigins.includes(origin);
  }
  return params.requestedWith?.trim() === 'SmartRunRider';
}

/**
 * Validates KYC upload metadata and generates a confined, server-controlled storage key.
 */
export function buildKycStorageKey(params: {
  scopeId: string;
  docType: KycDocType;
  mimeType: string;
  fileSizeBytes: number;
}): { ok: true; storageKey: string; ext: string } | { ok: false; error: string } {
  const { scopeId, docType, mimeType, fileSizeBytes } = params;
  const safeScope = scopeId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if (!safeScope) {
    return { ok: false, error: 'Invalid upload owner scope' };
  }

  const normalizedMime = mimeType.trim().toLowerCase();
  const allowedSet = docType === 'profile_photo' ? IMAGE_ONLY_MIME_TYPES : ALL_KYC_MIME_TYPES;
  if (!allowedSet.has(normalizedMime)) {
    return {
      ok: false,
      error:
        docType === 'profile_photo'
          ? 'Profile photo must be JPG, PNG, or WebP'
          : 'Document must be JPG, PNG, WebP, or PDF',
    };
  }

  if (!Number.isFinite(fileSizeBytes) || fileSizeBytes <= 0 || fileSizeBytes > MAX_KYC_FILE_BYTES) {
    return { ok: false, error: 'File size must be between 1 byte and 5 MB' };
  }

  const ext = MIME_TO_EXT[normalizedMime];
  const uniqueId = crypto.randomUUID();
  return {
    ok: true,
    storageKey: `${safeScope}/${docType}_${uniqueId}.${ext}`,
    ext,
  };
}

/**
 * Normalizes partner account status from explicit account_status + legacy kyc_status/is_active.
 */
export function resolvePartnerAccountStatus(row: {
  account_status?: string | null;
  kyc_status?: string | null;
  is_active?: boolean | null;
}): PartnerAccountStatus {
  const explicit = (row.account_status || '').trim().toLowerCase();
  if (explicit === 'suspended') return 'suspended';
  if (explicit === 'approved') return 'approved';
  if (explicit === 'rejected') return 'rejected';
  if (explicit === 'pending') return 'pending';

  const legacyKyc = (row.kyc_status || '').trim().toLowerCase();
  if (legacyKyc === 'suspended') return 'suspended';
  if (legacyKyc === 'rejected') return 'rejected';
  if (legacyKyc === 'verified' && row.is_active !== false) return 'approved';
  if (legacyKyc === 'verified' && row.is_active === false) return 'suspended';
  return 'pending';
}

/**
 * Validates that a client-provided KYC storage key belongs to a valid confined path
 * (no traversal segments, no leading slashes, expected extension).
 */
export function isValidKycStorageKey(key: string): boolean {
  if (!key || key.length > 200) return false;
  if (key.startsWith('/') || key.includes('..') || key.includes('\\')) return false;
  return /^[a-zA-Z0-9_-]+\/(aadhaar|pan|driving_license|vehicle_rc|vehicle_insurance|profile_photo)_[a-f0-9-]+\.(jpg|png|webp|pdf)$/.test(
    key
  );
}
