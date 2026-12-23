import { Wallet, ArrowUpRight, Calendar, CheckCircle2, RefreshCw } from 'lucide-react';
import {
  formatCurrencyInr,
  formatSettlementAccountLabel,
  type LiveDashboardKpis,
  type LivePayoutAccountSummary,
} from '../../lib/dashboardHydration';

interface ProfileEarningPageProps {
  isLoggedIn: boolean;
  onOpenFullEarnings: () => void;
  kpis?: LiveDashboardKpis | null;
  weeklyOrdersCount?: number;
  nextPayoutLabel?: string;
  payoutAccount?: LivePayoutAccountSummary | null;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
}

export function ProfileEarningPage({
  isLoggedIn,
  onOpenFullEarnings,
  kpis,
  weeklyOrdersCount,
  nextPayoutLabel,
  payoutAccount,
  isLoading = false,
  error = null,
  onRetry,
}: ProfileEarningPageProps) {
  const summary = isLoggedIn
    ? {
        today: formatCurrencyInr(kpis?.todayEarnings ?? 0),
        thisWeek: formatCurrencyInr(kpis?.weeklyEarnings ?? 0),
        completedOrders: String(weeklyOrdersCount ?? kpis?.todayDeliveries ?? 0),
        nextPayout: nextPayoutLabel || 'No payout scheduled yet',
        bankAccount: formatSettlementAccountLabel(payoutAccount ?? null, 'Not linked yet'),
      }
    : {
        today: '₹0',
        thisWeek: '₹0',
        completedOrders: '0',
        nextPayout: 'Sign in to view schedule',
        bankAccount: 'Not linked (Demo mode)',
      };

  return (
    <div className="max-w-2xl mx-auto space-y-5 pt-1">
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-[#8A5A2B] flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-slate-900">Earnings Summary</h2>
              <p className="text-xs text-slate-500">
                Overview of your recent payouts and delivery income
              </p>
            </div>
          </div>
          {isLoggedIn && onRetry && (
            <button
              type="button"
              onClick={onRetry}
              disabled={isLoading}
              aria-label="Refresh earnings summary"
              className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-50 transition cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          )}
        </div>

        {isLoggedIn && error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-800 flex items-center justify-between gap-2">
            <span>{error}</span>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="font-semibold underline cursor-pointer shrink-0"
              >
                Retry
              </button>
            )}
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 pt-1">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
            <span className="text-xs text-slate-500 block">Today&apos;s Earnings</span>
            {isLoggedIn && isLoading ? (
              <div className="h-7 w-20 bg-slate-200 rounded animate-pulse mt-1" />
            ) : (
              <span className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1 block">
                {summary.today}
              </span>
            )}
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
            <span className="text-xs text-slate-500 block">This Week</span>
            {isLoggedIn && isLoading ? (
              <div className="h-7 w-20 bg-slate-200 rounded animate-pulse mt-1" />
            ) : (
              <span className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1 block">
                {summary.thisWeek}
              </span>
            )}
          </div>
        </div>

        <div className="divide-y divide-slate-100 border-t border-slate-100 text-sm">
          <div className="py-3 flex items-center justify-between gap-4">
            <span className="text-slate-500">Completed Orders (Week)</span>
            <span className="font-semibold text-slate-900 font-mono tabular-nums">
              {isLoggedIn && isLoading ? '—' : summary.completedOrders}
            </span>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <span className="text-slate-500 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-slate-400" />
              Next Payout
            </span>
            <span className="font-medium text-slate-900 text-right">
              {isLoggedIn && isLoading ? 'Loading…' : summary.nextPayout}
            </span>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <span className="text-slate-500 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Settlement Account
            </span>
            <span className="font-medium text-slate-900 text-right">
              {isLoggedIn && isLoading ? 'Loading…' : summary.bankAccount}
            </span>
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpenFullEarnings}
        className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold flex items-center justify-center gap-2 transition active:scale-[0.99] cursor-pointer"
      >
        <span>Open Full Earnings Dashboard</span>
        <ArrowUpRight className="w-4 h-4" />
      </button>
    </div>
  );
}
