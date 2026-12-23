-- Phase 0 (Android Preparation): Native Mobile Refresh Sessions & Revocation
-- Strictly additive & idempotent. Safe on shared SmartRUN Supabase PostgreSQL.
-- Never grants anon/authenticated access; backend service_role manages all rows.

CREATE TABLE IF NOT EXISTS public.partner_refresh_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id TEXT NOT NULL,
  auth_user_id UUID NOT NULL,
  device_id TEXT,
  platform TEXT NOT NULL DEFAULT 'android' CHECK (platform IN ('android', 'ios', 'web')),
  token_hash TEXT NOT NULL UNIQUE,
  supabase_refresh_token_encrypted TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_refresh_sessions_partner_active
  ON public.partner_refresh_sessions (partner_id, expires_at DESC)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_partner_refresh_sessions_device
  ON public.partner_refresh_sessions (partner_id, device_id)
  WHERE revoked_at IS NULL AND device_id IS NOT NULL;

ALTER TABLE public.partner_refresh_sessions ENABLE ROW LEVEL SECURITY;

-- Explicitly revoke default client privileges (defense in depth alongside RLS)
REVOKE ALL ON TABLE public.partner_refresh_sessions FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.partner_refresh_sessions TO service_role;
