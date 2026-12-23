import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canDeletePartnerAccount,
  filterHistoryRecords,
  formatRelativeNotificationTime,
  getIstBucketInfo,
} from './stage9Helpers';

test('getIstBucketInfo shifts late-night UTC timestamps into next IST day and month', () => {
  // 2026-12-31T20:00:00Z === 2027-01-01 01:30 AM IST
  const daily = getIstBucketInfo('2026-12-31T20:00:00.000Z', 'daily');
  assert.equal(daily.key, '2027-01-01');
  assert.ok(daily.title.includes('01 Jan'));

  const monthly = getIstBucketInfo('2026-12-31T20:00:00.000Z', 'month');
  assert.equal(monthly.key, '2027-01');
  assert.equal(monthly.title, 'JANUARY 2027');
});

test('getIstBucketInfo aligns week bucket to Monday-Sunday in IST', () => {
  // 2026-12-20T19:00:00Z === 2026-12-21 00:30 AM IST (Monday)
  const week = getIstBucketInfo('2026-12-20T19:00:00.000Z', 'week');
  assert.equal(week.key, '2026-12-21');
  assert.equal(week.title, '21 Dec-27 Dec');
});

test('filterHistoryRecords filters by status, date, and search query', () => {
  const sample = [
    { id: '1', orderNumber: 'SR-9401', storeName: 'Salt Lake Hub', customerName: 'Souvik', customerAddress: 'Sector I', status: 'delivered', dateKey: '2026-12-23' },
    { id: '2', orderNumber: 'SR-9402', storeName: 'Howrah Hub', customerName: 'Ananya', customerAddress: 'Shibpur', status: 'cancelled', dateKey: '2026-12-22' },
    { id: '3', orderNumber: 'SR-9403', storeName: 'New Town Hub', customerName: 'Arjun', customerAddress: 'Action Area II', status: 'rejected', dateKey: '2026-12-23' },
  ];

  assert.equal(filterHistoryRecords(sample, { status: 'delivered' }).length, 1);
  assert.equal(filterHistoryRecords(sample, { status: 'cancelled' })[0].orderNumber, 'SR-9402');
  assert.equal(filterHistoryRecords(sample, { query: 'howrah' })[0].id, '2');
  assert.equal(filterHistoryRecords(sample, { date: '2026-12-23' }).length, 2);
  assert.equal(filterHistoryRecords(sample, { status: 'rejected', date: '2026-12-23' })[0].id, '3');
});

test('canDeletePartnerAccount blocks wrong confirmation and active deliveries', () => {
  const badConfirm = canDeletePartnerAccount({ activeDeliveryCount: 0, confirmation: 'NO' });
  assert.equal(badConfirm.allowed, false);
  if (!badConfirm.allowed) assert.equal(badConfirm.statusCode, 400);

  const active = canDeletePartnerAccount({ activeDeliveryCount: 1, confirmation: 'DELETE' });
  assert.equal(active.allowed, false);
  if (!active.allowed) assert.equal(active.statusCode, 409);

  const ok = canDeletePartnerAccount({ activeDeliveryCount: 0, confirmation: 'delete' });
  assert.equal(ok.allowed, true);
});

test('formatRelativeNotificationTime formats recent intervals clearly', () => {
  const now = Date.parse('2026-12-23T12:00:00.000Z');
  assert.equal(formatRelativeNotificationTime('2026-12-23T11:59:40.000Z', now), 'Just now');
  assert.equal(formatRelativeNotificationTime('2026-12-23T11:45:00.000Z', now), '15m ago');
  assert.equal(formatRelativeNotificationTime('2026-12-23T09:00:00.000Z', now), '3h ago');
  assert.equal(formatRelativeNotificationTime('2026-12-22T11:00:00.000Z', now), 'Yesterday');
});
