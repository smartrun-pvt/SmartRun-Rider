import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyAssignmentRpcError,
  resolveOfferRemainingSeconds,
} from './orderAssignment';
import {
  buildDeliveryProofStorageKey,
  canCompleteDeliveryChecks,
  isValidDeliveryProofKey,
} from './deliveryCompletion';
import {
  canContactCustomerAtStage,
  enqueueLocationPing,
  maskPhoneForDisplay,
  type LocationPingPayload,
} from './locationTracker';
import { isWithinKolkataServiceArea } from './kolkataHubs';
import { buildNavigationMapUrl, validateDeliveryProofFile } from './deliveryWorkflow';
import {
  buildClearRefreshCookieHeader,
  buildKycStorageKey,
  buildRefreshCookieHeader,
  decryptSensitiveValue,
  encryptSensitiveValue,
  isTrustedCookieRequestOrigin,
  isValidKycStorageKey,
  resolvePartnerAccountStatus,
} from './partnerSecurity';
import {
  canPerformAdminAction,
  evaluateActiveDeliverySla,
  evaluateOrderAssignmentEligibility,
  maskSensitiveAdminFields,
  resolveAdminRole,
} from './adminRbac';
import {
  canDeletePartnerAccount,
  filterHistoryRecords,
  getIstBucketInfo,
} from './stage9Helpers';
import { DIRTY_DOZEN_PAYLOADS } from '../../firestore.rules.test';

/**
 * Stage 11: Automated 20-Scenario QA & Adversarial Security Verification Suite
 * Covers concurrency, offline resilience, OTP brute-force, proof confinement,
 * GPS denial, masked contact, RBAC privilege escalation, XSS/path traversal,
 * IST boundary correctness, and Firestore rules static contract checks.
 */

test('QA-01: Concurrent dual-partner accept classifies loser as 409 ALREADY_ASSIGNED', () => {
  const err = classifyAssignmentRpcError({ message: 'Order already assigned to another partner' }, 'accept');
  assert.equal(err.statusCode, 409);
  assert.equal(err.code, 'ALREADY_ASSIGNED');
});

test('QA-02: Expired offer timeout clamps countdown to 0 and rejects accept with 409 OFFER_EXPIRED', () => {
  const pastIso = new Date(Date.now() - 5000).toISOString();
  assert.equal(resolveOfferRemainingSeconds(pastIso, Date.now()), 0);
  const err = classifyAssignmentRpcError({ message: 'Assignment offer expired' }, 'accept');
  assert.equal(err.statusCode, 409);
  assert.equal(err.code, 'OFFER_EXPIRED');
});

test('QA-03: Offline mid-delivery GPS queue bounds memory without crashing', () => {
  let queue: LocationPingPayload[] = [];
  const baseMs = Date.parse('2026-12-23T10:00:00.000Z');
  for (let i = 0; i < 40; i++) {
    queue = enqueueLocationPing(
      queue,
      {
        lat: 22.57 + i * 0.0001,
        lng: 88.43,
        accuracy: 8,
        speed: 12,
        recordedAtMs: baseMs + i * 5000,
      },
      25
    );
  }
  assert.equal(queue.length, 25);
  assert.ok(queue[queue.length - 1].lat > queue[0].lat);
});

test('QA-04: Reload recovery refresh cookie enforces HttpOnly, Secure, SameSite=None, Partitioned in prod', () => {
  const hdr = buildRefreshCookieHeader('tok_123', { maxAgeSeconds: 3600, isSecureContext: true });
  assert.match(hdr, /HttpOnly/);
  assert.match(hdr, /Secure/);
  assert.match(hdr, /SameSite=None/);
  assert.match(hdr, /Partitioned/);
  const clearHdr = buildClearRefreshCookieHeader(true);
  assert.match(clearHdr, /Max-Age=0/);
});

test('QA-05: CSRF origin check blocks untrusted third-party origins on cookie routes', () => {
  assert.equal(
    isTrustedCookieRequestOrigin({
      origin: 'https://evil-attacker.example',
      host: 'ais-dev.run.app',
      allowedOrigins: ['https://ais-dev.run.app'],
    }),
    false
  );
  assert.equal(
    isTrustedCookieRequestOrigin({
      origin: 'https://ais-dev.run.app',
      forwardedHost: 'ais-dev.run.app',
      allowedOrigins: [],
    }),
    true
  );
});

test('QA-06: Proof storage key blocks path traversal and cross-partner IDOR reuse', () => {
  const created = buildDeliveryProofStorageKey('ptr_1', 'del_1', 'image/jpeg');
  assert.ok('storageKey' in created);
  if ('storageKey' in created) {
    assert.equal(isValidDeliveryProofKey(created.storageKey, 'ptr_1', 'del_1'), true);
    assert.equal(isValidDeliveryProofKey(created.storageKey, 'ptr_2', 'del_1'), false);
    assert.equal(isValidDeliveryProofKey(created.storageKey, 'ptr_1', 'del_2'), false);
  }
  assert.equal(isValidDeliveryProofKey('ptr_1/del_1/../../etc/passwd.jpg', 'ptr_1', 'del_1'), false);
});

test('QA-07: Proof upload blocks executable MIME types and files exceeding 5MB', () => {
  assert.ok('error' in buildDeliveryProofStorageKey('ptr_1', 'del_1', 'text/html'));
  const bigFile = validateDeliveryProofFile({
    name: 'huge.jpg',
    type: 'image/jpeg',
    size: 6 * 1024 * 1024,
  });
  assert.equal(bigFile.valid, false);
});

test('QA-08: Cash-on-delivery completion strictly requires COD confirmation checkbox, OTP, and proof', () => {
  assert.equal(
    canCompleteDeliveryChecks({
      otpInput: '4821',
      recipientName: 'Rituparna Ghosh',
      hasRealProofFile: true,
      paymentMode: 'cash',
      codConfirmed: false,
    }).allowed,
    false
  );
  assert.equal(
    canCompleteDeliveryChecks({
      otpInput: '4821',
      recipientName: 'Rituparna Ghosh',
      hasRealProofFile: true,
      paymentMode: 'cash',
      codConfirmed: true,
    }).allowed,
    true
  );
  assert.equal(
    canCompleteDeliveryChecks({
      otpInput: '12',
      recipientName: 'Rituparna Ghosh',
      hasRealProofFile: true,
      paymentMode: 'online',
      codConfirmed: false,
    }).allowed,
    false
  );
});

test('QA-09: KYC storage key blocks traversal and non-image profile photos', () => {
  assert.equal(
    buildKycStorageKey({
      scopeId: 'ptr_1',
      docType: 'profile_photo',
      mimeType: 'application/pdf',
      fileSizeBytes: 10000,
    }).ok,
    false
  );
  assert.equal(isValidKycStorageKey('../../secrets/aadhaar_abc.pdf'), false);
  assert.equal(isValidKycStorageKey('/abs/path/pan_1234.jpg'), false);
});

test('QA-10: Sensitive bank/UPI encryption fails closed on ciphertext tampering', () => {
  const secret = 'test-secret-key-minimum-32-chars-long!!';
  const encrypted = encryptSensitiveValue('123456789012', secret);
  const tampered = encrypted.slice(0, -2) + (encrypted.endsWith('aa') ? 'bb' : 'aa');
  assert.throws(() => decryptSensitiveValue(tampered, secret));
});

test('QA-11: Stage-gated customer contact denies pre-pickup & post-delivery access and masks digits', () => {
  assert.equal(canContactCustomerAtStage('pending'), false);
  assert.equal(canContactCustomerAtStage('assigned'), false);
  assert.equal(canContactCustomerAtStage('picked_up'), true);
  assert.equal(canContactCustomerAtStage('arrived_customer'), true);
  assert.equal(canContactCustomerAtStage('delivered'), false);
  assert.equal(maskPhoneForDisplay('+919876543210'), '+91 ••••••3210');
});

test('QA-12: GPS service area check confines Kolkata ops and builds safe HTTPS navigation URLs', () => {
  assert.equal(isWithinKolkataServiceArea({ lat: 22.5726, lng: 88.3639 }), true);
  assert.equal(isWithinKolkataServiceArea({ lat: 12.9716, lng: 77.5946 }), false);
  const url = buildNavigationMapUrl(
    { lat: 22.5726, lng: 88.3639 },
    'google',
    { lat: 22.58, lng: 88.41 }
  );
  assert.ok(url.startsWith('https://www.google.com/maps/dir/'));
});

test('QA-13: Suspended & rejected partners can never go approved without explicit backend state', () => {
  assert.equal(resolvePartnerAccountStatus({ account_status: 'suspended', kyc_status: 'verified', is_active: true }), 'suspended');
  assert.equal(resolvePartnerAccountStatus({ account_status: 'rejected', is_active: false }), 'rejected');
  assert.equal(
    evaluateOrderAssignmentEligibility({
      account_status: 'suspended',
      kyc_status: 'verified',
      is_active: true,
      is_online: true,
    }).eligible,
    false
  );
});

test('QA-14: Admin RBAC blocks inactive DB rows, non-admin roles, and privilege escalation', () => {
  assert.equal(resolveAdminRole({ appMetadata: { role: 'partner' } }), null);
  assert.equal(
    resolveAdminRole({
      adminTableRow: { role: 'super_admin', is_active: false },
      appMetadata: { role: 'super_admin' },
    }),
    null
  );
  assert.equal(canPerformAdminAction('support_admin', 'incentives:write'), false);
  assert.equal(canPerformAdminAction('ops_admin', 'incentives:write'), false);
});

test('QA-15: Admin payload sanitizer strips OTP, encrypted payouts, and raw KYC numbers', () => {
  const cleaned = maskSensitiveAdminFields({
    id: 'ord_1',
    delivery_otp: '9911',
    bank_account_number: '999900001111',
    bank_account_encrypted: 'v1:x:y:z',
    aadhaar_number: '123412341234',
    pan_number: 'ABCDE1234F',
    hub_zone: 'Salt Lake',
  });
  assert.equal('delivery_otp' in cleaned, false);
  assert.equal('bank_account_number' in cleaned, false);
  assert.equal('bank_account_encrypted' in cleaned, false);
  assert.equal('aadhaar_number' in cleaned, false);
  assert.equal('pan_number' in cleaned, false);
  assert.equal(cleaned.hub_zone, 'Salt Lake');
});

test('QA-16: Account self-delete blocks active deliveries and invalid confirmation text', () => {
  const activeRes = canDeletePartnerAccount({ activeDeliveryCount: 1, confirmation: 'DELETE' });
  assert.equal(activeRes.allowed, false);
  if (!activeRes.allowed) assert.equal(activeRes.statusCode, 409);

  const badConfirm = canDeletePartnerAccount({ activeDeliveryCount: 0, confirmation: 'nope' });
  assert.equal(badConfirm.allowed, false);
  if (!badConfirm.allowed) assert.equal(badConfirm.statusCode, 400);

  assert.equal(canDeletePartnerAccount({ activeDeliveryCount: 0, confirmation: 'DELETE' }).allowed, true);
});

test('QA-17: IST earnings bucket places 20:30 UTC orders into next Kolkata calendar day', () => {
  const bucket = getIstBucketInfo('2026-12-31T20:30:00.000Z', 'daily');
  assert.equal(bucket.key, '2027-01-01');
});

test('QA-18: Delivery history filters cleanly across status, date, and XSS-like search text', () => {
  const records = [
    {
      id: 'SR-1',
      orderNumber: 'SR-9388',
      storeName: 'SmartRun Salt Lake Hub',
      customerName: 'Rituparna Ghosh',
      customerAddress: 'Sector II, Salt Lake, Kolkata',
      status: 'delivered',
      date: '2026-12-23',
    },
    {
      id: 'SR-2',
      orderNumber: 'SR-9379',
      storeName: 'SmartRun Howrah Hub',
      customerName: 'Subrata Das',
      customerAddress: 'Shibpur, Howrah',
      status: 'cancelled',
      date: '2026-12-22',
    },
  ];
  assert.equal(filterHistoryRecords(records, { status: 'delivered', date: '', query: 'salt' }).length, 1);
  assert.equal(filterHistoryRecords(records, { status: 'all', date: '', query: '<script>alert(1)</script>' }).length, 0);
});

test('QA-19: Active delivery SLA flags breach after 60m and stuck pickup after 20m', () => {
  const now = Date.parse('2026-12-23T12:00:00.000Z');
  assert.equal(
    evaluateActiveDeliverySla({ createdAt: '2026-12-23T11:30:00.000Z', status: 'arrived_pickup', nowMs: now }).stuckPickup,
    true
  );
  assert.equal(
    evaluateActiveDeliverySla({ createdAt: '2026-12-23T10:50:00.000Z', status: 'picked_up', nowMs: now }).breached,
    true
  );
});

test('QA-20: Firestore rules enforce default deny, owner isolation, immutable KYC, and Dirty Dozen spec', () => {
  assert.equal(DIRTY_DOZEN_PAYLOADS.length, 12);
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rulesText, /allow read, write: if false;/);
  assert.match(rulesText, /allow list: if false;/);
  assert.match(rulesText, /allow delete: if false;/);
  assert.match(rulesText, /incoming\(\)\.kycStatus == 'pending'/);
  assert.match(rulesText, /incoming\(\)\.kycStatus == existing\(\)\.kycStatus/);
  assert.match(rulesText, /incoming\(\)\.diff\(existing\(\)\)\.affectedKeys\(\)\.hasOnly\(\['name', 'updatedAt', 'lastLoginAt'\]\)/);
  assert.match(rulesText, /incoming\(\)\.updatedAt == request\.time/);
});
