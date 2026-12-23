import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyAssignmentRpcError,
  resolveOfferRemainingSeconds,
  buildActionFailureMessage,
  simulateConcurrentAcceptRace,
} from './orderAssignment.ts';

test('dual-partner concurrent accept race yields strictly one 200 and one 409', async () => {
  const delivery = {
    id: 'del-race-1',
    status: 'offered',
    assignedPartnerId: null as string | null,
    offerExpiresAt: '2026-12-23T20:00:00.000Z',
  };

  const results = await simulateConcurrentAcceptRace(
    delivery,
    ['partner-A', 'partner-B', 'partner-C'],
    new Date('2026-12-23T19:59:30.000Z').getTime()
  );

  const ok = results.filter((r) => r.statusCode === 200);
  const conflicts = results.filter((r) => r.statusCode === 409);

  assert.equal(ok.length, 1);
  assert.equal(conflicts.length, 2);
  assert.equal(delivery.assignedPartnerId, ok[0].partnerId);
  assert.equal(delivery.status, 'assigned');
});

test('expired offer rejects all concurrent accepts with 409', async () => {
  const delivery = {
    id: 'del-exp-1',
    status: 'offered',
    assignedPartnerId: null as string | null,
    offerExpiresAt: '2026-12-23T19:59:00.000Z',
  };

  const results = await simulateConcurrentAcceptRace(
    delivery,
    ['partner-A', 'partner-B'],
    new Date('2026-12-23T19:59:30.000Z').getTime()
  );

  assert.equal(results.every((r) => r.statusCode === 409), true);
  assert.equal(delivery.assignedPartnerId, null);
});

test('classifyAssignmentRpcError maps concurrency, expiry, forbidden, and not-found accurately', () => {
  const conflict = classifyAssignmentRpcError(
    { code: '40001', message: 'Conflict: delivery already assigned to another partner' },
    'accept'
  );
  assert.equal(conflict.statusCode, 409);
  assert.equal(conflict.code, 'ALREADY_ASSIGNED');

  const expired = classifyAssignmentRpcError(
    { code: '40001', message: 'Conflict: delivery offer has expired' },
    'accept'
  );
  assert.equal(expired.statusCode, 409);
  assert.equal(expired.code, 'OFFER_EXPIRED');

  const forbidden = classifyAssignmentRpcError(
    { code: '42501', message: 'Forbidden: partner must be online' },
    'accept'
  );
  assert.equal(forbidden.statusCode, 403);
  assert.equal(forbidden.code, 'FORBIDDEN');

  const notFound = classifyAssignmentRpcError(
    { code: 'P0002', message: 'Delivery not found' },
    'accept'
  );
  assert.equal(notFound.statusCode, 404);
  assert.equal(notFound.code, 'NOT_FOUND');
});

test('resolveOfferRemainingSeconds derives countdown from server timestamp and clamps at zero', () => {
  const now = new Date('2026-12-23T12:00:00.000Z').getTime();
  assert.equal(resolveOfferRemainingSeconds('2026-12-23T12:00:28.200Z', now), 29);
  assert.equal(resolveOfferRemainingSeconds('2026-12-23T11:59:50.000Z', now), 0);
  assert.equal(resolveOfferRemainingSeconds(null, now, 45), 45);
});

test('buildActionFailureMessage produces clear user-facing errors without swallowing', () => {
  assert.match(buildActionFailureMessage(409, undefined, 'fail'), /already accepted/i);
  assert.match(buildActionFailureMessage(401, undefined, 'fail'), /session expired/i);
  assert.equal(buildActionFailureMessage(500, 'Database timeout', 'fail'), 'Database timeout');
});
