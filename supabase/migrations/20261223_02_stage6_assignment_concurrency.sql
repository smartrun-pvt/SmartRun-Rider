-- Stage 6: Atomic Order Assignment, Offer Timeout & Reassignment (Strictly Additive)
-- Run on Supabase staging/production after Stage 4 migration.

-- 1. Extend deliveries with server-controlled offer timeout & reassignment tracking
ALTER TABLE public.deliveries
  ADD COLUMN IF NOT EXISTS offer_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS assigned_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejected_by_partner_ids UUID[] NOT NULL DEFAULT '{}'::uuid[],
  ADD COLUMN IF NOT EXISTS reassigned_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_deliveries_pending_offer_expiry
  ON public.deliveries (status, offer_expires_at)
  WHERE status IN ('pending', 'offered', 'ready_for_pickup');

-- 2. Audit log for assignment lifecycle transitions (RLS enabled)
CREATE TABLE IF NOT EXISTS public.delivery_assignment_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id UUID NOT NULL,
  partner_id UUID,
  event_type TEXT NOT NULL CHECK (event_type IN ('offered', 'accepted', 'rejected', 'timed_out', 'reassigned')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_delivery_assignment_events_delivery
  ON public.delivery_assignment_events (delivery_id, created_at DESC);

ALTER TABLE public.delivery_assignment_events ENABLE ROW LEVEL SECURITY;

-- 3. Atomic accept RPC using SELECT ... FOR UPDATE row-level locking
-- Guarantees dual-partner concurrent accepts yield exactly one success and one 409 conflict.
CREATE OR REPLACE FUNCTION public.rider_accept_delivery(p_delivery_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_partner RECORD;
  v_delivery RECORD;
BEGIN
  IF v_auth_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT id, is_active, is_online, kyc_status, account_status
  INTO v_partner
  FROM public.delivery_partners
  WHERE auth_user_id = v_auth_uid
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Forbidden: delivery partner not found' USING ERRCODE = '42501';
  END IF;

  IF NOT v_partner.is_active OR v_partner.kyc_status <> 'verified'
     OR COALESCE(v_partner.account_status, 'approved') <> 'approved' THEN
    RAISE EXCEPTION 'Forbidden: partner account is not approved' USING ERRCODE = '42501';
  END IF;

  IF NOT v_partner.is_online THEN
    RAISE EXCEPTION 'Forbidden: partner must be online to accept deliveries' USING ERRCODE = '42501';
  END IF;

  -- Lock the delivery row so concurrent accepts serialize cleanly
  SELECT id, status, delivery_partner_id, offer_expires_at
  INTO v_delivery
  FROM public.deliveries
  WHERE id = p_delivery_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Delivery not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_delivery.delivery_partner_id IS NOT NULL
     AND v_delivery.delivery_partner_id <> v_partner.id THEN
    RAISE EXCEPTION 'Conflict: delivery already assigned to another partner' USING ERRCODE = '40001';
  END IF;

  IF v_delivery.status NOT IN ('pending', 'offered', 'ready_for_pickup') THEN
    RAISE EXCEPTION 'Conflict: delivery is no longer available (status: %)', v_delivery.status USING ERRCODE = '40001';
  END IF;

  IF v_delivery.offer_expires_at IS NOT NULL AND v_delivery.offer_expires_at <= now() THEN
    RAISE EXCEPTION 'Conflict: delivery offer has expired' USING ERRCODE = '40001';
  END IF;

  UPDATE public.deliveries
  SET
    delivery_partner_id = v_partner.id,
    status = 'assigned',
    assigned_at = now(),
    offer_expires_at = NULL,
    updated_at = now()
  WHERE id = p_delivery_id;

  INSERT INTO public.delivery_assignment_events (delivery_id, partner_id, event_type)
  VALUES (p_delivery_id, v_partner.id, 'accepted');

  RETURN jsonb_build_object(
    'delivery_id', p_delivery_id,
    'partner_id', v_partner.id,
    'status', 'assigned',
    'assigned_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rider_accept_delivery(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rider_accept_delivery(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.rider_accept_delivery(UUID) TO authenticated;

-- 4. Reject RPC: records partner rejection so dispatcher reassigns to another rider
CREATE OR REPLACE FUNCTION public.rider_reject_delivery(p_delivery_id UUID, p_reason TEXT DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_auth_uid UUID := auth.uid();
  v_partner_id UUID;
BEGIN
  IF v_auth_uid IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_partner_id
  FROM public.delivery_partners
  WHERE auth_user_id = v_auth_uid
  LIMIT 1;

  IF v_partner_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden: delivery partner not found' USING ERRCODE = '42501';
  END IF;

  UPDATE public.deliveries
  SET
    rejected_by_partner_ids = CASE
      WHEN v_partner_id = ANY(rejected_by_partner_ids) THEN rejected_by_partner_ids
      ELSE array_append(rejected_by_partner_ids, v_partner_id)
    END,
    delivery_partner_id = CASE
      WHEN delivery_partner_id = v_partner_id AND status IN ('pending', 'offered') THEN NULL
      ELSE delivery_partner_id
    END,
    status = CASE
      WHEN status = 'offered' THEN 'pending'
      ELSE status
    END,
    reassigned_count = CASE
      WHEN status = 'offered' THEN reassigned_count + 1
      ELSE reassigned_count
    END,
    offer_expires_at = CASE
      WHEN status = 'offered' THEN NULL
      ELSE offer_expires_at
    END,
    updated_at = now()
  WHERE id = p_delivery_id
    AND status IN ('pending', 'offered', 'ready_for_pickup');

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conflict: delivery is no longer open for rejection' USING ERRCODE = '40001';
  END IF;

  INSERT INTO public.delivery_assignment_events (delivery_id, partner_id, event_type, reason)
  VALUES (p_delivery_id, v_partner_id, 'rejected', LEFT(COALESCE(p_reason, 'declined'), 200));

  RETURN jsonb_build_object(
    'delivery_id', p_delivery_id,
    'partner_id', v_partner_id,
    'status', 'rejected'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rider_reject_delivery(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rider_reject_delivery(UUID, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.rider_reject_delivery(UUID, TEXT) TO authenticated;

-- 5. Server-only requeue RPC for expired delivery offers (revoked from clients)
CREATE OR REPLACE FUNCTION public.requeue_expired_delivery_offers()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_requeued_count INTEGER := 0;
BEGIN
  WITH expired AS (
    UPDATE public.deliveries
    SET
      delivery_partner_id = NULL,
      status = 'pending',
      offer_expires_at = NULL,
      reassigned_count = reassigned_count + 1,
      updated_at = now()
    WHERE status = 'offered'
      AND offer_expires_at IS NOT NULL
      AND offer_expires_at <= now()
    RETURNING id
  ),
  logged AS (
    INSERT INTO public.delivery_assignment_events (delivery_id, event_type, reason)
    SELECT id, 'timed_out', 'offer_expired'
    FROM expired
  )
  SELECT count(*) INTO v_requeued_count FROM expired;

  RETURN v_requeued_count;
END;
$$;

REVOKE ALL ON FUNCTION public.requeue_expired_delivery_offers() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.requeue_expired_delivery_offers() FROM anon;
REVOKE ALL ON FUNCTION public.requeue_expired_delivery_offers() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.requeue_expired_delivery_offers() TO service_role;
