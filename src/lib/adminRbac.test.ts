import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canPerformAdminAction,
  computeSlaAnalytics,
  evaluateActiveDeliverySla,
  evaluateOrderAssignmentEligibility,
  maskSensitiveAdminFields,
  resolveAdminRole,
} from './adminRbac';

test('resolveAdminRole trusts only active admin_users rows or app_metadata.role', () => {
  assert.equal(resolveAdminRole({ adminTableRow: { role: 'ops_admin', is_active: true } }), 'ops_admin');
  assert.equal(resolveAdminRole({ adminTableRow: { role: 'super_admin', is_active: false } }), null);
  assert.equal(resolveAdminRole({ appMetadata: { role: 'finance_admin' } }), 'finance_admin');
  assert.equal(resolveAdminRole({ appMetadata: { role: 'rider' } }), null);
  assert.equal(resolveAdminRole({}), null);
  // Inactive DB row overrides stale app_metadata claim
  assert.equal(
    resolveAdminRole({
      adminTableRow: { role: 'ops_admin', is_active: false },
      appMetadata: { role: 'super_admin' },
    }),
    null
  );
});

test('canPerformAdminAction enforces strict least-privilege RBAC matrix', () => {
  assert.equal(canPerformAdminAction('super_admin', 'incentives:write'), true);
  assert.equal(canPerformAdminAction('ops_admin', 'partners:kyc'), true);
  assert.equal(canPerformAdminAction('ops_admin', 'incentives:write'), false);
  assert.equal(canPerformAdminAction('finance_admin', 'incentives:write'), true);
  assert.equal(canPerformAdminAction('finance_admin', 'partners:kyc'), false);
  assert.equal(canPerformAdminAction('support_admin', 'complaints:write'), true);
  assert.equal(canPerformAdminAction('support_admin', 'orders:assign'), false);
});

test('evaluateOrderAssignmentEligibility blocks unapproved, suspended, and offline partners', () => {
  assert.equal(
    evaluateOrderAssignmentEligibility({
      account_status: 'approved',
      kyc_status: 'verified',
      is_active: true,
      is_online: true,
    }).eligible,
    true
  );
  assert.equal(
    evaluateOrderAssignmentEligibility({
      account_status: 'suspended',
      kyc_status: 'verified',
      is_active: true,
      is_online: true,
    }).eligible,
    false
  );
  assert.equal(
    evaluateOrderAssignmentEligibility({
      account_status: 'pending',
      kyc_status: 'pending',
      is_active: true,
      is_online: true,
    }).eligible,
    false
  );
  assert.equal(
    evaluateOrderAssignmentEligibility({
      account_status: 'approved',
      kyc_status: 'verified',
      is_active: true,
      is_online: false,
    }).eligible,
    false
  );
});

test('maskSensitiveAdminFields strips OTP, encrypted payout blobs, and raw ID numbers', () => {
  const sanitized = maskSensitiveAdminFields({
    id: 'p1',
    name: 'Arjun',
    delivery_otp: '4821',
    bank_account_encrypted: 'v1:secret',
    bank_account_number: '123456789012',
    upi_encrypted: 'v1:upi',
    aadhaar_number: '123456789012',
    masked_bank: 'XXXX9012',
  });
  assert.equal(sanitized.id, 'p1');
  assert.equal(sanitized.masked_bank, 'XXXX9012');
  assert.equal('delivery_otp' in sanitized, false);
  assert.equal('bank_account_encrypted' in sanitized, false);
  assert.equal('bank_account_number' in sanitized, false);
  assert.equal('upi_encrypted' in sanitized, false);
  assert.equal('aadhaar_number' in sanitized, false);
});

test('computeSlaAnalytics calculates 60-minute SLA compliance, averages, and hub breakdown', () => {
  const stats = computeSlaAnalytics([
    {
      id: 'd1',
      status: 'delivered',
      hub_zone: 'Salt Lake',
      created_at: '2026-12-23T10:00:00.000Z',
      picked_up_at: '2026-12-23T10:15:00.000Z',
      delivered_at: '2026-12-23T10:45:00.000Z',
    },
    {
      id: 'd2',
      status: 'delivered',
      hub_zone: 'Salt Lake',
      created_at: '2026-12-23T10:00:00.000Z',
      picked_up_at: '2026-12-23T10:25:00.000Z',
      delivered_at: '2026-12-23T11:15:00.000Z',
    },
    {
      id: 'd3',
      status: 'rejected',
      hub_zone: 'Howrah',
      created_at: '2026-12-23T10:00:00.000Z',
    },
  ]);

  assert.equal(stats.totalOrders, 3);
  assert.equal(stats.deliveredCount, 2);
  assert.equal(stats.rejectedCount, 1);
  assert.equal(stats.slaCompliantCount, 1);
  assert.equal(stats.slaCompliancePct, 50);
  assert.equal(stats.acceptanceRatePct, 66.7);
  assert.equal(stats.avgPickupMinutes, 20);
  assert.equal(stats.avgDeliveryMinutes, 60);
  assert.equal(stats.byHub[0].hubZone, 'Salt Lake');
});

test('evaluateActiveDeliverySla flags stuck pickups and SLA breaches', () => {
  const now = Date.parse('2026-12-23T11:05:00.000Z');
  const stuck = evaluateActiveDeliverySla({
    createdAt: '2026-12-23T10:40:00.000Z',
    status: 'assigned',
    nowMs: now,
  });
  assert.equal(stuck.stuckPickup, true);
  assert.equal(stuck.breached, false);

  const breached = evaluateActiveDeliverySla({
    createdAt: '2026-12-23T09:50:00.000Z',
    status: 'picked_up',
    nowMs: now,
  });
  assert.equal(breached.breached, true);
  assert.equal(breached.stuckPickup, false);
});
