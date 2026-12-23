/**
 * Pure Stage 9 helpers: IST earnings bucketing, delivery history filtering,
 * support ticket validation, and account deletion safety guard.
 */

export const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_FULL = [
  'JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
  'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER',
];
const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * Returns a Date shifted so UTC getters read Asia/Kolkata (IST, UTC+05:30) wall-clock fields.
 */
export function toIstWallDate(isoTimestamp: string | Date): Date | null {
  const raw = isoTimestamp instanceof Date ? isoTimestamp : new Date(isoTimestamp);
  if (Number.isNaN(raw.getTime())) return null;
  return new Date(raw.getTime() + IST_OFFSET_MS);
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatUtcDate(dt: Date): string {
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

export function getIstBucketInfo(
  isoTimestamp: string,
  range: 'daily' | 'week' | 'month'
): { key: string; title: string } {
  const ist = toIstWallDate(isoTimestamp);
  if (!ist) return { key: 'unknown', title: 'Unknown Period' };

  if (range === 'daily') {
    const key = formatUtcDate(ist);
    return {
      key,
      title: `${DAYS_SHORT[ist.getUTCDay()]}, ${pad2(ist.getUTCDate())} ${MONTHS_SHORT[ist.getUTCMonth()]}`,
    };
  }

  if (range === 'week') {
    const day = ist.getUTCDay();
    const diffToMonday = day === 0 ? -6 : 1 - day;
    const weekStart = new Date(
      Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate() + diffToMonday)
    );
    const weekEnd = new Date(
      Date.UTC(weekStart.getUTCFullYear(), weekStart.getUTCMonth(), weekStart.getUTCDate() + 6)
    );
    return {
      key: formatUtcDate(weekStart),
      title: `${pad2(weekStart.getUTCDate())} ${MONTHS_SHORT[weekStart.getUTCMonth()]}-${pad2(weekEnd.getUTCDate())} ${MONTHS_SHORT[weekEnd.getUTCMonth()]}`,
    };
  }

  const year = ist.getUTCFullYear();
  const monthIdx = ist.getUTCMonth();
  return {
    key: `${year}-${pad2(monthIdx + 1)}`,
    title: `${MONTHS_FULL[monthIdx]} ${year}`,
  };
}

export type HistoryFilterStatus = 'all' | 'delivered' | 'cancelled' | 'rejected';

export interface HistoryFilterableRecord {
  id: string;
  orderNumber: string;
  storeName: string;
  customerName: string;
  customerAddress: string;
  status?: string;
  dateKey?: string;
}

export function filterHistoryRecords<T extends HistoryFilterableRecord>(
  items: T[],
  filters: { status?: HistoryFilterStatus; query?: string; date?: string }
): T[] {
  const wantedStatus = filters.status ?? 'all';
  const q = (filters.query ?? '').trim().toLowerCase();
  const dateFilter = (filters.date ?? '').trim();

  return items.filter((item) => {
    const itemStatus = (item.status ?? 'delivered').toLowerCase();
    if (wantedStatus !== 'all' && itemStatus !== wantedStatus) {
      return false;
    }
    if (dateFilter && item.dateKey && item.dateKey !== dateFilter) {
      return false;
    }
    if (q) {
      const hay = `${item.orderNumber} ${item.storeName} ${item.customerName} ${item.customerAddress}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

export function canDeletePartnerAccount(params: {
  activeDeliveryCount: number;
  confirmation: string;
}): { allowed: true } | { allowed: false; statusCode: 400 | 409; reason: string } {
  if (params.confirmation.trim().toUpperCase() !== 'DELETE') {
    return {
      allowed: false,
      statusCode: 400,
      reason: 'Type DELETE exactly to confirm permanent account deletion.',
    };
  }
  if (params.activeDeliveryCount > 0) {
    return {
      allowed: false,
      statusCode: 409,
      reason: 'Complete or hand over your active delivery before deleting your account.',
    };
  }
  return { allowed: true };
}

export function formatRelativeNotificationTime(isoTimestamp: string, nowMs = Date.now()): string {
  const dt = new Date(isoTimestamp);
  if (Number.isNaN(dt.getTime())) return 'Recent';
  const diffMins = Math.max(0, Math.floor((nowMs - dt.getTime()) / 60_000));
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays === 1) return 'Yesterday';
  return `${diffDays}d ago`;
}
