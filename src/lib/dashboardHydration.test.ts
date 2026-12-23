import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getIstDateKey,
  getIstDayStartUtcIso,
  buildLiveDailyHeaders,
  formatPayoutStatusNotice,
  formatSettlementAccountLabel,
  formatPayoutDateIst,
  buildNextPayoutLabel,
} from './dashboardHydration.ts';

test('getIstDateKey and getIstDayStartUtcIso respect Asia/Kolkata midnight boundary', () => {
  // 2026-12-23T20:00:00Z is already 2026-12-24 01:30 AM IST
  const lateUtc = new Date('2026-12-23T20:00:00.000Z');
  assert.equal(getIstDateKey(lateUtc), '2026-12-24');
  assert.equal(getIstDayStartUtcIso(lateUtc), '2026-12-23T18:30:00.000Z');
});

test('buildLiveDailyHeaders returns honest zero state with current IST date when empty', () => {
  const now = new Date('2026-12-23T08:00:00.000Z');
  const headers = buildLiveDailyHeaders([], now);
  assert.equal(headers.length, 1);
  assert.equal(headers[0].date, 'TODAY, 23 DEC 2026');
  assert.equal(headers[0].total, 0);
  assert.equal(headers[0].ordersCount, 0);
  assert.equal(headers[0].duty, '0M ON DUTY');
});

test('buildLiveDailyHeaders maps real backend daily items without fake fallback values', () => {
  const now = new Date('2026-12-23T08:00:00.000Z');
  const headers = buildLiveDailyHeaders(
    [
      {
        id: 'daily-2026-12-23',
        title: '23 Dec 2026',
        subtitle: '• 2H 15M • 4 ORDERS',
        amount: 460,
        basePay: 380,
        surgePay: 40,
        tips: 20,
        incentive: 20,
        adjustments: 0,
        ordersCount: 4,
        dutyHours: '2h 15m on duty',
      },
    ],
    now
  );
  assert.equal(headers[0].date, 'TODAY, 23 DEC 2026');
  assert.equal(headers[0].total, 460);
  assert.equal(headers[0].ordersCount, 4);
  assert.equal(headers[0].duty, '2H 15M ON DUTY');
});

test('formatPayoutStatusNotice and formatSettlementAccountLabel handle empty and real payouts', () => {
  assert.equal(
    formatPayoutStatusNotice([], null),
    'NO PAYOUT TRANSFERRED DUE TO NO EARNINGS'
  );
  assert.equal(
    formatPayoutStatusNotice([], { method: 'bank', holder: 'A', masked: 'XXXX4321' }),
    'NO PAYOUT TRANSFERRED YET · ACCOUNT XXXX4321'
  );
  assert.equal(
    formatPayoutStatusNotice(
      [
        {
          id: 'p1',
          amount: 1250,
          status: 'paid',
          periodStart: '2026-12-14',
          periodEnd: '2026-12-20',
          referenceId: 'UTR123',
          paidAt: '2026-12-22T05:00:00.000Z',
          createdAt: '2026-12-22T04:00:00.000Z',
        },
      ],
      null
    ),
    'LATEST PAYOUT: ₹1,250 · PAID'
  );
  assert.equal(formatSettlementAccountLabel(null), 'Not linked yet');
  assert.equal(
    formatSettlementAccountLabel({ method: 'upi', holder: 'A', masked: 'r***@okaxis' }),
    'UPI · r***@okaxis'
  );
});

test('formatPayoutDateIst and buildNextPayoutLabel format deterministically in IST', () => {
  assert.equal(formatPayoutDateIst(null), 'DATE PENDING');
  assert.equal(formatPayoutDateIst('2026-12-22T20:00:00.000Z'), '23 DEC 2026');
  // Wednesday 23 Dec 2026 IST -> next Tuesday is 29 Dec 2026
  const nextLabel = buildNextPayoutLabel([], new Date('2026-12-23T08:00:00.000Z'));
  assert.match(nextLabel, /Tuesday/i);
  assert.match(nextLabel, /29 Dec 2026/i);
  // Pending payout overrides default schedule
  const pendingLabel = buildNextPayoutLabel(
    [
      {
        id: 'p2',
        amount: 880,
        status: 'processing',
        periodStart: null,
        periodEnd: null,
        referenceId: null,
        paidAt: null,
        createdAt: null,
      },
    ],
    new Date('2026-12-23T08:00:00.000Z')
  );
  assert.equal(pendingLabel, '₹880 (processing)');
});
