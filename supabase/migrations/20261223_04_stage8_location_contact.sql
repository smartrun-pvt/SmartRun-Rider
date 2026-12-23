-- Stage 8: DB-backed GPS Rate Throttle, Location History Indexes & Active-Delivery Tracking Support
-- Strictly additive & idempotent. Safe to run on shared SmartRUN Supabase PostgreSQL.

-- 1. Ensure rider_location_history exists for live tracking & audit trail
CREATE TABLE IF NOT EXISTS public.rider_location_history (
  id BIGSERIAL PRIMARY KEY,
  delivery_partner_id TEXT,
  rider_id TEXT,
  delivery_id TEXT,
  lat DOUBLE PRECISION NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lng DOUBLE PRECISION NOT NULL CHECK (lng >= -180 AND lng <= 180),
  accuracy DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (accuracy >= 0),
  speed DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (speed >= 0),
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rider_location_history_partner_time
  ON public.rider_location_history (delivery_partner_id, recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_rider_location_history_delivery_time
  ON public.rider_location_history (delivery_id, recorded_at DESC)
  WHERE delivery_id IS NOT NULL;

-- 2. Horizontal-safe DB-backed rate-limit table (replaces process-local Map across Cloud Run instances)
CREATE TABLE IF NOT EXISTS public.rider_location_rate_limits (
  partner_id TEXT PRIMARY KEY,
  last_ping_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.rider_location_rate_limits ENABLE ROW LEVEL SECURITY;

-- Service-role-only atomic rate-limit check (default min interval 3.0s)
CREATE OR REPLACE FUNCTION public.check_and_record_location_ping(
  p_partner_id TEXT,
  p_min_interval_seconds DOUBLE PRECISION DEFAULT 3.0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now TIMESTAMPTZ := clock_timestamp();
  v_last TIMESTAMPTZ;
  v_elapsed DOUBLE PRECISION;
  v_retry_ms INTEGER;
BEGIN
  IF p_partner_id IS NULL OR length(trim(p_partner_id)) = 0 THEN
    RETURN jsonb_build_object('allowed', false, 'retryAfterMs', 3000);
  END IF;

  INSERT INTO public.rider_location_rate_limits (partner_id, last_ping_at, updated_at)
  VALUES (p_partner_id, v_now, v_now)
  ON CONFLICT (partner_id) DO NOTHING;

  IF FOUND THEN
    RETURN jsonb_build_object('allowed', true, 'retryAfterMs', 0);
  END IF;

  SELECT last_ping_at INTO v_last
  FROM public.rider_location_rate_limits
  WHERE partner_id = p_partner_id
  FOR UPDATE;

  v_elapsed := EXTRACT(EPOCH FROM (v_now - COALESCE(v_last, to_timestamp(0))));
  IF v_elapsed < p_min_interval_seconds THEN
    v_retry_ms := GREATEST(1, CEIL((p_min_interval_seconds - v_elapsed) * 1000)::INTEGER);
    RETURN jsonb_build_object('allowed', false, 'retryAfterMs', v_retry_ms);
  END IF;

  UPDATE public.rider_location_rate_limits
  SET last_ping_at = v_now, updated_at = v_now
  WHERE partner_id = p_partner_id;

  RETURN jsonb_build_object('allowed', true, 'retryAfterMs', 0);
END;
$$;

REVOKE ALL ON FUNCTION public.check_and_record_location_ping(TEXT, DOUBLE PRECISION) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_and_record_location_ping(TEXT, DOUBLE PRECISION) TO service_role;

-- 3. Ensure delivery_partners tracks live coordinates
ALTER TABLE IF EXISTS public.delivery_partners
  ADD COLUMN IF NOT EXISTS current_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS current_lng DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

-- 4. Optional privacy-safe customer contact note column (raw phone stays server-side only)
ALTER TABLE IF EXISTS public.deliveries
  ADD COLUMN IF NOT EXISTS current_lat DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS current_lng DOUBLE PRECISION;
