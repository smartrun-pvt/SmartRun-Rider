import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdminRole } from './adminRbac';

export type KycStatus = 'pending' | 'submitted' | 'verified' | 'rejected' | string;
export type PartnerAccountStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export interface DeliveryPartnerRow {
  id: string;
  auth_user_id: string | null;
  phone: string;
  name?: string | null;
  full_name?: string | null;
  email?: string | null;
  is_active: boolean;
  is_online: boolean;
  kyc_status: KycStatus;
  account_status?: PartnerAccountStatus | string | null;
  suspended_reason?: string | null;
  rejection_reason?: string | null;
  address?: string | null;
  emergency_contact_name?: string | null;
  emergency_contact_phone?: string | null;
  hub_zone?: string | null;
  dl_number?: string | null;
  dl_expiry?: string | null;
  profile_photo_key?: string | null;
  vehicle_type?: string | null;
  vehicle_number?: string | null;
  current_lat?: number | null;
  current_lng?: number | null;
  last_seen_at?: string | null;
  rating?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface SanitizedPartnerProfile {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  kyc_status: KycStatus;
  account_status: PartnerAccountStatus;
  suspended_reason: string | null;
  rejection_reason: string | null;
  address: string | null;
  emergency_contact_name: string | null;
  emergency_contact_phone: string | null;
  hub_zone: string | null;
  dl_number: string | null;
  dl_expiry: string | null;
  profile_photo_key: string | null;
  is_online: boolean;
  is_active: boolean;
  vehicle_type: string | null;
  vehicle_number: string | null;
  current_lat: number | null;
  current_lng: number | null;
  last_seen_at: string | null;
  rating: number | null;
  created_at: string | null;
}

export interface RiderEarningRow {
  id: string;
  rider_id?: string;
  delivery_partner_id?: string;
  delivery_id?: string | null;
  order_id?: string | null;
  base_pay?: number | string | null;
  surge_pay?: number | string | null;
  tip?: number | string | null;
  tips?: number | string | null;
  incentive?: number | string | null;
  adjustments?: number | string | null;
  amount?: number | string | null;
  total_amount?: number | string | null;
  duty_minutes?: number | string | null;
  earned_at?: string | null;
  created_at?: string | null;
}

export interface RiderPayoutRow {
  id: string;
  rider_id?: string;
  delivery_partner_id?: string;
  amount: number | string;
  status: string;
  period_start?: string | null;
  period_end?: string | null;
  reference_id?: string | null;
  utr?: string | null;
  paid_at?: string | null;
  created_at?: string | null;
}

export interface RiderShiftRow {
  id?: string;
  rider_id?: string;
  delivery_partner_id?: string;
  shift_date: string;
  slot_id: string;
  status: string;
  created_at?: string | null;
  updated_at?: string | null;
}

export interface AuthenticatedAdmin {
  userId: string;
  email: string | null;
  role: AdminRole;
}

declare global {
  namespace Express {
    interface Request {
      rider?: DeliveryPartnerRow;
      admin?: AuthenticatedAdmin;
      accessToken?: string;
      supabaseUser?: SupabaseClient;
    }
  }
}
