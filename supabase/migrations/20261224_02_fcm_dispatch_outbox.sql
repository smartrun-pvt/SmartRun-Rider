-- Phase 0 (Android Preparation): Durable FCM HTTP v1 Push Dispatch Outbox
-- Strictly additive & idempotent. Safe on shared SmartRUN Supabase PostgreSQL.
-- Never grants anon/authenticated access; backend service_role manages all rows.

CREATE TABLE IF NOT EXISTS public.push_dispatch_outbox (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'order_offered',
    'order_reassigned',
    'order_cancelled',
    'kyc_updated',
    'partner_status',
    'announcement',
    'incentive',
    'support_update'
  )),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal')),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed', 'skipped_no_token')),
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_dispatch_outbox_pending
  ON public.push_dispatch_outbox (status, next_retry_at ASC)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_push_dispatch_outbox_partner_time
  ON public.push_dispatch_outbox (partner_id, created_at DESC);

ALTER TABLE public.push_dispatch_outbox ENABLE ROW LEVEL SECURITY;

-- Explicitly revoke default client privileges (defense in depth alongside RLS)
REVOKE ALL ON TABLE public.push_dispatch_outbox FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.push_dispatch_outbox TO service_role;
