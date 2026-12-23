export type AdminRole = 'super_admin' | 'ops_admin' | 'finance_admin' | 'support_admin';

export type AdminPermission =
  | 'partners:read'
  | 'partners:kyc'
  | 'partners:status'
  | 'fleet:read'
  | 'orders:assign'
  | 'deliveries:read'
  | 'earnings:read'
  | 'incentives:write'
  | 'complaints:read'
  | 'complaints:write'
  | 'announcements:write'
  | 'analytics:read'
  | 'audit:read';

const VALID_ADMIN_ROLES = new Set<AdminRole>([
  'super_admin',
  'ops_admin',
  'finance_admin',
  'support_admin',
]);

const ROLE_PERMISSIONS: Record<AdminRole, ReadonlySet<AdminPermission>> = {
  super_admin: new Set<AdminPermission>([
    'partners:read',
    'partners:kyc',
    'partners:status',
    'fleet:read',
    'orders:assign',
    'deliveries:read',
    'earnings:read',
    'incentives:write',
    'complaints:read',
    'complaints:write',
    'announcements:write',
    'analytics:read',
    'audit:read',
  ]),
  ops_admin: new Set<AdminPermission>([
    'partners:read',
    'partners:kyc',
    'partners:status',
    'fleet:read',
    'orders:assign',
    'deliveries:read',
    'earnings:read',
    'complaints:read',
    'complaints:write',
    'announcements:write',
    'analytics:read',
    'audit:read',
  ]),
  finance_admin: new Set<AdminPermission>([
    'partners:read',
    'earnings:read',
    'incentives:write',
    'analytics:read',
    'audit:read',
  ]),
  support_admin: new Set<AdminPermission>([
    'partners:read',
    'deliveries:read',
    'complaints:read',
    'complaints:write',
    'announcements:write',
    'audit:read',
  ]),
};

/**
 * Resolves an authoritative AdminRole strictly from server-controlled sources:
 * 1) Active row in public.admin_users
 * 2) Supabase JWT app_metadata.role (never user_metadata, which users can edit!)
 */
export function resolveAdminRole(params: {
  adminTableRow?: { role?: string | null; is_active?: boolean | null } | null;
  appMetadata?: Record<string, unknown> | null;
}): AdminRole | null {
  if (params.adminTableRow) {
    if (params.adminTableRow.is_active === false) {
      return null;
    }
    const tableRole = String(params.adminTableRow.role ?? '').trim().toLowerCase() as AdminRole;
    if (VALID_ADMIN_ROLES.has(tableRole)) {
      return tableRole;
    }
    return null;
  }

  const metaRole =
    typeof params.appMetadata?.role === 'string'
      ? (params.appMetadata.role.trim().toLowerCase() as AdminRole)
      : null;

  if (metaRole && VALID_ADMIN_ROLES.has(metaRole)) {
    return metaRole;
  }

  return null;
}

export function canPerformAdminAction(role: AdminRole, permission: AdminPermission): boolean {
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

/**
 * Validates whether a partner is eligible for manual admin order assignment.
 */
export function evaluateOrderAssignmentEligibility(partner: {
  account_status?: string | null;
  kyc_status?: string | null;
  is_active?: boolean | null;
  is_online?: boolean | null;
}): { eligible: true } | { eligible: false; reason: string } {
  const status = String(partner.account_status ?? '').trim().toLowerCase();
  const kyc = String(partner.kyc_status ?? '').trim().toLowerCase();

  if (partner.is_active === false || status === 'suspended') {
    return { eligible: false, reason: 'Cannot assign order to a suspended or inactive partner.' };
  }
  if (status === 'rejected' || kyc === 'rejected') {
    return { eligible: false, reason: 'Cannot assign order to a partner with rejected KYC.' };
  }
  if (status !== 'approved' && kyc !== 'verified') {
    return { eligible: false, reason: 'Partner KYC must be approved before order assignment.' };
  }
  if (partner.is_online !== true) {
    return { eligible: false, reason: 'Partner is currently offline and cannot receive assignments.' };
  }
  return { eligible: true };
}

/**
 * Strips raw secrets, OTPs, encrypted blobs, and unmasked payout numbers from admin payloads.
 */
export function maskSensitiveAdminFields<T extends Record<string, unknown>>(row: T): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...row };
  const blockedKeys = [
    'delivery_otp',
    'deliveryOtp',
    'customer_otp',
    'otp',
    'otp_hash',
    'bank_account_encrypted',
    'bank_account_number',
    'upi_encrypted',
    'upi_id',
    'aadhaar_number',
    'pan_number',
    'password',
    'password_hash',
    'refresh_token',
  ];
  for (const key of blockedKeys) {
    if (key in copy) {
      delete copy[key];
    }
  }
  return copy;
}

export interface SlaDeliveryInput {
  id: string;
  status: string;
  hub_zone?: string | null;
  created_at?: string | null;
  picked_up_at?: string | null;
  delivered_at?: string | null;
}

export interface HubSlaSummary {
  hubZone: string;
  total: number;
  delivered: number;
  withinSla: number;
  slaCompliancePct: number;
}

export interface SlaAnalyticsResult {
  slaWindowMinutes: number;
  totalOrders: number;
  deliveredCount: number;
  cancelledCount: number;
  rejectedCount: number;
  slaCompliantCount: number;
  slaCompliancePct: number;
  acceptanceRatePct: number;
  avgPickupMinutes: number | null;
  avgDeliveryMinutes: number | null;
  byHub: HubSlaSummary[];
}

const SLA_WINDOW_MINUTES = 60;

function diffMinutes(startIso?: string | null, endIso?: string | null): number | null {
  if (!startIso || !endIso) return null;
  const start = Date.parse(startIso);
  const end = Date.parse(endIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const mins = (end - start) / 60000;
  return mins <= 24 * 60 ? mins : null;
}

/**
 * Pure 60-minute SLA analytics aggregator grouped by Kolkata hub zone.
 */
export function computeSlaAnalytics(deliveries: SlaDeliveryInput[]): SlaAnalyticsResult {
  let deliveredCount = 0;
  let cancelledCount = 0;
  let rejectedCount = 0;
  let slaCompliantCount = 0;
  const pickupDurations: number[] = [];
  const deliveryDurations: number[] = [];
  const hubMap = new Map<string, { total: number; delivered: number; withinSla: number }>();

  for (const row of deliveries) {
    const status = String(row.status ?? '').trim().toLowerCase();
    const hubZone = String(row.hub_zone ?? 'Kolkata General').trim() || 'Kolkata General';
    const bucket = hubMap.get(hubZone) ?? { total: 0, delivered: 0, withinSla: 0 };
    bucket.total += 1;

    if (status === 'delivered') {
      deliveredCount += 1;
      bucket.delivered += 1;
      const totalMins = diffMinutes(row.created_at, row.delivered_at);
      if (totalMins !== null) {
        deliveryDurations.push(totalMins);
        if (totalMins <= SLA_WINDOW_MINUTES) {
          slaCompliantCount += 1;
          bucket.withinSla += 1;
        }
      }
      const pickupMins = diffMinutes(row.created_at, row.picked_up_at);
      if (pickupMins !== null) {
        pickupDurations.push(pickupMins);
      }
    } else if (status === 'cancelled') {
      cancelledCount += 1;
    } else if (status === 'rejected') {
      rejectedCount += 1;
    }

    hubMap.set(hubZone, bucket);
  }

  const totalOrders = deliveries.length;
  const acceptanceDenominator = deliveredCount + rejectedCount;
  const avg = (arr: number[]): number | null =>
    arr.length === 0 ? null : Math.round((arr.reduce((s, n) => s + n, 0) / arr.length) * 10) / 10;

  const byHub: HubSlaSummary[] = Array.from(hubMap.entries())
    .map(([hubZone, stats]) => ({
      hubZone,
      total: stats.total,
      delivered: stats.delivered,
      withinSla: stats.withinSla,
      slaCompliancePct:
        stats.delivered === 0 ? 0 : Math.round((stats.withinSla / stats.delivered) * 1000) / 10,
    }))
    .sort((a, b) => b.total - a.total);

  return {
    slaWindowMinutes: SLA_WINDOW_MINUTES,
    totalOrders,
    deliveredCount,
    cancelledCount,
    rejectedCount,
    slaCompliantCount,
    slaCompliancePct:
      deliveryDurations.length === 0
        ? 0
        : Math.round((slaCompliantCount / deliveryDurations.length) * 1000) / 10,
    acceptanceRatePct:
      acceptanceDenominator === 0
        ? 100
        : Math.round((deliveredCount / acceptanceDenominator) * 1000) / 10,
    avgPickupMinutes: avg(pickupDurations),
    avgDeliveryMinutes: avg(deliveryDurations),
    byHub,
  };
}

/**
 * Computes active delivery SLA countdown and stuck-pickup indicator.
 */
export function evaluateActiveDeliverySla(params: {
  createdAt?: string | null;
  status: string;
  nowMs?: number;
  slaMinutes?: number;
}): {
  elapsedMinutes: number;
  remainingMinutes: number;
  breached: boolean;
  stuckPickup: boolean;
} {
  const slaMinutes = params.slaMinutes ?? SLA_WINDOW_MINUTES;
  const nowMs = params.nowMs ?? Date.now();
  const createdMs = params.createdAt ? Date.parse(params.createdAt) : NaN;
  const elapsedMinutes = Number.isFinite(createdMs)
    ? Math.max(0, Math.round(((nowMs - createdMs) / 60000) * 10) / 10)
    : 0;
  const remainingMinutes = Math.round((slaMinutes - elapsedMinutes) * 10) / 10;
  const status = String(params.status ?? '').trim().toLowerCase();
  const stuckPickup =
    (status === 'assigned' || status === 'arrived_pickup') && elapsedMinutes >= 20;

  return {
    elapsedMinutes,
    remainingMinutes,
    breached: remainingMinutes < 0,
    stuckPickup,
  };
}
