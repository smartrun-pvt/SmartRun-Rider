import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  evaluateRefreshSessionValidity,
  generateOpaqueRefreshToken,
  hashRefreshToken,
  resolveAuthClientType,
  sanitizeDeviceId,
  sanitizeMobilePlatform,
  timingSafeTokenHashEqual,
} from './mobileAuth';
import {
  buildFcmMulticastMessage,
  computePushRetryDelayMs,
  isStaleFcmTokenError,
  normalizeFcmDataPayload,
} from './fcmDispatcher';

test('resolveAuthClientType defaults safely to web and accepts explicit native opt-in', () => {
  assert.equal(resolveAuthClientType({}), 'web');
  assert.equal(resolveAuthClientType({ headerValue: 'browser' }), 'web');
  assert.equal(resolveAuthClientType({ headerValue: 'native' }), 'native');
  assert.equal(resolveAuthClientType({ headerValue: ['NATIVE'] }), 'native');
  assert.equal(resolveAuthClientType({ bodyValue: 'native' }), 'native');
  assert.equal(resolveAuthClientType({ bodyValue: 'unknown' }), 'web');
});

test('sanitizeDeviceId and sanitizeMobilePlatform enforce safe bounds', () => {
  assert.equal(sanitizeDeviceId('android_pixel-8:01'), 'android_pixel-8:01');
  assert.equal(sanitizeDeviceId('ab'), null);
  assert.equal(sanitizeDeviceId('   bad id /\\$  '), 'badid');
  assert.equal(sanitizeDeviceId(12345), null);
  assert.equal(sanitizeMobilePlatform('ios'), 'ios');
  assert.equal(sanitizeMobilePlatform('web'), 'web');
  assert.equal(sanitizeMobilePlatform('android'), 'android');
  assert.equal(sanitizeMobilePlatform('symbian'), 'android');
});

test('opaque refresh token generation, hashing, and timing-safe equality work cleanly', () => {
  const first = generateOpaqueRefreshToken();
  const second = generateOpaqueRefreshToken();

  assert.ok(first.token.startsWith('sr_rt_'));
  assert.notEqual(first.token, second.token);
  assert.equal(first.tokenHash, hashRefreshToken(first.token));
  assert.equal(timingSafeTokenHashEqual(first.tokenHash, first.token), true);
  assert.equal(timingSafeTokenHashEqual(first.tokenHash, second.token), false);
});

test('evaluateRefreshSessionValidity rejects missing, revoked, and expired sessions', () => {
  const now = Date.UTC(2026, 11, 23, 12, 0, 0);
  assert.deepEqual(evaluateRefreshSessionValidity(null, now), { valid: false, reason: 'NOT_FOUND' });
  assert.deepEqual(
    evaluateRefreshSessionValidity(
      { revoked_at: new Date(now - 1000).toISOString(), expires_at: new Date(now + 60_000).toISOString() },
      now
    ),
    { valid: false, reason: 'REVOKED' }
  );
  assert.deepEqual(
    evaluateRefreshSessionValidity({ revoked_at: null, expires_at: new Date(now - 1000).toISOString() }, now),
    { valid: false, reason: 'EXPIRED' }
  );
  assert.deepEqual(
    evaluateRefreshSessionValidity({ revoked_at: null, expires_at: new Date(now + 60_000).toISOString() }, now),
    { valid: true }
  );
});

test('FCM payload normalization clamps values and drops nulls', () => {
  const payload = normalizeFcmDataPayload({
    orderId: 'del-9401',
    timeoutSeconds: 45,
    urgent: true,
    empty: null,
    undef: undefined,
    'bad-key!': 'x'.repeat(400),
  });

  assert.equal(payload.orderId, 'del-9401');
  assert.equal(payload.timeoutSeconds, '45');
  assert.equal(payload.urgent, 'true');
  assert.equal('empty' in payload, false);
  assert.equal('undef' in payload, false);
  assert.equal(payload.badkey.length, 256);
});

test('FCM multicast builder configures high-priority order channel and native click action', () => {
  const msg = buildFcmMulticastMessage(['tok_12345678901234567890'], {
    partnerId: 'p-1',
    eventType: 'order_offered',
    title: 'New Delivery Offer',
    body: 'Order #SR-9401 is ready.',
    data: { orderId: 'SR-9401' },
  });

  assert.equal(msg.android?.priority, 'high');
  assert.equal(msg.android?.ttl, 45_000);
  assert.equal(msg.android?.notification?.channelId, 'smartrun_orders_high');
  assert.equal(msg.android?.notification?.clickAction, 'in.smartrun.rider.OPEN_ALERT');
  assert.equal(msg.data?.eventType, 'order_offered');
  assert.equal(msg.data?.orderId, 'SR-9401');
});

test('stale FCM error detector and exponential backoff behave correctly', () => {
  assert.equal(isStaleFcmTokenError('messaging/registration-token-not-registered'), true);
  assert.equal(isStaleFcmTokenError('messaging/invalid-registration-token'), true);
  assert.equal(isStaleFcmTokenError('messaging/internal-error'), false);

  assert.equal(computePushRetryDelayMs(1), 10_000);
  assert.equal(computePushRetryDelayMs(2), 20_000);
  assert.equal(computePushRetryDelayMs(10), 15 * 60_000);
});

test('adminRouter schema contract locks prevent AUD-R01 to AUD-R04 regressions', () => {
  const adminRouterSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/adminRouter.ts'), 'utf8');

  // AUD-R01: partner_documents uses rejection_note
  assert.ok(adminRouterSrc.includes('status, rejection_note, uploaded_at'));
  // AUD-R02: partner_payout_accounts uses ifsc_code, account_last4, is_verified
  assert.ok(adminRouterSrc.includes('ifsc_code, account_last4, upi_masked, is_verified'));
  // AUD-R03: delivery_otp_attempts uses failed_attempts
  assert.ok(adminRouterSrc.includes(".select('delivery_id, partner_id, failed_attempts')"));
  assert.ok(adminRouterSrc.includes(".gte('failed_attempts', 5)"));
  // AUD-R04: admin assign sets offered + offer_expires_at matching requeue_expired_delivery_offers()
  assert.ok(adminRouterSrc.includes("status: 'offered'"));
  assert.ok(adminRouterSrc.includes('offer_expires_at: expiresIso'));
  assert.equal(adminRouterSrc.includes('assignment_expires_at'), false);
});
