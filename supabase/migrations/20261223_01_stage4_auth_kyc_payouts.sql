-- SmartRUN India Delivery Partner App — Stage 4 Additive Migration
-- Strictly backward-compatible: adds nullable/defaulted columns and isolated tables.
-- Zero destructive changes to existing customer-facing tables or RPCs.

-- 1. Extend delivery_partners with account_status, KYC & Kolkata onboarding fields
ALTER TABLE public.delivery_partners
  ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (account_status IN ('pending', 'approved', 'rejected', 'suspended')),
  ADD COLUMN IF NOT EXISTS suspended_reason TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS emergency_contact_name TEXT,
  ADD COLUMN IF NOT EXISTS emergency_contact_phone TEXT,
  ADD COLUMN IF NOT EXISTS hub_zone TEXT,
  ADD COLUMN IF NOT EXISTS dl_number TEXT,
  ADD COLUMN IF NOT EXISTS dl_expiry DATE,
  ADD COLUMN IF NOT EXISTS profile_photo_key TEXT,
  ADD COLUMN IF NOT EXISTS approved_by UUID,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deletion_requested_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_delivery_partners_phone
  ON public.delivery_partners (phone);

CREATE INDEX IF NOT EXISTS idx_delivery_partners_auth_user
  ON public.delivery_partners (auth_user_id);

CREATE INDEX IF NOT EXISTS idx_delivery_partners_dispatch
  ON public.delivery_partners (hub_zone, is_online, account_status)
  WHERE is_online = true AND account_status = 'approved';

-- 2. Private KYC document metadata table (objects live in private bucket: partner-kyc-docs)
CREATE TABLE IF NOT EXISTS public.partner_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES public.delivery_partners(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL CHECK (doc_type IN (
    'aadhaar', 'pan', 'driving_license', 'vehicle_rc', 'vehicle_insurance', 'profile_photo'
  )),
  storage_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'verified', 'rejected')),
  rejection_note TEXT,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_by UUID,
  reviewed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_partner_documents_partner
  ON public.partner_documents (partner_id, doc_type);

ALTER TABLE public.partner_documents ENABLE ROW LEVEL SECURITY;

-- 3. Isolated payout accounts table (encrypted account/UPI; server-side service role access only)
CREATE TABLE IF NOT EXISTS public.partner_payout_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id UUID NOT NULL REFERENCES public.delivery_partners(id) ON DELETE CASCADE,
  payout_method TEXT NOT NULL CHECK (payout_method IN ('bank', 'upi')),
  account_holder TEXT NOT NULL,
  account_number_encrypted TEXT,
  account_last4 TEXT,
  ifsc_code TEXT,
  upi_id_encrypted TEXT,
  upi_masked TEXT,
  is_verified BOOLEAN NOT NULL DEFAULT false,
  is_primary BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_payout_accounts_partner
  ON public.partner_payout_accounts (partner_id);

ALTER TABLE public.partner_payout_accounts ENABLE ROW LEVEL SECURITY;

-- 4. Optional indexed lookup RPC to avoid auth.admin.listUsers scans during rider login
CREATE OR REPLACE FUNCTION public.find_auth_user_id_by_phone_or_email(
  p_phones TEXT[],
  p_email TEXT
)
RETURNS TABLE(id UUID, email TEXT)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT u.id, u.email
  FROM auth.users u
  WHERE (p_email IS NOT NULL AND lower(u.email) = lower(p_email))
     OR (p_phones IS NOT NULL AND u.phone = ANY(p_phones))
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.find_auth_user_id_by_phone_or_email(TEXT[], TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.find_auth_user_id_by_phone_or_email(TEXT[], TEXT) TO service_role;

-- 5. Private Supabase Storage bucket note (run via Supabase Dashboard or Storage API):
--    Create private bucket `partner-kyc-docs` with public = false, file_size_limit = 5242880,
--    allowed_mime_types = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].
