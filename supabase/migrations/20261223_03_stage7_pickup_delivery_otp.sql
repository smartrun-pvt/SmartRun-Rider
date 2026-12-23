-- Stage 7: Arrival Milestones, Real Delivery Proof, DB-Backed OTP Lockout, COD & Status History
-- Strictly additive migration. Create private Storage bucket `delivery-proofs` in Supabase Storage.

-- 1. Extend deliveries table with milestone timestamps, proof object key, and COD confirmation
ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS arrived_pickup_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS arrived_customer_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS proof_storage_key TEXT,
  ADD COLUMN IF NOT EXISTS cod_collected BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS cod_collected_amount NUMERIC(10, 2);

-- 2. Immutable delivery status history timeline (RLS enabled)
CREATE TABLE IF NOT EXISTS public.delivery_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id UUID NOT NULL,
  actor_partner_id UUID,
  from_status TEXT,
  to_status TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_delivery_status_history_delivery
  ON public.delivery_status_history (delivery_id, created_at ASC);

ALTER TABLE public.delivery_status_history ENABLE ROW LEVEL SECURITY;

-- 3. DB-backed OTP attempt lockout table (replaces process-local Map for horizontal Cloud Run scaling)
CREATE TABLE IF NOT EXISTS public.delivery_otp_attempts (
  partner_id UUID NOT NULL,
  delivery_id UUID NOT NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (partner_id, delivery_id)
);

ALTER TABLE public.delivery_otp_attempts ENABLE ROW LEVEL SECURITY;

-- 4. Arrival RPCs (caller-scoped via auth.uid())
CREATE OR REPLACE FUNCTION public.rider_mark_arrived_pickup(p_delivery_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_id UUID;
  v_delivery RECORD;
BEGIN
  SELECT id INTO v_partner_id
  FROM public.delivery_partners
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT id, status, delivery_partner_id
  INTO v_delivery
  FROM public.deliveries
  WHERE id = p_delivery_id
  FOR UPDATE;

  IF NOT FOUND OR v_delivery.delivery_partner_id <> v_partner_id THEN
    RAISE EXCEPTION 'Delivery not found or not assigned to partner' USING ERRCODE = 'P0002';
  END IF;

  IF v_delivery.status NOT IN ('assigned', 'accepted', 'arrived_pickup') THEN
    RAISE EXCEPTION 'Conflict: invalid transition from status %', v_delivery.status USING ERRCODE = '40001';
  END IF;

  UPDATE public.deliveries
  SET
    status = 'arrived_pickup',
    arrived_pickup_at = COALESCE(arrived_pickup_at, now()),
    updated_at = now()
  WHERE id = p_delivery_id;

  INSERT INTO public.delivery_status_history (delivery_id, actor_partner_id, from_status, to_status)
  VALUES (p_delivery_id, v_partner_id, v_delivery.status, 'arrived_pickup');

  RETURN jsonb_build_object('delivery_id', p_delivery_id, 'status', 'arrived_pickup', 'arrived_pickup_at', now());
END;
$$;

REVOKE ALL ON FUNCTION public.rider_mark_arrived_pickup(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rider_mark_arrived_pickup(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.rider_mark_arrived_pickup(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.rider_mark_arrived_customer(p_delivery_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_partner_id UUID;
  v_delivery RECORD;
BEGIN
  SELECT id INTO v_partner_id
  FROM public.delivery_partners
  WHERE auth_user_id = auth.uid() AND is_active = true
  LIMIT 1;

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT id, status, delivery_partner_id
  INTO v_delivery
  FROM public.deliveries
  WHERE id = p_delivery_id
  FOR UPDATE;

  IF NOT FOUND OR v_delivery.delivery_partner_id <> v_partner_id THEN
    RAISE EXCEPTION 'Delivery not found or not assigned to partner' USING ERRCODE = 'P0002';
  END IF;

  IF v_delivery.status NOT IN ('picked_up', 'out_for_delivery', 'in_transit', 'arrived_customer') THEN
    RAISE EXCEPTION 'Conflict: invalid transition from status %', v_delivery.status USING ERRCODE = '40001';
  END IF;

  UPDATE public.deliveries
  SET
    status = 'arrived_customer',
    arrived_customer_at = COALESCE(arrived_customer_at, now()),
    updated_at = now()
  WHERE id = p_delivery_id;

  INSERT INTO public.delivery_status_history (delivery_id, actor_partner_id, from_status, to_status)
  VALUES (p_delivery_id, v_partner_id, v_delivery.status, 'arrived_customer');

  RETURN jsonb_build_object('delivery_id', p_delivery_id, 'status', 'arrived_customer', 'arrived_customer_at', now());
END;
$$;

REVOKE ALL ON FUNCTION public.rider_mark_arrived_customer(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rider_mark_arrived_customer(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.rider_mark_arrived_customer(UUID) TO authenticated;

-- 5. Service-role-only atomic OTP lockout RPCs (never callable directly by clients)
CREATE OR REPLACE FUNCTION public.record_delivery_otp_failure(
  p_partner_id UUID,
  p_delivery_id UUID,
  p_max_attempts INTEGER DEFAULT 5,
  p_lock_minutes INTEGER DEFAULT 30
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_attempts INTEGER;
  v_locked_until TIMESTAMPTZ;
BEGIN
  INSERT INTO public.delivery_otp_attempts (partner_id, delivery_id, failed_attempts, updated_at)
  VALUES (p_partner_id, p_delivery_id, 1, now())
  ON CONFLICT (partner_id, delivery_id)
  DO UPDATE SET
    failed_attempts = public.delivery_otp_attempts.failed_attempts + 1,
    locked_until = CASE
      WHEN public.delivery_otp_attempts.failed_attempts + 1 >= p_max_attempts
        THEN now() + make_interval(mins => p_lock_minutes)
      ELSE public.delivery_otp_attempts.locked_until
    END,
    updated_at = now()
  RETURNING failed_attempts, locked_until INTO v_attempts, v_locked_until;

  RETURN jsonb_build_object(
    'attempts', v_attempts,
    'remaining', GREATEST(0, p_max_attempts - v_attempts),
    'locked', v_attempts >= p_max_attempts OR (v_locked_until IS NOT NULL AND v_locked_until > now())
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_delivery_otp_failure(UUID, UUID, INTEGER, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.record_delivery_otp_failure(UUID, UUID, INTEGER, INTEGER) FROM anon;
REVOKE ALL ON FUNCTION public.record_delivery_otp_failure(UUID, UUID, INTEGER, INTEGER) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.record_delivery_otp_failure(UUID, UUID, INTEGER, INTEGER) TO service_role;
