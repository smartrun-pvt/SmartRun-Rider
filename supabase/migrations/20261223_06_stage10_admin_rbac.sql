-- Stage 10: Admin RBAC, Announcements & Audit Indexes
-- Strictly additive & idempotent. Safe to run on shared SmartRUN Supabase PostgreSQL.

-- 1. Authoritative Admin RBAC membership table (server/service-role managed only)
CREATE TABLE IF NOT EXISTS public.admin_users (
  user_id UUID PRIMARY KEY,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'ops_admin', 'finance_admin', 'support_admin')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_users ENABLE ROW LEVEL SECURITY;

-- 2. Admin broadcast announcements history
CREATE TABLE IF NOT EXISTS public.partner_announcements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  hub_zone TEXT,
  category TEXT NOT NULL DEFAULT 'alert' CHECK (category IN ('alert', 'shift', 'payout', 'kyc')),
  recipients_count INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_partner_announcements_created_at
  ON public.partner_announcements (created_at DESC);

ALTER TABLE public.partner_announcements ENABLE ROW LEVEL SECURITY;

-- 3. Operational indexes for audit logs, support tickets & fleet dashboards
CREATE INDEX IF NOT EXISTS idx_partner_audit_logs_created_at
  ON public.partner_audit_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_audit_logs_action_time
  ON public.partner_audit_logs (action, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_partner_support_tickets_status_time
  ON public.partner_support_tickets (status, created_at DESC);
