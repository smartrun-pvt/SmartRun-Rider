import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEMO_DELIVERY_QUEUE,
  MAX_DELIVERY_OTP_ATTEMPTS,
  applyCompletedDeliveryToTodayEarnings,
  areAllItemsVerified,
  buildNavigationMapUrl,
  calculateJobPayout,
  canAcceptIncomingOrder,
  canTransitionDeliveryStage,
  createCompletedDeliveryRecord,
  resolveApprovalBranch,
  validateDeliveryProofFile,
  verifyDeliveryOtpAttempt,
} from './deliveryWorkflow';

test('flowchart delivery stage transitions enforce exact linear sequence', () => {
  assert.equal(canTransitionDeliveryStage('waiting', 'alert'), true);
  assert.equal(canTransitionDeliveryStage('alert', 'waiting'), true); // Reject order
  assert.equal(canTransitionDeliveryStage('alert', 'assigned'), true); // Accept order
  assert.equal(canTransitionDeliveryStage('assigned', 'navigating_pickup'), true);
  assert.equal(canTransitionDeliveryStage('navigating_pickup', 'arrived_pickup'), true);
  assert.equal(canTransitionDeliveryStage('arrived_pickup', 'verifying_items'), true);
  assert.equal(canTransitionDeliveryStage('verifying_items', 'picked_up'), true);
  assert.equal(canTransitionDeliveryStage('picked_up', 'navigating_customer'), true);
  assert.equal(canTransitionDeliveryStage('navigating_customer', 'arrived_customer'), true);
  assert.equal(canTransitionDeliveryStage('arrived_customer', 'verifying_otp'), true);
  assert.equal(canTransitionDeliveryStage('verifying_otp', 'uploading_proof'), true);
  assert.equal(canTransitionDeliveryStage('uploading_proof', 'delivered'), true);
  assert.equal(canTransitionDeliveryStage('delivered', 'earnings_updated'), true);
  assert.equal(canTransitionDeliveryStage('earnings_updated', 'waiting'), true);

  // Disallowed skipping
  assert.equal(canTransitionDeliveryStage('alert', 'delivered'), false);
  assert.equal(canTransitionDeliveryStage('waiting', 'picked_up'), false);
  assert.equal(canTransitionDeliveryStage('verifying_items', 'delivered'), false);
});

test('cannot accept an incoming order when partner is offline', () => {
  const offlineRes = canAcceptIncomingOrder({
    isOnline: false,
    stage: 'alert',
    hasActiveJob: true,
  });
  assert.equal(offlineRes.allowed, false);

  const onlineRes = canAcceptIncomingOrder({
    isOnline: true,
    stage: 'alert',
    hasActiveJob: true,
  });
  assert.equal(onlineRes.allowed, true);
});

test('item verification blocks pickup confirmation until every item is checked', () => {
  const job = DEMO_DELIVERY_QUEUE[0];
  assert.equal(areAllItemsVerified(job.items, {}), false);
  assert.equal(areAllItemsVerified(job.items, { 'i-1': true, 'i-2': true }), false);
  assert.equal(
    areAllItemsVerified(job.items, { 'i-1': true, 'i-2': true, 'i-3': true }),
    true
  );
  assert.equal(areAllItemsVerified([], {}), false);
});

test('delivery OTP verification enforces recipient name, exact code, and max 5 attempt lockout', () => {
  const noRecipient = verifyDeliveryOtpAttempt({
    inputOtp: '4821',
    expectedOtp: '4821',
    recipientName: ' ',
    currentAttempts: 0,
  });
  assert.equal(noRecipient.ok, false);
  assert.equal(noRecipient.nextState.attempts, 0);

  let attempts = 0;
  for (let i = 1; i <= MAX_DELIVERY_OTP_ATTEMPTS; i++) {
    const res = verifyDeliveryOtpAttempt({
      inputOtp: '0000',
      expectedOtp: '4821',
      recipientName: 'Rohan Kulkarni',
      currentAttempts: attempts,
    });
    assert.equal(res.ok, false);
    attempts = res.nextState.attempts;
    if (i < MAX_DELIVERY_OTP_ATTEMPTS) {
      assert.equal(res.nextState.locked, false);
      assert.equal(res.remainingAttempts, MAX_DELIVERY_OTP_ATTEMPTS - i);
    } else {
      assert.equal(res.nextState.locked, true);
      assert.equal(res.remainingAttempts, 0);
    }
  }

  // Locked state rejects even correct OTP
  const lockedCheck = verifyDeliveryOtpAttempt({
    inputOtp: '4821',
    expectedOtp: '4821',
    recipientName: 'Rohan Kulkarni',
    currentAttempts: attempts,
  });
  assert.equal(lockedCheck.ok, false);
  assert.equal(lockedCheck.nextState.locked, true);

  // Fresh attempt with exact OTP passes
  const success = verifyDeliveryOtpAttempt({
    inputOtp: '4821',
    expectedOtp: '4821',
    recipientName: 'Rohan Kulkarni',
    currentAttempts: 1,
  });
  assert.equal(success.ok, true);
  assert.equal(success.nextState.verified, true);
  assert.equal(success.nextState.attempts, 0);
});

test('delivery proof file validation blocks unsafe MIME types and oversized files', () => {
  const badMime = validateDeliveryProofFile({
    name: 'payload.html',
    type: 'text/html',
    size: 1024,
  });
  assert.equal(badMime.valid, false);

  const tooBig = validateDeliveryProofFile({
    name: 'photo.jpg',
    type: 'image/jpeg',
    size: 6 * 1024 * 1024,
  });
  assert.equal(tooBig.valid, false);

  const ok = validateDeliveryProofFile({
    name: '../proof<img/>_01.jpg',
    type: 'image/jpeg',
    size: 250_000,
  });
  assert.equal(ok.valid, true);
  if (ok.valid) {
    assert.equal(ok.sanitizedName.includes('<'), false);
    assert.equal(ok.sanitizedName.includes('/'), false);
  }
});

test('completed delivery updates today earnings with exact mathematical reconciliation', () => {
  const job = DEMO_DELIVERY_QUEUE[0];
  const expectedPayout = calculateJobPayout(job);
  assert.equal(expectedPayout, 115);

  const record = createCompletedDeliveryRecord({
    job,
    recipientName: 'Rohan Kulkarni',
    proofFileName: 'doorstep.jpg',
    deliveredAtLabel: '11:20 AM',
  });
  assert.equal(record.totalPayout, 115);
  assert.equal(record.itemsCount, 4);

  const todayHeader = {
    total: 1008,
    ordersCount: 4,
    basePay: 50,
    surgePay: 0,
    tips: 1020,
    incentive: 0,
    adjustments: -62,
  };

  const initialTransactions: Array<{
    id: string;
    title: string;
    orderId?: string;
    timestamp: string;
    amount: number;
    category: 'orders' | 'incentives' | 'adjustments';
  }> = [];

  const { nextHeader, nextTransactions } = applyCompletedDeliveryToTodayEarnings(
    todayHeader,
    initialTransactions,
    record
  );

  assert.equal(nextHeader.ordersCount, 5);
  assert.equal(nextHeader.total, 1008 + 115);
  assert.equal(
    nextHeader.basePay + nextHeader.tips + nextHeader.incentive + (nextHeader.adjustments ?? 0),
    nextHeader.total
  );
  assert.equal(nextTransactions.length, 1);
  assert.equal(nextTransactions[0].orderId, 'Order #SR-9401');
  assert.equal(nextTransactions[0].amount, 115);
});

test('navigation map URL builder honors Google and Apple Maps preferences', () => {
  const googleUrl = buildNavigationMapUrl({ lat: 12.9784, lng: 77.6408 }, 'google');
  assert.equal(googleUrl.startsWith('https://www.google.com/maps/dir/'), true);

  const appleUrl = buildNavigationMapUrl({ lat: 12.9784, lng: 77.6408 }, 'apple');
  assert.equal(appleUrl.startsWith('https://maps.apple.com/'), true);
});

test('admin verification approval branch resolves pending, rejected, and verified states', () => {
  assert.equal(resolveApprovalBranch('pending').canEnterDashboard, false);
  assert.equal(resolveApprovalBranch('rejected').canEnterDashboard, false);
  assert.equal(resolveApprovalBranch('verified').canEnterDashboard, true);
});
