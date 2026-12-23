import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClearRefreshCookieHeader,
  buildKycStorageKey,
  buildRefreshCookieHeader,
  decryptSensitiveValue,
  encryptSensitiveValue,
  isTrustedCookieRequestOrigin,
  isValidKycStorageKey,
  maskBankAccountLast4,
  maskUpiId,
  parseCookieHeader,
  resolvePartnerAccountStatus,
} from './partnerSecurity';

const TEST_SECRET = '0123456789abcdef0123456789abcdef';

test('AES-256-GCM encryption round-trips sensitive values and rejects tampering', () => {
  const ct = encryptSensitiveValue('50100428192044', TEST_SECRET);
  assert.equal(ct.startsWith('v1:'), true);
  assert.equal(ct.includes('50100428192044'), false);
  assert.equal(decryptSensitiveValue(ct, TEST_SECRET), '50100428192044');

  assert.throws(() => decryptSensitiveValue(ct, 'wrong-secret-key-value-00000000'));
  assert.throws(() => decryptSensitiveValue(`${ct}x`, TEST_SECRET));
});

test('bank account and UPI masking redact sensitive digits and handles', () => {
  const bank = maskBankAccountLast4('50100428192044');
  assert.equal(bank.last4, '2044');
  assert.equal(bank.masked, '•••• •••• 2044');
  assert.equal(maskUpiId('arjun.sharma@okaxis'), 'ar***@okaxis');
  assert.equal(maskUpiId('invalid'), '***');
});

test('refresh cookie helpers emit iframe-safe flags in HTTPS/prod and clear properly', () => {
  const prodCookie = buildRefreshCookieHeader('tok_123', {
    maxAgeSeconds: 3600,
    isSecureContext: true,
  });
  assert.equal(prodCookie.includes('HttpOnly'), true);
  assert.equal(prodCookie.includes('Secure'), true);
  assert.equal(prodCookie.includes('SameSite=None'), true);
  assert.equal(prodCookie.includes('Partitioned'), true);
  assert.equal(prodCookie.includes('Path=/api/auth'), true);

  const cleared = buildClearRefreshCookieHeader(true);
  assert.equal(cleared.includes('Max-Age=0'), true);

  const parsed = parseCookieHeader('foo=bar; smartrun_refresh=tok%5F123; a=b');
  assert.equal(parsed.smartrun_refresh, 'tok_123');
});

test('CSRF origin validation accepts same host, allowlist, or X-Requested-With fallback', () => {
  assert.equal(
    isTrustedCookieRequestOrigin({
      origin: 'https://rider.smartrun.in',
      forwardedHost: 'rider.smartrun.in',
      allowedOrigins: [],
    }),
    true
  );
  assert.equal(
    isTrustedCookieRequestOrigin({
      origin: 'https://evil.example',
      forwardedHost: 'rider.smartrun.in',
      allowedOrigins: [],
    }),
    false
  );
  assert.equal(
    isTrustedCookieRequestOrigin({
      requestedWith: 'SmartRunRider',
      allowedOrigins: [],
    }),
    true
  );
  assert.equal(
    isTrustedCookieRequestOrigin({
      allowedOrigins: [],
    }),
    false
  );
});

test('KYC storage key builder enforces MIME, size, and path confinement', () => {
  const badPdfPhoto = buildKycStorageKey({
    scopeId: 'partner_1',
    docType: 'profile_photo',
    mimeType: 'application/pdf',
    fileSizeBytes: 1000,
  });
  assert.equal(badPdfPhoto.ok, false);

  const tooLarge = buildKycStorageKey({
    scopeId: 'partner_1',
    docType: 'aadhaar',
    mimeType: 'image/jpeg',
    fileSizeBytes: 6 * 1024 * 1024,
  });
  assert.equal(tooLarge.ok, false);

  const valid = buildKycStorageKey({
    scopeId: '../../partner_1',
    docType: 'aadhaar',
    mimeType: 'application/pdf',
    fileSizeBytes: 1024,
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.storageKey.includes('..'), false);
    assert.equal(isValidKycStorageKey(valid.storageKey), true);
  }
  assert.equal(isValidKycStorageKey('../evil/aadhaar_abc.pdf'), false);
});

test('resolvePartnerAccountStatus distinguishes suspended, approved, rejected, and pending', () => {
  assert.equal(resolvePartnerAccountStatus({ account_status: 'suspended', is_active: false }), 'suspended');
  assert.equal(resolvePartnerAccountStatus({ kyc_status: 'verified', is_active: false }), 'suspended');
  assert.equal(resolvePartnerAccountStatus({ kyc_status: 'verified', is_active: true }), 'approved');
  assert.equal(resolvePartnerAccountStatus({ kyc_status: 'rejected', is_active: false }), 'rejected');
  assert.equal(resolvePartnerAccountStatus({ kyc_status: 'pending', is_active: false }), 'pending');
});
