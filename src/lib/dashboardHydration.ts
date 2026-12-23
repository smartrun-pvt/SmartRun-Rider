export interface ApiEarningBucketItem {
  id: string;
  title: string;
  subtitle: string;
  amount: number;
  basePay: number;
  surgePay: number;
  tips: number;
  incentive: number;
  adjustments: number;
  ordersCount: number;
  dutyHours: string;
}

export interface ApiPayoutItem {
  id: string;
  amount: number;
  status: string;
  periodStart: string | null;
  periodEnd: string | null;
  referenceId: string | null;
  paidAt: string | null;
  createdAt: string | null;
}

export interface LivePayoutAccountSummary {
  method: 'bank' | 'upi';
  holder: string;
  masked: string;
}

export interface LiveDashboardKpis {
  todayDeliveries: number;
  pendingDeliveries: number;
  totalDeliveries: number;
  todayEarnings: number;
  weeklyEarnings: number;
  rating: number | null;
}

export interface HydratedDailyHeader {
  date: string;
  label: string;
  total: number;
  duty: string;
  goalMsg: string;
  goalEmoji: string;
  ordersCount: number;
  basePay: number;
  surgePay: number;
  tips: number;
  incentive: number;
  adjustments: number;
}

export function getIstDateKey(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

export function getIstDayStartUtcIso(date: Date = new Date()): string {
  const dateKey = getIstDateKey(date);
  // Asia/Kolkata is fixed UTC+05:30 with no daylight saving time
  return new Date(`${dateKey}T00:00:00.000+05:30`).toISOString();
}

export function formatIstUpperDateLabel(date: Date = new Date(), prefixToday = false): string {
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
    .format(date)
    .toUpperCase();
  return prefixToday ? `TODAY, ${formatted}` : formatted;
}

export function buildLiveDailyHeaders(
  dailyItems: ApiEarningBucketItem[],
  now: Date = new Date()
): HydratedDailyHeader[] {
  const todayFormatted = formatIstUpperDateLabel(now, false);
  const todayTitle = `TODAY, ${todayFormatted}`;

  if (!dailyItems || dailyItems.length === 0) {
    return [
      {
        date: todayTitle,
        label: 'DAILY EARNING',
        total: 0,
        duty: '0M ON DUTY',
        goalMsg: 'GO ONLINE TO START EARNING WITH SMARTRUN!',
        goalEmoji: '⚡',
        ordersCount: 0,
        basePay: 0,
        surgePay: 0,
        tips: 0,
        incentive: 0,
        adjustments: 0,
      },
    ];
  }

  return dailyItems.map((item, idx) => {
    const cleanTitle = item.title.toUpperCase();
    const isFirstToday = idx === 0 && cleanTitle.includes(todayFormatted);
    const goalMsg =
      item.ordersCount > 0
        ? `${item.ordersCount} ${item.ordersCount === 1 ? 'DELIVERY' : 'DELIVERIES'} COMPLETED!`
        : 'NO DELIVERIES COMPLETED FOR THIS DAY YET.';
    return {
      date: isFirstToday ? todayTitle : cleanTitle,
      label: isFirstToday ? 'TODAY' : 'DAILY EARNING',
      total: Number.isFinite(item.amount) ? item.amount : 0,
      duty: (item.dutyHours || '0m on duty').toUpperCase(),
      goalMsg,
      goalEmoji: item.ordersCount > 0 ? '⚡' : '📦',
      ordersCount: item.ordersCount,
      basePay: item.basePay,
      surgePay: item.surgePay,
      tips: item.tips,
      incentive: item.incentive,
      adjustments: item.adjustments,
    };
  });
}

export function formatCurrencyInr(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
  return `₹${safe.toLocaleString('en-IN')}`;
}

export function formatPayoutStatusNotice(
  payouts: ApiPayoutItem[],
  payoutAccount: LivePayoutAccountSummary | null
): string {
  if (!payouts || payouts.length === 0) {
    return payoutAccount
      ? `NO PAYOUT TRANSFERRED YET · ACCOUNT ${payoutAccount.masked.toUpperCase()}`
      : 'NO PAYOUT TRANSFERRED DUE TO NO EARNINGS';
  }
  const latest = payouts[0];
  const amountText = formatCurrencyInr(latest.amount);
  const statusText = (latest.status || 'PENDING').toUpperCase();
  return `LATEST PAYOUT: ${amountText} · ${statusText}`;
}

export function formatPayoutDateIst(isoDate: string | null): string {
  if (!isoDate) return 'DATE PENDING';
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate.toUpperCase();
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
    .format(parsed)
    .toUpperCase();
}

export function formatSettlementAccountLabel(
  payoutAccount: LivePayoutAccountSummary | null,
  fallbackText = 'Not linked yet'
): string {
  if (!payoutAccount || !payoutAccount.masked) return fallbackText;
  const label = payoutAccount.method === 'upi' ? 'UPI' : 'Bank';
  return `${label} · ${payoutAccount.masked}`;
}

export function buildNextPayoutLabel(
  payouts: ApiPayoutItem[],
  now: Date = new Date()
): string {
  const pending = payouts.find(
    (p) => p.status && ['pending', 'processing', 'scheduled'].includes(p.status.toLowerCase())
  );
  if (pending) {
    return `${formatCurrencyInr(pending.amount)} (${pending.status})`;
  }
  // Standard weekly Tuesday settlement cycle in Asia/Kolkata
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const istWeekdayStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
  }).format(now);
  const currentIdx = Math.max(0, dayNames.indexOf(istWeekdayStr));
  const daysUntilTuesday = (2 - currentIdx + 7) % 7 || 7;
  const nextTuesday = new Date(now.getTime() + daysUntilTuesday * 24 * 60 * 60 * 1000);
  const formatted = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(nextTuesday);
  return formatted;
}
