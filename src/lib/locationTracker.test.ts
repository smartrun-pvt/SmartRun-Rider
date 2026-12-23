import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_QUEUED_LOCATION_PINGS,
  canContactCustomerAtStage,
  enqueueLocationPing,
  estimateEtaMinutes,
  haversineDistanceKm,
  isValidCoordinate,
  maskPhoneForDisplay,
  shouldSendLocationPing,
  type LocationPingPayload,
} from './locationTracker';
import { buildNavigationMapUrl } from './deliveryWorkflow';

test('isValidCoordinate rejects out-of-range and non-finite coordinates', () => {
  assert.equal(isValidCoordinate(22.5726, 88.3639), true);
  assert.equal(isValidCoordinate(91, 88.3639), false);
  assert.equal(isValidCoordinate(22.5726, -181), false);
  assert.equal(isValidCoordinate(Number.NaN, 88.3639), false);
});

test('haversineDistanceKm and estimateEtaMinutes return realistic Kolkata metrics', () => {
  // Salt Lake Sector V -> Park Street (~8-10 km)
  const km = haversineDistanceKm(
    { lat: 22.5735, lng: 88.4331 },
    { lat: 22.5519, lng: 88.3526 }
  );
  assert.ok(km > 7 && km < 12, `Expected ~8-9 km, got ${km}`);
  const eta = estimateEtaMinutes(km);
  assert.ok(eta >= 18 && eta <= 35, `Expected ~20-30 min ETA, got ${eta}`);
  assert.equal(estimateEtaMinutes(0), 1);
});

test('shouldSendLocationPing applies adaptive intervals and movement threshold', () => {
  const base = { lat: 22.5735, lng: 88.4331 };
  const slightMove = { lat: 22.57355, lng: 88.4331 }; // ~5m
  const bigMove = { lat: 22.5740, lng: 88.4331 }; // ~55m

  // First ping always allowed
  assert.equal(
    shouldSendLocationPing({ lastSentAtMs: 0, lastCoords: null, nextCoords: base, nowMs: 1000, hasActiveDelivery: false }),
    true
  );

  // Blocked inside hard 3.5s backend guard even on big move
  assert.equal(
    shouldSendLocationPing({ lastSentAtMs: 1000, lastCoords: base, nextCoords: bigMove, nowMs: 3000, hasActiveDelivery: true }),
    false
  );

  // Active delivery allows after 5s even without movement
  assert.equal(
    shouldSendLocationPing({ lastSentAtMs: 1000, lastCoords: base, nextCoords: slightMove, nowMs: 6500, hasActiveDelivery: true }),
    true
  );

  // Idle online skips after 6s with tiny movement, sends after 20s
  assert.equal(
    shouldSendLocationPing({ lastSentAtMs: 1000, lastCoords: base, nextCoords: slightMove, nowMs: 7000, hasActiveDelivery: false }),
    false
  );
  assert.equal(
    shouldSendLocationPing({ lastSentAtMs: 1000, lastCoords: base, nextCoords: slightMove, nowMs: 21500, hasActiveDelivery: false }),
    true
  );

  // Significant move triggers early send past hard 3.5s guard
  assert.equal(
    shouldSendLocationPing({ lastSentAtMs: 1000, lastCoords: base, nextCoords: bigMove, nowMs: 5000, hasActiveDelivery: false }),
    true
  );
});

test('enqueueLocationPing caps queue size by dropping oldest entries', () => {
  let queue: LocationPingPayload[] = [];
  for (let i = 0; i < MAX_QUEUED_LOCATION_PINGS + 5; i += 1) {
    queue = enqueueLocationPing(queue, {
      lat: 22.5 + i * 0.001,
      lng: 88.3,
      accuracy: 10,
      speed: 5,
      recordedAtMs: i * 1000,
    });
  }
  assert.equal(queue.length, MAX_QUEUED_LOCATION_PINGS);
  assert.equal(queue[0].recordedAtMs, 5000);
});

test('maskPhoneForDisplay redacts subscriber digits and keeps last 4', () => {
  assert.equal(maskPhoneForDisplay('+919876543210'), '+91 ••••••3210');
  assert.equal(maskPhoneForDisplay('9830012345'), '••••••2345');
  assert.equal(maskPhoneForDisplay(''), '••••••');
});

test('canContactCustomerAtStage gates contact strictly to post-pickup active handover stages', () => {
  assert.equal(canContactCustomerAtStage('alert'), false);
  assert.equal(canContactCustomerAtStage('assigned'), false);
  assert.equal(canContactCustomerAtStage('navigating_pickup'), false);
  assert.equal(canContactCustomerAtStage('picked_up'), true);
  assert.equal(canContactCustomerAtStage('navigating_customer'), true);
  assert.equal(canContactCustomerAtStage('arrived_customer'), true);
  assert.equal(canContactCustomerAtStage('verifying_otp'), true);
  assert.equal(canContactCustomerAtStage('uploading_proof'), true);
  assert.equal(canContactCustomerAtStage('delivered'), false);
  assert.equal(canContactCustomerAtStage('earnings_updated'), false);
});

test('buildNavigationMapUrl includes optional live origin coordinates cleanly', () => {
  const google = buildNavigationMapUrl(
    { lat: 22.5519, lng: 88.3526 },
    'google',
    { lat: 22.5735, lng: 88.4331 }
  );
  assert.ok(google.includes('origin=22.5735,88.4331'));
  assert.ok(google.includes('destination=22.5519,88.3526'));

  const apple = buildNavigationMapUrl(
    { lat: 22.5519, lng: 88.3526 },
    'apple',
    { lat: 22.5735, lng: 88.4331 }
  );
  assert.ok(apple.includes('saddr=22.5735,88.4331'));
  assert.ok(apple.includes('daddr=22.5519,88.3526'));
});
