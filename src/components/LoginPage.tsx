import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft,
  Phone,
  Headphones,
  ArrowRight,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Bike,
  Copyright,
  Check,
  X,
} from 'lucide-react';
import {
  signInWithPhoneNumber,
  signOut,
  type ConfirmationResult,
} from 'firebase/auth';
import { riderApi, ApiError } from '../lib/apiClient';
import {
  auth,
  createPhoneRecaptchaSession,
  formatDisplayPhone,
  formatFirebaseAuthError,
  formatIndianPhoneE164,
  resolvePhoneAuthError,
  syncRiderProfileToFirestore,
  type PhoneRecaptchaSession,
  type RecaptchaMode,
} from '../lib/firebase';
import { RiderDeliveryPolicyPage } from './profile/RiderDeliveryPolicyPage';
import { TermsOfServicePage } from './profile/TermsOfServicePage';
import { PrivacyPolicyPage } from './profile/PrivacyPolicyPage';

export interface SignedInRider {
  id: string;
  name: string;
  phone: string;
  kycStatus: string;
  accountStatus?: 'pending' | 'approved' | 'rejected' | 'suspended';
  suspendedReason?: string;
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

type PolicyModalType = 'rider' | 'terms' | 'privacy' | null;

const SEND_OTP_LETTERS = ['S', 'e', 'n', 'd', ' ', 'O', 'T', 'P'] as const;
// Digit count thresholds that progressively switch each visible character of "Send OTP" from grey to black
const SEND_OTP_THRESHOLDS: Record<number, number> = {
  0: 1, // S
  1: 2, // e
  2: 3, // n
  3: 4, // d
  5: 6, // O
  6: 7, // T
  7: 9, // P
};

/**
 * Normalizes manual entry, paste, and browser autofill values:
 * - Strips all non-digits
 * - Removes leading "91" country prefix when autofilled (>10 digits)
 * - Strips any leading "0" characters (e.g. "09876543210" -> "9876543210")
 */
function sanitizeIndianPhoneInput(raw: string): string {
  let digits = raw.replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) {
    digits = digits.slice(2);
  }
  digits = digits.replace(/^0+/, '');
  return digits.slice(0, 10);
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
    sanitizeIndianPhoneInput(initialPhone)
  );
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [resendSeconds, setResendSeconds] = useState<number>(0);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missingDomain, setMissingDomain] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState<boolean>(false);
  const [recaptchaMode, setRecaptchaMode] = useState<RecaptchaMode>('invisible');
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Policy acknowledgments & sequential pink border highlight animation
  const [agreedRiderPolicy, setAgreedRiderPolicy] = useState<boolean>(false);
  const [agreedTermsPrivacy, setAgreedTermsPrivacy] = useState<boolean>(false);
  const [activePolicyModal, setActivePolicyModal] = useState<PolicyModalType>(null);
  const [keyboardLiftPx, setKeyboardLiftPx] = useState<number>(0);
  const [policyAnimStep, setPolicyAnimStep] = useState<1 | 2 | 3 | null>(null);
  const [policyBorderGlow, setPolicyBorderGlow] = useState<boolean>(false);

  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const abortControllerRef = useRef<AbortController | null>(null);
  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const recaptchaSessionRef = useRef<PhoneRecaptchaSession | null>(null);
  const confirmationResultRef = useRef<ConfirmationResult | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const recaptchaRequestIdRef = useRef<number>(0);
  const policyAnimTimersRef = useRef<number[]>([]);

  const clearAuthError = () => {
    setErrorMsg(null);
    setMissingDomain(null);
    setCopiedDomain(false);
  };

  const hideRecaptcha = () => {
    recaptchaSessionRef.current?.hide();
  };

  const resetRecaptcha = (destroySession = false) => {
    const current = recaptchaSessionRef.current;
    if (!current) return;
    if (destroySession) {
      current.destroy();
      recaptchaSessionRef.current = null;
    } else {
      current.reset();
    }
  };

  const handleCopyMissingDomain = async () => {
    if (!missingDomain) return;
    try {
      await navigator.clipboard.writeText(missingDomain);
      setCopiedDomain(true);
      window.setTimeout(() => setCopiedDomain(false), 2000);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  const ensureRecaptchaSession = async (mode: RecaptchaMode): Promise<PhoneRecaptchaSession> => {
    const existing = recaptchaSessionRef.current;
    if (existing && !existing.isDestroyed && existing.mode === mode) {
      existing.reset();
      existing.prepare();
      return existing;
    }

    if (existing) {
      resetRecaptcha(true);
    }

    const requestId = ++recaptchaRequestIdRef.current;
    const session = await createPhoneRecaptchaSession(recaptchaContainerRef.current, {
      hostId: 'smartrun-recaptcha-host-login',
      mode,
      onExpired: () => {
        if (!isMountedRef.current) return;
        setErrorMsg('reCAPTCHA verification expired. Please try sending the OTP again.');
      },
      onError: () => {
        if (!isMountedRef.current) return;
        setErrorMsg('reCAPTCHA could not load. Check your connection or browser blockers and retry.');
      },
    });

    if (!isMountedRef.current || requestId !== recaptchaRequestIdRef.current) {
      session.destroy();
      throw new DOMException('Verification canceled', 'AbortError');
    }

    recaptchaSessionRef.current = session;
    return session;
  };

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setResendSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendSeconds]);

  const clearPolicyAnimation = () => {
    policyAnimTimersRef.current.forEach((id) => window.clearTimeout(id));
    policyAnimTimersRef.current = [];
    setPolicyAnimStep(null);
    setPolicyBorderGlow(false);
  };

  const triggerPolicyAttentionAnimation = () => {
    clearPolicyAnimation();
    // 1 round of sequential 1 -> 2 -> 3 pink border blink, then steady pink border glow
    const timeline: Array<{ delay: number; step: 1 | 2 | 3 | null; glow?: boolean }> = [
      { delay: 0, step: 1 },
      { delay: 250, step: null },
      { delay: 310, step: 2 },
      { delay: 560, step: null },
      { delay: 620, step: 3 },
      { delay: 870, step: null, glow: true },
    ];
    policyAnimTimersRef.current = timeline.map((entry) =>
      window.setTimeout(() => {
        setPolicyAnimStep(entry.step);
        if (entry.glow) {
          setPolicyBorderGlow(true);
        }
      }, entry.delay)
    );
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      recaptchaRequestIdRef.current += 1;
      abortControllerRef.current?.abort();
      hideRecaptcha();
      policyAnimTimersRef.current.forEach((id) => window.clearTimeout(id));
    };
  }, []);

  // Keep fixed yellow brand header undisturbed while lifting curved white panel on mobile soft keyboard open
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const handleViewportResize = () => {
      if (window.innerWidth >= 1024) {
        setKeyboardLiftPx(0);
        return;
      }
      const hiddenBottom = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      if (hiddenBottom > 120) {
        const maxLift = Math.round(window.innerHeight * 0.28);
        setKeyboardLiftPx(Math.min(hiddenBottom, maxLift));
      } else {
        setKeyboardLiftPx(0);
      }
    };
    viewport.addEventListener('resize', handleViewportResize);
    viewport.addEventListener('scroll', handleViewportResize);
    return () => {
      viewport.removeEventListener('resize', handleViewportResize);
      viewport.removeEventListener('scroll', handleViewportResize);
    };
  }, []);

  const handleMobileInputFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    if (typeof window === 'undefined' || window.innerWidth >= 1024) return;
    const target = e.currentTarget;
    window.setTimeout(() => {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 120);
  };

  const isPhoneValid = /^[6-9]\d{9}$/.test(phoneDigits);
  const allAgreed = agreedRiderPolicy && agreedTermsPrivacy;
  const otpCode = otpDigits.join('');
  const isOtpComplete = /^\d{6}$/.test(otpCode);

  useEffect(() => {
    if (allAgreed) {
      clearPolicyAnimation();
    }
  }, [allAgreed]);

  const handleToggleAgreeAll = () => {
    const nextValue = !allAgreed;
    setAgreedRiderPolicy(nextValue);
    setAgreedTermsPrivacy(nextValue);
    if (errorMsg) setErrorMsg(null);
  };

  const getTickCheckboxClasses = (isChecked: boolean, tickNumber: 1 | 2 | 3) => {
    const isBlinking = policyAnimStep === tickNumber;
    if (isChecked) {
      return isBlinking
        ? 'bg-slate-950 border-pink-500 text-[#FACC15] ring-2 ring-pink-400/80 shadow-[0_0_12px_rgba(236,72,153,0.85)] scale-110'
        : 'bg-slate-950 border-slate-950 text-[#FACC15]';
    }
    if (isBlinking) {
      return 'bg-white border-pink-500 text-transparent ring-2 ring-pink-400/80 shadow-[0_0_12px_rgba(236,72,153,0.9)] scale-110';
    }
    if (policyBorderGlow) {
      return 'bg-white border-pink-500 text-transparent shadow-[0_0_8px_rgba(236,72,153,0.65)]';
    }
    return 'bg-white border-slate-400 text-transparent';
  };

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const cleaned = sanitizeIndianPhoneInput(e.target.value);
    setPhoneDigits(cleaned);
    if (errorMsg) setErrorMsg(null);
  };

  const dispatchPhoneOtp = async (isResend: boolean, mode: RecaptchaMode) => {
    const e164Phone = formatIndianPhoneE164(phoneDigits);
    const session = await ensureRecaptchaSession(mode);
    const confirmationResult = await signInWithPhoneNumber(auth, e164Phone, session.verifier);
    confirmationResultRef.current = confirmationResult;
    setRecaptchaMode('invisible');
    setMissingDomain(null);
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

  const handleOtpDispatchError = async (err: unknown, usedMode: RecaptchaMode) => {
    if (err instanceof DOMException && err.name === 'AbortError') return;
    resetRecaptcha(false);
    const resolved = await resolvePhoneAuthError(err, {
      usedVisibleMode: usedMode === 'normal',
    });
    if (!isMountedRef.current) return;
    setMissingDomain(resolved.missingDomain);
    if (resolved.shouldUseVisibleRecaptcha) {
      resetRecaptcha(true);
      setRecaptchaMode('normal');
    }
    setErrorMsg(resolved.message);
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!isPhoneValid) {
      setMissingDomain(null);
      setErrorMsg('Enter a valid 10-digit mobile number starting with 6–9.');
      return;
    }

    if (!allAgreed) {
      setMissingDomain(null);
      setErrorMsg('Agree to our policy.');
      triggerPolicyAttentionAnimation();
      return;
    }

    clearAuthError();
    setInfoMsg(null);
    setIsSubmitting(true);

    const activeMode = recaptchaMode;
    try {
      await dispatchPhoneOtp(false, activeMode);
    } catch (err) {
      await handleOtpDispatchError(err, activeMode);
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
    clearAuthError();
    setInfoMsg(null);
    setIsSubmitting(true);

    const activeMode = recaptchaMode;
    try {
      await dispatchPhoneOtp(true, activeMode);
    } catch (err) {
      await handleOtpDispatchError(err, activeMode);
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

      await syncRiderProfileToFirestore(firebaseUser).catch(() => {});

      try {
        const result = await riderApi.loginWithFirebaseToken(idToken);
        onLoginSuccess({
          id: result.partner.id,
          name: result.partner.name,
          phone: formatDisplayPhone(result.partner.phone),
          kycStatus: result.partner.kyc_status,
          accountStatus: result.partner.account_status,
          suspendedReason: result.partner.suspended_reason ?? undefined,
          email: result.partner.email ?? undefined,
          address: result.partner.address ?? undefined,
        });
        return;
      } catch (apiErr) {
        await signOut(auth).catch(() => {});
        if (apiErr instanceof ApiError) {
          if (apiErr.status === 503) {
            setErrorMsg(
              'Partner verification service is currently unavailable. Please contact support or try again shortly.'
            );
            return;
          }
          setErrorMsg(apiErr.message);
          return;
        }
        setErrorMsg('Unable to verify your partner account right now. Check your connection and try again.');
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-[100dvh] w-full bg-[#FACC15] lg:bg-white text-slate-900 flex flex-col lg:grid lg:grid-cols-12 font-sans overflow-x-hidden">
      {/* Large Screen Cross-Diagonal Yellow & White Background Split */}
      <div
        aria-hidden="true"
        className="hidden lg:block pointer-events-none fixed inset-0 bg-[#FACC15] z-0"
        style={{ clipPath: 'polygon(0 0, 56% 0, 38% 100%, 0 100%)' }}
      />

      {/* TOP YELLOW HALF (Fixed on Mobile) / LEFT DIAGONAL YELLOW PANEL (Large Screens) */}
      <section className="fixed top-0 inset-x-0 h-[42svh] z-10 bg-[#FACC15] flex flex-col justify-between px-5 pt-4 pb-10 lg:static lg:h-auto lg:min-h-screen lg:col-span-5 lg:bg-transparent lg:p-10">
        {/* Top controls bar on mobile; Desktop Back button on left */}
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={
              step === 'otp'
                ? () => {
                    setStep('phone');
                    setErrorMsg(null);
                    setInfoMsg(null);
                  }
                : onBack
            }
            aria-label="Back"
            className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-slate-950 hover:text-black transition cursor-pointer"
          >
            <ChevronLeft className="w-6 h-6 stroke-[2.4]" />
          </button>

          <button
            type="button"
            onClick={onOpenSupport}
            className="lg:hidden min-h-[44px] px-2.5 flex items-center gap-1.5 text-xs font-bold text-slate-950 hover:text-black transition cursor-pointer"
          >
            <Headphones className="w-4 h-4" />
            <span>Help</span>
          </button>
        </div>

        {/* Yellow Section Brand Lockup: Starting Logo + "SmartRun Rider" in Baloo font with neon text glow behind */}
        <div className="my-auto flex flex-col items-center lg:items-start text-center lg:text-left py-4 lg:pr-12">
          <div className="flex items-center gap-3.5 sm:gap-4">
            {/* Rider Logo at start next to name */}
            <div className="relative w-12 h-12 sm:w-14 sm:h-14 rounded-2xl bg-slate-950 text-[#FACC15] flex items-center justify-center shrink-0 shadow-[0_0_24px_rgba(255,255,255,0.85)] ring-2 ring-white/80">
              <Bike className="w-6 h-6 sm:w-7 sm:h-7 stroke-[2.3]" />
            </div>

            {/* Baloo Font with Glowing Neon Text Layer in Background */}
            <div className="relative inline-block leading-none">
              <span
                aria-hidden="true"
                className="absolute inset-0 select-none pointer-events-none text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white blur-[6px] opacity-95"
                style={{
                  fontFamily: "'Baloo 2', 'Plus Jakarta Sans', sans-serif",
                  textShadow:
                    '0 0 10px #FFFFFF, 0 0 22px #22D3EE, 0 0 38px #FFFFFF, 0 0 54px #38BDF8',
                }}
              >
                SmartRun Rider
              </span>
              <span
                className="relative z-10 block text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-slate-950"
                style={{
                  fontFamily: "'Baloo 2', 'Plus Jakarta Sans', sans-serif",
                  textShadow:
                    '0 0 12px rgba(255,255,255,0.95), 0 0 24px rgba(34,211,238,0.65)',
                }}
              >
                SmartRun Rider
              </span>
            </div>
          </div>
        </div>

        <div className="hidden lg:block h-6" />
      </section>

      {/* BOTTOM WHITE HALF (Mobile with curved top ends, moves up over fixed yellow when keyboard opens) / RIGHT DIAGONAL WHITE PANEL (Large Screens) */}
      <div
        style={
          keyboardLiftPx > 0
            ? { transform: `translateY(-${keyboardLiftPx}px)` }
            : undefined
        }
        className="relative z-20 mt-[calc(42svh-28px)] min-h-[calc(58dvh+28px)] flex-1 flex flex-col justify-between bg-white rounded-t-[32px] pt-3 shadow-[0_-6px_24px_rgba(0,0,0,0.08)] transition-transform duration-200 ease-out lg:mt-0 lg:min-h-0 lg:pt-0 lg:col-span-7 lg:rounded-none lg:shadow-none lg:bg-transparent lg:transform-none"
      >
        {/* Desktop top-right Help trigger */}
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

        {/* Form Content */}
        <main className="flex-1 w-full max-w-md mx-auto px-6 pt-5 pb-4 lg:py-8 flex flex-col justify-start lg:justify-center">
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
                {/* Mobile Number Field — Horizontal Underline Only */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="rider-phone-input"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    Mobile Number
                  </label>
                  <div
                    className={`flex items-center h-12 border-0 border-b-2 rounded-none bg-transparent transition-colors ${
                      errorMsg && !isPhoneValid
                        ? 'border-red-500 focus-within:border-red-600'
                        : 'border-slate-300 focus-within:border-slate-950'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 pr-3 mr-3 border-r border-slate-300 text-sm font-bold text-slate-900 select-none shrink-0">
                      <Phone className="w-4 h-4 text-slate-700" />
                      <span className="font-mono tabular-nums">+91</span>
                    </div>
                    <input
                      id="rider-phone-input"
                      type="tel"
                      inputMode="numeric"
                      autoComplete="tel-national"
                      placeholder="Enter 10-digit mobile number"
                      value={phoneDigits}
                      onChange={handlePhoneChange}
                      onFocus={handleMobileInputFocus}
                      maxLength={15}
                      className="flex-1 h-full text-base font-mono tabular-nums font-semibold text-slate-950 placeholder:text-slate-400 placeholder:font-sans placeholder:text-sm bg-transparent focus:outline-none tracking-wider"
                    />
                  </div>
                </div>

                {/* Inline Error Feedback */}
                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <div className="space-y-2 min-w-0">
                      <span className="block break-words">{errorMsg}</span>
                      {missingDomain && (
                        <button
                          type="button"
                          onClick={handleCopyMissingDomain}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-800 hover:bg-red-100/70 text-[11px] font-semibold transition cursor-pointer"
                        >
                          <span>{copiedDomain ? 'Copied domain' : `Copy ${missingDomain}`}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Progressive Send OTP CTA:
                    Starts grey; letters of "Send OTP" turn black one by one as user types digits;
                    entire button transitions to active color when 10 valid digits are entered. */}
                <button
                  type="submit"
                  disabled={!isPhoneValid || isSubmitting}
                  className={`w-full min-h-[48px] px-5 py-3 rounded-xl font-bold text-sm flex items-center justify-center gap-2 transition-all duration-200 active:scale-[0.99] cursor-pointer disabled:cursor-not-allowed ${
                    isPhoneValid
                      ? 'bg-[#FACC15] hover:bg-[#EAB308] text-slate-950 shadow-sm border border-[#EAB308]'
                      : 'bg-slate-200 border border-slate-200'
                  }`}
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-slate-950" />
                      <span className="text-slate-950">Sending OTP...</span>
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center tracking-wide">
                        {SEND_OTP_LETTERS.map((char, idx) => {
                          if (char === ' ') {
                            return (
                              <span key={idx} className="w-1.5 inline-block">
                                &nbsp;
                              </span>
                            );
                          }
                          const threshold = SEND_OTP_THRESHOLDS[idx] ?? 10;
                          const isBlack = isPhoneValid || phoneDigits.length >= threshold;
                          return (
                            <span
                              key={idx}
                              className={`transition-colors duration-150 ${
                                isBlack ? 'text-slate-950' : 'text-slate-400'
                              }`}
                            >
                              {char}
                            </span>
                          );
                        })}
                      </span>
                      <ArrowRight
                        className={`w-4 h-4 transition-colors duration-150 ${
                          isPhoneValid || phoneDigits.length >= 9
                            ? 'text-slate-950'
                            : 'text-slate-400'
                        }`}
                      />
                    </>
                  )}
                </button>

                {/* Three Acknowledgment Lines */}
                <div className="space-y-2.5 pt-1 text-xs text-slate-700">
                  {/* Line 1: Agree All */}
                  <div className="flex items-center gap-2.5 select-none min-h-[28px]">
                    <button
                      type="button"
                      role="checkbox"
                      aria-label="Agree All"
                      aria-checked={allAgreed}
                      onClick={handleToggleAgreeAll}
                      className={`w-4 h-4 rounded flex items-center justify-center border transition-all duration-150 shrink-0 cursor-pointer ${getTickCheckboxClasses(allAgreed, 1)}`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleAgreeAll}
                      className="font-semibold text-slate-900 text-left cursor-pointer"
                    >
                      Agree All
                    </button>
                  </div>

                  {/* Line 2: Agree to Rider Policy */}
                  <div className="flex items-center gap-2.5 min-h-[28px]">
                    <button
                      type="button"
                      role="checkbox"
                      aria-label="Agree to Rider Policy"
                      aria-checked={agreedRiderPolicy}
                      onClick={() => {
                        setAgreedRiderPolicy((prev) => !prev);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      className={`w-4 h-4 rounded flex items-center justify-center border transition-all duration-150 shrink-0 cursor-pointer ${getTickCheckboxClasses(agreedRiderPolicy, 2)}`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </button>
                    <span className="text-slate-700 leading-snug">
                      Agree to{' '}
                      <button
                        type="button"
                        onClick={() => setActivePolicyModal('rider')}
                        className="font-semibold text-slate-950 underline underline-offset-2 hover:text-slate-700 cursor-pointer"
                      >
                        Rider Policy
                      </button>
                    </span>
                  </div>

                  {/* Line 3: Agree to our Terms of Service and Privacy Policy */}
                  <div className="flex items-start gap-2.5 min-h-[28px]">
                    <button
                      type="button"
                      role="checkbox"
                      aria-label="Agree to our Terms of Service and Privacy Policy"
                      aria-checked={agreedTermsPrivacy}
                      onClick={() => {
                        setAgreedTermsPrivacy((prev) => !prev);
                        if (errorMsg) setErrorMsg(null);
                      }}
                      className={`mt-0.5 w-4 h-4 rounded flex items-center justify-center border transition-all duration-150 shrink-0 cursor-pointer ${getTickCheckboxClasses(agreedTermsPrivacy, 3)}`}
                    >
                      <Check className="w-3 h-3 stroke-[3]" />
                    </button>
                    <span className="text-slate-700 leading-snug">
                      Agree to our{' '}
                      <button
                        type="button"
                        onClick={() => setActivePolicyModal('terms')}
                        className="font-semibold text-slate-950 underline underline-offset-2 hover:text-slate-700 cursor-pointer"
                      >
                        Terms of Service
                      </button>{' '}
                      and{' '}
                      <button
                        type="button"
                        onClick={() => setActivePolicyModal('privacy')}
                        className="font-semibold text-slate-950 underline underline-offset-2 hover:text-slate-700 cursor-pointer"
                      >
                        Privacy Policy
                      </button>
                    </span>
                  </div>
                </div>

                {/* Registration Line after Acknowledgments */}
                <div className="pt-2 border-t border-slate-100 text-center text-xs text-slate-600">
                  <span>Not registered yet? </span>
                  {onOpenRegister && (
                    <button
                      type="button"
                      onClick={onOpenRegister}
                      className="font-bold text-slate-950 underline underline-offset-2 hover:text-slate-700 cursor-pointer"
                    >
                      Register as Partner
                    </button>
                  )}
                </div>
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
                  <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-950 text-balance">
                    Verify Your Number
                  </h1>
                  <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-sm text-slate-600">
                    <span>Enter the 6-digit code sent to</span>
                    <span className="font-mono tabular-nums font-bold text-slate-950">
                      {maskPhoneDisplay(phoneDigits)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setStep('phone');
                        setErrorMsg(null);
                        setInfoMsg(null);
                      }}
                      className="text-xs font-bold text-slate-950 underline underline-offset-2 hover:text-slate-700 cursor-pointer"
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
                        onFocus={handleMobileInputFocus}
                        className={`w-full h-13 sm:h-14 text-center text-lg font-mono tabular-nums font-bold rounded-xl border bg-white text-slate-950 transition-colors focus:outline-none focus:ring-2 focus:ring-yellow-400/50 ${
                          errorMsg
                            ? 'border-red-400 focus:border-red-500'
                            : digit
                              ? 'border-slate-950 bg-yellow-50/50'
                              : 'border-slate-300 focus:border-slate-950'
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
                        className="inline-flex items-center gap-1 font-bold text-slate-950 underline underline-offset-2 hover:text-slate-700 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Resend OTP</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Info / Error Banners */}
                {infoMsg && !errorMsg && (
                  <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                    <span>{infoMsg}</span>
                  </div>
                )}

                {errorMsg && (
                  <div
                    role="alert"
                    className="flex items-start gap-2.5 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                    <div className="space-y-2 min-w-0">
                      <span className="block break-words">{errorMsg}</span>
                      {missingDomain && (
                        <button
                          type="button"
                          onClick={handleCopyMissingDomain}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-800 hover:bg-red-100/70 text-[11px] font-semibold transition cursor-pointer"
                        >
                          <span>{copiedDomain ? 'Copied domain' : `Copy ${missingDomain}`}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Verify & Sign In CTA */}
                <button
                  type="submit"
                  disabled={!isOtpComplete || isSubmitting}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:bg-slate-200 disabled:text-slate-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition active:scale-[0.99] cursor-pointer disabled:cursor-not-allowed shadow-xs"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying...</span>
                    </>
                  ) : (
                    <span>Verify &amp; Sign In</span>
                  )}
                </button>
              </motion.form>
            )}
          </AnimatePresence>
        </main>

        {/* Centered Company Copyright Footer */}
        <footer className="w-full max-w-md mx-auto px-6 pb-6 pt-3 flex items-center justify-center text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <Copyright className="w-3.5 h-3.5 shrink-0" />
            <span>2026 SmartRun Material Pvt. Ltd.</span>
          </span>
        </footer>
      </div>

      {/* Inline Policy Viewer Modal (preserves form state when inspecting policies) */}
      <AnimatePresence>
        {activePolicyModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
            onClick={() => setActivePolicyModal(null)}
          >
            <motion.div
              initial={{ y: 24, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 24, opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:max-w-xl max-h-[82vh] bg-slate-50 rounded-t-3xl sm:rounded-2xl shadow-xl flex flex-col overflow-hidden"
            >
              <div className="bg-white border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-950">
                  {activePolicyModal === 'rider'
                    ? 'Rider Policy / Delivery Policy'
                    : activePolicyModal === 'terms'
                      ? 'Terms of Service'
                      : 'Privacy Policy'}
                </h2>
                <button
                  type="button"
                  onClick={() => setActivePolicyModal(null)}
                  aria-label="Close policy modal"
                  className="p-2 rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="overflow-y-auto p-4 sm:p-5">
                {activePolicyModal === 'rider' && (
                  <RiderDeliveryPolicyPage
                    onOpenSupport={() => {
                      setActivePolicyModal(null);
                      onOpenSupport();
                    }}
                  />
                )}
                {activePolicyModal === 'terms' && <TermsOfServicePage />}
                {activePolicyModal === 'privacy' && <PrivacyPolicyPage />}
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <div
        id="login-recaptcha-container"
        ref={recaptchaContainerRef}
        className="hidden"
        aria-hidden="true"
      />
    </div>
  );
}
