import { KOLKATA_HUBS, formatIstDateLabel, type PartnerLanguageCode } from './kolkataHubs';

export type DeliveryStage =
  | 'waiting'
  | 'alert'
  | 'assigned'
  | 'navigating_pickup'
  | 'arrived_pickup'
  | 'verifying_items'
  | 'picked_up'
  | 'navigating_customer'
  | 'arrived_customer'
  | 'verifying_otp'
  | 'uploading_proof'
  | 'delivered'
  | 'earnings_updated';

export type ApprovalStatus = 'pending' | 'rejected' | 'verified';

export interface DeliveryOrderItem {
  id: string;
  name: string;
  quantity: number;
  sku?: string;
  notes?: string;
}

export interface DeliveryJob {
  id: string;
  orderNumber: string;
  storeName: string;
  storeAddress: string;
  storePhone: string;
  storeCoords: { lat: number; lng: number };
  customerName: string;
  customerAddress: string;
  customerPhone: string;
  customerCoords: { lat: number; lng: number };
  distanceKm: number;
  pickupEtaMins: number;
  dropEtaMins: number;
  items: DeliveryOrderItem[];
  orderBillAmount: number;
  basePay: number;
  surgePay: number;
  tipAmount: number;
  paymentMode: 'online' | 'cash';
  deliveryOtp: string;
  placedAt: string;
}

export interface CompletedDeliveryRecord {
  id: string;
  orderNumber: string;
  storeName: string;
  storeAddress: string;
  customerName: string;
  customerAddress: string;
  itemsCount: number;
  itemsSummary: string;
  orderBillAmount: number;
  basePay: number;
  surgePay: number;
  tipAmount: number;
  totalPayout: number;
  paymentMode: 'online' | 'cash';
  deliveredAt: string;
  recipientName: string;
  proofFileName: string;
  otpVerified: boolean;
}

export interface PartnerAppSettings {
  pushAlerts: boolean;
  orderSound: boolean;
  orderVibration: boolean;
  shiftReminders: boolean;
  mapApp: 'google' | 'apple' | 'in_app';
  language: PartnerLanguageCode;
}

export const DEFAULT_PARTNER_SETTINGS: PartnerAppSettings = {
  pushAlerts: true,
  orderSound: true,
  orderVibration: true,
  shiftReminders: true,
  mapApp: 'google',
  language: 'en',
};

export interface PartnerNotificationItem {
  id: string;
  title: string;
  body: string;
  time: string;
  category: 'alert' | 'kyc' | 'shift' | 'payout';
  unread: boolean;
}

export const MAX_DELIVERY_OTP_ATTEMPTS = 5;
export const MAX_PROOF_FILE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_PROOF_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const DELIVERY_SLA_MINUTES = 60;

export const DEMO_DELIVERY_QUEUE: DeliveryJob[] = [
  {
    id: 'del-sr-9401',
    orderNumber: 'SR-9401',
    storeName: KOLKATA_HUBS.salt_lake.name,
    storeAddress: KOLKATA_HUBS.salt_lake.address,
    storePhone: KOLKATA_HUBS.salt_lake.phone,
    storeCoords: KOLKATA_HUBS.salt_lake.coords,
    customerName: 'Souvik Chatterjee',
    customerAddress: 'Flat 4B, Block EC, Sector I, Salt Lake, Kolkata 700064',
    customerPhone: '+91 98301 22190',
    customerCoords: { lat: 22.5867, lng: 88.4178 },
    distanceKm: 2.4,
    pickupEtaMins: 6,
    dropEtaMins: 18,
    items: [
      { id: 'i-1', name: 'Havells 32A Double Pole MCB', quantity: 2, sku: 'EL-MCB-032' },
      { id: 'i-2', name: 'Polycab 2.5 sq mm FR Copper Wire (90m)', quantity: 1, sku: 'EL-WIR-250' },
      {
        id: 'i-3',
        name: 'Philips 20W LED Batten Tube Light',
        quantity: 1,
        sku: 'EL-LED-020',
        notes: 'Handle fragile tube carefully',
      },
    ],
    orderBillAmount: 1845,
    basePay: 65,
    surgePay: 20,
    tipAmount: 30,
    paymentMode: 'online',
    deliveryOtp: '4821',
    placedAt: 'Just now',
  },
  {
    id: 'del-sr-9402',
    orderNumber: 'SR-9402',
    storeName: KOLKATA_HUBS.new_town.name,
    storeAddress: KOLKATA_HUBS.new_town.address,
    storePhone: KOLKATA_HUBS.new_town.phone,
    storeCoords: KOLKATA_HUBS.new_town.coords,
    customerName: 'Debjani Banerjee',
    customerAddress: 'Tower C, Unit 602, Action Area I, New Town, Kolkata 700156',
    customerPhone: '+91 98312 77431',
    customerCoords: { lat: 22.5764, lng: 88.4682 },
    distanceKm: 1.9,
    pickupEtaMins: 5,
    dropEtaMins: 15,
    items: [
      { id: 'i-4', name: 'Schneider Electric 16A Power Socket Box', quantity: 2, sku: 'EL-SOC-016' },
      {
        id: 'i-5',
        name: 'Dr. Fixit LW+ Waterproofing Compound (1L)',
        quantity: 1,
        sku: 'CN-WTP-101',
        notes: 'Keep bottle cap tightly upright',
      },
    ],
    orderBillAmount: 1490,
    basePay: 55,
    surgePay: 15,
    tipAmount: 20,
    paymentMode: 'online',
    deliveryOtp: '7390',
    placedAt: '1 min ago',
  },
  {
    id: 'del-sr-9403',
    orderNumber: 'SR-9403',
    storeName: KOLKATA_HUBS.park_street.name,
    storeAddress: KOLKATA_HUBS.park_street.address,
    storePhone: KOLKATA_HUBS.park_street.phone,
    storeCoords: KOLKATA_HUBS.park_street.coords,
    customerName: 'Arindam Sen',
    customerAddress: '14A, Camac Street, Near Park Street Crossing, Kolkata 700017',
    customerPhone: '+91 98360 51920',
    customerCoords: { lat: 22.5468, lng: 88.3532 },
    distanceKm: 3.1,
    pickupEtaMins: 7,
    dropEtaMins: 22,
    items: [
      { id: 'i-6', name: 'Anchor Roma 6-Module Switch Plate', quantity: 1, sku: 'EL-SWP-006' },
      {
        id: 'i-7',
        name: 'Heavy-Duty 25mm PVC Conduit Pipe Bundle',
        quantity: 3,
        sku: 'CN-CND-025',
        notes: 'Secure bundle flat along carrier rack',
      },
      { id: 'i-8', name: 'PVC Insulation Tape & Wall Anchor Kit', quantity: 1, sku: 'CN-FST-005' },
    ],
    orderBillAmount: 1290,
    basePay: 80,
    surgePay: 25,
    tipAmount: 40,
    paymentMode: 'cash',
    deliveryOtp: '5164',
    placedAt: '2 mins ago',
  },
];

export const INITIAL_DELIVERED_HISTORY: CompletedDeliveryRecord[] = [
  {
    id: 'hist-sr-9388',
    orderNumber: 'SR-9388',
    storeName: KOLKATA_HUBS.salt_lake.name,
    storeAddress: KOLKATA_HUBS.salt_lake.address,
    customerName: 'Rituparna Ghosh',
    customerAddress: 'DL-42, Sector II, Salt Lake, Kolkata 700091',
    itemsCount: 3,
    itemsSummary: '3 items · MCBs & Copper Wiring',
    orderBillAmount: 1890,
    basePay: 70,
    surgePay: 20,
    tipAmount: 40,
    totalPayout: 130,
    paymentMode: 'online',
    deliveredAt: '10:45 AM',
    recipientName: 'Rituparna Ghosh',
    proofFileName: 'doorstep_sr9388.jpg',
    otpVerified: true,
  },
  {
    id: 'hist-sr-9379',
    orderNumber: 'SR-9379',
    storeName: KOLKATA_HUBS.howrah.name,
    storeAddress: KOLKATA_HUBS.howrah.address,
    customerName: 'Subrata Das',
    customerAddress: '27 GT Road, Shibpur, Howrah 711102',
    itemsCount: 2,
    itemsSummary: '2 items · Conduit Pipes & Tile Adhesive',
    orderBillAmount: 940,
    basePay: 55,
    surgePay: 0,
    tipAmount: 25,
    totalPayout: 80,
    paymentMode: 'cash',
    deliveredAt: '09:15 AM',
    recipientName: 'Subrata Das',
    proofFileName: 'handover_sr9379.jpg',
    otpVerified: true,
  },
];

/**
 * Computes total partner payout for a delivery job.
 */
export function calculateJobPayout(job: Pick<DeliveryJob, 'basePay' | 'surgePay' | 'tipAmount'>): number {
  return Math.max(0, Math.round((job.basePay + job.surgePay + job.tipAmount) * 100) / 100);
}

/**
 * Valid transitions strictly following the SmartRUN Partner Flowchart.
 */
const ALLOWED_STAGE_TRANSITIONS: Record<DeliveryStage, DeliveryStage[]> = {
  waiting: ['alert'],
  alert: ['waiting', 'assigned'],
  assigned: ['navigating_pickup'],
  navigating_pickup: ['arrived_pickup'],
  arrived_pickup: ['verifying_items'],
  verifying_items: ['picked_up'],
  picked_up: ['navigating_customer'],
  navigating_customer: ['arrived_customer'],
  arrived_customer: ['verifying_otp'],
  verifying_otp: ['uploading_proof'],
  uploading_proof: ['delivered'],
  delivered: ['earnings_updated'],
  earnings_updated: ['waiting'],
};

export function canTransitionDeliveryStage(from: DeliveryStage, to: DeliveryStage): boolean {
  return ALLOWED_STAGE_TRANSITIONS[from]?.includes(to) ?? false;
}

/**
 * Checks whether the partner is allowed to accept an incoming order.
 */
export function canAcceptIncomingOrder(params: {
  isOnline: boolean;
  stage: DeliveryStage;
  hasActiveJob: boolean;
}): { allowed: boolean; reason?: string } {
  if (!params.isOnline) {
    return { allowed: false, reason: 'Go Online first to accept delivery requests.' };
  }
  if (params.stage !== 'alert' || !params.hasActiveJob) {
    return { allowed: false, reason: 'No active incoming order alert to accept.' };
  }
  return { allowed: true };
}

/**
 * Ensures every order item is checked off before Confirm Pickup unlocks.
 */
export function areAllItemsVerified(
  items: DeliveryOrderItem[],
  checkedItemIds: Record<string, boolean>
): boolean {
  if (items.length === 0) return false;
  return items.every((item) => checkedItemIds[item.id] === true);
}

export interface OtpCheckState {
  attempts: number;
  verified: boolean;
  locked: boolean;
}

/**
 * Pure delivery OTP verification with max 5 attempts cap matching backend guards.
 */
export function verifyDeliveryOtpAttempt(params: {
  inputOtp: string;
  expectedOtp: string;
  recipientName: string;
  currentAttempts: number;
}): {
  ok: boolean;
  error?: string;
  nextState: OtpCheckState;
  remainingAttempts: number;
} {
  const trimmedRecipient = params.recipientName.trim();
  const normalizedOtp = params.inputOtp.replace(/\D/g, '');

  if (params.currentAttempts >= MAX_DELIVERY_OTP_ATTEMPTS) {
    return {
      ok: false,
      error: `Maximum ${MAX_DELIVERY_OTP_ATTEMPTS} wrong OTP attempts reached. Contact support.`,
      nextState: { attempts: params.currentAttempts, verified: false, locked: true },
      remainingAttempts: 0,
    };
  }

  if (trimmedRecipient.length < 2) {
    return {
      ok: false,
      error: 'Enter the recipient name who is receiving the order.',
      nextState: { attempts: params.currentAttempts, verified: false, locked: false },
      remainingAttempts: MAX_DELIVERY_OTP_ATTEMPTS - params.currentAttempts,
    };
  }

  if (!/^\d{4,8}$/.test(normalizedOtp)) {
    return {
      ok: false,
      error: 'Enter a valid 4-digit delivery OTP from the customer.',
      nextState: { attempts: params.currentAttempts, verified: false, locked: false },
      remainingAttempts: MAX_DELIVERY_OTP_ATTEMPTS - params.currentAttempts,
    };
  }

  if (normalizedOtp !== params.expectedOtp) {
    const nextAttempts = params.currentAttempts + 1;
    const locked = nextAttempts >= MAX_DELIVERY_OTP_ATTEMPTS;
    const remaining = Math.max(0, MAX_DELIVERY_OTP_ATTEMPTS - nextAttempts);
    return {
      ok: false,
      error: locked
        ? `Maximum ${MAX_DELIVERY_OTP_ATTEMPTS} wrong OTP attempts reached. Contact support.`
        : `Incorrect delivery OTP. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
      nextState: { attempts: nextAttempts, verified: false, locked },
      remainingAttempts: remaining,
    };
  }

  return {
    ok: true,
    nextState: { attempts: 0, verified: true, locked: false },
    remainingAttempts: MAX_DELIVERY_OTP_ATTEMPTS,
  };
}

/**
 * Validates uploaded delivery proof image metadata (type + size + sanitized filename).
 */
export function validateDeliveryProofFile(file: {
  name: string;
  type: string;
  size: number;
}): { valid: true; sanitizedName: string } | { valid: false; error: string } {
  if (!ALLOWED_PROOF_MIME_TYPES.has(file.type)) {
    return { valid: false, error: 'Upload a clear JPG, PNG, or WebP photo as delivery proof.' };
  }
  if (file.size <= 0 || file.size > MAX_PROOF_FILE_BYTES) {
    return { valid: false, error: 'Delivery proof photo must be smaller than 5 MB.' };
  }
  const sanitizedName =
    file.name
      .replace(/[^a-zA-Z0-9._\-\s]/g, '')
      .trim()
      .slice(0, 100) || 'delivery_proof.jpg';
  return { valid: true, sanitizedName };
}

/**
 * Builds a safe navigation URL for Google Maps or Apple Maps.
 */
export function buildNavigationMapUrl(
  coords: { lat: number; lng: number },
  mapApp: PartnerAppSettings['mapApp'],
  originCoords?: { lat: number; lng: number } | null
): string {
  const lat = Number(coords.lat.toFixed(6));
  const lng = Number(coords.lng.toFixed(6));
  const hasOrigin =
    originCoords &&
    Number.isFinite(originCoords.lat) &&
    Number.isFinite(originCoords.lng) &&
    Math.abs(originCoords.lat) <= 90 &&
    Math.abs(originCoords.lng) <= 180;
  const oLat = hasOrigin ? Number(originCoords.lat.toFixed(6)) : null;
  const oLng = hasOrigin ? Number(originCoords.lng.toFixed(6)) : null;

  if (mapApp === 'apple') {
    const saddr = oLat !== null && oLng !== null ? `saddr=${oLat},${oLng}&` : '';
    return `https://maps.apple.com/?${saddr}daddr=${lat},${lng}&dirflg=d`;
  }
  const origin = oLat !== null && oLng !== null ? `&origin=${oLat},${oLng}` : '';
  return `https://www.google.com/maps/dir/?api=1${origin}&destination=${lat},${lng}&travelmode=driving`;
}

/**
 * Builds a completed delivery history entry from a live delivery job.
 */
export function createCompletedDeliveryRecord(params: {
  job: DeliveryJob;
  recipientName: string;
  proofFileName: string;
  deliveredAtLabel: string;
}): CompletedDeliveryRecord {
  const { job, recipientName, proofFileName, deliveredAtLabel } = params;
  const totalItems = job.items.reduce((sum, item) => sum + item.quantity, 0);
  const firstItemName = job.items[0]?.name || 'Order items';
  const itemsSummary =
    job.items.length > 1
      ? `${totalItems} items · ${firstItemName} +${job.items.length - 1} more`
      : `${totalItems} item${totalItems === 1 ? '' : 's'} · ${firstItemName}`;

  return {
    id: `done-${job.id}-${Date.now()}`,
    orderNumber: job.orderNumber,
    storeName: job.storeName,
    storeAddress: job.storeAddress,
    customerName: job.customerName,
    customerAddress: job.customerAddress,
    itemsCount: totalItems,
    itemsSummary,
    orderBillAmount: job.orderBillAmount,
    basePay: job.basePay,
    surgePay: job.surgePay,
    tipAmount: job.tipAmount,
    totalPayout: calculateJobPayout(job),
    paymentMode: job.paymentMode,
    deliveredAt: deliveredAtLabel,
    recipientName: recipientName.trim() || job.customerName,
    proofFileName,
    otpVerified: true,
  };
}

/**
 * Updates Today's Earnings header record and transaction feed atomically
 * while preserving mathematical equality: basePay + surgePay + tips + incentive + adjustments === total.
 */
export function applyCompletedDeliveryToTodayEarnings<
  THeader extends {
    total: number;
    ordersCount: number;
    basePay: number;
    surgePay: number;
    tips: number;
    incentive: number;
    adjustments?: number;
  },
  TTx extends {
    id: string;
    title: string;
    orderId?: string;
    date?: string;
    timestamp: string;
    amount: number;
    category: 'orders' | 'incentives' | 'adjustments';
    badge?: 'surge' | 'rain' | 'tip' | 'xl';
    status?: string;
    paymentMode?: 'online' | 'cash';
    itemTotal?: number;
    itemCount?: number;
  }
>(
  todayHeader: THeader,
  existingTransactions: TTx[],
  record: CompletedDeliveryRecord
): { nextHeader: THeader; nextTransactions: TTx[] } {
  const nextBasePay = todayHeader.basePay + record.basePay + record.surgePay;
  const nextTips = todayHeader.tips + record.tipAmount;
  const adjustments = todayHeader.adjustments ?? 0;
  const nextTotal = nextBasePay + nextTips + todayHeader.incentive + adjustments;

  const nextHeader: THeader = {
    ...todayHeader,
    basePay: nextBasePay,
    tips: nextTips,
    ordersCount: todayHeader.ordersCount + 1,
    total: nextTotal,
  };

  const newTx = {
    id: `tx-live-${record.id}`,
    title: record.storeName,
    orderId: `Order #${record.orderNumber}`,
    date: formatIstDateLabel(),
    timestamp: record.deliveredAt,
    amount: record.totalPayout,
    category: 'orders' as const,
    badge: record.surgePay > 0 ? ('surge' as const) : record.tipAmount > 0 ? ('tip' as const) : undefined,
    status: 'Delivered',
    paymentMode: record.paymentMode,
    itemTotal: record.orderBillAmount,
    itemCount: record.itemsCount,
  } as TTx;

  return {
    nextHeader,
    nextTransactions: [newTx, ...existingTransactions],
  };
}

/**
 * Evaluates the flowchart's Admin Verification -> Approved? decision.
 */
export function resolveApprovalBranch(status: ApprovalStatus): {
  approved: boolean;
  canEnterDashboard: boolean;
  badgeText: string;
  headline: string;
  description: string;
} {
  if (status === 'verified') {
    return {
      approved: true,
      canEnterDashboard: true,
      badgeText: 'Approved',
      headline: 'Partner Account Approved',
      description: 'Your KYC documents, vehicle, and bank details have been verified. You can enter the Partner Dashboard and go online.',
    };
  }
  if (status === 'rejected') {
    return {
      approved: false,
      canEnterDashboard: false,
      badgeText: 'Rejected',
      headline: 'Verification Rejected',
      description: 'One or more uploaded KYC documents could not be verified. Update and resubmit your application to continue.',
    };
  }
  return {
    approved: false,
    canEnterDashboard: false,
    badgeText: 'Pending Review',
    headline: 'Admin Verification Pending',
    description: 'Your application is currently under review by our verification team. You will be notified once approved.',
  };
}
