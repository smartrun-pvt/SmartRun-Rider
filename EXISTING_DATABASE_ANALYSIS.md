# EXISTING_DATABASE_ANALYSIS.md — Database Schema & Dual-Provider Analysis
*Read-Only Audit of Supabase PostgreSQL Migrations, Referenced Base Tables & Firebase Firestore*

---

## 1. Dual-Database Architecture
| Database | Role | Identifier / Location |
| :--- | :--- | :--- |
| **Supabase PostgreSQL** | Primary operational datastore (orders, partners, KYC, payouts, earnings, shifts, tracking, tickets, audit logs, admin RBAC) | External shared SmartRUN Supabase instance (`SUPABASE_URL`); additive DDL in `supabase/migrations/20261223_01`–`06` |
| **Supabase Storage** | Private object storage for KYC docs & proof photos | Buckets: `partner-kyc-docs` (5 MB, images+PDF), `delivery-proofs` (5 MB, images only) |
| **Firebase Firestore** | Minimal owner-isolated rider profile mirror synced on Phone OTP login | DB ID: `ai-studio-smartrunrider-59f021af-17b8-4a81-a4a5-e91285106edc` (`firebase-blueprint.json`, `firestore.rules`) |

---

## 2. Base Shared Tables (Referenced in Code, DDL Lives Outside This Repo)
> **Critical Visibility Gap:** The original `CREATE TABLE` DDL for the tables below is **NOT present in this repository** (it belongs to the shared SmartRUN customer/core Supabase schema). Column shapes below are inferred from queries and additive migrations.

| Table | Known / Referenced Columns | Used By |
| :--- | :--- | :--- |
| `public.delivery_partners` | `id (UUID)`, `auth_user_id`, `phone`, `name` / `full_name`, `email`, `is_active`, `is_online`, `kyc_status`, `vehicle_type`, `vehicle_number`, `current_lat`, `current_lng`, `last_seen_at`, `rating`, `created_at`, `updated_at` *(extended by migrations `01`, `04`, `05`)* | Auth, dashboard, status, GPS, admin |
| `public.deliveries` | `id (UUID)`, `delivery_partner_id`, `order_id`, `status`, `customer_name`, `customer_phone`, `hub_zone`, `current_lat`, `current_lng`, `created_at`, `picked_up_at`, `delivered_at`, `updated_at` *(extended by migrations `02`, `03`, `04`)* | Order lifecycle, contact relay, GPS, SLA analytics |
| `public.rider_earnings` | `id`, `rider_id` / `delivery_partner_id`, `delivery_id`, `order_id`, `base_pay`, `surge_pay`, `tip`/`tips`, `incentive`, `adjustments`, `amount`/`total_amount`, `duty_minutes`, `earned_at`, `created_at` | Earnings IST view, dashboard, admin incentives |
| `public.rider_payouts` | `id`, `rider_id` / `delivery_partner_id`, `amount`, `status`, `period_start`, `period_end`, `reference_id`/`utr`, `paid_at`, `created_at` | Payouts tab |
| `public.rider_shifts` | `id`, `rider_id` / `delivery_partner_id`, `shift_date`, `slot_id`, `status`, `created_at`, `updated_at` | Shift booking |

*Customer tables such as `orders`, `order_items`, `products`, `customers`, `addresses`, `payments`, and `carts` are **never directly queried** in this repository.*

---

## 3. Additive Migrations Present in `/supabase/migrations/`
| Migration File | Tables Created / Altered | RPC Functions Defined |
| :--- | :--- | :--- |
| `20261223_01_stage4_auth_kyc_payouts.sql` | Alters `delivery_partners` (`account_status`, `suspended_reason`, `rejection_reason`, `address`, `emergency_contact_*`, `hub_zone`, `dl_number`, `dl_expiry`, `profile_photo_key`, `approved_by`, `approved_at`, `deletion_requested_at`); creates `partner_documents`, `partner_payout_accounts` (RLS on) | `find_auth_user_id_by_phone_or_email(TEXT[], TEXT)` (service-role only) |
| `20261223_02_stage6_assignment_concurrency.sql` | Alters `deliveries` (`offer_expires_at`, `assigned_at`, `rejected_by_partner_ids`, `reassigned_count`); creates `delivery_assignment_events` (RLS on) | `rider_accept_delivery(UUID)` (`FOR UPDATE`), `rider_reject_delivery(UUID, TEXT)`, `requeue_expired_delivery_offers()` (service-role only) |
| `20261223_03_stage7_pickup_delivery_otp.sql` | Alters `deliveries` (`arrived_pickup_at`, `arrived_customer_at`, `proof_storage_key`, `cod_collected`, `cod_collected_amount`); creates `delivery_status_history`, `delivery_otp_attempts` (RLS on) | `rider_mark_arrived_pickup(UUID)`, `rider_mark_arrived_customer(UUID)`, `record_delivery_otp_failure(...)` (service-role only) |
| `20261223_04_stage8_location_contact.sql` | Creates `rider_location_history`, `rider_location_rate_limits` (RLS on); ensures `current_lat`/`current_lng` on `delivery_partners` and `deliveries` | `check_and_record_location_ping(TEXT, DOUBLE PRECISION)` (service-role only) |
| `20261223_05_stage9_settings_notifications_tickets.sql` | Creates `partner_settings`, `partner_notifications`, `partner_push_tokens`, `partner_support_tickets`, `partner_audit_logs` (RLS on); alters `delivery_partners` (`deleted_at`, `deletion_reason`) | — |
| `20261223_06_stage10_admin_rbac.sql` | Creates `admin_users`, `partner_announcements` (RLS on) + indexes on audit/ticket tables | — |

### Legacy Pre-Existing RPCs Referenced (DDL Outside This Repo)
- `rider_my_deliveries()`
- `rider_mark_picked_up(...)`
- `rider_complete_delivery(...)`

---

## 4. Verified Schema-vs-Code Mismatches (Critical Before Production)
| Table | Column in SQL Migration | Column Queried in `src/lib/adminRouter.ts` | Runtime Effect |
| :--- | :--- | :--- | :--- |
| `partner_documents` | `rejection_note` (`migrations/01:43`) | `rejection_reason` (`adminRouter.ts:295`) | Query errors; silently falls back to `documents: []`. |
| `partner_payout_accounts` | `ifsc_code`, `account_last4`, `is_verified` (`migrations/01:60-65`) | `bank_ifsc`, `bank_account_masked`, `verification_status` (`adminRouter.ts:299`) | Query errors; silently falls back to `payoutAccount: null`. |
| `delivery_otp_attempts` | `failed_attempts` (`migrations/03:32`) | `attempts` (`adminRouter.ts:600-601`) | Query errors; silently reports `otpLocked: false`. |
| `deliveries` | `offer_expires_at` (`migrations/02:6`) & `status = 'offered'` (`migrations/02:202`) | `assignment_expires_at` & `status = 'assigned'` (`adminRouter.ts:699-704`) | Falls back to omitting expiry; auto-requeue RPC ignores row. |

### Type Consistency Notes
- `delivery_partners.id` is `UUID` (per FK references in `migrations/01`), while tables added in migrations `04`–`06` (`rider_location_rate_limits`, `partner_settings`, `partner_notifications`, `partner_push_tokens`, `partner_support_tickets`, `partner_audit_logs`) store `partner_id` as `TEXT` without FK constraints. That prevents type-cast errors if IDs ever vary, but sacrifices DB-level referential integrity / cascade deletes.
- `src/lib/routes.ts` supports both `rider_id` and `delivery_partner_id` column conventions defensively on `rider_earnings`, `rider_payouts`, and `rider_shifts` because legacy schema names weren't confirmed in this repo.

---

## 5. Firebase Firestore Schema (`firebase-blueprint.json` + `firestore.rules`)
- **Single collection:** `/riders/{riderId}`
  - Fields: `uid`, `phone` (E.164), `name` (1–100 chars), `kycStatus` (`pending|submitted|verified|rejected`), `createdAt`, `updatedAt`, `lastLoginAt`.
  - Security: `get` owner-only; `list: false`; `delete: false`; `create` forces `kycStatus == 'pending'` and server timestamps; `update` allows only `['name', 'updatedAt', 'lastLoginAt']`.
  - **Gap:** Startup check `getDocFromServer(doc(db, 'test', 'connection'))` (`src/lib/firebase.ts:86`) runs on import and hits default-deny (logs nothing unless offline, harmless but triggers an extra denied read per boot).
