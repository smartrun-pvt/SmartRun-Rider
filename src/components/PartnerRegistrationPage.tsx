import React, { useState, useRef, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronLeft,
  Headphones,
  User,
  Phone,
  Mail,
  Upload,
  CheckCircle2,
  Bike,
  Building2,
  Clock,
  AlertCircle,
  Loader2,
  Copyright,
  RotateCcw,
  FileCheck2,
  ArrowRight,
} from 'lucide-react';
import {
  signInWithPhoneNumber,
  type ConfirmationResult,
} from 'firebase/auth';
import { riderApi, ApiError } from '../lib/apiClient';
import {
  auth,
  createPhoneRecaptchaSession,
  formatFirebaseAuthError,
  formatIndianPhoneE164,
  resolvePhoneAuthError,
  syncRiderProfileToFirestore,
  type PhoneRecaptchaSession,
  type RecaptchaMode,
} from '../lib/firebase';
import { resolveApprovalBranch, type ApprovalStatus } from '../lib/deliveryWorkflow';

export interface PartnerRegistrationRecord {
  applicationId: string;
  fullName: string;
  phone: string;
  email: string;
  address?: string;
  emergencyContactName?: string;
  emergencyContactPhone?: string;
  hubZone?: 'kolkata_salt_lake' | 'kolkata_new_town' | 'kolkata_park_street' | 'howrah';
  dlNumber?: string;
  dlExpiry?: string;
  vehicleType: 'bike' | 'scooter' | 'ev' | 'three_wheeler';
  vehicleNumber: string;
  documents: {
    aadhaarFile: string;
    panFile: string;
    licenseFile: string;
    rcFile?: string;
    insuranceFile?: string;
  };
  payoutMethod?: 'bank' | 'upi';
  bankAccountHolder: string;
  bankAccountMasked: string;
  bankIfsc: string;
  kycStatus: 'pending' | 'verified' | 'rejected';
  submittedAt: string;
}

interface PartnerRegistrationPageProps {
  onBackToLogin: () => void;
  onComplete: (record: PartnerRegistrationRecord) => void;
  onOpenSupport: () => void;
  onEnterDashboard?: () => void;
}

type RegistrationStep = 'details' | 'otp' | 'documents' | 'vehicle' | 'bank' | 'verification';

const STEP_ORDER: RegistrationStep[] = [
  'details',
  'otp',
  'documents',
  'vehicle',
  'bank',
  'verification',
];

const STEP_LABELS: Record<RegistrationStep, string> = {
  details: 'Basic Details',
  otp: 'Verify Mobile',
  documents: 'Documents',
  vehicle: 'Vehicle',
  bank: 'Bank Account',
  verification: 'Verification',
};

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

function maskPhone(tenDigits: string): string {
  if (tenDigits.length !== 10) return `+91 ${tenDigits}`;
  return `+91 ${tenDigits.slice(0, 2)}••••${tenDigits.slice(6)}`;
}

function maskBankAccount(accountNumber: string): string {
  const digits = accountNumber.replace(/\D/g, '');
  if (digits.length < 4) return '••••';
  return `•••• •••• ${digits.slice(-4)}`;
}

function sanitizeFileName(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._\-\s]/g, '').trim();
  return cleaned.slice(0, 100) || 'document.pdf';
}

export function PartnerRegistrationPage({
  onBackToLogin,
  onComplete,
  onOpenSupport,
  onEnterDashboard,
}: PartnerRegistrationPageProps) {
  const [step, setStep] = useState<RegistrationStep>('details');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [isCheckingStatus, setIsCheckingStatus] = useState<boolean>(false);
  const [statusCheckMessage, setStatusCheckMessage] = useState<string | null>(null);

  // Step 1: Name, Mobile, Email & Onboarding Details
  const [fullName, setFullName] = useState<string>('');
  const [phoneDigits, setPhoneDigits] = useState<string>('');
  const [email, setEmail] = useState<string>('');
  const [address, setAddress] = useState<string>('');
  const [emergencyContactName, setEmergencyContactName] = useState<string>('');
  const [emergencyContactPhone, setEmergencyContactPhone] = useState<string>('');
  const [hubZone, setHubZone] = useState<'kolkata_salt_lake' | 'kolkata_new_town' | 'kolkata_park_street' | 'howrah'>('kolkata_salt_lake');

  // Step 2: Mobile OTP
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [resendSeconds, setResendSeconds] = useState<number>(0);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const verifiedIdTokenRef = useRef<string | null>(null);

  // Step 3: Documents (filename + real File object for signed upload)
  const [aadhaarFile, setAadhaarFile] = useState<string>('');
  const [panFile, setPanFile] = useState<string>('');
  const [licenseFile, setLicenseFile] = useState<string>('');
  const [rcFile, setRcFile] = useState<string>('');
  const [insuranceFile, setInsuranceFile] = useState<string>('');
  const [profilePhotoFile, setProfilePhotoFile] = useState<string>('');
  const docFilesRef = useRef<Partial<Record<'aadhaar' | 'pan' | 'driving_license' | 'vehicle_rc' | 'vehicle_insurance' | 'profile_photo', File>>>({});

  // Step 4: Vehicle & DL Details
  const [vehicleType, setVehicleType] = useState<'bike' | 'scooter' | 'ev' | 'three_wheeler'>('bike');
  const [vehicleNumber, setVehicleNumber] = useState<string>('');
  const [dlNumber, setDlNumber] = useState<string>('');
  const [dlExpiry, setDlExpiry] = useState<string>('');

  // Step 5: Payout Details (Bank Account or UPI)
  const [payoutMethod, setPayoutMethod] = useState<'bank' | 'upi'>('bank');
  const [bankAccountHolder, setBankAccountHolder] = useState<string>('');
  const [bankAccountNumber, setBankAccountNumber] = useState<string>('');
  const [confirmAccountNumber, setConfirmAccountNumber] = useState<string>('');
  const [bankIfsc, setBankIfsc] = useState<string>('');
  const [upiId, setUpiId] = useState<string>('');

  // Step 6: Submitted Application State
  const [submittedRecord, setSubmittedRecord] = useState<PartnerRegistrationRecord | null>(null);
  const [missingDomain, setMissingDomain] = useState<string | null>(null);
  const [copiedDomain, setCopiedDomain] = useState<boolean>(false);
  const [recaptchaMode, setRecaptchaMode] = useState<RecaptchaMode>('invisible');
  const abortControllerRef = useRef<AbortController | null>(null);
  const recaptchaContainerRef = useRef<HTMLDivElement | null>(null);
  const recaptchaSessionRef = useRef<PhoneRecaptchaSession | null>(null);
  const confirmationResultRef = useRef<ConfirmationResult | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const recaptchaRequestIdRef = useRef<number>(0);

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
      hostId: 'smartrun-recaptcha-host-register',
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

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      recaptchaRequestIdRef.current += 1;
      abortControllerRef.current?.abort();
      hideRecaptcha();
    };
  }, []);

  const currentStepIndex = STEP_ORDER.indexOf(step);

  const handleBackNavigation = () => {
    setErrorMsg(null);
    if (step === 'details' || step === 'verification') {
      onBackToLogin();
      return;
    }
    const prevStep = STEP_ORDER[Math.max(0, currentStepIndex - 1)];
    setStep(prevStep);
  };

  const dispatchRegistrationOtp = async (mode: RecaptchaMode) => {
    const e164Phone = formatIndianPhoneE164(phoneDigits);
    const session = await ensureRecaptchaSession(mode);
    const confirmationResult = await signInWithPhoneNumber(auth, e164Phone, session.verifier);
    confirmationResultRef.current = confirmationResult;
    setRecaptchaMode('invisible');
    setMissingDomain(null);
    setOtpDigits(['', '', '', '', '', '']);
    setResendSeconds(30);
    setStep('otp');
    window.setTimeout(() => otpInputRefs.current[0]?.focus(), 100);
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

  const handleDetailsNext = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (trimmedName.length < 2) {
      setMissingDomain(null);
      setErrorMsg('Enter your full name as shown on your ID.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(phoneDigits)) {
      setMissingDomain(null);
      setErrorMsg('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setMissingDomain(null);
      setErrorMsg('Enter a valid email address.');
      return;
    }

    clearAuthError();
    setIsSubmitting(true);
    const activeMode = recaptchaMode;
    try {
      await dispatchRegistrationOtp(activeMode);
    } catch (err) {
      await handleOtpDispatchError(err, activeMode);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResendRegistrationOtp = async () => {
    if (resendSeconds > 0 || isSubmitting) return;
    clearAuthError();
    setIsSubmitting(true);
    const activeMode = recaptchaMode;
    try {
      await dispatchRegistrationOtp(activeMode);
    } catch (err) {
      await handleOtpDispatchError(err, activeMode);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOtpChange = (index: number, raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '');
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
      setOtpDigits((prev) => prev.map((_, i) => sliced[i] ?? ''));
      otpInputRefs.current[Math.min(sliced.length, 5)]?.focus();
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
    }
  };

  const handleVerifyOtpNext = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    const code = otpDigits.join('');
    if (!/^\d{6}$/.test(code)) {
      setErrorMsg('Enter the complete 6-digit OTP code.');
      return;
    }
    if (!confirmationResultRef.current) {
      setErrorMsg('OTP session expired. Please request a new code.');
      setStep('details');
      return;
    }

    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const credential = await confirmationResultRef.current.confirm(code);
      verifiedIdTokenRef.current = await credential.user.getIdToken();
      await syncRiderProfileToFirestore(credential.user, fullName.trim());
      setStep('documents');
    } catch (err) {
      setErrorMsg(formatFirebaseAuthError(err));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleFilePick = (
    docType: 'aadhaar' | 'pan' | 'driving_license' | 'vehicle_rc' | 'vehicle_insurance' | 'profile_photo',
    setter: React.Dispatch<React.SetStateAction<string>>,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (docType === 'profile_photo' && !file.type.startsWith('image/')) {
      setErrorMsg('Profile photo must be a JPG, PNG, or WebP image.');
      return;
    }
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setErrorMsg('Only JPG, PNG, WebP, or PDF documents are accepted.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg('Each document must be smaller than 5 MB.');
      return;
    }
    setErrorMsg(null);
    docFilesRef.current[docType] = file;
    setter(sanitizeFileName(file.name));
  };

  const handleDocumentsNext = (e: React.FormEvent) => {
    e.preventDefault();
    if (!aadhaarFile || !panFile || !licenseFile) {
      setErrorMsg('Upload Aadhaar Card, PAN Card, and Driving License to continue.');
      return;
    }
    setErrorMsg(null);
    setStep('vehicle');
  };

  const handleVehicleNext = (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedReg = vehicleNumber.trim().toUpperCase().replace(/[\s-]/g, '');
    if (!/^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$/.test(normalizedReg)) {
      setErrorMsg('Enter a valid Indian vehicle number (e.g. WB02AB1234).');
      return;
    }
    setVehicleNumber(normalizedReg);
    if (!bankAccountHolder.trim()) {
      setBankAccountHolder(fullName.trim());
    }
    setErrorMsg(null);
    setStep('bank');
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const holder = bankAccountHolder.trim();
    const accNum = bankAccountNumber.replace(/\D/g, '');
    const confirmNum = confirmAccountNumber.replace(/\D/g, '');
    const ifsc = bankIfsc.trim().toUpperCase();
    const normalizedUpi = upiId.trim().toLowerCase();

    if (holder.length < 2) {
      setErrorMsg('Enter the account holder name.');
      return;
    }
    if (payoutMethod === 'upi') {
      if (!/^[a-z0-9._-]{2,256}@[a-z]{2,64}$/.test(normalizedUpi)) {
        setErrorMsg('Enter a valid UPI ID (e.g. name@okaxis).');
        return;
      }
    } else {
      if (!/^\d{9,18}$/.test(accNum)) {
        setErrorMsg('Account number must be between 9 and 18 digits.');
        return;
      }
      if (accNum !== confirmNum) {
        setErrorMsg('Account numbers do not match.');
        return;
      }
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
        setErrorMsg('Enter a valid 11-character IFSC code (e.g. HDFC0001234).');
        return;
      }
    }

    setErrorMsg(null);
    setIsSubmitting(true);
    abortControllerRef.current?.abort();
    abortControllerRef.current = new AbortController();

    const uploadSingleDoc = async (
      docType: 'aadhaar' | 'pan' | 'driving_license' | 'vehicle_rc' | 'vehicle_insurance' | 'profile_photo'
    ): Promise<{ key?: string; mime?: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; size?: number }> => {
      const file = docFilesRef.current[docType];
      const idToken = verifiedIdTokenRef.current ?? undefined;
      if (!file || !idToken) return {};
      const mimeType = file.type as 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
      try {
        const signed = await riderApi.getKycUploadUrl({
          docType,
          mimeType,
          fileSizeBytes: file.size,
          idToken,
        });
        const putRes = await fetch(signed.uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          body: file,
        });
        if (!putRes.ok) {
          throw new Error(`Upload failed (${putRes.status})`);
        }
        return { key: signed.storageKey, mime: mimeType, size: file.size };
      } catch (uploadErr) {
        // Re-throw real failures; only skip upload gracefully if storage returns 503 (unconfigured preview)
        if (uploadErr instanceof ApiError && uploadErr.status === 503) {
          return { mime: mimeType, size: file.size };
        }
        throw uploadErr;
      }
    };

    try {
      const [aadhaarUp, panUp, licenseUp, rcUp, insUp, photoUp] = await Promise.all([
        uploadSingleDoc('aadhaar'),
        uploadSingleDoc('pan'),
        uploadSingleDoc('driving_license'),
        uploadSingleDoc('vehicle_rc'),
        uploadSingleDoc('vehicle_insurance'),
        uploadSingleDoc('profile_photo'),
      ]);

      const formattedPhone = `+91 ${phoneDigits.slice(0, 5)} ${phoneDigits.slice(5)}`;
      const cleanEmergencyPhone = emergencyContactPhone.replace(/\D/g, '').slice(-10);
      const payload = {
        fullName: fullName.trim(),
        phone: `+91${phoneDigits}`,
        email: email.trim().toLowerCase(),
        ...(address.trim().length >= 5 ? { address: address.trim() } : {}),
        ...(emergencyContactName.trim().length >= 2
          ? { emergencyContactName: emergencyContactName.trim() }
          : {}),
        ...(/^[6-9]\d{9}$/.test(cleanEmergencyPhone)
          ? { emergencyContactPhone: `+91${cleanEmergencyPhone}` }
          : {}),
        hubZone,
        ...(dlNumber.trim() ? { dlNumber: dlNumber.trim().toUpperCase() } : {}),
        ...(dlExpiry ? { dlExpiry } : {}),
        ...(photoUp.key ? { profilePhotoKey: photoUp.key } : {}),
        vehicleType,
        vehicleNumber,
        documents: {
          aadhaarFile,
          panFile,
          licenseFile,
          ...(rcFile ? { rcFile } : {}),
          ...(insuranceFile ? { insuranceFile } : {}),
          ...(aadhaarUp.key ? { aadhaarKey: aadhaarUp.key } : {}),
          ...(panUp.key ? { panKey: panUp.key } : {}),
          ...(licenseUp.key ? { licenseKey: licenseUp.key } : {}),
          ...(rcUp.key ? { rcKey: rcUp.key } : {}),
          ...(insUp.key ? { insuranceKey: insUp.key } : {}),
          ...(aadhaarUp.mime ? { aadhaarMime: aadhaarUp.mime } : {}),
          ...(panUp.mime ? { panMime: panUp.mime } : {}),
          ...(licenseUp.mime ? { licenseMime: licenseUp.mime } : {}),
          ...(aadhaarUp.size ? { aadhaarSize: aadhaarUp.size } : {}),
          ...(panUp.size ? { panSize: panUp.size } : {}),
          ...(licenseUp.size ? { licenseSize: licenseUp.size } : {}),
        },
        payoutMethod,
        bankAccountHolder: holder,
        ...(payoutMethod === 'upi'
          ? { upiId: normalizedUpi }
          : { bankAccountNumber: accNum, bankIfsc: ifsc }),
      };

      const res = await riderApi.registerPartner(payload, abortControllerRef.current.signal);
      const maskedPayout =
        res.payoutMasked ??
        (payoutMethod === 'upi'
          ? `${normalizedUpi.slice(0, 2)}***@${normalizedUpi.split('@')[1]}`
          : maskBankAccount(accNum));

      const record: PartnerRegistrationRecord = {
        applicationId: res.applicationId,
        fullName: payload.fullName,
        phone: formattedPhone,
        email: payload.email,
        address: payload.address,
        emergencyContactName: payload.emergencyContactName,
        emergencyContactPhone: payload.emergencyContactPhone,
        hubZone,
        dlNumber: payload.dlNumber,
        dlExpiry: payload.dlExpiry,
        vehicleType,
        vehicleNumber,
        documents: {
          aadhaarFile,
          panFile,
          licenseFile,
          ...(rcFile ? { rcFile } : {}),
          ...(insuranceFile ? { insuranceFile } : {}),
        },
        payoutMethod,
        bankAccountHolder: holder,
        bankAccountMasked: maskedPayout,
        bankIfsc: payoutMethod === 'bank' ? ifsc : 'UPI',
        kycStatus: 'pending',
        submittedAt: res.submittedAt,
      };

      setSubmittedRecord(record);
      onComplete(record);
      setStep('verification');
    } catch (apiErr) {
      if (apiErr instanceof DOMException && apiErr.name === 'AbortError') return;
      if (apiErr instanceof ApiError) {
        setErrorMsg(
          apiErr.status === 503
            ? 'Partner registration backend is currently unavailable. Please try again later.'
            : apiErr.message
        );
        return;
      }
      setErrorMsg('Unable to submit your application right now. Check your connection and try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-white text-slate-900 flex flex-col font-sans">
      {/* Sticky Top Header */}
      <header className="w-full max-w-lg mx-auto px-5 pt-4 pb-2 flex items-center justify-between">
        <button
          type="button"
          onClick={handleBackNavigation}
          aria-label="Back"
          className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-slate-900 hover:text-black transition cursor-pointer"
        >
          <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
        </button>

        <span className="text-xs font-semibold text-slate-500 font-mono tabular-nums">
          Step {currentStepIndex + 1} of {STEP_ORDER.length} · {STEP_LABELS[step]}
        </span>

        <button
          type="button"
          onClick={onOpenSupport}
          className="min-h-[44px] px-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition cursor-pointer"
        >
          <Headphones className="w-4 h-4" />
          <span>Help</span>
        </button>
      </header>

      {/* Progress Bar */}
      <div className="w-full max-w-lg mx-auto px-6 pb-2">
        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full bg-emerald-600 rounded-full transition-all duration-300"
            style={{ width: `${((currentStepIndex + 1) / STEP_ORDER.length) * 100}%` }}
          />
        </div>
      </div>

      {/* Step Content */}
      <main className="flex-1 w-full max-w-lg mx-auto px-6 py-5 flex flex-col justify-center">
        <AnimatePresence mode="wait">
          {step === 'details' && (
            <motion.form
              key="reg-details"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16 }}
              onSubmit={handleDetailsNext}
              noValidate
              className="space-y-5"
            >
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                  Partner Registration
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Enter your name, mobile number, and email to begin onboarding.
                </p>
              </div>

              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="reg-name" className="block text-xs font-semibold text-slate-700">
                    Full Name
                  </label>
                  <div className="flex items-center h-12 rounded-xl border border-slate-300 px-3.5 gap-2.5 focus-within:border-emerald-600">
                    <User className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      id="reg-name"
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Arjun Sharma"
                      maxLength={100}
                      className="flex-1 h-full text-sm text-slate-950 bg-transparent focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="reg-phone" className="block text-xs font-semibold text-slate-700">
                    Mobile Number
                  </label>
                  <div className="flex items-center h-12 rounded-xl border border-slate-300 focus-within:border-emerald-600">
                    <div className="flex items-center gap-1.5 pl-3.5 pr-3 h-full border-r border-slate-200 text-xs font-semibold text-slate-700 font-mono">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span>+91</span>
                    </div>
                    <input
                      id="reg-phone"
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      value={phoneDigits}
                      onChange={(e) => setPhoneDigits(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="9876543210"
                      className="flex-1 h-full px-3.5 text-sm font-mono tabular-nums text-slate-950 bg-transparent focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="reg-email" className="block text-xs font-semibold text-slate-700">
                    Email Address
                  </label>
                  <div className="flex items-center h-12 rounded-xl border border-slate-300 px-3.5 gap-2.5 focus-within:border-emerald-600">
                    <Mail className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      id="reg-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="arjun.sharma@smartrun.in"
                      maxLength={160}
                      className="flex-1 h-full text-sm text-slate-950 bg-transparent focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="reg-address" className="block text-xs font-semibold text-slate-700">
                    Residential Address <span className="text-slate-400 font-normal">(Optional)</span>
                  </label>
                  <input
                    id="reg-address"
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Sector V, Salt Lake, Kolkata"
                    maxLength={300}
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-sm text-slate-950 focus:outline-none focus:border-emerald-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="reg-hub-zone" className="block text-xs font-semibold text-slate-700">
                    Preferred Kolkata Hub Zone
                  </label>
                  <select
                    id="reg-hub-zone"
                    value={hubZone}
                    onChange={(e) => setHubZone(e.target.value as typeof hubZone)}
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-950 focus:outline-none focus:border-emerald-600"
                  >
                    <option value="kolkata_salt_lake">Salt Lake Sector V</option>
                    <option value="kolkata_new_town">New Town Action Area I</option>
                    <option value="kolkata_park_street">Park Street</option>
                    <option value="howrah">Howrah</option>
                  </select>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="reg-emerg-name" className="block text-xs font-semibold text-slate-700">
                      Emergency Contact <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      id="reg-emerg-name"
                      type="text"
                      value={emergencyContactName}
                      onChange={(e) => setEmergencyContactName(e.target.value)}
                      placeholder="Contact name"
                      maxLength={100}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm text-slate-950 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="reg-emerg-phone" className="block text-xs font-semibold text-slate-700">
                      Emergency Phone
                    </label>
                    <input
                      id="reg-emerg-phone"
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      value={emergencyContactPhone}
                      onChange={(e) => setEmergencyContactPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="9830000000"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono tabular-nums text-slate-950 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>
              </div>

              {errorMsg && (
                <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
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

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Sending OTP...</span>
                  </>
                ) : (
                  <>
                    <span>Send Mobile OTP</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </motion.form>
          )}

          {step === 'otp' && (
            <motion.form
              key="reg-otp"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16 }}
              onSubmit={handleVerifyOtpNext}
              noValidate
              className="space-y-5"
            >
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                  Verify Mobile OTP
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Enter the 6-digit code sent to{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {maskPhone(phoneDigits)}
                  </span>
                </p>
              </div>

              <div className="grid grid-cols-6 gap-2">
                {otpDigits.map((digit, idx) => (
                  <input
                    key={idx}
                    ref={(el) => {
                      otpInputRefs.current[idx] = el;
                    }}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    aria-label={`Registration OTP digit ${idx + 1}`}
                    value={digit}
                    onChange={(e) => handleOtpChange(idx, e.target.value)}
                    onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                    className={`w-full h-13 text-center text-lg font-mono tabular-nums font-bold rounded-xl border bg-white focus:outline-none ${
                      digit
                        ? 'border-emerald-600 bg-emerald-50/30'
                        : 'border-slate-300 focus:border-emerald-600'
                    }`}
                  />
                ))}
              </div>

              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-500">Didn&apos;t receive the code?</span>
                {resendSeconds > 0 ? (
                  <span className="font-mono tabular-nums text-slate-500">
                    Resend in 00:{String(resendSeconds).padStart(2, '0')}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleResendRegistrationOtp}
                    disabled={isSubmitting}
                    className="inline-flex items-center gap-1 font-semibold text-emerald-700 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Resend OTP</span>
                  </button>
                )}
              </div>

              {errorMsg && (
                <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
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

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verifying...</span>
                  </>
                ) : (
                  <>
                    <span>Verify & Continue</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </motion.form>
          )}

          {step === 'documents' && (
            <motion.form
              key="reg-docs"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16 }}
              onSubmit={handleDocumentsNext}
              noValidate
              className="space-y-5"
            >
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                  Upload Required Documents
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Upload clear photos or PDFs (max 5 MB each) for KYC verification.
                </p>
              </div>

              <div className="space-y-3">
                {(
                  [
                    {
                      id: 'doc-aadhaar',
                      docType: 'aadhaar' as const,
                      label: 'Aadhaar Card',
                      value: aadhaarFile,
                      setter: setAadhaarFile,
                      accept: '.jpg,.jpeg,.png,.webp,.pdf',
                      hint: 'Tap to upload JPG, PNG, or PDF',
                    },
                    {
                      id: 'doc-pan',
                      docType: 'pan' as const,
                      label: 'PAN Card',
                      value: panFile,
                      setter: setPanFile,
                      accept: '.jpg,.jpeg,.png,.webp,.pdf',
                      hint: 'Tap to upload JPG, PNG, or PDF',
                    },
                    {
                      id: 'doc-dl',
                      docType: 'driving_license' as const,
                      label: 'Driving License',
                      value: licenseFile,
                      setter: setLicenseFile,
                      accept: '.jpg,.jpeg,.png,.webp,.pdf',
                      hint: 'Tap to upload JPG, PNG, or PDF',
                    },
                    {
                      id: 'doc-photo',
                      docType: 'profile_photo' as const,
                      label: 'Profile Photo (Optional)',
                      value: profilePhotoFile,
                      setter: setProfilePhotoFile,
                      accept: '.jpg,.jpeg,.png,.webp',
                      hint: 'Clear selfie in JPG, PNG, or WebP',
                    },
                    {
                      id: 'doc-rc',
                      docType: 'vehicle_rc' as const,
                      label: 'Vehicle RC (Optional)',
                      value: rcFile,
                      setter: setRcFile,
                      accept: '.jpg,.jpeg,.png,.webp,.pdf',
                      hint: 'Registration certificate copy',
                    },
                    {
                      id: 'doc-ins',
                      docType: 'vehicle_insurance' as const,
                      label: 'Vehicle Insurance (Optional)',
                      value: insuranceFile,
                      setter: setInsuranceFile,
                      accept: '.jpg,.jpeg,.png,.webp,.pdf',
                      hint: 'Active insurance certificate',
                    },
                  ]
                ).map((doc) => (
                  <label
                    key={doc.id}
                    htmlFor={doc.id}
                    className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border transition cursor-pointer ${
                      doc.value
                        ? 'border-emerald-500 bg-emerald-50/40'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                          doc.value
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {doc.value ? (
                          <FileCheck2 className="w-4 h-4" />
                        ) : (
                          <Upload className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-slate-900">{doc.label}</p>
                        <p className="text-xs text-slate-500 truncate">
                          {doc.value || doc.hint}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-semibold text-emerald-700 shrink-0">
                      {doc.value ? 'Change' : 'Upload'}
                    </span>
                    <input
                      id={doc.id}
                      type="file"
                      accept={doc.accept}
                      className="sr-only"
                      onChange={(e) => handleFilePick(doc.docType, doc.setter, e)}
                    />
                  </label>
                ))}
              </div>

              {errorMsg && (
                <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <span>Continue to Vehicle Details</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </motion.form>
          )}

          {step === 'vehicle' && (
            <motion.form
              key="reg-vehicle"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16 }}
              onSubmit={handleVehicleNext}
              noValidate
              className="space-y-5"
            >
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                  Add Vehicle Details
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Select your delivery vehicle and enter its registration plate number.
                </p>
              </div>

              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      { id: 'bike', label: 'Motorbike' },
                      { id: 'scooter', label: 'Scooter' },
                      { id: 'ev', label: 'Electric EV' },
                      { id: 'three_wheeler', label: '3-Wheeler' },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setVehicleType(item.id)}
                      className={`min-h-[48px] px-3.5 py-2.5 rounded-xl border text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                        vehicleType === item.id
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                      }`}
                    >
                      <Bike className="w-4 h-4" />
                      <span>{item.label}</span>
                    </button>
                  ))}
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="reg-vehicle-num" className="block text-xs font-semibold text-slate-700">
                    Vehicle Registration Number
                  </label>
                  <input
                    id="reg-vehicle-num"
                    type="text"
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                    placeholder="WB02AB1234"
                    maxLength={15}
                    className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-sm font-mono uppercase tracking-wider text-slate-950 focus:outline-none focus:border-emerald-600"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <label htmlFor="reg-dl-num" className="block text-xs font-semibold text-slate-700">
                      Driving Licence No. <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      id="reg-dl-num"
                      type="text"
                      value={dlNumber}
                      onChange={(e) => setDlNumber(e.target.value.toUpperCase())}
                      placeholder="WB0220210012345"
                      maxLength={20}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono uppercase text-slate-950 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="reg-dl-exp" className="block text-xs font-semibold text-slate-700">
                      DL Expiry Date
                    </label>
                    <input
                      id="reg-dl-exp"
                      type="date"
                      value={dlExpiry}
                      onChange={(e) => setDlExpiry(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm text-slate-950 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                </div>
              </div>

              {errorMsg && (
                <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <span>Continue to Bank Details</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </motion.form>
          )}

          {step === 'bank' && (
            <motion.form
              key="reg-bank"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.16 }}
              onSubmit={handleSubmitApplication}
              noValidate
              className="space-y-5"
            >
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                  Add Bank Account Details
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  Weekly earnings and tips are transferred directly to this bank account.
                </p>
              </div>

              <div className="space-y-3.5">
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setPayoutMethod('bank')}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                      payoutMethod === 'bank'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    Bank Account
                  </button>
                  <button
                    type="button"
                    onClick={() => setPayoutMethod('upi')}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                      payoutMethod === 'upi'
                        ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    UPI ID
                  </button>
                </div>

                <div className="space-y-1.5">
                  <label htmlFor="bank-holder" className="block text-xs font-semibold text-slate-700">
                    Account Holder Name
                  </label>
                  <div className="flex items-center h-12 rounded-xl border border-slate-300 px-3.5 gap-2.5 focus-within:border-emerald-600">
                    <Building2 className="w-4 h-4 text-slate-400 shrink-0" />
                    <input
                      id="bank-holder"
                      type="text"
                      value={bankAccountHolder}
                      onChange={(e) => setBankAccountHolder(e.target.value)}
                      placeholder="Arjun Sharma"
                      maxLength={100}
                      className="flex-1 h-full text-sm text-slate-950 bg-transparent focus:outline-none"
                    />
                  </div>
                </div>

                {payoutMethod === 'upi' ? (
                  <div className="space-y-1.5">
                    <label htmlFor="payout-upi" className="block text-xs font-semibold text-slate-700">
                      UPI ID
                    </label>
                    <input
                      id="payout-upi"
                      type="text"
                      value={upiId}
                      onChange={(e) => setUpiId(e.target.value.trim().toLowerCase())}
                      placeholder="name@okaxis"
                      maxLength={120}
                      className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-sm font-mono text-slate-950 focus:outline-none focus:border-emerald-600"
                    />
                  </div>
                ) : (
                  <>
                    <div className="space-y-1.5">
                      <label htmlFor="bank-acc" className="block text-xs font-semibold text-slate-700">
                        Bank Account Number
                      </label>
                      <input
                        id="bank-acc"
                        type="text"
                        inputMode="numeric"
                        value={bankAccountNumber}
                        onChange={(e) => setBankAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 18))}
                        placeholder="Enter 9–18 digit account number"
                        className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-sm font-mono tabular-nums text-slate-950 focus:outline-none focus:border-emerald-600"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="bank-acc-confirm" className="block text-xs font-semibold text-slate-700">
                        Confirm Account Number
                      </label>
                      <input
                        id="bank-acc-confirm"
                        type="text"
                        inputMode="numeric"
                        value={confirmAccountNumber}
                        onChange={(e) =>
                          setConfirmAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 18))
                        }
                        placeholder="Re-enter account number"
                        className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-sm font-mono tabular-nums text-slate-950 focus:outline-none focus:border-emerald-600"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label htmlFor="bank-ifsc" className="block text-xs font-semibold text-slate-700">
                        IFSC Code
                      </label>
                      <input
                        id="bank-ifsc"
                        type="text"
                        value={bankIfsc}
                        onChange={(e) => setBankIfsc(e.target.value.toUpperCase().slice(0, 11))}
                        placeholder="HDFC0001234"
                        maxLength={11}
                        className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-sm font-mono uppercase tracking-wider text-slate-950 focus:outline-none focus:border-emerald-600"
                      />
                    </div>
                  </>
                )}
              </div>

              {errorMsg && (
                <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Submitting Application...</span>
                  </>
                ) : (
                  <span>Submit Application</span>
                )}
              </button>
            </motion.form>
          )}

          {step === 'verification' && submittedRecord && (() => {
            const approvalInfo = resolveApprovalBranch(submittedRecord.kycStatus as ApprovalStatus);
            const handleRefreshStatus = async () => {
              if (isCheckingStatus) return;
              setIsCheckingStatus(true);
              setStatusCheckMessage(null);
              try {
                const me = await riderApi.getMe();
                const nextStatus = (me.kyc_status as 'pending' | 'verified' | 'rejected') || 'pending';
                const updated: PartnerRegistrationRecord = {
                  ...submittedRecord,
                  kycStatus: nextStatus,
                };
                setSubmittedRecord(updated);
                onComplete(updated);
                setStatusCheckMessage(
                  nextStatus === 'verified'
                    ? 'Application approved! You can now enter the Partner Dashboard.'
                    : nextStatus === 'rejected'
                      ? 'Application was rejected. Please update your documents and resubmit.'
                      : 'Still under admin review. We will notify you once verified.'
                );
              } catch {
                setStatusCheckMessage('Application is currently under admin review.');
              } finally {
                setIsCheckingStatus(false);
              }
            };

            return (
              <motion.div
                key="reg-verify"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="space-y-5"
              >
                <div className="text-center space-y-2">
                  <div
                    className={`w-14 h-14 rounded-2xl flex items-center justify-center mx-auto ${
                      submittedRecord.kycStatus === 'verified'
                        ? 'bg-emerald-50 text-emerald-600'
                        : submittedRecord.kycStatus === 'rejected'
                          ? 'bg-red-50 text-red-600'
                          : 'bg-amber-50 text-amber-600'
                    }`}
                  >
                    {submittedRecord.kycStatus === 'verified' ? (
                      <CheckCircle2 className="w-7 h-7" />
                    ) : submittedRecord.kycStatus === 'rejected' ? (
                      <AlertCircle className="w-7 h-7" />
                    ) : (
                      <Clock className="w-7 h-7" />
                    )}
                  </div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-950">
                    {approvalInfo.headline}
                  </h1>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                    {approvalInfo.description}
                  </p>
                </div>

                <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-4 divide-y divide-slate-200/70 text-xs">
                  <div className="py-2.5 flex items-center justify-between">
                    <span className="text-slate-500">Application ID</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {submittedRecord.applicationId}
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between">
                    <span className="text-slate-500">Applicant</span>
                    <span className="font-semibold text-slate-900">{submittedRecord.fullName}</span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between">
                    <span className="text-slate-500">Vehicle</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {submittedRecord.vehicleNumber}
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between">
                    <span className="text-slate-500">Bank Account</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {submittedRecord.bankAccountMasked} · {submittedRecord.bankIfsc}
                    </span>
                  </div>
                  <div className="py-2.5 flex items-center justify-between">
                    <span className="text-slate-500">Admin Verification</span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        submittedRecord.kycStatus === 'verified'
                          ? 'text-emerald-700'
                          : submittedRecord.kycStatus === 'rejected'
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {approvalInfo.badgeText}
                    </span>
                  </div>
                </div>

                {statusCheckMessage && (
                  <div className="p-3 rounded-xl bg-slate-100 text-xs text-slate-700 font-medium text-center">
                    {statusCheckMessage}
                  </div>
                )}

                <div className="space-y-2.5 pt-1">
                  {approvalInfo.canEnterDashboard && onEnterDashboard ? (
                    <button
                      type="button"
                      onClick={onEnterDashboard}
                      className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm transition cursor-pointer"
                    >
                      Open Partner Dashboard
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleRefreshStatus}
                        disabled={isCheckingStatus}
                        className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        {isCheckingStatus ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Checking Approval Status...</span>
                          </>
                        ) : (
                          <span>Check Verification Status</span>
                        )}
                      </button>

                      {submittedRecord.kycStatus === 'rejected' && (
                        <button
                          type="button"
                          onClick={() => setStep('documents')}
                          className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition cursor-pointer"
                        >
                          Update & Resubmit Application
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={onBackToLogin}
                        className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold transition cursor-pointer"
                      >
                        Back to Sign In
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={onOpenSupport}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
                  >
                    Contact Support
                  </button>
                </div>
              </motion.div>
            );
          })()}
        </AnimatePresence>
      </main>

      {/* Centered Company Copyright Footer */}
      <footer className="w-full max-w-lg mx-auto px-6 pb-6 pt-3 border-t border-slate-100 flex items-center justify-center text-xs text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <Copyright className="w-3.5 h-3.5 shrink-0" />
          <span>2026 SmartRun Material Pvt. Ltd.</span>
        </span>
      </footer>
      <div
        id="register-recaptcha-container"
        ref={recaptchaContainerRef}
        className="hidden"
        aria-hidden="true"
      />
    </div>
  );
}
