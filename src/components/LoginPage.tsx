import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft,
  Phone,
  ShieldCheck,
  Headphones,
  ArrowRight,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Bike,
  Clock,
  Wallet,
  Copyright,
} from 'lucide-react';
import {
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signOut,
  type ConfirmationResult,
} from 'firebase/auth';
import { riderApi, ApiError } from '../lib/apiClient';
import {
  auth,
  formatDisplayPhone,
  formatFirebaseAuthError,
  formatIndianPhoneE164,
  syncRiderProfileToFirestore,
} from '../lib/firebase';

export interface SignedInRider {
  id: string;
  name: string;
  phone: string;
  kycStatus: string;
  email?: string;
  dob?: string;
  address?: string;
}

interface LoginPageProps {
  onBack: () => void;
  onLoginSuccess: (rider: SignedInRider) => void;
  onOpenSupport: () => void;
  onOpenRegister?: () => void;
  initialPhone?: string;
}

function maskPhoneDisplay(tenDigits: string): string {
  if (tenDigits.length !== 10) return `+91 ${tenDigits}`;
  return `+91 ${tenDigits.slice(0, 2)}••••${tenDigits.slice(6)}`;
}

export function LoginPage({
  onBack,
  onLoginSuccess,
  onOpenSupport,
  onOpenRegister,
  initialPhone = '',
}: LoginPageProps) {
  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [phoneDigits, setPhoneDigits] = useState<string>(
    initialPhone.replace(/\D/g, '').slice(-10)
  );
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [resendSeconds, setResendSeconds] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const abortControllerRef = useRef<AbortController | null>(null);
  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);
  const confirmationResultRef = useRef<ConfirmationResult | null>(null);

  const resetRecaptcha = () => {
    try {
      recaptchaVerifierRef.current?.clear();
    } catch {
      // Ignore cleanup errors from detached widgets
    }
    recaptchaVerifierRef.current = null;
    if (recaptchaContainerRef.current) {
      recaptchaContainerRef.current.innerHTML = '';
    }
  };

  const getRecaptchaVerifier = (): RecaptchaVerifier => {
    resetRecaptcha();
    if (!recaptchaContainerRef.current) {
      throw new Error('Verification widget is not ready. Please try again.');
    }
    const verifier = new RecaptchaVerifier(auth, recaptchaContainerRef.current, {
      size: 'invisible',
    });
    recaptchaVerifierRef.current = verifier;
    return verifier;
  };

  // Resend countdown timer
  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setResendSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendSeconds]);

  // Cancel any in-flight request & cleanup reCAPTCHA on unmount
  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      resetRecaptcha();
    };
  }, []);

  const isPhoneValid = /^[6-9]\d{9}$/.test(phoneDigits);
  const otpCode = otpDigits.join('');
  const isOtpComplete = /^\d{6}$/.test(otpCode);

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const cleaned = e.target.value.replace(/\D/g, '').slice(0, 10);
    setPhoneDigits(cleaned);
    if (errorMsg) setErrorMsg(null);
  };

  const dispatchPhoneOtp = async (isResend: boolean) => {
    const e164Phone = formatIndianPhoneE164(phoneDigits);
    const verifier = getRecaptchaVerifier();
    const confirmationResult = await signInWithPhoneNumber(auth, e164Phone, verifier);
    confirmationResultRef.current = confirmationResult;
    setStep('otp');
    setOtpDigits(['', '', '', '', '', '']);
    setResendSeconds(30);
    setInfoMsg(
      isResend
        ? `New verification code sent to ${maskPhoneDisplay(phoneDigits)}`
        : `6-digit code sent to ${maskPhoneDisplay(phoneDigits)}`
    );
    window.setTimeout(() => {
      otpInputRefs.current[0]?.focus();
    }, 120);
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!isPhoneValid) {
      setErrorMsg('Enter a valid 10-digit mobile number starting with 6–9.');
      return;
    }

    setErrorMsg(null);
    setInfoMsg(null);
    setIsSubmitting(true);

    try {
      await dispatchPhoneOtp(false);
    } catch (err) {
      resetRecaptcha();
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOtpDigitChange = (index: number, rawValue: string) => {
    const digitsOnly = rawValue.replace(/\D/g, '');
    if (errorMsg) setErrorMsg(null);

    if (!digitsOnly) {
      setOtpDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    // Handle paste or multi-digit autofill across remaining boxes
    if (digitsOnly.length > 1) {
      const sliced = digitsOnly.slice(0, 6).split('');
      setOtpDigits((prev) => {
        const next = [...prev];
        for (let i = 0; i < 6; i++) {
          next[i] = sliced[i] ?? '';
        }
        return next;
      });
      const focusIndex = Math.min(sliced.length, 5);
      otpInputRefs.current[focusIndex]?.focus();
      return;
    }

    setOtpDigits((prev) => {
      const next = [...prev];
      next[index] = digitsOnly;
      return next;
    });

    if (index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (otpDigits[index]) {
        setOtpDigits((prev) => {
          const next = [...prev];
          next[index] = '';
          return next;
        });
      } else if (index > 0) {
        otpInputRefs.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleResendOtp = async () => {
    if (resendSeconds > 0 || isSubmitting) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setIsSubmitting(true);

    try {
      await dispatchPhoneOtp(true);
    } catch (err) {
      resetRecaptcha();
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!isOtpComplete) {
      setErrorMsg('Enter the complete 6-digit OTP code.');
      return;
    }

    if (!confirmationResultRef.current) {
      setErrorMsg('OTP session expired. Please request a new code.');
      setStep('phone');
      return;
    }

    setErrorMsg(null);
    setIsSubmitting(true);

    abortControllerRef.current?.abort();
    abortControllerRef.current = new AbortController();

    try {
      const credential = await confirmationResultRef.current.confirm(otpCode);
      const firebaseUser = credential.user;
      const idToken = await firebaseUser.getIdToken();

      // Persist/sync rider profile in Firestore under security rules
      const firestoreProfile = await syncRiderProfileToFirestore(firebaseUser);

      // Exchange Firebase Phone Auth ID token for Supabase Rider session when backend is configured
      try {
        const result = await riderApi.loginWithFirebaseToken(idToken);
        onLoginSuccess({
          id: result.partner.id,
          name: result.partner.name,
          phone: formatDisplayPhone(result.partner.phone),
          kycStatus: result.partner.kyc_status,
          email: result.partner.email ?? undefined,
        });
        return;
      } catch (apiErr) {
        if (apiErr instanceof ApiError) {
          // If Supabase backend secrets are not configured yet (503), sign in with verified Firebase Phone session
          if (apiErr.status === 503) {
            onLoginSuccess({
              id: firebaseUser.uid,
              name: firestoreProfile.name,
              phone: formatDisplayPhone(firestoreProfile.phone),
              kycStatus: firestoreProfile.kycStatus,
            });
            return;
          }
          // Reject unregistered/blocked riders cleanly and clear Firebase session
          await signOut(auth).catch(() => {});
          setErrorMsg(apiErr.message);
          return;
        }
        // Network / offline fallback when backend is unreachable
        onLoginSuccess({
          id: firebaseUser.uid,
          name: firestoreProfile.name,
          phone: formatDisplayPhone(firestoreProfile.phone),
          kycStatus: firestoreProfile.kycStatus,
        });
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col lg:grid lg:grid-cols-12 font-sans">
      {/* Desktop Left Brand & Value Panel (Hidden on compact mobile, full presence on desktop) */}
      <aside className="hidden lg:flex lg:col-span-5 bg-slate-950 text-white p-12 flex-col justify-between relative overflow-hidden">
        {/* Subtle geometric ambient glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 -right-24 w-96 h-96 rounded-full bg-emerald-500/15 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -left-20 w-80 h-80 rounded-full bg-emerald-400/10 blur-3xl"
        />

        {/* Brand lockup */}
        <div className="relative z-10 flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center shadow-sm">
            <Bike className="w-5 h-5 stroke-[2.4]" />
          </div>
          <span className="text-lg font-bold tracking-tight text-white">
            SmartRun Partner
          </span>
        </div>

        {/* Center editorial copy */}
        <div className="relative z-10 space-y-8 my-auto max-w-md">
          <div className="space-y-3">
            <h2 className="text-4xl font-bold tracking-tight leading-[1.12] text-white text-balance">
              Deliver on your schedule. Track every rupee.
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Sign in with your registered mobile number to go online, book daily shift slots, and view instant earnings breakdowns.
            </p>
          </div>

          <div className="divide-y divide-slate-800 border-t border-b border-slate-800">
            <div className="py-4 flex items-start gap-3.5">
              <Clock className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-white">Flexible 5-Day Shift Booking</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Reserve morning, afternoon, or evening slots up to 5 days ahead.
                </p>
              </div>
            </div>
            <div className="py-4 flex items-start gap-3.5">
              <Wallet className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-white">Transparent Daily & Weekly Payouts</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Itemized order pay, customer tips, and direct bank settlements.
                </p>
              </div>
            </div>
            <div className="py-4 flex items-start gap-3.5">
              <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-white">OTP-Secured Rider Account</p>
                <p className="text-xs text-slate-400 mt-0.5">
                  Fast one-time phone verification linked directly to your partner profile.
                </p>
              </div>
            </div>
          </div>
        </div>

        <p className="relative z-10 text-xs text-slate-500">
          SmartRun Delivery Network · Partner Portal
        </p>
      </aside>

      {/* Right / Mobile Full-Screen Interactive Login Canvas */}
      <div className="flex-1 lg:col-span-7 flex flex-col justify-between min-h-screen bg-white">
        {/* Top Bar with Tailless Back Button & Support Trigger */}
        <header className="w-full max-w-md mx-auto px-5 pt-4 pb-2 flex items-center justify-between">
          <button
            type="button"
            onClick={step === 'otp' ? () => { setStep('phone'); setErrorMsg(null); setInfoMsg(null); } : onBack}
            aria-label="Back"
            className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-slate-900 hover:text-black transition cursor-pointer"
          >
            <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
          </button>

          <button
            type="button"
            onClick={onOpenSupport}
            className="min-h-[44px] px-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition cursor-pointer"
          >
            <Headphones className="w-4 h-4" />
            <span>Help</span>
          </button>
        </header>

        {/* Main Form Body */}
        <main className="flex-1 w-full max-w-md mx-auto px-6 pt-4 pb-8 flex flex-col justify-center">
          {/* Mobile Brand Mark */}
          <div className="flex items-center gap-2.5 mb-7 lg:hidden">
            <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
              <Bike className="w-5 h-5 stroke-[2.2]" />
            </div>
            <span className="text-base font-bold tracking-tight text-slate-900">
              SmartRun Partner
            </span>
          </div>

          <AnimatePresence mode="wait">
            {step === 'phone' ? (
              <motion.form
                key="phone-step"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                onSubmit={handleSendOtp}
                noValidate
                className="space-y-6"
              >
                <div>
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950">
                    Sign In
                  </h1>
                </div>

                {/* Mobile Number Field */}
                <div className="space-y-2">
                  <label
                    htmlFor="rider-phone-input"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Mobile Number
                  </label>
                  <div
                    className={`flex items-center h-13 rounded-xl border bg-white transition-colors focus-within:ring-2 focus-within:ring-emerald-500/20 ${
                      errorMsg
                        ? 'border-red-400 focus-within:border-red-500'
                        : 'border-slate-300 focus-within:border-emerald-600'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 pl-3.5 pr-3 h-full border-r border-slate-200 text-sm font-semibold text-slate-700 select-none shrink-0">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span className="font-mono tabular-nums">+91</span>
                    </div>
                    <input
                      id="rider-phone-input"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      placeholder="98765 43210"
                      value={phoneDigits}
                      onChange={handlePhoneChange}
                      maxLength={10}
                      autoFocus
                      className="flex-1 h-full px-3.5 text-base font-mono tabular-nums font-medium text-slate-950 placeholder:text-slate-400 bg-transparent focus:outline-none tracking-wider"
                    />
                  </div>
                </div>

                {/* Inline Error Feedback */}
                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200/80 text-xs text-red-700 font-medium"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Primary CTA */}
                <button
                  type="submit"
                  disabled={!isPhoneValid || isSubmitting}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.99] cursor-pointer disabled:cursor-not-allowed shadow-xs"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sending OTP...</span>
                    </>
                  ) : (
                    <>
                      <span>Send OTP</span>
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>

                {onOpenRegister && (
                  <div className="pt-1 text-center text-xs text-slate-500">
                    <span>Not registered yet? </span>
                    <button
                      type="button"
                      onClick={onOpenRegister}
                      className="font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 cursor-pointer"
                    >
                      Register as Partner
                    </button>
                  </div>
                )}
              </motion.form>
            ) : (
              <motion.form
                key="otp-step"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                onSubmit={handleVerifyOtp}
                noValidate
                className="space-y-6"
              >
                <div className="space-y-2">
                  <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 text-balance">
                    Verify your number
                  </h1>
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-sm text-slate-500">
                    <span>Enter the 6-digit code sent to</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {maskPhoneDisplay(phoneDigits)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setStep('phone');
                        setErrorMsg(null);
                        setInfoMsg(null);
                      }}
                      className="text-xs font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 cursor-pointer"
                    >
                      Change
                    </button>
                  </div>
                </div>

                {/* 6-Digit OTP Input Boxes */}
                <div className="space-y-3">
                  <div className="grid grid-cols-6 gap-2 sm:gap-2.5">
                    {otpDigits.map((digit, idx) => (
                      <input
                        key={idx}
                        ref={(el) => {
                          otpInputRefs.current[idx] = el;
                        }}
                        type="text"
                        inputMode="numeric"
                        autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                        aria-label={`OTP digit ${idx + 1}`}
                        maxLength={6}
                        value={digit}
                        onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                        onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                        className={`w-full h-13 sm:h-14 text-center text-lg font-mono tabular-nums font-bold rounded-xl border bg-white text-slate-950 transition-colors focus:outline-none focus:ring-2 focus:ring-emerald-500/20 ${
                          errorMsg
                            ? 'border-red-400 focus:border-red-500'
                            : digit
                              ? 'border-emerald-600 bg-emerald-50/30'
                              : 'border-slate-300 focus:border-emerald-600'
                        }`}
                      />
                    ))}
                  </div>

                  {/* Resend Row */}
                  <div className="flex items-center justify-between text-xs pt-0.5">
                    <span className="text-slate-500">Didn&apos;t receive the code?</span>
                    {resendSeconds > 0 ? (
                      <span className="font-mono tabular-nums text-slate-500 font-medium">
                        Resend in 00:{String(resendSeconds).padStart(2, '0')}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={handleResendOtp}
                        className="inline-flex items-center gap-1 font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Resend OTP</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Info / Error Banners */}
                {infoMsg && !errorMsg && (
                  <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50/80 border border-emerald-200/70 text-xs text-emerald-800 font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span>{infoMsg}</span>
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200/80 text-xs text-red-700 font-medium"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* Verify & Sign In CTA */}
                <button
                  type="submit"
                  disabled={!isOtpComplete || isSubmitting}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-semibold text-sm flex items-center justify-center gap-2 transition active:scale-[0.99] cursor-pointer disabled:cursor-not-allowed shadow-xs"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <span>Verify & Sign In</span>
                  )}
                </button>
              </motion.form>
            )}
          </AnimatePresence>
        </main>

        {/* Centered Company Copyright Footer */}
        <footer className="w-full max-w-md mx-auto px-6 pb-6 pt-3 border-t border-slate-100 flex items-center justify-center text-xs text-slate-500">
          <span className="inline-flex items-center gap-1.5">
            <Copyright className="w-3.5 h-3.5 shrink-0" />
            <span>SmartRun Material pvt. ltd</span>
          </span>
        </footer>
      </div>
      <div ref={recaptchaContainerRef} className="sr-only" />
    </div>
  );
}
