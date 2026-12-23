import {
  FileCheck2,
  Bike,
  Building2,
  Clock,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
} from 'lucide-react';
import type { PartnerRegistrationRecord } from '../PartnerRegistrationPage';

interface DocumentsKycPageProps {
  isLoggedIn: boolean;
  kycStatus: 'pending' | 'verified' | 'rejected' | string;
  accountStatus?: 'pending' | 'approved' | 'rejected' | 'suspended';
  suspendedReason?: string;
  registrationRecord: PartnerRegistrationRecord | null;
  onStartRegistration: () => void;
}

const VEHICLE_LABELS: Record<string, string> = {
  bike: 'Motorbike',
  scooter: 'Scooter',
  ev: 'Electric EV',
  three_wheeler: '3-Wheeler',
};

export function DocumentsKycPage({
  isLoggedIn,
  kycStatus,
  accountStatus,
  suspendedReason,
  registrationRecord,
  onStartRegistration,
}: DocumentsKycPageProps) {
  const effectiveStatus =
    accountStatus === 'suspended'
      ? 'suspended'
      : (registrationRecord?.kycStatus ?? (isLoggedIn ? kycStatus : 'pending'));

  const statusMeta =
    effectiveStatus === 'suspended'
      ? {
          label: 'Account Suspended',
          note:
            suspendedReason ||
            'Your partner account is suspended and cannot accept deliveries. Contact support for review.',
          colorClass: 'text-red-700',
          iconBg: 'bg-red-50 text-red-600',
          Icon: AlertCircle,
        }
      : effectiveStatus === 'verified'
        ? {
            label: 'Verified & Active',
            note: 'Your KYC documents, vehicle, and payout details are approved.',
            colorClass: 'text-emerald-700',
            iconBg: 'bg-emerald-50 text-emerald-700',
            Icon: CheckCircle2,
          }
        : effectiveStatus === 'rejected'
          ? {
              label: 'Verification Rejected',
              note: 'Please re-submit clear copies of your KYC documents for approval.',
              colorClass: 'text-red-700',
              iconBg: 'bg-red-50 text-red-600',
              Icon: AlertCircle,
            }
          : {
              label: 'Pending Admin Verification',
              note: 'Documents are under review. Going online unlocks once KYC is approved.',
              colorClass: 'text-amber-700',
              iconBg: 'bg-amber-50 text-amber-600',
              Icon: Clock,
            };

  const StatusIcon = statusMeta.Icon;

  const docs = registrationRecord?.documents ?? {
    aadhaarFile: 'Not uploaded',
    panFile: 'Not uploaded',
    licenseFile: 'Not uploaded',
  };

  const vehicleType = registrationRecord
    ? VEHICLE_LABELS[registrationRecord.vehicleType] ?? registrationRecord.vehicleType
    : 'Not added';
  const vehicleNumber = registrationRecord?.vehicleNumber ?? '—';

  const bankHolder = registrationRecord?.bankAccountHolder ?? 'Not added';
  const bankMasked = registrationRecord?.bankAccountMasked ?? '—';
  const bankIfsc = registrationRecord?.bankIfsc ?? '—';

  return (
    <div className="max-w-2xl mx-auto space-y-4 pt-1">
      {/* Admin Verification Status Card */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 flex items-start gap-3.5">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${statusMeta.iconBg}`}
        >
          <StatusIcon className="w-5 h-5" />
        </div>
        <div className="space-y-1">
          <p className={`text-sm font-semibold ${statusMeta.colorClass}`}>{statusMeta.label}</p>
          <p className="text-xs text-slate-600 leading-relaxed">{statusMeta.note}</p>
        </div>
      </div>

      {/* Uploaded KYC Documents */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <FileCheck2 className="w-4 h-4 text-slate-500" />
          <span>Required KYC Documents</span>
        </div>
        <div className="divide-y divide-slate-100 text-xs">
          <div className="py-2.5 flex items-center justify-between gap-3">
            <span className="text-slate-500">Aadhaar Card</span>
            <span className="font-medium text-slate-900 truncate">{docs.aadhaarFile}</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-3">
            <span className="text-slate-500">PAN Card</span>
            <span className="font-medium text-slate-900 truncate">{docs.panFile}</span>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-3">
            <span className="text-slate-500">Driving License</span>
            <span className="font-medium text-slate-900 truncate">{docs.licenseFile}</span>
          </div>
        </div>
      </div>

      {/* Vehicle & Payout Details */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-4">
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Bike className="w-4 h-4 text-slate-500" />
            <span>Vehicle Details</span>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-500">Vehicle Type</span>
              <span className="font-medium text-slate-900">{vehicleType}</span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-500">Registration Number</span>
              <span className="font-mono font-semibold text-slate-900">{vehicleNumber}</span>
            </div>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-4 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Building2 className="w-4 h-4 text-slate-500" />
            <span>Payout Details</span>
          </div>
          <div className="divide-y divide-slate-100 text-xs">
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-500">Account Holder</span>
              <span className="font-medium text-slate-900">{bankHolder}</span>
            </div>
            <div className="py-2 flex items-center justify-between">
              <span className="text-slate-500">Account / UPI</span>
              <span className="font-mono font-semibold text-slate-900">{bankMasked}</span>
            </div>
            {bankIfsc !== '—' && (
              <div className="py-2 flex items-center justify-between">
                <span className="text-slate-500">IFSC Code</span>
                <span className="font-mono font-semibold text-slate-900">{bankIfsc}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Registration / Resubmit CTA */}
      {effectiveStatus !== 'verified' && effectiveStatus !== 'suspended' && (
        <button
          type="button"
          onClick={onStartRegistration}
          className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
        >
          <span>
            {registrationRecord ? 'Update & Resubmit Application' : 'Complete Partner Registration'}
          </span>
          <ArrowRight className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
