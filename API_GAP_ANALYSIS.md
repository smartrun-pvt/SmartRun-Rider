# API_GAP_ANALYSIS.md — Existing vs Required API Inventory
*All new endpoints preserve backward compatibility with existing `API_CONTRACTS.md` routes.*

---

## 1. Existing Endpoints Audit (`src/lib/routes.ts`)
| Method & Path | Auth | Current Status | Issues / Required Changes |
| :--- | :--- | :--- | :--- |
| `GET /health`, `GET /healthz` | Public | Complete | Optionally add shallow DB readiness check on `/readyz`. |
| `POST /api/auth/login` | Public + RL | Partial | Replace `listUsers` scan (`AUD-008`); emit `HttpOnly; Secure; SameSite=None; Partitioned` refresh cookie; handle `suspended` status distinctly (`403`). |
| `POST /api/auth/register` | Public + RL | Broken (`AUD-001`) | Silently drops `documents` and bank details. Add optional `address`, `emergencyContact`, `dlNumber`, `dlExpiry`, `upiId`, `profilePhotoKey`, and persist document/payout rows. |
| `GET /api/partner/me` | `requireRider` | Complete | Add `pendingDeliveriesCount`, `todayDeliveriesCount`, `totalDeliveriesCount`, `suspendedReason`, `maskedBankAccount`, `upiMasked`. |
| `PUT /api/partner/status` | `requireRider` | Partial | Enforce `kyc_status === 'verified'` and `account_status === 'active'`; allow going offline even with active delivery without cancelling it. |
| `GET /api/orders` | `requireRider` | Partial | Strip any OTP field; support `?scope=active\|requests\|all`; return customer contact only when delivery stage allows (`AUD-014`). |
| `POST /api/orders/:id/accept` | `requireRider` | Partial | Return explicit `409 Conflict` when order already assigned or timed out; support optional `reason` on `reject`. |
| `PATCH /api/orders/:id/status` | `requireRider` | Partial | Accept `picked_up` (existing) plus optional `pickupProofKey` and `verifiedItemIds`; add `arrived_pickup` / `arrived_customer` dedicated routes below. |
| `POST /api/orders/:id/deliver` | `requireRider` | Partial | Move OTP lockout from in-memory `guards.ts` to DB (`AUD-005`); enforce mandatory `proofUrl` / `proofObjectKey` and `codCollected` when `payment_mode === 'cash'`. |
| `POST /api/location` | `requireRider` | Partial | Allow pings while `is_online === true` **OR** partner has an active assigned delivery; move throttle to DB/Redis (`AUD-005`); add `heading` & `recordedAt`. |
| `GET /api/earnings` | `requireRider` | Complete | Include `pendingPayoutAmount` and `completedPayoutAmount` summary fields; filter strictly by Kolkata IST (`Asia/Kolkata`) day boundaries instead of UTC! |
| `GET /api/payouts` | `requireRider` | Complete | Add `?status=pending\|processing\|paid\|failed` filter and masked settlement destination label. |
| `GET /api/shifts` | `requireRider` | Complete | Return slot capacity / availability metadata. |
| `PUT /api/shifts/book` | `requireRider` | Complete | Enforce capacity limits & cutoff window server-side. |

---

## 2. Missing Partner Endpoints (To Build)
| Priority | Method & Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| **P0** | `POST /api/auth/refresh` | Refresh cookie + Origin check | Mint new short-lived Supabase `access_token` on reload without `localStorage`. |
| **P0** | `POST /api/auth/logout` | `requireRider` / cookie | Revoke/clear refresh cookie and optionally set `is_online=false` when no active delivery. |
| **P0** | `POST /api/partner/documents/upload-url` | Public (signed registration token) or `requireRider` | Return short-lived signed upload URL for Aadhaar, PAN, DL, RC, Insurance, Profile Photo (validates MIME & `<=5MB`). |
| **P0** | `POST /api/orders/:id/proof-url` | `requireRider` | Return signed upload URL scoped to `delivery-proofs/{deliveryId}/{type}.jpg` (pickup or drop-off). |
| **P0** | `POST /api/orders/:id/arrived-pickup` | `requireRider` | Record `arrived_pickup_at` + optional GPS proximity check + write status history event & sync customer view. |
| **P0** | `POST /api/orders/:id/arrived-customer` | `requireRider` | Record `arrived_customer_at` + notify customer to share OTP + write status history event. |
| **P0** | `DELETE /api/partner/me` | `requireRider` | Submit account deletion/deactivation request (blocks if active undelivered order exists unless handed off). |
| **P1** | `PATCH /api/partner/me` | `requireRider` | Update editable non-KYC fields (address, emergency contact, profile photo key). |
| **P1** | `GET /api/orders/history` | `requireRider` | Paginated (`limit`, `cursor`) history of `delivered`, `cancelled`, `rejected` orders with `?from=&to=&status=&q=` search. |
| **P1** | `GET /api/partner/settings` & `PUT /api/partner/settings` | `requireRider` | Persist `pushAlerts`, `orderSound`, `orderVibration`, `shiftReminders`, `mapApp`, `language` (`en\|hi\|bn`). |
| **P1** | `GET /api/notifications` & `PATCH /api/notifications/:id/read` & `POST /api/notifications/read-all` | `requireRider` | Persistent notification inbox (assignment, cancellation, earnings, incentive, KYC, announcements). |
| **P1** | `POST /api/partner/push-token` | `requireRider` | Register/update FCM device token for background push notifications. |
| **P2** | `POST /api/support/tickets` & `GET /api/support/tickets` | `requireRider` | Create and track help/support issues linked optionally to `deliveryId`. |
| **P2** | `POST /api/orders/:id/payment-collected` | `requireRider` | Explicitly confirm COD cash/UPI collection before `POST /api/orders/:id/deliver`. |

---

## 3. Missing Admin & Operations Endpoints (RBAC: `requireAdmin`)
*Designed to plug directly into the existing SmartRUN Admin dashboard — no duplicate admin UI needed.*

| Priority | Method & Path | Purpose |
| :--- | :--- | :--- |
| **P1** | `GET /api/admin/partners?status=&online=&q=` | List registered partners, KYC status, online/offline flag, vehicle class, rating. |
| **P1** | `GET /api/admin/partners/:id` | Detailed view with expiring signed document links & masked bank/UPI status. |
| **P1** | `PATCH /api/admin/partners/:id/kyc` | Approve/reject partner KYC (`reason` required on reject) + audit log + push notification. |
| **P1** | `PATCH /api/admin/partners/:id/status` | Activate or suspend partner (`suspended_reason`) + force offline + audit log. |
| **P1** | `GET /api/admin/fleet/live` | Authorized live coordinates of online / actively delivering partners for ops map. |
| **P1** | `POST /api/admin/orders/:id/assign` | Assign/reassign delivery atomically to an approved online partner with timeout (`assignment_expires_at`). |
| **P1** | `GET /api/admin/deliveries/active` | Monitor active deliveries, SLA countdown (60-min), stuck pickups, OTP lockouts. |
| **P2** | `GET /api/admin/partners/:id/earnings` & `POST /api/admin/incentives` | View partner earnings breakdown and issue backend-controlled bonuses/adjustments. |
| **P2** | `GET /api/admin/complaints` & `PATCH /api/admin/complaints/:id` | Review delivery complaints / support tickets and resolve with audit trail. |
| **P2** | `POST /api/admin/announcements` | Broadcast notification to all active partners or Kolkata hub zone. |
| **P2** | `GET /api/admin/analytics/sla` | SLA compliance, acceptance rate, avg pickup/drop times, hub performance. |

---

## 4. API Security & Contract Rules
- Every mutation accepts optional `Idempotency-Key` header (prevents duplicate assignment, duplicate pickup, duplicate payout).
- All timestamps returned in ISO-8601 UTC; business-day aggregation (`daily`, `week`, `month`) computed in `Asia/Kolkata` (IST, UTC+05:30).
- Never return raw `delivery_otp`, `aadhaar_number`, `pan_number`, or full `bank_account_number` in any API response.
