import { motion, AnimatePresence } from 'motion/react';
import {
  Wallet,
  Settings,
  ShieldCheck,
  FileText,
  Bike,
  Trash2,
  LogIn,
  LogOut,
  ChevronRight,
  CheckCircle2,
  User,
  FileCheck2,
  Bell,
} from 'lucide-react';
import type { SignedInRider } from '../LoginPage';
import type { PartnerRegistrationRecord } from '../PartnerRegistrationPage';
import { ProfileEarningPage } from './ProfileEarningPage';
import { ProfileSettingsPage } from './ProfileSettingsPage';
import { PrivacyPolicyPage } from './PrivacyPolicyPage';
import { TermsOfServicePage } from './TermsOfServicePage';
import { RiderDeliveryPolicyPage } from './RiderDeliveryPolicyPage';
import { AccountDeletePage } from './AccountDeletePage';
import { SignOutPage } from './SignOutPage';
import { DocumentsKycPage } from './DocumentsKycPage';
import { NotificationsPage } from './NotificationsPage';
import type { PartnerAppSettings, PartnerNotificationItem } from '../../lib/deliveryWorkflow';
import type { LiveDashboardKpis, LivePayoutAccountSummary } from '../../lib/dashboardHydration';

export type ProfileSubPage =
  | 'main'
  | 'earning'
  | 'documents'
  | 'notifications'
  | 'setting'
  | 'privacy_policy'
  | 'terms_of_service'
  | 'rider_policy'
  | 'account_delete'
  | 'sign_out';

export function getProfileSubPageTitle(subPage: ProfileSubPage): string {
  switch (subPage) {
    case 'earning':
      return 'Earning';
    case 'documents':
      return 'Documents & KYC';
    case 'notifications':
      return 'Notifications';
    case 'setting':
      return 'Setting';
    case 'privacy_policy':
      return 'Privacy Policy';
    case 'terms_of_service':
      return 'Terms of Services';
    case 'rider_policy':
      return 'Rider Policy / Delivery Policy';
    case 'account_delete':
      return 'Account Delete';
    case 'sign_out':
      return 'Sign Out';
    default:
      return 'Profile';
  }
}

const DEMO_PROFILE = {
  name: 'Demo Rider',
  phone: '+91 90000 00000',
  email: 'demo.rider@smartrun.in',
  dob: '01 Jan 1998',
  address: 'Sector V, Salt Lake, Kolkata, WB 700091',
};

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'DR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

interface ProfileTabViewProps {
  signedInRider: SignedInRider | null;
  registrationRecord: PartnerRegistrationRecord | null;
  profileSubPage: ProfileSubPage;
  onSelectSubPage: (page: ProfileSubPage) => void;
  onOpenLogin: () => void;
  onOpenRegister: () => void;
  onConfirmSignOut: () => void;
  onConfirmDeleteAccount: (reason: string) => Promise<void> | void;
  onOpenFullEarnings: () => void;
  onOpenSupport: () => void;
  profileToastMsg: string | null;
  partnerSettings?: PartnerAppSettings;
  onUpdateSettings?: (patch: Partial<PartnerAppSettings>) => void;
  notifications?: PartnerNotificationItem[];
  onMarkAllNotificationsRead?: () => void;
  onMarkNotificationRead?: (id: string) => void;
  dashboardKpis?: LiveDashboardKpis | null;
  weeklyOrdersCount?: number;
  nextPayoutLabel?: string;
  payoutAccount?: LivePayoutAccountSummary | null;
  dashboardLoading?: boolean;
  dashboardError?: string | null;
  onRetryDashboard?: () => void;
}

export function ProfileTabView({
  signedInRider,
  registrationRecord,
  profileSubPage,
  onSelectSubPage,
  onOpenLogin,
  onOpenRegister,
  onConfirmSignOut,
  onConfirmDeleteAccount,
  onOpenFullEarnings,
  onOpenSupport,
  profileToastMsg,
  partnerSettings,
  onUpdateSettings,
  notifications,
  onMarkAllNotificationsRead,
  onMarkNotificationRead,
  dashboardKpis,
  weeklyOrdersCount,
  nextPayoutLabel,
  payoutAccount,
  dashboardLoading = false,
  dashboardError = null,
  onRetryDashboard,
}: ProfileTabViewProps) {
  const isLoggedIn = signedInRider !== null;

  const displayName = signedInRider?.name || DEMO_PROFILE.name;
  const displayPhone = signedInRider?.phone || DEMO_PROFILE.phone;
  const displayEmail =
    signedInRider?.email || (isLoggedIn ? 'Not added' : DEMO_PROFILE.email);
  const displayDob =
    signedInRider?.dob || (isLoggedIn ? 'Not added' : DEMO_PROFILE.dob);
  const displayAddress =
    signedInRider?.address || (isLoggedIn ? 'Not added' : DEMO_PROFILE.address);

  // Render dedicated simple page for each Profile menu button
  if (profileSubPage === 'earning') {
    return (
      <ProfileEarningPage
        isLoggedIn={isLoggedIn}
        onOpenFullEarnings={onOpenFullEarnings}
        kpis={dashboardKpis}
        weeklyOrdersCount={weeklyOrdersCount}
        nextPayoutLabel={nextPayoutLabel}
        payoutAccount={payoutAccount}
        isLoading={dashboardLoading}
        error={dashboardError}
        onRetry={onRetryDashboard}
      />
    );
  }

  if (profileSubPage === 'documents') {
    return (
      <DocumentsKycPage
        isLoggedIn={isLoggedIn}
        kycStatus={signedInRider?.kycStatus ?? 'pending'}
        accountStatus={signedInRider?.accountStatus}
        suspendedReason={signedInRider?.suspendedReason}
        registrationRecord={registrationRecord}
        onStartRegistration={onOpenRegister}
      />
    );
  }

  if (profileSubPage === 'notifications') {
    return (
      <NotificationsPage
        items={notifications}
        onMarkAllRead={onMarkAllNotificationsRead}
        onMarkRead={onMarkNotificationRead}
      />
    );
  }

  if (profileSubPage === 'setting') {
    return (
      <ProfileSettingsPage
        settings={partnerSettings}
        onUpdateSettings={onUpdateSettings}
      />
    );
  }

  if (profileSubPage === 'privacy_policy') {
    return <PrivacyPolicyPage />;
  }

  if (profileSubPage === 'terms_of_service') {
    return <TermsOfServicePage />;
  }

  if (profileSubPage === 'rider_policy') {
    return <RiderDeliveryPolicyPage onOpenSupport={onOpenSupport} />;
  }

  if (profileSubPage === 'account_delete') {
    return (
      <AccountDeletePage
        isLoggedIn={isLoggedIn}
        riderName={displayName}
        riderPhone={displayPhone}
        onConfirmDelete={onConfirmDeleteAccount}
        onCancel={() => onSelectSubPage('main')}
      />
    );
  }

  if (profileSubPage === 'sign_out') {
    return (
      <SignOutPage
        isLoggedIn={isLoggedIn}
        riderName={displayName}
        riderPhone={displayPhone}
        onConfirmSignOut={onConfirmSignOut}
        onOpenLogin={onOpenLogin}
        onCancel={() => onSelectSubPage('main')}
      />
    );
  }

  const menuButtons: Array<{
    id: ProfileSubPage;
    label: string;
    Icon: typeof Wallet;
    iconBg: string;
    iconColor: string;
  }> = [
    {
      id: 'earning',
      label: 'Earning',
      Icon: Wallet,
      iconBg: 'bg-amber-50',
      iconColor: 'text-[#8C5E35]',
    },
    {
      id: 'documents',
      label: 'Documents & KYC',
      Icon: FileCheck2,
      iconBg: 'bg-teal-50',
      iconColor: 'text-teal-700',
    },
    {
      id: 'notifications',
      label: 'Notifications',
      Icon: Bell,
      iconBg: 'bg-indigo-50',
      iconColor: 'text-indigo-700',
    },
    {
      id: 'setting',
      label: 'Setting',
      Icon: Settings,
      iconBg: 'bg-slate-100',
      iconColor: 'text-slate-700',
    },
    {
      id: 'privacy_policy',
      label: 'Privacy Policy',
      Icon: ShieldCheck,
      iconBg: 'bg-emerald-50',
      iconColor: 'text-emerald-700',
    },
    {
      id: 'terms_of_service',
      label: 'Terms of Services',
      Icon: FileText,
      iconBg: 'bg-blue-50',
      iconColor: 'text-blue-700',
    },
    {
      id: 'rider_policy',
      label: 'Rider Policy / Delivery Policy',
      Icon: Bike,
      iconBg: 'bg-rose-50',
      iconColor: 'text-[#7A1C35]',
    },
  ];

  return (
    <div className="max-w-2xl mx-auto space-y-5 pt-1">
      {/* Section 1: Burgundy & White-Gold Mixture Rider Identity Header */}
      <section
        aria-label="Rider Profile Details"
        className="relative overflow-hidden rounded-2xl border border-[#E7D4B3]/70 shadow-sm p-5 sm:p-6 bg-gradient-to-br from-[#520F24] via-[#701933] to-[#C9AD7F]"
      >
        {/* Soft White-Gold & Champagne Luminance Mixture Layers */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-16 -right-14 w-64 h-64 rounded-full bg-[#FFF7E6]/35 blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-20 left-1/3 w-56 h-56 rounded-full bg-[#F5E3C3]/20 blur-2xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#450B1D]/85 via-[#5E142B]/70 to-[#6A1B32]/45"
        />

        <div className="relative z-10 flex items-start gap-4 sm:gap-5">
          {/* Left Side: Profile Avatar with White-Gold Ring */}
          <div className="shrink-0 pt-0.5">
            <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full p-[2.5px] bg-gradient-to-br from-[#FFFDF7] via-[#F3E2C3] to-[#CFAF77] shadow-md">
              <div className="w-full h-full rounded-full bg-gradient-to-br from-[#6A1630] to-[#3E0919] flex items-center justify-center text-[#FFF8EB]">
                {isLoggedIn ? (
                  <span className="text-lg sm:text-xl font-bold tracking-wide">
                    {getInitials(displayName)}
                  </span>
                ) : (
                  <User className="w-8 h-8 sm:w-9 sm:h-9 text-[#F6E6C8] stroke-[1.9]" />
                )}
              </div>
            </div>
          </div>

          {/* Right Side: User Name + Vertical Line Details (cnumber, email, D.O.B, address) */}
          <div className="min-w-0 flex-1">
            <h2 className="text-lg sm:text-xl font-bold text-[#FFFDF9] tracking-tight truncate">
              {displayName}
            </h2>

            <div className="mt-2.5 flex flex-col gap-1.5 text-xs sm:text-[13px] text-[#FAF0DC]">
              <p className="font-mono tabular-nums tracking-wide text-[#FFFDF9]">
                {displayPhone}
              </p>
              <p className="truncate text-[#F5E6CB]">{displayEmail}</p>
              <p className="text-[#F5E6CB]">
                <span className="text-[#E9D1A8]">D.O.B:</span> {displayDob}
              </p>
              <p className="text-[#F5E6CB] leading-snug">{displayAddress}</p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Action & Policy Buttons */}
      <section aria-label="Profile Menu" className="space-y-4">
        {/* Main Menu Buttons */}
        <div className="bg-white rounded-2xl border border-slate-200/90 divide-y divide-slate-100 overflow-hidden shadow-xs">
          {menuButtons.map(({ id, label, Icon, iconBg, iconColor }) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectSubPage(id)}
              className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-slate-50 active:bg-slate-100/70 transition text-left cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-xl ${iconBg} ${iconColor} flex items-center justify-center shrink-0`}
                >
                  <Icon className="w-4 h-4 stroke-[2.1]" />
                </div>
                <span className="text-sm font-medium text-slate-900 truncate">{label}</span>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          ))}
        </div>

        {/* Account Delete Button */}
        <div className="bg-white rounded-2xl border border-slate-200/90 overflow-hidden shadow-xs">
          <button
            type="button"
            onClick={() => onSelectSubPage('account_delete')}
            className="w-full min-h-[54px] px-4 py-3 flex items-center justify-between gap-3 hover:bg-red-50/50 active:bg-red-50 transition text-left cursor-pointer"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-4 h-4 stroke-[2.1]" />
              </div>
              <span className="text-sm font-medium text-red-600 truncate">Account Delete</span>
            </div>
            <ChevronRight className="w-4 h-4 text-red-400 shrink-0" />
          </button>
        </div>

        {/* Single Merged Auth Button: Green Sign In when logged out, Red Sign Out when logged in */}
        <div className="pt-0.5">
          {isLoggedIn ? (
            <button
              type="button"
              onClick={() => onSelectSubPage('sign_out')}
              className="w-full min-h-[50px] px-4 py-3 rounded-xl bg-red-600 hover:bg-red-700 active:scale-[0.98] text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              <LogOut className="w-4 h-4 stroke-[2.3]" />
              <span>Sign Out</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onOpenLogin}
              className="w-full min-h-[50px] px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.98] text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer shadow-xs"
            >
              <LogIn className="w-4 h-4 stroke-[2.3]" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </section>

      {/* Profile Feedback Toast */}
      <AnimatePresence>
        {profileToastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            className="flex items-center gap-2 p-3 rounded-xl bg-slate-900 text-white text-xs font-medium shadow-sm"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{profileToastMsg}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
