import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  MapPin,
  Store,
  Navigation,
  Phone,
  CheckCircle2,
  PackageCheck,
  Clock,
  Volume2,
  Vibrate,
  ShieldCheck,
  Camera,
  Upload,
  AlertCircle,
  ArrowRight,
  X,
  Check,
  Wallet,
  Radio,
  PowerOff,
  Loader2,
  UserCheck,
  ExternalLink,
  History,
  Banknote,
  CreditCard,
} from 'lucide-react';
import {
  DEMO_DELIVERY_QUEUE,
  MAX_DELIVERY_OTP_ATTEMPTS,
  areAllItemsVerified,
  buildNavigationMapUrl,
  calculateJobPayout,
  canAcceptIncomingOrder,
  createCompletedDeliveryRecord,
  validateDeliveryProofFile,
  type CompletedDeliveryRecord,
  type DeliveryJob,
  type DeliveryStage,
  type PartnerAppSettings,
} from '../lib/deliveryWorkflow';
import { triggerOrderAlertFeedback } from '../lib/alertSound';
import { ApiError, riderApi, getRiderAccessToken } from '../lib/apiClient';
import { buildActionFailureMessage } from '../lib/orderAssignment';
import { canCompleteDeliveryChecks } from '../lib/deliveryCompletion';
import {
  BrowserLocationTracker,
  canContactCustomerAtStage,
  estimateEtaMinutes,
  haversineDistanceKm,
  maskPhoneForDisplay,
  type GeoPoint,
  type GpsTrackingStatus,
} from '../lib/locationTracker';
import { filterHistoryRecords, type HistoryFilterStatus } from '../lib/stage9Helpers';

interface OrderWorkflowViewProps {
  isOnline: boolean;
  onGoOnline: () => void;
  orderCategory: 'new_order' | 'delivered';
  onSwitchToDeliveredTab: () => void;
  onOpenEarningsTab: () => void;
  onOpenSupport: () => void;
  settings: PartnerAppSettings;
  statusNotice: string | null;
  completedDeliveries: CompletedDeliveryRecord[];
  onOrderDelivered: (record: CompletedDeliveryRecord) => void;
  onNotify: (title: string, body: string, category: 'alert' | 'kyc' | 'shift' | 'payout') => void;
  onActiveOrdersCountChange?: (count: number) => void;
}

const ALERT_TIMEOUT_SECONDS = 45;

const STEP_PHASES: Array<{
  key: string;
  label: string;
  stages: DeliveryStage[];
}> = [
  {
    key: 'pickup',
    label: 'Pickup',
    stages: ['assigned', 'navigating_pickup', 'arrived_pickup'],
  },
  {
    key: 'verify',
    label: 'Items',
    stages: ['verifying_items', 'picked_up'],
  },
  {
    key: 'dropoff',
    label: 'Deliver',
    stages: ['navigating_customer', 'arrived_customer', 'verifying_otp', 'uploading_proof'],
  },
  {
    key: 'done',
    label: 'Earnings',
    stages: ['delivered', 'earnings_updated'],
  },
];

function getPhaseIndex(stage: DeliveryStage): number {
  const idx = STEP_PHASES.findIndex((p) => p.stages.includes(stage));
  return idx === -1 ? 0 : idx;
}

function formatCurrentTimeLabel(): string {
  const now = new Date();
  return now
    .toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    })
    .toUpperCase();
}

export function OrderWorkflowView({
  isOnline,
  onGoOnline,
  orderCategory,
  onSwitchToDeliveredTab,
  onOpenEarningsTab,
  onOpenSupport,
  settings,
  statusNotice,
  completedDeliveries,
  onOrderDelivered,
  onNotify,
  onActiveOrdersCountChange,
}: OrderWorkflowViewProps) {
  const [stage, setStage] = useState<DeliveryStage>('waiting');
  const [queueIndex, setQueueIndex] = useState<number>(0);
  const [activeJob, setActiveJob] = useState<DeliveryJob | null>(null);
  const [alertCountdown, setAlertCountdown] = useState<number>(ALERT_TIMEOUT_SECONDS);
  const [alertFeedbackNote, setAlertFeedbackNote] = useState<string | null>(null);

  // Item verification checklist state
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  // OTP & Recipient verification state
  const [recipientName, setRecipientName] = useState<string>('');
  const [otpInput, setOtpInput] = useState<string>('');
  const [otpAttempts, setOtpAttempts] = useState<number>(0);
  const [otpLocked, setOtpLocked] = useState<boolean>(false);
  const [otpError, setOtpError] = useState<string | null>(null);

  // Delivery proof & COD state
  const [proofFileName, setProofFileName] = useState<string>('');
  const [proofPreviewUrl, setProofPreviewUrl] = useState<string | null>(null);
  const [proofError, setProofError] = useState<string | null>(null);
  const [codConfirmed, setCodConfirmed] = useState<boolean>(false);
  const proofFileRef = useRef<File | null>(null);

  // Earnings updated summary record
  const [lastCompleted, setLastCompleted] = useState<CompletedDeliveryRecord | null>(null);

  // Action busy lock & inline error banner
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Live GPS tracking & masked customer contact state (Stage 8)
  const [liveCoords, setLiveCoords] = useState<GeoPoint | null>(null);
  const [gpsStatus, setGpsStatus] = useState<GpsTrackingStatus>('idle');
  const [gpsMessage, setGpsMessage] = useState<string | null>(null);
  const [gpsRetryNonce, setGpsRetryNonce] = useState<number>(0);
  const [maskedContactNote, setMaskedContactNote] = useState<string | null>(null);
  const [maskedProxyNumber, setMaskedProxyNumber] = useState<string | null>(null);
  const [isLoadingContact, setIsLoadingContact] = useState<boolean>(false);
  const trackerRef = useRef<BrowserLocationTracker | null>(null);

  // Order history search/date/status filter state (Stage 9)
  const [historySearch, setHistorySearch] = useState<string>('');
  const [historyStatus, setHistoryStatus] = useState<HistoryFilterStatus>('all');
  const [historyDate, setHistoryDate] = useState<string>('');
  const [remoteHistory, setRemoteHistory] = useState<Array<CompletedDeliveryRecord & { status: string; dateKey?: string }> | null>(null);
  const [historyLoading, setHistoryLoading] = useState<boolean>(false);

  // Sync active order badge count to parent Order tab header
  useEffect(() => {
    const activeCount = activeJob && stage !== 'waiting' && stage !== 'earnings_updated' ? 1 : 0;
    onActiveOrdersCountChange?.(activeCount);
  }, [activeJob, stage, onActiveOrdersCountChange]);

  // If partner goes offline while waiting or viewing an unaccepted alert, return cleanly to waiting
  useEffect(() => {
    if (!isOnline && (stage === 'alert' || stage === 'waiting')) {
      setStage('waiting');
      setActiveJob(null);
      setActionError(null);
    }
  }, [isOnline, stage]);

  // Dispatch incoming New Order Alert automatically when Online & Waiting
  const dispatchNextOrderAlert = (nextIdx: number) => {
    const job = DEMO_DELIVERY_QUEUE[nextIdx % DEMO_DELIVERY_QUEUE.length];
    setActiveJob(job);
    setStage('alert');
    setAlertCountdown(ALERT_TIMEOUT_SECONDS);
    setCheckedItems({});
    setRecipientName(job.customerName);
    setOtpInput('');
    setOtpAttempts(0);
    setOtpLocked(false);
    setOtpError(null);
    setProofFileName('');
    setProofPreviewUrl(null);
    setProofError(null);
    setCodConfirmed(false);
    proofFileRef.current = null;
    setMaskedContactNote(null);
    setMaskedProxyNumber(null);
    setActionError(null);

    const feedback = triggerOrderAlertFeedback({
      soundEnabled: settings.orderSound,
      vibrationEnabled: settings.orderVibration,
    });

    if (settings.orderSound || settings.orderVibration) {
      const modes: string[] = [];
      if (settings.orderSound) modes.push('Sound');
      if (settings.orderVibration) modes.push('Vibration');
      setAlertFeedbackNote(
        `${modes.join(' + ')} alert active${feedback.soundPlayed ? '' : ' (tap to interact)'}`
      );
    } else {
      setAlertFeedbackNote('Silent alert (Sound & Vibration muted in Settings)');
    }

    onNotify(
      `New Order Alert #${job.orderNumber}`,
      `Pickup at ${job.storeName} · Est. payout ₹${calculateJobPayout(job)}`,
      'alert'
    );
  };

  useEffect(() => {
    if (!isOnline || stage !== 'waiting' || orderCategory !== 'new_order') return;
    const timer = window.setTimeout(() => {
      dispatchNextOrderAlert(queueIndex);
    }, 1800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, stage, queueIndex, orderCategory]);

  // Alert countdown timer (auto-returns to Wait for Delivery Request and notifies server on timeout)
  useEffect(() => {
    if (stage !== 'alert') return;
    if (alertCountdown <= 0) {
      const timedOutJob = activeJob;
      setStage('waiting');
      setActiveJob(null);
      setQueueIndex((prev) => prev + 1);
      if (timedOutJob && getRiderAccessToken()) {
        void riderApi.timeoutOffer(timedOutJob.id).catch((err) => {
          const status = err instanceof ApiError ? err.status : null;
          setActionError(
            buildActionFailureMessage(
              status,
              err instanceof Error ? err.message : undefined,
              'Offer timed out and returned to the queue.'
            )
          );
        });
      }
      return;
    }
    const interval = window.setInterval(() => {
      setAlertCountdown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(interval);
  }, [stage, alertCountdown, activeJob]);

  // Revoke object URL on cleanup
  useEffect(() => {
    return () => {
      if (proofPreviewUrl && proofPreviewUrl.startsWith('blob:')) {
        URL.revokeObjectURL(proofPreviewUrl);
      }
    };
  }, [proofPreviewUrl]);

  const hasActiveAcceptedDelivery = Boolean(
    activeJob &&
      stage !== 'waiting' &&
      stage !== 'alert' &&
      stage !== 'delivered' &&
      stage !== 'earnings_updated'
  );

  // Real GPS tracking via navigator.geolocation.watchPosition (runs while online OR carrying an active delivery even if toggled offline)
  useEffect(() => {
    const shouldTrack = Boolean(getRiderAccessToken()) && (isOnline || hasActiveAcceptedDelivery);
    if (!shouldTrack) {
      trackerRef.current?.stop();
      trackerRef.current = null;
      setGpsStatus('idle');
      setGpsMessage(null);
      return;
    }

    const tracker = new BrowserLocationTracker({
      hasActiveDelivery: hasActiveAcceptedDelivery,
      deliveryId: hasActiveAcceptedDelivery && activeJob ? activeJob.id : null,
      onCoords: (coords) => {
        setLiveCoords(coords);
      },
      onStatusChange: (status, message) => {
        setGpsStatus(status);
        setGpsMessage(message);
      },
      sendPing: async (ping) => {
        await riderApi.sendLocation({
          lat: ping.lat,
          lng: ping.lng,
          accuracy: ping.accuracy,
          speed: ping.speed,
          deliveryId: ping.deliveryId ?? null,
        });
      },
    });
    trackerRef.current = tracker;
    tracker.start();

    return () => {
      tracker.stop();
      if (trackerRef.current === tracker) {
        trackerRef.current = null;
      }
    };
    // Restart only when tracking eligibility or retry trigger changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline, hasActiveAcceptedDelivery, gpsRetryNonce]);

  // Keep active deliveryId synced into running tracker without restarting watchPosition
  useEffect(() => {
    trackerRef.current?.updateContext(
      hasActiveAcceptedDelivery,
      hasActiveAcceptedDelivery && activeJob ? activeJob.id : null
    );
  }, [hasActiveAcceptedDelivery, activeJob]);

  // Fetch filtered delivery history from backend when authenticated and viewing Delivered tab
  useEffect(() => {
    if (orderCategory !== 'delivered' || !getRiderAccessToken()) {
      setRemoteHistory(null);
      return;
    }
    const controller = new AbortController();
    setHistoryLoading(true);
    void riderApi
      .getOrderHistory(
        {
          status: historyStatus,
          q: historySearch.trim() || undefined,
          from: historyDate || undefined,
          to: historyDate || undefined,
        },
        controller.signal
      )
      .then((res) => {
        if (controller.signal.aborted) return;
        const mapped = (res.orders || []).map((row) => ({
          id: String(row.id ?? ''),
          orderNumber: String(row.order_number ?? row.order_id ?? row.id ?? 'SR'),
          storeName: String(row.store_name ?? 'SmartRun Hub'),
          storeAddress: String(row.store_address ?? ''),
          customerName: String(row.customer_name ?? 'Customer'),
          customerAddress: String(row.customer_address ?? row.drop_address ?? ''),
          itemsCount: Number(row.items_count ?? 1),
          itemsSummary: String(row.items_summary ?? 'Electrical order'),
          orderBillAmount: Number(row.order_total ?? row.bill_amount ?? 0),
          basePay: Number(row.base_pay ?? 0),
          surgePay: Number(row.surge_pay ?? 0),
          tipAmount: Number(row.tip_amount ?? 0),
          totalPayout: Number(row.payout_amount ?? row.total_payout ?? row.base_pay ?? 0),
          paymentMode: (row.payment_mode === 'cash' ? 'cash' : 'online') as 'cash' | 'online',
          deliveredAt: String(row.delivered_at ?? row.updated_at ?? 'Completed'),
          recipientName: String(row.recipient_name ?? row.customer_name ?? 'Customer'),
          proofFileName: String(row.proof_storage_key ?? 'Verified'),
          otpVerified: true,
          status: String(row.status ?? 'delivered').toLowerCase(),
          dateKey: String(row.delivered_at ?? row.updated_at ?? '').slice(0, 10) || undefined,
        }));
        setRemoteHistory(mapped);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRemoteHistory(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [orderCategory, historyStatus, historySearch, historyDate]);

  const handleRequestCustomerContact = async () => {
    if (!activeJob || isLoadingContact) return;
    if (!canContactCustomerAtStage(stage)) {
      setMaskedContactNote('Customer contact unlocks only after order pickup.');
      return;
    }

    setMaskedContactNote(null);
    setMaskedProxyNumber(null);

    if (!getRiderAccessToken()) {
      setMaskedContactNote(
        `Masked contact ${maskPhoneForDisplay(activeJob.customerPhone)} — private calling connects through dispatch proxy when signed in.`
      );
      return;
    }

    setIsLoadingContact(true);
    try {
      const res = await riderApi.getCustomerContact(activeJob.id);
      if (res.callMode === 'masked_proxy' && res.proxyNumber) {
        setMaskedProxyNumber(res.proxyNumber);
        setMaskedContactNote(`Connecting via masked relay (${res.maskedPhone}).`);
      } else {
        setMaskedContactNote(
          `Masked number: ${res.maskedPhone}. Direct customer numbers are hidden for privacy until masked calling is enabled.`
        );
      }
    } catch (err) {
      const status = err instanceof ApiError ? err.status : null;
      setMaskedContactNote(
        buildActionFailureMessage(
          status,
          err instanceof Error ? err.message : undefined,
          'Could not fetch masked customer contact right now.'
        )
      );
    } finally {
      setIsLoadingContact(false);
    }
  };

  const handleAcceptOrDecline = async (decision: 'accept' | 'reject') => {
    if (!activeJob || isBusy) return;
    setActionError(null);

    if (decision === 'accept') {
      const guard = canAcceptIncomingOrder({
        isOnline,
        stage,
        hasActiveJob: Boolean(activeJob),
      });
      if (!guard.allowed) {
        setActionError(guard.reason || 'Unable to accept order.');
        return;
      }
    }

    setIsBusy(true);
    try {
      if (getRiderAccessToken()) {
        try {
          await riderApi.respondToOrder(activeJob.id, decision);
        } catch (err) {
          const status = err instanceof ApiError ? err.status : null;
          const msg = buildActionFailureMessage(
            status,
            err instanceof Error ? err.message : undefined,
            decision === 'accept'
              ? 'Could not accept this delivery. Please try again.'
              : 'Could not reject this delivery. Please try again.'
          );
          if (status === 409) {
            setActiveJob(null);
            setStage('waiting');
            setQueueIndex((prev) => prev + 1);
            onNotify('Order Unavailable', msg, 'alert');
          }
          setActionError(msg);
          return;
        }
      }

      if (decision === 'reject') {
        setActiveJob(null);
        setStage('waiting');
        setQueueIndex((prev) => prev + 1);
        return;
      }

      setStage('assigned');
      onNotify(
        `Order #${activeJob.orderNumber} Assigned`,
        `Proceed to ${activeJob.storeName} for pickup.`,
        'alert'
      );
    } finally {
      setIsBusy(false);
    }
  };

  const handleConfirmPickup = async () => {
    if (!activeJob || isBusy) return;
    if (!areAllItemsVerified(activeJob.items, checkedItems)) {
      setActionError('Verify and check off every item before confirming pickup.');
      return;
    }

    setActionError(null);
    setIsBusy(true);
    try {
      if (getRiderAccessToken()) {
        try {
          await riderApi.markPickedUp(activeJob.id);
        } catch (err) {
          const status = err instanceof ApiError ? err.status : null;
          setActionError(
            buildActionFailureMessage(
              status,
              err instanceof Error ? err.message : undefined,
              'Could not confirm pickup. Please check your connection and retry.'
            )
          );
          return;
        }
      }
      setStage('picked_up');
    } finally {
      setIsBusy(false);
    }
  };

  const handleArrivePickup = async () => {
    if (!activeJob || isBusy) return;
    setActionError(null);
    setIsBusy(true);
    try {
      if (getRiderAccessToken()) {
        try {
          await riderApi.markArrivedPickup(activeJob.id);
        } catch (err) {
          const status = err instanceof ApiError ? err.status : null;
          setActionError(
            buildActionFailureMessage(
              status,
              err instanceof Error ? err.message : undefined,
              'Could not mark arrival at pickup. Check your connection and retry.'
            )
          );
          return;
        }
      }
      setStage('arrived_pickup');
    } finally {
      setIsBusy(false);
    }
  };

  const handleArriveCustomer = async () => {
    if (!activeJob || isBusy) return;
    setActionError(null);
    setIsBusy(true);
    try {
      if (getRiderAccessToken()) {
        try {
          await riderApi.markArrivedCustomer(activeJob.id);
        } catch (err) {
          const status = err instanceof ApiError ? err.status : null;
          setActionError(
            buildActionFailureMessage(
              status,
              err instanceof Error ? err.message : undefined,
              'Could not mark arrival at customer location. Check your connection and retry.'
            )
          );
          return;
        }
      }
      setStage('arrived_customer');
    } finally {
      setIsBusy(false);
    }
  };

  const handleVerifyOtpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeJob || otpLocked) return;

    const cleanName = recipientName.trim();
    if (cleanName.length < 2) {
      setOtpError('Enter the recipient name who received the delivery.');
      return;
    }

    const cleanOtp = otpInput.replace(/\D/g, '');
    if (!/^\d{4,8}$/.test(cleanOtp)) {
      setOtpError('Enter the valid 4 to 8 digit OTP provided by the customer.');
      return;
    }

    // OTP verification and attempt lockout are enforced server-side on /api/orders/:id/deliver
    setOtpError(null);
    setStage('uploading_proof');
  };

  const handleProofFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const validation = validateDeliveryProofFile({
      name: file.name,
      type: file.type,
      size: file.size,
    });

    if (!validation.valid) {
      setProofError(validation.error);
      return;
    }

    if (proofPreviewUrl && proofPreviewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(proofPreviewUrl);
    }

    proofFileRef.current = file;
    setProofError(null);
    setProofFileName(validation.sanitizedName);
    setProofPreviewUrl(URL.createObjectURL(file));
  };

  const handleMarkOrderDelivered = async () => {
    if (!activeJob || isBusy) return;

    const isAuthed = Boolean(getRiderAccessToken());
    const realFile = proofFileRef.current;
    const gate = canCompleteDeliveryChecks({
      otpInput,
      recipientName,
      hasRealProofFile: Boolean(proofFileName && (!isAuthed || realFile)),
      paymentMode: activeJob.paymentMode,
      codConfirmed,
    });

    if (!gate.allowed) {
      setProofError(gate.reason);
      return;
    }

    setProofError(null);
    setActionError(null);
    setIsBusy(true);

    try {
      const cleanOtp = otpInput.replace(/\D/g, '');
      const cleanRecipient = recipientName.trim() || activeJob.customerName;

      if (isAuthed) {
        if (!realFile) {
          setProofError('Attach a real delivery proof photo before completing delivery.');
          return;
        }
        const mimeType = realFile.type as 'image/jpeg' | 'image/png' | 'image/webp';
        let uploadedStorageKey: string;

        try {
          const signed = await riderApi.getDeliveryProofUploadUrl(activeJob.id, {
            mimeType,
            fileSizeBytes: realFile.size,
          });
          const uploadRes = await fetch(signed.uploadUrl, {
            method: 'PUT',
            headers: { 'Content-Type': mimeType },
            body: realFile,
          });
          if (!uploadRes.ok) {
            throw new Error('Could not upload delivery proof photo to secure storage. Please retry.');
          }
          uploadedStorageKey = signed.storageKey;
        } catch (err) {
          const status = err instanceof ApiError ? err.status : null;
          setProofError(
            buildActionFailureMessage(
              status,
              err instanceof Error ? err.message : undefined,
              'Could not upload delivery proof photo. Check your connection and retry.'
            )
          );
          return;
        }

        try {
          await riderApi.completeDelivery(activeJob.id, cleanOtp, {
            proofStorageKey: uploadedStorageKey,
            recipientName: cleanRecipient,
            codCollected: activeJob.paymentMode === 'cash',
            codAmount: activeJob.paymentMode === 'cash' ? activeJob.orderBillAmount : undefined,
          });
        } catch (err) {
          const status = err instanceof ApiError ? err.status : null;
          const payload = err instanceof ApiError && err.payload && typeof err.payload === 'object'
            ? (err.payload as { attemptsRemaining?: number })
            : null;
          const msg = buildActionFailureMessage(
            status,
            err instanceof Error ? err.message : undefined,
            'Could not complete delivery. Verify OTP and connection, then retry.'
          );

          if (status === 429) {
            setOtpAttempts(MAX_DELIVERY_OTP_ATTEMPTS);
            setOtpLocked(true);
            setOtpError(msg);
            setStage('verifying_otp');
            return;
          }

          if (status === 400 && (typeof payload?.attemptsRemaining === 'number' || /otp/i.test(msg))) {
            const remaining =
              typeof payload?.attemptsRemaining === 'number'
                ? payload.attemptsRemaining
                : Math.max(0, MAX_DELIVERY_OTP_ATTEMPTS - otpAttempts - 1);
            setOtpAttempts(Math.max(0, MAX_DELIVERY_OTP_ATTEMPTS - remaining));
            if (remaining <= 0) {
              setOtpLocked(true);
            }
            setOtpError(
              typeof payload?.attemptsRemaining === 'number'
                ? `${msg} (${remaining} attempt${remaining === 1 ? '' : 's'} left)`
                : msg
            );
            setStage('verifying_otp');
            return;
          }

          setProofError(msg);
          return;
        }
      }

      const completed = createCompletedDeliveryRecord({
        job: activeJob,
        recipientName: cleanRecipient,
        proofFileName,
        deliveredAtLabel: formatCurrentTimeLabel(),
      });

      proofFileRef.current = null;
      setCodConfirmed(false);
      setLastCompleted(completed);
      onOrderDelivered(completed);
      setStage('earnings_updated');
      setQueueIndex((prev) => prev + 1);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReturnToWaiting = () => {
    proofFileRef.current = null;
    setCodConfirmed(false);
    setActiveJob(null);
    setLastCompleted(null);
    setStage('waiting');
  };

  // =========================================================================
  // TAB 2: DELIVERED (Delivery History / Order History)
  // =========================================================================
  if (orderCategory === 'delivered') {
    const sourceRecords =
      remoteHistory !== null
        ? remoteHistory
        : completedDeliveries.map((item) => ({ ...item, status: 'delivered' as string, dateKey: undefined }));
    const filteredRecords =
      remoteHistory !== null
        ? sourceRecords
        : filterHistoryRecords(sourceRecords, {
            status: historyStatus,
            query: historySearch,
            date: historyDate,
          });
    const totalDeliveredEarnings = filteredRecords.reduce(
      (sum, item) => sum + item.totalPayout,
      0
    );

    return (
      <div className="max-w-xl mx-auto space-y-4 pt-1">
        {/* Compact Summary Header */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-4 flex items-center justify-between shadow-xs">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
              Delivery History
            </p>
            <p className="text-lg font-extrabold text-slate-900 mt-0.5">
              {filteredRecords.length}{' '}
              {filteredRecords.length === 1 ? 'Order' : 'Orders'}
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenEarningsTab}
            className="text-right group cursor-pointer"
          >
            <span className="text-[11px] font-semibold text-slate-500 block">Total Credited</span>
            <span className="text-lg font-black text-emerald-700 group-hover:text-emerald-800 inline-flex items-center gap-1">
              ₹{totalDeliveredEarnings.toLocaleString('en-IN')}
              <ArrowRight className="w-3.5 h-3.5" />
            </span>
          </button>
        </div>

        {/* Search, Date & Status Filter Bar */}
        <div className="bg-white rounded-2xl border border-slate-200/90 p-3 space-y-2.5 shadow-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="search"
              aria-label="Search delivery history"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search order #, hub, or area..."
              className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-emerald-500 focus:bg-white"
            />
            <input
              type="date"
              aria-label="Filter history by date"
              value={historyDate}
              onChange={(e) => setHistoryDate(e.target.value)}
              className="w-full min-h-[38px] px-3 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-emerald-500 focus:bg-white"
            />
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {(['all', 'delivered', 'cancelled', 'rejected'] as HistoryFilterStatus[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setHistoryStatus(st)}
                className={`min-h-[32px] px-3 rounded-lg text-[11px] font-semibold capitalize shrink-0 transition cursor-pointer ${
                  historyStatus === st
                    ? 'bg-slate-900 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {st}
              </button>
            ))}
            {(historySearch || historyDate || historyStatus !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setHistorySearch('');
                  setHistoryDate('');
                  setHistoryStatus('all');
                }}
                className="min-h-[32px] px-2.5 text-[11px] font-semibold text-emerald-700 hover:underline shrink-0 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {historyLoading ? (
          <div className="bg-white rounded-2xl border border-slate-200/90 p-8 text-center space-y-2 shadow-xs">
            <Loader2 className="w-6 h-6 text-slate-400 animate-spin mx-auto" />
            <p className="text-xs text-slate-500">Loading delivery history...</p>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200/90 p-8 text-center space-y-2 shadow-xs">
            <History className="w-8 h-8 text-slate-400 mx-auto" />
            <h2 className="text-sm font-bold text-slate-900">
              {completedDeliveries.length === 0 && remoteHistory === null
                ? 'No delivered orders yet'
                : 'No matching orders found'}
            </h2>
            <p className="text-xs text-slate-500 max-w-xs mx-auto">
              Completed deliveries will appear here along with OTP verification, proof photo status, and earnings credited.
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {filteredRecords.map((record) => (
              <article
                key={record.id}
                className="bg-white rounded-2xl border border-slate-200/90 p-4 space-y-3 shadow-xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-extrabold text-slate-900">
                        Order #{record.orderNumber}
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-700">
                        Delivered
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {record.deliveredAt} · {record.itemsSummary}
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-base font-black text-slate-900 block">
                      ₹{record.totalPayout.toLocaleString('en-IN')}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {record.paymentMode === 'cash' ? 'Cash Order' : 'Online Paid'}
                    </span>
                  </div>
                </div>

                <div className="border-t border-dashed border-slate-200 pt-2.5 space-y-1.5 text-xs">
                  <div className="flex items-start gap-2 text-slate-700">
                    <Store className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                    <span className="truncate">{record.storeName}</span>
                  </div>
                  <div className="flex items-start gap-2 text-slate-700">
                    <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span className="truncate">
                      {record.customerName} — {record.customerAddress}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
                  <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    OTP Verified ({record.recipientName})
                  </span>
                  <span className="inline-flex items-center gap-1 text-slate-500 truncate max-w-[180px]">
                    <Camera className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{record.proofFileName}</span>
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // TAB 1: NEW ORDER — Partner Online? (No -> Offline State)
  // =========================================================================
  if (!isOnline && stage === 'waiting') {
    return (
      <div className="max-w-xl mx-auto pt-4 space-y-4">
        {statusNotice && (
          <div
            role="alert"
            className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
            <span>{statusNotice}</span>
          </div>
        )}

        <div className="bg-white rounded-3xl border border-slate-200/90 p-8 text-center space-y-4 shadow-xs">
          <div className="w-14 h-14 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center mx-auto">
            <PowerOff className="w-7 h-7 stroke-[2]" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-bold text-slate-900">You are Offline</h2>
            <p className="text-xs sm:text-sm text-slate-500 max-w-xs mx-auto leading-relaxed">
              Toggle the switch at the top left to <strong className="text-slate-700">Online</strong> to start receiving live delivery requests nearby.
            </p>
          </div>
          <button
            type="button"
            onClick={onGoOnline}
            className="min-h-[46px] px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center gap-2 transition cursor-pointer shadow-xs"
          >
            <span>Go Online Now</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // STAGE 1: WAIT FOR DELIVERY REQUEST (Online, Idle)
  // =========================================================================
  if (stage === 'waiting' || !activeJob) {
    return (
      <div className="max-w-xl mx-auto pt-4 space-y-4">
        {statusNotice && (
          <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span>{statusNotice}</span>
          </div>
        )}

        <div className="bg-white rounded-3xl border border-slate-200/90 p-8 text-center space-y-5 shadow-xs">
          <div className="relative w-16 h-16 mx-auto flex items-center justify-center">
            <span className="absolute inset-0 rounded-full bg-emerald-400/25 animate-ping" />
            <div className="relative w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <Radio className="w-7 h-7 stroke-[2]" />
            </div>
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Partner Online · 60-Min Dispatch
            </p>
            <h2 className="text-lg font-bold text-slate-900">
              Waiting for Delivery Request
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 max-w-xs mx-auto leading-relaxed">
              Stay near a SmartRun electrical hub. You will receive an instant sound and vibration alert when a 60-minute equipment order is ready.
            </p>
          </div>

          <div className="pt-1 flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => dispatchNextOrderAlert(queueIndex)}
              className="w-full sm:w-auto min-h-[46px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              <span>Check for New Order</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    );
  }

  const jobPayout = calculateJobPayout(activeJob);

  // =========================================================================
  // STAGE 2: NEW ORDER ALERT (Sound + Vibration -> View Details -> Accept Order?)
  // =========================================================================
  if (stage === 'alert') {
    return (
      <div className="max-w-xl mx-auto pt-1 space-y-4">
        <AnimatePresence mode="wait">
          <motion.section
            key={activeJob.id}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.2 }}
            aria-label="New Order Alert"
            className="bg-white rounded-3xl border-2 border-emerald-500/80 shadow-md overflow-hidden"
          >
            {/* Alert Banner: Sound + Vibration Notification */}
            <div className="bg-slate-950 text-white px-5 py-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center shrink-0">
                  <Volume2 className="w-4 h-4 stroke-[2.3]" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-emerald-400">
                    New Order Alert
                  </p>
                  <p className="text-[11px] text-slate-300 truncate flex items-center gap-1">
                    <Vibrate className="w-3 h-3 shrink-0" />
                    <span>{alertFeedbackNote || 'Sound + Vibration Notification'}</span>
                  </p>
                </div>
              </div>
              <div className="shrink-0 text-right">
                <span className="font-mono tabular-nums text-base font-extrabold text-white">
                  00:{String(alertCountdown).padStart(2, '0')}
                </span>
                <span className="block text-[10px] text-slate-400 uppercase">Respond</span>
              </div>
            </div>

            {/* View Order Details */}
            <div className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="text-xs font-semibold text-slate-500">Order Details</span>
                  <h2 className="text-lg font-extrabold text-slate-950">
                    Order #{activeJob.orderNumber}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {activeJob.distanceKm} km total · 60-Min Express · {activeJob.items.length} equipment types ·{' '}
                    {activeJob.paymentMode === 'cash' ? 'Cash on Delivery' : 'Paid Online'}
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold text-slate-500 block">Est. Earning</span>
                  <span className="text-2xl font-black text-emerald-700">₹{jobPayout}</span>
                  <span className="text-[11px] text-slate-500 block">
                    Base ₹{activeJob.basePay}
                    {activeJob.surgePay > 0 ? ` + Surge ₹${activeJob.surgePay}` : ''}
                    {activeJob.tipAmount > 0 ? ` + Tip ₹${activeJob.tipAmount}` : ''}
                  </span>
                </div>
              </div>

              {/* Pickup & Dropoff Route */}
              <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 space-y-3.5 text-xs">
                <div className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0 mt-0.5">
                    <Store className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Pickup · {activeJob.pickupEtaMins} mins away
                    </p>
                    <p className="text-sm font-bold text-slate-900 mt-0.5">{activeJob.storeName}</p>
                    <p className="text-slate-600 mt-0.5">{activeJob.storeAddress}</p>
                  </div>
                </div>

                <div className="border-t border-dashed border-slate-200" />

                <div className="flex items-start gap-3">
                  <div className="w-7 h-7 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
                    <MapPin className="w-3.5 h-3.5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      Drop-off · {activeJob.dropEtaMins} mins
                    </p>
                    <p className="text-sm font-bold text-slate-900 mt-0.5">{activeJob.customerName}</p>
                    <p className="text-slate-600 mt-0.5">{activeJob.customerAddress}</p>
                  </div>
                </div>
              </div>

              {/* Order Items Summary */}
              <div className="rounded-2xl border border-slate-200/80 p-3.5 space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Items ({activeJob.items.reduce((s, i) => s + i.quantity, 0)} total · Bill ₹{activeJob.orderBillAmount})
                </p>
                <ul className="space-y-1 text-xs text-slate-700">
                  {activeJob.items.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2">
                      <span className="truncate">{item.name}</span>
                      <span className="font-mono font-bold text-slate-900 shrink-0">
                        ×{item.quantity}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {actionError && (
                <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{actionError}</span>
                </div>
              )}

              {/* Accept Order? Decision Controls */}
              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleAcceptOrDecline('reject')}
                  className="min-h-[48px] px-4 py-3 rounded-xl border border-slate-300 bg-white hover:bg-red-50 hover:border-red-300 hover:text-red-700 text-slate-700 font-semibold text-sm flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                >
                  <X className="w-4 h-4" />
                  <span>Decline</span>
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void handleAcceptOrDecline('accept')}
                  className="min-h-[48px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-1.5 transition cursor-pointer shadow-xs disabled:opacity-50"
                >
                  {isBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      <Check className="w-4 h-4 stroke-[2.5]" />
                      <span>Accept Order</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </motion.section>
        </AnimatePresence>
      </div>
    );
  }

  // =========================================================================
  // STAGE 3–12: ACTIVE DELIVERY LIFECYCLE & EARNINGS UPDATED
  // =========================================================================
  const phaseIndex = getPhaseIndex(stage);
  const allItemsChecked = areAllItemsVerified(activeJob.items, checkedItems);
  const checkedCount = activeJob.items.filter((i) => checkedItems[i.id]).length;

  return (
    <div className="max-w-xl mx-auto pt-1 space-y-4">
      {/* Compact Delivery Lifecycle Progress Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/90 px-4 py-3 shadow-xs">
        <div className="flex items-center justify-between text-xs mb-2.5">
          <span className="font-extrabold text-slate-900">
            Order #{activeJob.orderNumber}
          </span>
          <span className="font-bold text-emerald-700">Payout ₹{jobPayout}</span>
        </div>
        <div className="grid grid-cols-4 gap-2">
          {STEP_PHASES.map((phase, idx) => {
            const isComplete = idx < phaseIndex || stage === 'earnings_updated';
            const isCurrent = idx === phaseIndex && stage !== 'earnings_updated';
            return (
              <div key={phase.key} className="space-y-1">
                <div
                  className={`h-1.5 rounded-full transition-colors ${
                    isComplete
                      ? 'bg-emerald-600'
                      : isCurrent
                        ? 'bg-emerald-400'
                        : 'bg-slate-200'
                  }`}
                />
                <span
                  className={`block text-[10px] font-bold uppercase tracking-wider text-center ${
                    isComplete || isCurrent ? 'text-slate-900' : 'text-slate-400'
                  }`}
                >
                  {phase.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Step Card */}
      <AnimatePresence mode="wait">
        {/* 3. ORDER ASSIGNED */}
        {stage === 'assigned' && (
          <motion.section
            key="stage-assigned"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4 shadow-xs"
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Order Assigned
                </p>
                <h2 className="text-base font-extrabold text-slate-950">
                  Head to Store / Warehouse
                </h2>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 space-y-1 text-xs">
              <p className="font-bold text-slate-900 text-sm">{activeJob.storeName}</p>
              <p className="text-slate-600">{activeJob.storeAddress}</p>
              <p className="text-slate-500 pt-1 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>Estimated pickup arrival: {activeJob.pickupEtaMins} mins</span>
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setStage('navigating_pickup');
              }}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              <Navigation className="w-4 h-4" />
              <span>Navigate to Store / Warehouse</span>
            </button>
          </motion.section>
        )}

        {/* 4. NAVIGATE TO STORE / WAREHOUSE */}
        {stage === 'navigating_pickup' && (
          <motion.section
            key="stage-nav-pickup"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4 shadow-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                  Navigate to Store / Warehouse
                </p>
                <h2 className="text-base font-extrabold text-slate-950 mt-0.5">
                  {activeJob.storeName}
                </h2>
                <p className="text-xs text-slate-600 mt-1">{activeJob.storeAddress}</p>
              </div>
              <span className="text-xs font-mono font-bold text-slate-700 shrink-0 text-right">
                {liveCoords
                  ? `${estimateEtaMinutes(haversineDistanceKm(liveCoords, activeJob.storeCoords))} min`
                  : `${activeJob.pickupEtaMins} min`}
                {liveCoords && (
                  <span className="block text-[10px] font-normal text-slate-500">
                    {haversineDistanceKm(liveCoords, activeJob.storeCoords).toFixed(1)} km
                  </span>
                )}
              </span>
            </div>

            {gpsMessage && (gpsStatus === 'denied' || gpsStatus === 'unavailable' || gpsStatus === 'timeout' || gpsStatus === 'error') && (
              <div role="status" className="flex items-start justify-between gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>{gpsMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setGpsRetryNonce((n) => n + 1)}
                  className="text-xs font-bold text-amber-900 underline shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <a
                href={buildNavigationMapUrl(activeJob.storeCoords, settings.mapApp, liveCoords)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-900 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              >
                <Navigation className="w-3.5 h-3.5 text-blue-600" />
                <span>
                  {settings.mapApp === 'apple'
                    ? 'Apple Maps'
                    : settings.mapApp === 'in_app'
                      ? 'Route Directions'
                      : 'Google Maps'}
                </span>
                <ExternalLink className="w-3 h-3 text-slate-400" />
              </a>
              <a
                href={`tel:${activeJob.storePhone.replace(/\s+/g, '')}`}
                className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              >
                <Phone className="w-3.5 h-3.5 text-emerald-600" />
                <span>Call Store</span>
              </a>
            </div>

            {actionError && (
              <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{actionError}</span>
              </div>
            )}

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleArrivePickup()}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
              <span>Arrive at Pickup Location</span>
            </button>
          </motion.section>
        )}

        {/* 5. ARRIVE AT PICKUP LOCATION */}
        {stage === 'arrived_pickup' && (
          <motion.section
            key="stage-arrived-pickup"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4 shadow-xs"
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <Store className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Arrived at Pickup Location
                </p>
                <h2 className="text-base font-extrabold text-slate-950">
                  Collect Order #{activeJob.orderNumber}
                </h2>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 text-xs space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Pickup Hub</span>
                <span className="font-semibold text-slate-900">{activeJob.storeName}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Pickup Reference</span>
                <span className="font-mono font-bold text-slate-900">#{activeJob.orderNumber}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Total Items</span>
                <span className="font-semibold text-slate-900">
                  {activeJob.items.reduce((sum, i) => sum + i.quantity, 0)} items
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setStage('verifying_items')}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              <PackageCheck className="w-4 h-4" />
              <span>Verify Order & Items</span>
            </button>
          </motion.section>
        )}

        {/* 6. VERIFY ORDER & ITEMS -> CONFIRM PICKUP */}
        {stage === 'verifying_items' && (
          <motion.section
            key="stage-verify-items"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4 shadow-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  Verify Order & Items
                </p>
                <h2 className="text-base font-extrabold text-slate-950">
                  Check each item before pickup
                </h2>
              </div>
              <span className="text-xs font-mono font-bold text-emerald-700">
                {checkedCount}/{activeJob.items.length}
              </span>
            </div>

            <div className="space-y-2.5">
              {activeJob.items.map((item) => {
                const isChecked = Boolean(checkedItems[item.id]);
                return (
                  <label
                    key={item.id}
                    className={`flex items-start gap-3 p-3.5 rounded-xl border transition cursor-pointer select-none ${
                      isChecked
                        ? 'border-emerald-500 bg-emerald-50/50'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => {
                        setActionError(null);
                        setCheckedItems((prev) => ({
                          ...prev,
                          [item.id]: !prev[item.id],
                        }));
                      }}
                      className="mt-0.5 h-4 w-4 accent-emerald-600 rounded cursor-pointer"
                    />
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {item.name}
                        </span>
                        <span className="text-xs font-mono font-bold text-slate-700 shrink-0">
                          Qty {item.quantity}
                        </span>
                      </div>
                      {(item.sku || item.notes) && (
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {[item.sku ? `SKU ${item.sku}` : null, item.notes]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>

            {actionError && (
              <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{actionError}</span>
              </div>
            )}

            <button
              type="button"
              disabled={!allItemsChecked || isBusy}
              onClick={() => void handleConfirmPickup()}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed shadow-xs"
            >
              {isBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <>
                  <PackageCheck className="w-4 h-4" />
                  <span>Confirm Pickup</span>
                </>
              )}
            </button>
          </motion.section>
        )}

        {/* 7. CONFIRM PICKUP -> NAVIGATE TO CUSTOMER */}
        {stage === 'picked_up' && (
          <motion.section
            key="stage-picked-up"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4 shadow-xs"
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Pickup Confirmed
                </p>
                <h2 className="text-base font-extrabold text-slate-950">
                  Ready to Deliver to {activeJob.customerName}
                </h2>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 text-xs space-y-1.5">
              <p className="font-bold text-slate-900 text-sm">{activeJob.customerName}</p>
              <p className="text-slate-600">{activeJob.customerAddress}</p>
              <p className="pt-1 flex items-center gap-1.5 font-medium text-slate-700">
                {activeJob.paymentMode === 'cash' ? (
                  <>
                    <Banknote className="w-3.5 h-3.5 text-amber-600" />
                    <span>Collect ₹{activeJob.orderBillAmount} Cash on Delivery</span>
                  </>
                ) : (
                  <>
                    <CreditCard className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Prepaid Online — No cash to collect</span>
                  </>
                )}
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setStage('navigating_customer');
              }}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              <Navigation className="w-4 h-4" />
              <span>Navigate to Customer</span>
            </button>
          </motion.section>
        )}

        {/* 8. NAVIGATE TO CUSTOMER */}
        {stage === 'navigating_customer' && (
          <motion.section
            key="stage-nav-customer"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4 shadow-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">
                  Navigate to Customer
                </p>
                <h2 className="text-base font-extrabold text-slate-950 mt-0.5">
                  {activeJob.customerName}
                </h2>
                <p className="text-xs text-slate-600 mt-1">{activeJob.customerAddress}</p>
              </div>
              <span className="text-xs font-mono font-bold text-slate-700 shrink-0 text-right">
                {liveCoords
                  ? `${estimateEtaMinutes(haversineDistanceKm(liveCoords, activeJob.customerCoords))} min`
                  : `${activeJob.dropEtaMins} min`}
                {liveCoords && (
                  <span className="block text-[10px] font-normal text-slate-500">
                    {haversineDistanceKm(liveCoords, activeJob.customerCoords).toFixed(1)} km
                  </span>
                )}
              </span>
            </div>

            {gpsMessage && (gpsStatus === 'denied' || gpsStatus === 'unavailable' || gpsStatus === 'timeout' || gpsStatus === 'error') && (
              <div role="status" className="flex items-start justify-between gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                <div className="flex items-start gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <span>{gpsMessage}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setGpsRetryNonce((n) => n + 1)}
                  className="text-xs font-bold text-amber-900 underline shrink-0 cursor-pointer"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <a
                href={buildNavigationMapUrl(activeJob.customerCoords, settings.mapApp, liveCoords)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-900 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              >
                <Navigation className="w-3.5 h-3.5 text-blue-600" />
                <span>
                  {settings.mapApp === 'apple'
                    ? 'Apple Maps'
                    : settings.mapApp === 'in_app'
                      ? 'Route Directions'
                      : 'Google Maps'}
                </span>
                <ExternalLink className="w-3 h-3 text-slate-400" />
              </a>
              {maskedProxyNumber ? (
                <a
                  href={`tel:${maskedProxyNumber}`}
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
                >
                  <Phone className="w-3.5 h-3.5 text-emerald-700" />
                  <span>Dial Proxy</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled={isLoadingContact}
                  onClick={() => void handleRequestCustomerContact()}
                  className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-60"
                >
                  {isLoadingContact ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
                  ) : (
                    <Phone className="w-3.5 h-3.5 text-emerald-600" />
                  )}
                  <span>Masked Call</span>
                </button>
              )}
            </div>

            {maskedContactNote && (
              <div role="status" className="flex items-start gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 font-medium">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
                <span>{maskedContactNote}</span>
              </div>
            )}

            {actionError && (
              <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{actionError}</span>
              </div>
            )}

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handleArriveCustomer()}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
              <span>Arrive at Customer Location</span>
            </button>
          </motion.section>
        )}

        {/* 9. ARRIVE AT CUSTOMER LOCATION */}
        {stage === 'arrived_customer' && (
          <motion.section
            key="stage-arrived-customer"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4 shadow-xs"
          >
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <MapPin className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                  Arrived at Customer Location
                </p>
                <h2 className="text-base font-extrabold text-slate-950">
                  Hand over Order #{activeJob.orderNumber}
                </h2>
              </div>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 text-xs space-y-1.5">
              <p className="font-semibold text-slate-900">{activeJob.customerName}</p>
              <p className="text-slate-600">{activeJob.customerAddress}</p>
              <p className="text-slate-500 pt-1">
                Ask the customer for their 4-digit delivery OTP to complete verification.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setStage('verifying_otp')}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Verify Delivery OTP / Recipient</span>
            </button>
          </motion.section>
        )}

        {/* 10. VERIFY DELIVERY OTP / RECIPIENT */}
        {stage === 'verifying_otp' && (
          <motion.form
            key="stage-verify-otp"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            onSubmit={handleVerifyOtpSubmit}
            noValidate
            className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4 shadow-xs"
          >
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Verify Delivery OTP / Recipient
              </p>
              <h2 className="text-base font-extrabold text-slate-950 mt-0.5">
                Confirm recipient & 4-digit customer OTP
              </h2>
            </div>

            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <label htmlFor="delivery-recipient" className="block text-xs font-semibold text-slate-700">
                  Recipient Name
                </label>
                <div className="flex items-center h-12 rounded-xl border border-slate-300 px-3.5 gap-2.5 focus-within:border-emerald-600">
                  <UserCheck className="w-4 h-4 text-slate-400 shrink-0" />
                  <input
                    id="delivery-recipient"
                    type="text"
                    value={recipientName}
                    onChange={(e) => {
                      setRecipientName(e.target.value);
                      if (otpError) setOtpError(null);
                    }}
                    placeholder="Customer or receiver name"
                    maxLength={100}
                    className="flex-1 h-full text-sm text-slate-950 bg-transparent focus:outline-none"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="delivery-otp-input" className="block text-xs font-semibold text-slate-700">
                    Customer Delivery OTP
                  </label>
                  <span className="text-[11px] font-medium text-slate-500">
                    Ask customer at handover
                  </span>
                </div>
                <input
                  id="delivery-otp-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  disabled={otpLocked}
                  value={otpInput}
                  onChange={(e) => {
                    setOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                    if (otpError) setOtpError(null);
                  }}
                  placeholder="Enter 4-digit OTP"
                  className="w-full h-12 px-4 rounded-xl border border-slate-300 text-base font-mono tracking-[0.35em] font-bold text-slate-950 text-center focus:outline-none focus:border-emerald-600 disabled:bg-slate-100"
                />
                <p className="text-[11px] text-slate-500">
                  Attempts left: {Math.max(0, MAX_DELIVERY_OTP_ATTEMPTS - otpAttempts)} of {MAX_DELIVERY_OTP_ATTEMPTS}
                </p>
              </div>
            </div>

            {otpError && (
              <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{otpError}</span>
              </div>
            )}

            {otpLocked ? (
              <button
                type="button"
                onClick={onOpenSupport}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-red-600 hover:bg-red-700 text-white font-semibold text-sm transition cursor-pointer"
              >
                Contact Support to Unlock Delivery
              </button>
            ) : (
              <button
                type="submit"
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
              >
                <span>Verify OTP & Continue</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </motion.form>
        )}

        {/* 11. UPLOAD DELIVERY PROOF -> MARK ORDER DELIVERED */}
        {stage === 'uploading_proof' && (
          <motion.section
            key="stage-upload-proof"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="bg-white rounded-3xl border border-slate-200/90 p-5 space-y-4 shadow-xs"
          >
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
                OTP Verified · Upload Delivery Proof
              </p>
              <h2 className="text-base font-extrabold text-slate-950 mt-0.5">
                Attach photo proof of delivery
              </h2>
              <p className="text-xs text-slate-500 mt-1">
                Take or upload a clear doorstep or handover photo (JPG, PNG, or WebP, max 5 MB).
              </p>
            </div>

            <label
              htmlFor="delivery-proof-file"
              className={`flex items-center justify-between gap-3 p-4 rounded-2xl border-2 border-dashed transition cursor-pointer ${
                proofFileName
                  ? 'border-emerald-500 bg-emerald-50/40'
                  : 'border-slate-300 hover:border-slate-400 bg-slate-50/60'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-white border border-slate-200 flex items-center justify-center shrink-0 text-emerald-700">
                  {proofFileName ? <CheckCircle2 className="w-5 h-5" /> : <Upload className="w-5 h-5" />}
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 truncate">
                    {proofFileName || 'Upload Delivery Proof Photo'}
                  </p>
                  <p className="text-xs text-slate-500">
                    {proofFileName ? 'Ready to complete delivery' : 'Tap to pick photo or open camera'}
                  </p>
                </div>
              </div>
              <span className="text-xs font-semibold text-emerald-700 shrink-0">
                {proofFileName ? 'Change' : 'Browse'}
              </span>
              <input
                id="delivery-proof-file"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={handleProofFileChange}
                className="sr-only"
              />
            </label>

            {proofPreviewUrl && (
              <div className="rounded-2xl overflow-hidden border border-slate-200 max-h-48">
                <img
                  src={proofPreviewUrl}
                  alt="Uploaded delivery proof"
                  className="w-full h-44 object-cover"
                />
              </div>
            )}

            {activeJob.paymentMode === 'cash' && (
              <label
                htmlFor="cod-collection-confirm"
                className={`flex items-start gap-3 p-3.5 rounded-2xl border transition cursor-pointer select-none ${
                  codConfirmed
                    ? 'border-emerald-500 bg-emerald-50/50'
                    : 'border-amber-300 bg-amber-50/60'
                }`}
              >
                <input
                  id="cod-collection-confirm"
                  type="checkbox"
                  checked={codConfirmed}
                  onChange={(e) => {
                    setCodConfirmed(e.target.checked);
                    if (proofError) setProofError(null);
                  }}
                  className="mt-0.5 h-4 w-4 accent-emerald-600 rounded cursor-pointer shrink-0"
                />
                <div className="text-xs leading-relaxed">
                  <p className="font-bold text-slate-900">
                    I have collected ₹{activeJob.orderBillAmount.toLocaleString('en-IN')} cash (COD) from the customer
                  </p>
                  <p className="text-slate-600 mt-0.5">
                    Required before completing a cash-on-delivery handover.
                  </p>
                </div>
              </label>
            )}

            {proofError && (
              <div role="alert" className="flex items-start gap-2 p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>{proofError}</span>
              </div>
            )}

            {/* Green Primary CTA matching Flowchart's "Mark Order Delivered" green node */}
            <button
              type="button"
              disabled={!proofFileName || isBusy || (activeJob.paymentMode === 'cash' && !codConfirmed)}
              onClick={() => void handleMarkOrderDelivered()}
              className="w-full min-h-[50px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white font-bold text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed shadow-xs"
            >
              {isBusy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Completing Delivery...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Mark Order Delivered</span>
                </>
              )}
            </button>
          </motion.section>
        )}

        {/* 12. UPDATE EARNINGS -> ORDER HISTORY -> PARTNER DASHBOARD */}
        {stage === 'earnings_updated' && lastCompleted && (
          <motion.section
            key="stage-earnings-updated"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            className="bg-white rounded-3xl border border-emerald-200 p-6 space-y-5 shadow-xs"
          >
            <div className="text-center space-y-2">
              <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">
                Order Delivered · Earnings Updated
              </p>
              <h2 className="text-2xl font-black text-slate-950">
                +₹{lastCompleted.totalPayout.toLocaleString('en-IN')} Credited
              </h2>
              <p className="text-xs text-slate-500">
                Order #{lastCompleted.orderNumber} added to Delivery History & Today&apos;s Earnings
              </p>
            </div>

            <div className="rounded-2xl bg-slate-50 border border-slate-200/80 p-4 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Base Delivery Pay</span>
                <span className="font-bold text-slate-900">₹{lastCompleted.basePay}</span>
              </div>
              {lastCompleted.surgePay > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Surge Bonus</span>
                  <span className="font-bold text-slate-900">₹{lastCompleted.surgePay}</span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Customer Tip</span>
                <span className="font-bold text-emerald-700">₹{lastCompleted.tipAmount}</span>
              </div>
              <div className="border-t border-dashed border-slate-200 pt-2 flex items-center justify-between">
                <span className="font-semibold text-slate-700">Verified Recipient</span>
                <span className="font-semibold text-slate-900">{lastCompleted.recipientName}</span>
              </div>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={handleReturnToWaiting}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
              >
                <span>Wait for Next Delivery Request</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    handleReturnToWaiting();
                    onSwitchToDeliveredTab();
                  }}
                  className="min-h-[44px] px-3 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>Order History</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleReturnToWaiting();
                    onOpenEarningsTab();
                  }}
                  className="min-h-[44px] px-3 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Wallet className="w-3.5 h-3.5 text-[#8C5E35]" />
                  <span>View Earnings</span>
                </button>
              </div>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
