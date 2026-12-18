import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPhoneAuthErrorResolution,
  formatBaseFirebaseAuthError,
  isDomainAuthorizedForFirebase,
  normalizeHostname,
} from './phoneAuthHelpers';

test('normalizeHostname strips casing, port, and trailing dot', () => {
  assert.equal(normalizeHostname('  AIS-DEV.Run.App:443. '), 'ais-dev.run.app');
  assert.equal(normalizeHostname('localhost:3000'), 'localhost');
  assert.equal(normalizeHostname(null), '');
});

test('isDomainAuthorizedForFirebase performs strict exact-hostname check', () => {
  const allowed = ['smartrun.in', 'www.smartrun.in', 'gen-lang-client-0708778333.firebaseapp.com'];
  assert.equal(isDomainAuthorizedForFirebase('smartrun.in', allowed), true);
  assert.equal(isDomainAuthorizedForFirebase('SMARTRUN.IN', allowed), true);
  assert.equal(isDomainAuthorizedForFirebase('evil-smartrun.in', allowed), false);
  assert.equal(
    isDomainAuthorizedForFirebase('ais-dev-jdzghaorbfa5elraomjtiv-672206376671.asia-east1.run.app', allowed),
    false
  );
  assert.equal(isDomainAuthorizedForFirebase('smartrun.in', null), null);
});

test('buildPhoneAuthErrorResolution flags missing authorized domain on captcha-check-failed', () => {
  const result = buildPhoneAuthErrorResolution({
    error: { code: 'auth/captcha-check-failed', message: 'Firebase: Error (auth/captcha-check-failed).' },
    currentHostname: 'ais-dev-jdzghaorbfa5elraomjtiv-672206376671.asia-east1.run.app',
    authorizedDomains: ['smartrun.in', 'gen-lang-client-0708778333.firebaseapp.com'],
    usedVisibleMode: false,
  });

  assert.equal(result.reason, 'unauthorized_domain');
  assert.equal(result.missingDomain, 'ais-dev-jdzghaorbfa5elraomjtiv-672206376671.asia-east1.run.app');
  assert.equal(result.shouldUseVisibleRecaptcha, false);
  assert.match(result.message, /Authorized domains/);
});

test('buildPhoneAuthErrorResolution falls back to visible reCAPTCHA when domain is authorized', () => {
  const result = buildPhoneAuthErrorResolution({
    error: { code: 'auth/captcha-check-failed', message: 'Firebase: Error (auth/captcha-check-failed).' },
    currentHostname: 'smartrun.in',
    authorizedDomains: ['smartrun.in'],
    usedVisibleMode: false,
  });

  assert.equal(result.reason, 'challenge_fallback');
  assert.equal(result.missingDomain, null);
  assert.equal(result.shouldUseVisibleRecaptcha, true);
  assert.match(result.message, /checkbox verification/i);
});

test('buildPhoneAuthErrorResolution detects hostname mismatch hint even when list unavailable', () => {
  const result = buildPhoneAuthErrorResolution({
    error: { code: 'auth/captcha-check-failed', message: 'reCAPTCHA failed: Hostname match not found' },
    currentHostname: 'localhost:3000',
    authorizedDomains: null,
    usedVisibleMode: true,
  });

  assert.equal(result.reason, 'unauthorized_domain');
  assert.equal(result.missingDomain, 'localhost');
});

test('buildPhoneAuthErrorResolution keeps existing messages for non-captcha errors', () => {
  const result = buildPhoneAuthErrorResolution({
    error: { code: 'auth/invalid-verification-code', message: 'wrong' },
    currentHostname: 'smartrun.in',
    authorizedDomains: ['smartrun.in'],
  });

  assert.equal(result.reason, 'other');
  assert.equal(result.missingDomain, null);
  assert.equal(result.shouldUseVisibleRecaptcha, false);
  assert.equal(result.message, 'Incorrect 6-digit OTP code. Please check and try again.');
  assert.equal(formatBaseFirebaseAuthError(null), 'Unable to verify OTP right now. Please try again.');
});
