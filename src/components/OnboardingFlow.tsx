import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Bike,
  Headphones,
  ArrowRight,
  LogIn,
  UserPlus,
  Zap,
  ShieldCheck,
  Wallet,
  Copyright,
  LayoutDashboard,
} from 'lucide-react';

export interface OnboardingFlowProps {
  onSelectLogin: () => void;
  onSelectRegister: () => void;
  onEnterDashboard: () => void;
  onOpenSupport: () => void;
}

const SPLASH_DURATION_MS = 1250;

export function OnboardingFlow({
  onSelectLogin,
  onSelectRegister,
  onEnterDashboard,
  onOpenSupport,
}: OnboardingFlowProps) {
  const [phase, setPhase] = useState<'splash' | 'welcome'>('splash');

  useEffect(() => {
    if (phase !== 'splash') return;
    const timer = window.setTimeout(() => {
      setPhase('welcome');
    }, SPLASH_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  return (
    <AnimatePresence mode="wait">
      {phase === 'splash' ? (
        <motion.div
          key="smartrun-splash"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, scale: 1.02 }}
          transition={{ duration: 0.24, ease: 'easeOut' }}
          onClick={() => setPhase('welcome')}
          className="fixed inset-0 z-50 bg-[#FACC15] text-slate-950 flex flex-col items-center justify-between px-6 py-10 select-none cursor-pointer"
          role="region"
          aria-label="SmartRun Rider Splash Screen"
        >
          <div className="h-6" />

          <div className="flex flex-col items-center text-center gap-4">
            <motion.div
              initial={{ scale: 0.85, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.35, ease: 'easeOut' }}
              className="w-20 h-20 rounded-3xl bg-slate-950 text-[#FACC15] flex items-center justify-center shadow-[0_0_32px_rgba(255,255,255,0.85)] ring-4 ring-white/80"
            >
              <Bike className="w-10 h-10 stroke-[2.3]" />
            </motion.div>

            <div className="space-y-1.5">
              <div className="relative inline-block leading-none">
                <span
                  aria-hidden="true"
                  className="absolute inset-0 pointer-events-none text-4xl sm:text-5xl font-extrabold tracking-tight text-white blur-[6px] opacity-95"
                  style={{ fontFamily: "'Baloo 2', 'Plus Jakarta Sans', sans-serif" }}
                >
                  SmartRun Rider
                </span>
                <h1
                  className="relative z-10 text-4xl sm:text-5xl font-extrabold tracking-tight text-slate-950"
                  style={{ fontFamily: "'Baloo 2', 'Plus Jakarta Sans', sans-serif" }}
                >
                  SmartRun Rider
                </h1>
              </div>
              <p className="text-sm font-semibold text-slate-900/85">
                60-Min Electrical Equipment Delivery
              </p>
            </div>

            <div className="w-40 h-1.5 rounded-full bg-slate-950/15 overflow-hidden mt-3">
              <motion.div
                initial={{ width: '0%' }}
                animate={{ width: '100%' }}
                transition={{ duration: SPLASH_DURATION_MS / 1000, ease: 'easeInOut' }}
                className="h-full rounded-full bg-slate-950"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setPhase('welcome');
            }}
            className="text-xs font-bold text-slate-900/75 hover:text-slate-950 transition cursor-pointer"
          >
            Tap to continue
          </button>
        </motion.div>
      ) : (
        <motion.div
          key="smartrun-welcome"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
          className="relative min-h-[100dvh] w-full bg-[#FACC15] lg:bg-white text-slate-900 flex flex-col lg:grid lg:grid-cols-12 font-sans overflow-x-hidden"
        >
          {/* Large Screen Diagonal Yellow Split matching LoginPage */}
          <div
            aria-hidden="true"
            className="hidden lg:block pointer-events-none fixed inset-0 bg-[#FACC15] z-0"
            style={{ clipPath: 'polygon(0 0, 56% 0, 38% 100%, 0 100%)' }}
          />

          {/* Brand Header Panel */}
          <section className="relative z-10 h-[25svh] min-h-[192px] bg-[#FACC15] flex flex-col justify-between px-5 pt-3 pb-8 lg:h-auto lg:min-h-screen lg:col-span-5 lg:bg-transparent lg:p-10">
            <div className="flex items-center justify-end lg:justify-start">
              <button
                type="button"
                onClick={onOpenSupport}
                className="lg:hidden min-h-[40px] px-2.5 flex items-center gap-1.5 text-xs font-bold text-slate-950 hover:text-black transition cursor-pointer"
              >
                <Headphones className="w-4 h-4" />
                <span>Help</span>
              </button>
            </div>

            <div className="my-auto flex flex-col items-center lg:items-start text-center lg:text-left lg:pr-12 gap-2 lg:gap-3">
              <div className="flex items-center gap-3 sm:gap-4">
                <div className="relative w-11 h-11 sm:w-14 sm:h-14 rounded-2xl bg-slate-950 text-[#FACC15] flex items-center justify-center shrink-0 shadow-[0_0_24px_rgba(255,255,255,0.85)] ring-2 ring-white/80">
                  <Bike className="w-5 h-5 sm:w-7 sm:h-7 stroke-[2.3]" />
                </div>
                <div className="relative inline-block leading-none">
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 select-none pointer-events-none text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white blur-[6px] opacity-95"
                    style={{ fontFamily: "'Baloo 2', 'Plus Jakarta Sans', sans-serif" }}
                  >
                    SmartRun Rider
                  </span>
                  <span
                    className="relative z-10 block text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-slate-950"
                    style={{ fontFamily: "'Baloo 2', 'Plus Jakarta Sans', sans-serif" }}
                  >
                    SmartRun Rider
                  </span>
                </div>
              </div>
              <p className="text-xs sm:text-sm font-semibold text-slate-900/85 max-w-xs leading-snug">
                Partner app for fast 60-minute electrical equipment delivery across hyperlocal hubs.
              </p>
            </div>

            <div className="hidden lg:block h-6" />
          </section>

          {/* Welcome & "Already Registered?" Decision Panel */}
          <div className="relative z-20 -mt-6 flex-1 flex flex-col justify-between bg-white rounded-t-[28px] lg:rounded-none pt-2 lg:mt-0 lg:pt-0 shadow-[0_-6px_24px_rgba(0,0,0,0.08)] lg:col-span-7 lg:shadow-none lg:bg-transparent">
            {/* Desktop Help trigger */}
            <div className="hidden lg:flex w-full justify-end px-8 pt-5">
              <button
                type="button"
                onClick={onOpenSupport}
                className="min-h-[44px] px-3 flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-950 transition cursor-pointer"
              >
                <Headphones className="w-4 h-4" />
                <span>Help</span>
              </button>
            </div>

            <main className="flex-1 w-full max-w-md mx-auto px-5 pt-4 pb-2 lg:px-6 lg:py-8 flex flex-col justify-center gap-4 lg:gap-6">
              <div className="space-y-1 lg:space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Welcome / Onboarding
                </p>
                <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-950">
                  Deliver Smarter. Earn Faster.
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  Complete onboarding, go online anytime, receive sound &amp; vibration order alerts, and track every rupee earned.
                </p>
              </div>

              {/* Core Flow Highlights */}
              <div className="space-y-2.5 lg:space-y-3 border-y border-slate-100 py-3 lg:py-4 text-xs">
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                    <Zap className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="font-bold text-slate-900">Instant Dispatch Alerts</p>
                    <p className="text-slate-500 mt-0.5 leading-snug">
                      Sound + vibration alerts with route ETA, item list, and upfront payout.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="font-bold text-slate-900">Verified Pickup &amp; OTP Drop-off</p>
                    <p className="text-slate-500 mt-0.5 leading-snug">
                      Check items at hub, confirm customer OTP, and upload delivery photo proof.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3">
                  <div className="w-8 h-8 rounded-xl bg-slate-100 text-slate-800 flex items-center justify-center shrink-0">
                    <Wallet className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="font-bold text-slate-900">Real-Time Earnings &amp; Shifts</p>
                    <p className="text-slate-500 mt-0.5 leading-snug">
                      Book upcoming slots and monitor daily, weekly, and monthly payouts.
                    </p>
                  </div>
                </div>
              </div>

              {/* Flowchart Decision Node: Already Registered? */}
              <div className="space-y-2.5 lg:space-y-3">
                <p className="text-sm font-extrabold text-slate-950 text-center">
                  Already Registered?
                </p>

                <button
                  type="button"
                  onClick={onSelectLogin}
                  className="w-full min-h-[46px] lg:min-h-[50px] px-5 py-2.5 lg:py-3 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-slate-950 border border-[#EAB308] font-bold text-sm flex items-center justify-between transition active:scale-[0.99] cursor-pointer shadow-xs"
                >
                  <span className="inline-flex items-center gap-2">
                    <LogIn className="w-4 h-4 stroke-[2.3]" />
                    <span>Yes, Login with Mobile OTP</span>
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={onSelectRegister}
                  className="w-full min-h-[46px] lg:min-h-[50px] px-5 py-2.5 lg:py-3 rounded-xl bg-slate-950 hover:bg-slate-800 text-white font-bold text-sm flex items-center justify-between transition active:scale-[0.99] cursor-pointer shadow-xs"
                >
                  <span className="inline-flex items-center gap-2">
                    <UserPlus className="w-4 h-4 stroke-[2.3]" />
                    <span>No, Register as Partner</span>
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <div className="pt-0.5 lg:pt-1 text-center">
                  <button
                    type="button"
                    onClick={onEnterDashboard}
                    className="inline-flex items-center gap-1.5 min-h-[38px] lg:min-h-[40px] px-3 text-xs font-semibold text-slate-600 hover:text-slate-950 underline underline-offset-2 transition cursor-pointer"
                  >
                    <LayoutDashboard className="w-3.5 h-3.5" />
                    <span>Open Partner Dashboard</span>
                  </button>
                </div>
              </div>
            </main>

            <footer className="w-full max-w-md mx-auto px-6 pb-4 pt-2 lg:pb-6 lg:pt-3 flex items-center justify-center text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Copyright className="w-3.5 h-3.5 shrink-0" />
                <span>2026 SmartRun Material Pvt. Ltd.</span>
              </span>
            </footer>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
