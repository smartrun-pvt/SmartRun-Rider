const SENSITIVE_KEYS = new Set([
  'phone',
  'phone_number',
  'phonenumber',
  'mobile',
  'otp',
  'idtoken',
  'id_token',
  'token',
  'access_token',
  'refresh_token',
  'authorization',
  'password',
  'secret',
  'session_secret',
  'service_role_key',
  'private_key',
]);

/**
 * Masks a phone number so raw PII is never written to logs.
 * Examples:
 *  "+919876543210" -> "+91******3210"
 *  "9876543210"    -> "******3210"
 */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone || typeof phone !== 'string') return '[redacted-phone]';
  const trimmed = phone.trim();
  if (trimmed.length <= 4) return '****';

  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length <= 4) return '****';

  const last4 = digits.slice(-4);
  if (hasPlus && digits.length >= 10) {
    const ccLen = Math.min(2, digits.length - 6);
    const cc = digits.slice(0, ccLen);
    const maskedMiddle = '*'.repeat(Math.max(4, digits.length - ccLen - 4));
    return `+${cc}${maskedMiddle}${last4}`;
  }

  return `${'*'.repeat(Math.max(4, digits.length - 4))}${last4}`;
}

function redactPhonePatterns(input: string): string {
  return input.replace(/(\+?\d[\d\s-]{7,15}\d)/g, (match) => maskPhone(match));
}

export function sanitizeLogMeta(meta?: Record<string, unknown>): Record<string, unknown> | undefined {
  if (!meta) return undefined;
  const out: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(meta)) {
    const normalizedKey = key.toLowerCase();
    if (SENSITIVE_KEYS.has(normalizedKey)) {
      if (normalizedKey.includes('phone') || normalizedKey.includes('mobile')) {
        out[key] = typeof value === 'string' ? maskPhone(value) : '[redacted-phone]';
      } else {
        out[key] = '[redacted]';
      }
      continue;
    }

    if (typeof value === 'string') {
      out[key] = redactPhonePatterns(value);
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      out[key] = sanitizeLogMeta(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }

  return out;
}

function writeLog(level: 'INFO' | 'WARN' | 'ERROR', message: string, meta?: Record<string, unknown>): void {
  const entry = {
    severity: level,
    timestamp: new Date().toISOString(),
    service: 'smartrun-rider-api',
    message: redactPhonePatterns(message),
    ...(meta ? { meta: sanitizeLogMeta(meta) } : {}),
  };

  const serialized = JSON.stringify(entry);
  if (level === 'ERROR') {
    console.error(serialized);
  } else if (level === 'WARN') {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
}

export const logger = {
  info: (message: string, meta?: Record<string, unknown>) => writeLog('INFO', message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => writeLog('WARN', message, meta),
  error: (message: string, meta?: Record<string, unknown>) => writeLog('ERROR', message, meta),
};
