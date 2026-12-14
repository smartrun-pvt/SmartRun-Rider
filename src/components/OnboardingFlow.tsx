import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Bike,
  ArrowRight,
  UserPlus,
  LogIn,
  Headphones,
  Clock,
  Wallet,
  ShieldCheck,
  Copyright,
  LayoutDashboard,
} from 'lucide-react';

interface OnboardingFlowProps {
  onSelectLogin: () => void;
  onSelectRegister: () => void;
  onContinueToDashboard: () => void;
  onOpenSupport: () => void;
}

export function OnboardingFlow({
  onSelectLogin,
  onSelectRegister,
  onContinueToDashboard,
  onOpenSupport,
}: OnboardingFlowProps) {
  const [stage, setStage] = useState<'splash' | 'welcome'>('splash');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setStage('welcome');
    }, 900);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <AnimatePresence mode="wait">
      {stage === 'splash' ? (
        <motion.div
          key="splash-screen"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25 }}
          className="min-h-screen bg-slate-950 text-white flex flex-col items-center justify-between p-8 font-sans relative overflow-hidden"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full bg-emerald-500/20 blur-3xl"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-28 -left-24 w-80 h-80 rounded-full bg-emerald-400/15 blur-3xl"
          />

          <div className="h-6" />

          <motion.div
            initial={{ scale: 0.92, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.35, ease: 'easeOut' }}
            className="relative z-10 flex flex-col items-center text-center space-y-4"
          >
            <div className="w-20 h-20 rounded-3xl bg-emerald-500 text-slate-950 flex items-center justify-center shadow-lg shadow-emerald-500/25">
              <Bike className="w-10 h-10 stroke-[2.3]" />
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-white">
                SmartRUN Partner
              </h1>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                Fast Dispatch · Verified Deliveries · Daily Earnings
              </p>
            </div>
          </motion.div>

          <div className="relative z-10 flex flex-col items-center gap-3">
            <button
              type="button"
              onClick={() => setStage('welcome')}
              className="text-xs font-medium text-slate-400 hover:text-white transition cursor-pointer min-h-[36px] px-4"
            >
              Continue
            </button>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-500">
              <Copyright className="w-3 h-3 shrink-0" />
              <span>SmartRun Material pvt. ltd</span>
            </span>
          </div>
        </motion.div>
      ) : (
        <motion.div
          key="welcome-screen"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          className="min-h-screen bg-white text-slate-900 flex flex-col lg:grid lg:grid-cols-12 font-sans"
        >
          {/* Desktop Left Brand Panel (Matches LoginPage visual system) */}
          <aside className="hidden lg:flex lg:col-span-5 bg-slate-950 text-white p-12 flex-col justify-between relative overflow-hidden">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full bg-emerald-500/15 blur-3xl"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-32 -left-20 w-80 h-80 rounded-full bg-emerald-400/10 blur-3xl"
            />

            <div className="relative z-10 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center shadow-sm">
                <Bike className="w-5 h-5 stroke-[2.4]" />
              </div>
              <span className="text-lg font-bold tracking-tight text-white">
                SmartRUN Partner
              </span>
            </div>

            <div className="relative z-10 space-y-8 my-auto max-w-md">
              <div className="space-y-3">
                <h2 className="text-4xl font-bold tracking-tight leading-[1.12] text-white text-balance">
                  Deliver smarter. Earn every day.
                </h2>
                <p className="text-sm text-slate-300 leading-relaxed">
                  Complete your partner onboarding or sign in with your registered mobile number to go online, accept live delivery requests, and track payouts.
                </p>
              </div>

              <div className="divide-y divide-slate-800 border-t border-b border-slate-800">
                <div className="py-4 flex items-start gap-3.5">
                  <Clock className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-white">Go Online on Your Schedule</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Toggle Online anytime and receive real-time sound and vibration order alerts.
                    </p>
                  </div>
                </div>
                <div className="py-4 flex items-start gap-3.5">
                  <Wallet className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-white">Instant Earnings Updates</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Every verified drop updates your daily, weekly, and monthly payout ledger.
                    </p>
                  </div>
                </div>
                <div className="py-4 flex items-start gap-3.5">
                  <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-white">OTP & Proof-Verified Drops</p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Step-by-step pickup item checklist, customer OTP check, and photo proof.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <p className="relative z-10 text-xs text-slate-500">
              SmartRUN Delivery Network · Partner Onboarding
            </p>
          </aside>

          {/* Right / Mobile Full-Screen Welcome & Already Registered Decision */}
          <div className="flex-1 lg:col-span-7 flex flex-col justify-between min-h-screen bg-white">
            <header className="w-full max-w-md mx-auto px-5 pt-4 pb-2 flex items-center justify-between">
              <div className="flex items-center gap-2.5 lg:invisible">
                <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
                  <Bike className="w-4 h-4 stroke-[2.3]" />
                </div>
                <span className="text-sm font-bold tracking-tight text-slate-900">
                  SmartRUN Partner
                </span>
              </div>

              <button
                type="button"
                onClick={onOpenSupport}
                className="min-h-[44px] px-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition cursor-pointer"
              >
                <Headphones className="w-4 h-4" />
                <span>Help</span>
              </button>
            </header>

            <main className="flex-1 w-full max-w-md mx-auto px-6 py-6 flex flex-col justify-center space-y-7">
              <div className="space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  Welcome / Onboarding
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 text-balance">
                  Already registered with SmartRUN?
                </h1>
                <p className="text-sm text-slate-500 leading-relaxed">
                  Sign in with your verified mobile number, or register as a new delivery partner in a few quick steps.
                </p>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={onSelectLogin}
                  className="w-full min-h-[52px] px-5 py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-semibold text-sm flex items-center justify-between transition cursor-pointer shadow-xs"
                >
                  <span className="flex items-center gap-2.5">
                    <LogIn className="w-4 h-4 stroke-[2.2]" />
                    <span>Yes, Sign In with Mobile OTP</span>
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onSelectRegister}
                  className="w-full min-h-[52px] px-5 py-3.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-900 font-semibold text-sm flex items-center justify-between transition cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <UserPlus className="w-4 h-4 text-emerald-700 stroke-[2.2]" />
                    <span>No, Register as New Partner</span>
                  </span>
                  <ArrowRight className="w-4 h-4 text-slate-500" />
                </button>
              </div>

              <div className="pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={onContinueToDashboard}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
                >
                  <LayoutDashboard className="w-4 h-4 text-slate-500" />
                  <span>Continue to Partner Dashboard</span>
                </button>
              </div>
            </main>

            <footer className="w-full max-w-md mx-auto px-6 pb-6 pt-3 border-t border-slate-100 flex items-center justify-center text-xs text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <Copyright className="w-3.5 h-3.5 shrink-0" />
                <span>SmartRun Material pvt. ltd</span>
              </span>
            </footer>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
