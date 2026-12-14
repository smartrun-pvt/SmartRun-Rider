import { LogOut, LogIn, ShieldCheck } from 'lucide-react';

interface SignOutPageProps {
  isLoggedIn: boolean;
  riderName: string;
  riderPhone: string;
  onConfirmSignOut: () => void;
  onOpenLogin: () => void;
  onCancel: () => void;
}

export function SignOutPage({
  isLoggedIn,
  riderName,
  riderPhone,
  onConfirmSignOut,
  onOpenLogin,
  onCancel,
}: SignOutPageProps) {
  return (
    <div className="max-w-2xl mx-auto pt-1">
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 sm:p-6 space-y-5">
        {isLoggedIn ? (
          <>
            <div className="flex items-start gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <LogOut className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900">
                  Sign out of your account?
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  You will be switched offline immediately and will need to verify your mobile
                  number again to accept delivery orders.
                </p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-between text-xs">
              <div>
                <p className="font-semibold text-slate-900">{riderName}</p>
                <p className="text-slate-500 font-mono tabular-nums mt-0.5">{riderPhone}</p>
              </div>
              <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                <ShieldCheck className="w-4 h-4" />
                Active
              </span>
            </div>

            <div className="space-y-2.5 pt-1">
              <button
                type="button"
                onClick={onConfirmSignOut}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition active:scale-[0.99] cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Sign Out</span>
              </button>
              <button
                type="button"
                onClick={onCancel}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <div className="space-y-4 text-center py-2">
            <div className="w-12 h-12 rounded-2xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
              <LogOut className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-slate-900">You are already signed out</h2>
              <p className="text-xs text-slate-500 max-w-xs mx-auto leading-relaxed">
                Currently showing Demo profile details. Sign in with your registered mobile number
                to access your partner account.
              </p>
            </div>
            <div className="space-y-2 pt-2">
              <button
                type="button"
                onClick={onOpenLogin}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>Go to Sign In</span>
              </button>
              <button
                type="button"
                onClick={onCancel}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition cursor-pointer"
              >
                Back to Profile
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
