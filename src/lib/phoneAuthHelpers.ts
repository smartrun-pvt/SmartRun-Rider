export type RecaptchaMode = 'invisible' | 'normal';

export type PhoneAuthErrorReason =
  | 'unauthorized_domain'
  | 'challenge_fallback'
  | 'captcha_failed'
  | 'other';

export interface PhoneAuthErrorResolution {
  code: string;
  message: string;
  reason: PhoneAuthErrorReason;
  missingDomain: string | null;
  shouldUseVisibleRecaptcha: boolean;
}

const HOSTNAME_MISMATCH_PATTERNS = [
  'hostname match not found',
  'invalid domain',
  'domain is not authorized',
  'unauthorized domain',
  'not whitelisted',
];

export function normalizeHostname(rawHostname: string | null | undefined): string {
  if (!rawHostname || typeof rawHostname !== 'string') return '';
  return rawHostname
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
}

export function extractAuthErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const raw = (error as { code?: unknown }).code;
    return typeof raw === 'string' ? raw.trim() : String(raw ?? '').trim();
  }
  return '';
}

export function extractAuthErrorMessage(error: unknown): string {
  if (error instanceof Error && typeof error.message === 'string') {
    return error.message.trim();
  }
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const raw = (error as { message?: unknown }).message;
    return typeof raw === 'string' ? raw.trim() : String(raw ?? '').trim();
  }
  return '';
}

/**
 * Checks whether a hostname is listed in Firebase Auth's authorizedDomains array.
 * Returns null if authorizedDomains could not be fetched.
 */
export function isDomainAuthorizedForFirebase(
  hostname: string | null | undefined,
  authorizedDomains: string[] | null | undefined
): boolean | null {
  const normalizedHost = normalizeHostname(hostname);
  if (!normalizedHost || !Array.isArray(authorizedDomains)) return null;

  const allowedSet = new Set(
    authorizedDomains.map((d) => normalizeHostname(d)).filter(Boolean)
  );
  return allowedSet.has(normalizedHost);
}

export function hasHostnameMismatchHint(message: string): boolean {
  const lower = message.toLowerCase();
  return HOSTNAME_MISMATCH_PATTERNS.some((pattern) => lower.includes(pattern));
}

export function formatBaseFirebaseAuthError(error: unknown): string {
  const code = extractAuthErrorCode(error);

  switch (code) {
    case 'auth/invalid-phone-number':
      return 'Enter a valid 10-digit Indian mobile number.';
    case 'auth/missing-phone-number':
      return 'Mobile number is required.';
    case 'auth/invalid-verification-code':
      return 'Incorrect 6-digit OTP code. Please check and try again.';
    case 'auth/code-expired':
      return 'This OTP has expired. Tap Resend OTP to receive a new code.';
    case 'auth/too-many-requests':
      return 'Too many OTP attempts from this device. Please wait a few minutes and try again.';
    case 'auth/quota-exceeded':
      return 'SMS OTP quota exceeded for this project. Please try again later.';
    case 'auth/operation-not-allowed':
      return 'Phone OTP sign-in is not enabled yet in Firebase Authentication. Enable the Phone provider in Firebase Console.';
    case 'auth/unauthorized-domain':
      return 'This app domain is not authorized for Firebase Phone Auth. Add this domain under Firebase Console > Authentication > Settings > Authorized domains.';
    case 'auth/captcha-check-failed':
      return 'reCAPTCHA verification failed. Please try sending the OTP again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase Authentication. Check your connection.';
    case 'auth/internal-error':
      return 'Firebase verification service encountered a temporary error. Please try again.';
    case 'auth/invalid-app-credential':
      return 'Firebase app verification credential was rejected. Refresh the page and verify this domain is authorized.';
    default: {
      const msg = extractAuthErrorMessage(error);
      return msg || 'Unable to verify OTP right now. Please try again.';
    }
  }
}

export function buildPhoneAuthErrorResolution(params: {
  error: unknown;
  currentHostname?: string | null;
  authorizedDomains?: string[] | null;
  usedVisibleMode?: boolean;
}): PhoneAuthErrorResolution {
  const code = extractAuthErrorCode(params.error);
  const rawMessage = extractAuthErrorMessage(params.error);
  const hostname = normalizeHostname(params.currentHostname);
  const domainAuthorized = isDomainAuthorizedForFirebase(hostname, params.authorizedDomains);
  const usedVisibleMode = Boolean(params.usedVisibleMode);

  const isCaptchaOrDomainCode =
    code === 'auth/captcha-check-failed' ||
    code === 'auth/unauthorized-domain' ||
    code === 'auth/invalid-app-credential';

  if (isCaptchaOrDomainCode) {
    if (
      code === 'auth/unauthorized-domain' ||
      domainAuthorized === false ||
      hasHostnameMismatchHint(rawMessage)
    ) {
      const domainLabel = hostname || 'this domain';
      return {
        code,
        reason: 'unauthorized_domain',
        missingDomain: hostname || null,
        shouldUseVisibleRecaptcha: false,
        message: `reCAPTCHA verification blocked because "${domainLabel}" is not listed in Firebase Console > Authentication > Settings > Authorized domains. Add this domain and try sending OTP again.`,
      };
    }

    if (code === 'auth/captcha-check-failed' && !usedVisibleMode) {
      return {
        code,
        reason: 'challenge_fallback',
        missingDomain: null,
        shouldUseVisibleRecaptcha: true,
        message:
          'Invisible reCAPTCHA verification failed. Complete the checkbox verification below and tap Send OTP again.',
      };
    }

    return {
      code,
      reason: 'captcha_failed',
      missingDomain: null,
      shouldUseVisibleRecaptcha: usedVisibleMode,
      message:
        'reCAPTCHA verification failed. Refresh the page, allow Google reCAPTCHA cookies/scripts, and ensure this domain is authorized in Firebase Console.',
    };
  }

  return {
    code,
    reason: 'other',
    missingDomain: null,
    shouldUseVisibleRecaptcha: false,
    message: formatBaseFirebaseAuthError(params.error),
  };
}
