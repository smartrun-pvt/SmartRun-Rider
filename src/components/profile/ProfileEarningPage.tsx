import { Wallet, ArrowUpRight, Calendar, CheckCircle2 } from 'lucide-react';

interface ProfileEarningPageProps {
  isLoggedIn: boolean;
  onOpenFullEarnings: () => void;
}

export function ProfileEarningPage({
  isLoggedIn,
  onOpenFullEarnings,
}: ProfileEarningPageProps) {
  const summary = isLoggedIn
    ? {
        today: '₹1,010',
        thisWeek: '₹9,776',
        completedOrders: '28',
        nextPayout: 'Monday, 17 Aug 2026',
        bankAccount: 'HDFC Bank •••• 4821',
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
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-50 text-[#8A5A2B] flex items-center justify-center shrink-0">
            <Wallet className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">Earnings Summary</h2>
            <p className="text-xs text-slate-500">
              Overview of your recent payouts and delivery income
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 pt-1">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
            <span className="text-xs text-slate-500 block">Today&apos;s Earnings</span>
            <span className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1 block">
              {summary.today}
            </span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100">
            <span className="text-xs text-slate-500 block">This Week</span>
            <span className="text-xl font-bold text-slate-900 font-mono tabular-nums mt-1 block">
              {summary.thisWeek}
            </span>
          </div>
        </div>

        <div className="divide-y divide-slate-100 border-t border-slate-100 text-sm">
          <div className="py-3 flex items-center justify-between gap-4">
            <span className="text-slate-500">Completed Orders (Week)</span>
            <span className="font-semibold text-slate-900 font-mono tabular-nums">
              {summary.completedOrders}
            </span>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <span className="text-slate-500 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-slate-400" />
              Next Payout
            </span>
            <span className="font-medium text-slate-900 text-right">{summary.nextPayout}</span>
          </div>
          <div className="py-3 flex items-center justify-between gap-4">
            <span className="text-slate-500 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              Settlement Account
            </span>
            <span className="font-medium text-slate-900 text-right">{summary.bankAccount}</span>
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
