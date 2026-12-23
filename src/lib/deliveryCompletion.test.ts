import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeliveryProofStorageKey,
  isValidDeliveryProofKey,
  canCompleteDeliveryChecks,
} from './deliveryCompletion.ts';

test('buildDeliveryProofStorageKey restricts MIME types and scopes keys to partner and delivery', () => {
  const bad = buildDeliveryProofStorageKey('ptr_1', 'del_9', 'application/pdf');
  assert.equal('error' in bad, true);

  const ok = buildDeliveryProofStorageKey('ptr_1', 'del_9', 'image/jpeg');
  assert.equal('storageKey' in ok, true);
  if ('storageKey' in ok) {
    assert.equal(isValidDeliveryProofKey(ok.storageKey, 'ptr_1', 'del_9'), true);
    // Reject cross-partner / cross-delivery / traversal spoofing
    assert.equal(isValidDeliveryProofKey(ok.storageKey, 'ptr_2', 'del_9'), false);
    assert.equal(isValidDeliveryProofKey(ok.storageKey, 'ptr_1', 'del_OTHER'), false);
    assert.equal(isValidDeliveryProofKey('ptr_1/del_9/../del_8/x.jpg', 'ptr_1', 'del_9'), false);
  }
});

test('canCompleteDeliveryChecks blocks missing OTP, recipient, real photo, and unconfirmed COD', () => {
  assert.equal(
    canCompleteDeliveryChecks({
      otpInput: '12',
      recipientName: 'Amit',
      hasRealProofFile: true,
      paymentMode: 'online',
      codConfirmed: false,
    }).allowed,
    false
  );

  assert.equal(
    canCompleteDeliveryChecks({
      otpInput: '4821',
      recipientName: 'A',
      hasRealProofFile: true,
      paymentMode: 'online',
      codConfirmed: false,
    }).allowed,
    false
  );

  assert.equal(
    canCompleteDeliveryChecks({
      otpInput: '4821',
      recipientName: 'Amit Das',
      hasRealProofFile: false,
      paymentMode: 'online',
      codConfirmed: false,
    }).allowed,
    false
  );

  const codMissing = canCompleteDeliveryChecks({
    otpInput: '4821',
    recipientName: 'Amit Das',
    hasRealProofFile: true,
    paymentMode: 'cash',
    codConfirmed: false,
  });
  assert.equal(codMissing.allowed, false);
  if (!codMissing.allowed) {
    assert.match(codMissing.reason, /COD|cash/i);
  }

  assert.equal(
    canCompleteDeliveryChecks({
      otpInput: '4821',
      recipientName: 'Amit Das',
      hasRealProofFile: true,
      paymentMode: 'cash',
      codConfirmed: true,
    }).allowed,
    true
  );
});
