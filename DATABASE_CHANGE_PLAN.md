# DATABASE_CHANGE_PLAN.md — Backward-Compatible Schema Plan
*Strictly additive changes to the shared SmartRUN Supabase PostgreSQL database. Zero destructive drops or breaking renames for the existing customer app.*

---

## 1. Existing Shared Tables Referenced by This Repo
- `delivery_partners` (`id`, `auth_user_id`, `phone`, `name`, `email`, `is_active`, `is_online`, `kyc_status`, `vehicle_type`, `vehicle_number`, `current_lat`, `current_lng`, `last_seen_at`, `rating`, `created_at`, `updated_at`)
- `deliveries` (accessed via RPCs `rider_my_deliveries`, `rider_accept_delivery`, `rider_reject_delivery`, `rider_mark_picked_up`, `rider_complete_delivery` + direct owner-scoped lat/lng update)
- `rider_location_history` (`rider_id` / `delivery_partner_id`, `delivery_id`, `lat`, `lng`, `accuracy`, `speed`, `recorded_at`)
- `rider_earnings` (`id`, `rider_id`, `delivery_id`, `base_pay`, `surge_pay`, `tips`, `incentive`, `adjustments`, `total_amount`, `duty_minutes`, `earned_at`, `created_at`)
- `rider_payouts` (`id`, `rider_id`, `amount`, `status`, `period_start`, `period_end`, `reference_id`/`utr`, `paid_at`, `created_at`)
- `rider_shifts` (`id`, `rider_id`, `shift_date`, `slot_id`, `status`, `created_at`, `updated_at`)
- **Firestore (owner-isolated profile mirror):** `/riders/{riderId}` (`uid`, `phone`, `name`, `kycStatus`, `createdAt`, `updatedAt`, `lastLoginAt`) — stays strictly owner-only per `firestore.rules`.

---

## 2. Planned Additive Schema Changes (PostgreSQL)

> **Safety Rule:** Every `ALTER TABLE` adds **nullable** or **defaulted** columns only. Existing customer queries and RPCs remain unaffected.

### A. Extend `delivery_partners`
- `account_status TEXT NOT NULL DEFAULT 'pending' CHECK (account_status IN ('pending','approved','rejected','suspended'))` *(mapped safely alongside legacy `kyc_status` and `is_active`)*
- `suspended_reason TEXT`
- `profile_photo_key TEXT`
- `address TEXT`
- `emergency_contact_name TEXT`
- `emergency_contact_phone TEXT`
- `hub_zone TEXT` *(e.g. `kolkata_salt_lake`, `kolkata_new_town`, `kolkata_south`, `howrah`)*
- `dl_number TEXT`
- `dl_expiry DATE`
- `rejection_reason TEXT`
- `approved_by UUID` / `approved_at TIMESTAMPTZ`
- `deletion_requested_at TIMESTAMPTZ`
- **Index:** `CREATE INDEX IF NOT EXISTS idx_delivery_partners_phone ON delivery_partners (phone);`
- **Index:** `CREATE INDEX IF NOT EXISTS idx_delivery_partners_auth_user ON delivery_partners (auth_user_id);`
- **Index:** `CREATE INDEX IF NOT EXISTS idx_delivery_partners_dispatch ON delivery_partners (hub_zone, is_online, account_status) WHERE is_online = true AND account_status = 'approved';`

### B. New Table: `partner_documents` (Private KYC Storage References)
Stores object keys inside private bucket `partner-kyc-docs` — **never** raw binary blobs or public URLs.
- `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
- `partner_id UUID NOT NULL REFERENCES delivery_partners(id) ON DELETE CASCADE`
- `doc_type TEXT NOT NULL CHECK (doc_type IN ('aadhaar','pan','driving_license','vehicle_rc','vehicle_insurance','profile_photo'))`
- `storage_key TEXT NOT NULL`
- `mime_type TEXT NOT NULL`
- `file_size_bytes INTEGER NOT NULL CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880)`
- `status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected'))`
- `rejection_note TEXT`
- `uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now()`
- `reviewed_by UUID`, `reviewed_at TIMESTAMPTZ`

### C. New Table: `partner_payout_accounts` (Sensitive Banking Isolation)
Strictly isolated from `delivery_partners` SELECT queries; RLS denies direct client reads — exposed only masked (`•••• 4821`, `ar***@okaxis`).
- `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
- `partner_id UUID NOT NULL REFERENCES delivery_partners(id) ON DELETE CASCADE`
- `payout_method TEXT NOT NULL CHECK (payout_method IN ('bank','upi'))`
- `account_holder TEXT NOT NULL`
- `account_number_encrypted TEXT` *(AES-256-GCM using server secret / KMS)*
- `account_last4 TEXT`
- `ifsc_code TEXT`
- `upi_id_encrypted TEXT`
- `upi_masked TEXT`
- `is_verified BOOLEAN NOT NULL DEFAULT false`
- `is_primary BOOLEAN NOT NULL DEFAULT true`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`

### D. Extend `deliveries` (Additive Columns for Workflow & Distributed Locks)
- `assignment_expires_at TIMESTAMPTZ`
- `arrived_pickup_at TIMESTAMPTZ`
- `pickup_proof_key TEXT`
- `arrived_customer_at TIMESTAMPTZ`
- `drop_proof_key TEXT`
- `recipient_name TEXT`
- `delivery_otp_hash TEXT` *(salted hash; never returned to client!)*
- `otp_attempts INTEGER NOT NULL DEFAULT 0`
- `otp_locked_until TIMESTAMPTZ`
- `cod_collected_amount NUMERIC(10,2)`
- `cod_collected_at TIMESTAMPTZ`
- `package_weight_kg NUMERIC(8,2)`
- `delivery_instructions TEXT`
- **Index:** `CREATE INDEX IF NOT EXISTS idx_deliveries_partner_status ON deliveries (delivery_partner_id, status, updated_at DESC);`

### E. New Table: `delivery_status_history` (Immutable Timeline & Customer Sync Audit)
- `id BIGSERIAL PRIMARY KEY`
- `delivery_id UUID NOT NULL`
- `from_status TEXT`, `to_status TEXT NOT NULL`
- `actor_type TEXT NOT NULL CHECK (actor_type IN ('partner','admin','system'))`
- `actor_id UUID`
- `lat DOUBLE PRECISION`, `lng DOUBLE PRECISION`
- `metadata JSONB NOT NULL DEFAULT '{}'::jsonb`
- `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`

### F. New Table: `partner_settings`
- `partner_id UUID PRIMARY KEY REFERENCES delivery_partners(id) ON DELETE CASCADE`
- `push_alerts BOOLEAN NOT NULL DEFAULT true`
- `order_sound BOOLEAN NOT NULL DEFAULT true`
- `order_vibration BOOLEAN NOT NULL DEFAULT true`
- `shift_reminders BOOLEAN NOT NULL DEFAULT true`
- `map_app TEXT NOT NULL DEFAULT 'google' CHECK (map_app IN ('google','apple','in_app'))`
- `language TEXT NOT NULL DEFAULT 'en' CHECK (language IN ('en','hi','bn'))`
- `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`

### G. New Table: `partner_notifications` & `partner_push_tokens`
- `partner_notifications`: `id`, `partner_id`, `category` (`alert|assignment|cancellation|pickup|delivery|payout|incentive|kyc|announcement`), `title`, `body`, `metadata JSONB`, `is_read BOOLEAN DEFAULT false`, `created_at`
- `partner_push_tokens`: `id`, `partner_id`, `fcm_token UNIQUE`, `platform` (`web|android`), `updated_at`

### H. New Table: `support_tickets` & `partner_audit_logs`
- `support_tickets`: `id`, `partner_id`, `delivery_id NULL`, `category`, `subject`, `description`, `status` (`open|in_progress|resolved|closed`), `resolution_note`, `created_at`, `updated_at`
- `partner_audit_logs`: `id BIGSERIAL`, `actor_id`, `actor_role`, `action`, `target_type`, `target_id`, `details JSONB` (redacted PII), `created_at`

### I. New Table: `api_idempotency_keys` & `rate_limit_buckets` (Stateless Cloud Run Guards)
- `api_idempotency_keys`: `(partner_id, idempotency_key)` PK, `endpoint`, `response_status`, `response_body JSONB`, `expires_at`
- **Benefit:** Eliminates in-memory `guards.ts` failure across multiple Cloud Run containers.

---

## 3. Critical Atomic RPC Upgrade (`rider_accept_delivery`)
Must run inside a PostgreSQL transaction using row-level locking:
- Reject if partner `account_status != 'approved'` or `is_online = false`.
- Reject (`409`) if `delivery.delivery_partner_id IS NOT NULL` or `status != 'pending_assignment'` or `assignment_expires_at < NOW()`.
- Atomically set `delivery_partner_id = v_partner_id`, `status = 'assigned'`, append row to `delivery_status_history`, and enqueue customer-facing notification/realtime update.

---

## 4. Storage Buckets (Private Only)
1. `partner-kyc-docs` — Max 5 MB; `image/jpeg`, `image/png`, `image/webp`, `application/pdf`; path `{partnerId}/{docType}_{uuid}.{ext}`; admin & owner signed read only.
2. `delivery-proofs` — Max 5 MB; `image/jpeg`, `image/png`, `image/webp`; path `{deliveryId}/{pickup|dropoff}_{uuid}.{ext}`; signed read restricted to assigned rider, order customer (drop proof only), and admin.

---

## 5. Rollback & Migration Discipline
- Apply migrations in numbered SQL files (`supabase/migrations/YYYYMMDD_01_partner_extensions.sql`, etc.).
- Run schema checks against staging before production.
- Never remove legacy columns (`rider_id` vs `delivery_partner_id`) until external customer/admin apps confirm migration.
