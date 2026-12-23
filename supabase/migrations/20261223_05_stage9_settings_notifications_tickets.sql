-- Stage 9: Partner Settings, Notifications, Push Tokens, Support Tickets, Audit Logs & Self-Delete Columns
-- Strictly additive & idempotent. Safe to run on shared SmartRUN Supabase PostgreSQL.

-- 1. Persistent partner preferences (en/hi/bn, map app, alerts)
CREATE TABLE IF NOT EXISTS public.partner_settings (
  partner_id TEXT PRIMARY KEY,
  push_alerts BOOLEAN NOT NULL DEFAULT true,
  order_sound BOOLEAN NOT NULL DEFAULT true,
  order_vibration BOOLEAN NOT NULL DEFAULT true,
  shift_reminders BOOLEAN NOT NULL DEFAULT true,
  map_app TEXT NOT NULL DEFAULT 'google' CHECK (map_app IN ('google', 'apple', 'in_app')),
  language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'hi', 'bn')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.partner_settings ENABLE ROW LEVEL SECURITY;

-- 2. Partner notifications feed
CREATE TABLE IF NOT EXISTS public.partner_notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'alert' CHECK (category IN ('alert', 'shift', 'payout', 'kyc')),
  unread BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_notifications_partner_time
  ON public.partner_notifications (partner_id, created_at DESC);

ALTER TABLE public.partner_notifications ENABLE ROW LEVEL SECURITY;

-- 3. FCM / Web Push device token registry
CREATE TABLE IF NOT EXISTS public.partner_push_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL DEFAULT 'web' CHECK (platform IN ('web', 'android', 'ios')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_push_tokens_partner
  ON public.partner_push_tokens (partner_id);

ALTER TABLE public.partner_push_tokens ENABLE ROW LEVEL SECURITY;

-- 4. Support tickets submitted by delivery partners
CREATE TABLE IF NOT EXISTS public.partner_support_tickets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id TEXT NOT NULL,
  delivery_id TEXT,
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('order', 'payout', 'account', 'safety', 'general')),
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'in_progress', 'resolved', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_support_tickets_partner_time
  ON public.partner_support_tickets (partner_id, created_at DESC);

ALTER TABLE public.partner_support_tickets ENABLE ROW LEVEL SECURITY;

-- 5. Append-only audit log (used by self-delete in Stage 9 and admin RBAC in Stage 10)
CREATE TABLE IF NOT EXISTS public.partner_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL DEFAULT 'partner',
  target_partner_id TEXT,
  action TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_audit_logs_target_time
  ON public.partner_audit_logs (target_partner_id, created_at DESC);

ALTER TABLE public.partner_audit_logs ENABLE ROW LEVEL SECURITY;

-- 6. Additive soft-delete audit columns on delivery_partners
ALTER TABLE IF EXISTS public.delivery_partners
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deletion_reason TEXT;
