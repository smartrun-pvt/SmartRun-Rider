# EXISTING_API_INVENTORY.md — Complete Existing Endpoint Inventory
*Extracted directly from `server.ts`, `src/lib/routes.ts`, `src/lib/ordersRouter.ts`, `src/lib/partnerLifecycleRouter.ts`, and `src/lib/adminRouter.ts` (Read-Only).*

> **Important Note on Customer APIs:** Customer-facing endpoints (product catalogue, cart, checkout, payment gateway, customer registration, customer order creation, and customer live tracking read APIs) are **NOT in this repository**. They live in the separate SmartRUN customer application/backend.

---

## 1. Infrastructure & Health Endpoints (`server.ts`)
| Method & Path | Auth | Rate Limit | Purpose & Notes |
| :--- | :--- | :--- | :--- |
| `GET /health` | Public | None | Cloud Run liveness check (`200 OK`, uptime, service name). |
| `GET /healthz` | Public | None | Kubernetes/Cloud Run liveness alias (`200 OK`). |
| `GET /readyz` | Public | None | Readiness probe checking required env vars, `SESSION_SECRET >= 32` (prod), and shallow `delivery_partners` ping (`200` or `503`). |
| `GET *` (prod) | Public | None | SPA HTML fallback with `Cache-Control: no-cache`. |

---

## 2. Authentication & Onboarding Endpoints (`src/lib/routes.ts`)
*Mounted under `/api`.*

| Method & Path | Auth | Rate Limit | Request / Response Summary | Android Readiness |
| :--- | :--- | :--- | :--- | :--- |
| `POST /api/auth/login` | Public (Firebase ID Token) | `authRateLimiter` (15/15m) | Verifies Firebase Phone `idToken`, maps to Supabase Auth, sets `smartrun_refresh` `HttpOnly` cookie, returns `access_token`, `partner`, `account_status`. Rejects unregistered/pending/suspended (`403`). | Needs native refresh-token delivery option (`AUD-R05`). |
| `POST /api/auth/refresh` | `smartrun_refresh` cookie + CSRF | `authRateLimiter` | Rotates refresh cookie and returns fresh Supabase `access_token` + `partner`. | Web-oriented (Cookie + Origin); add mobile bearer/body option for native OkHttp. |
| `POST /api/auth/logout` | CSRF header/origin | None | Clears `smartrun_refresh` cookie (`Max-Age=0`). | Reusable; add server-side token revocation for stolen devices. |
| `POST /api/partner/documents/upload-url` | Bearer JWT or Firebase `idToken` | `authRateLimiter` | Validates `docType`, MIME (`JPG`/`PNG`/`WebP`/`PDF`), size (`<=5MB`); returns signed PUT URL to private `partner-kyc-docs` bucket. | Directly reusable from Android (`OkHttp` binary `PUT`). |
| `POST /api/auth/register` | Public | `authRateLimiter` | Submits full partner KYC application (forces `pending`, `is_active: false`, `is_online: false`); persists `partner_documents` + AES-256-GCM encrypted `partner_payout_accounts` with rollback. | Directly reusable from Android. |

---

## 3. Partner Profile, Status, Location, Earnings & Shifts (`src/lib/routes.ts`)
*All require `Authorization: Bearer <supabase-access-token>` (`requireRider`).*

| Method & Path | Request / Query | Response / Side Effects |
| :--- | :--- | :--- |
| `GET /api/partner/me` | — | Returns sanitized partner profile + `kyc_status`. |
| `GET /api/partner/dashboard` | — | Single round-trip IST-scoped KPIs (`todayDeliveries`, `pendingDeliveries`, `totalDeliveries`, `todayEarnings`, `weeklyEarnings`, `rating`) + masked payout summary. |
| `PUT /api/partner/status` | `{ isOnline: boolean }` | Blocks `isOnline: true` unless `kyc_status === 'verified'` / approved (`403`). |
| `POST /api/location` | `{ lat, lng, accuracy, speed, deliveryId? }` | Allowed when online **or** carrying an active owned delivery. DB-throttled (1/3s, `429` + `Retry-After`). Inserts `rider_location_history` & updates `delivery_partners` + `deliveries.current_lat/lng`. |
| `GET /api/earnings` | `?range=daily\|week\|month` | Aggregates `rider_earnings` strictly in `Asia/Kolkata` (IST) buckets. |
| `GET /api/payouts` | — | Lists `rider_payouts` for authenticated partner. |
| `GET /api/shifts` | `?from=YYYY-MM-DD&to=YYYY-MM-DD` | Returns shift records and `bookedSlotsByDate`. |
| `PUT /api/shifts/book` | `{ dateId, slotId, action: 'book'\|'cancel' }` | Books/cancels shift slot and returns authoritative `bookedSlotIds`. |

---

## 4. Orders & Delivery Execution Endpoints (`src/lib/ordersRouter.ts`)
*All require `requireRider`.*

| Method & Path | Request / Params | RPC / Storage / Notes |
| :--- | :--- | :--- |
| `GET /api/orders` | — | Best-effort requeues expired offers; calls `rider_my_deliveries` as rider JWT; strips plaintext OTP fields defensively. |
| `POST /api/orders/:id/accept` | `{ action: 'accept'\|'reject', reason? }` | Row-locked `rider_accept_delivery` or `rider_reject_delivery`; returns `409 Conflict` (`ALREADY_ASSIGNED` / `OFFER_EXPIRED`). |
| `POST /api/orders/:id/timeout` | — | Requeues expired offer back to `pending` for reassignment (`409` if already resolved). |
| `POST /api/orders/:id/arrived-pickup` | — | Calls `rider_mark_arrived_pickup` RPC; writes `delivery_status_history`. |
| `POST /api/orders/:id/arrived-customer` | — | Calls `rider_mark_arrived_customer` RPC; writes `delivery_status_history`. |
| `POST /api/orders/:id/proof-url` | `{ mimeType, fileSizeBytes }` | Verifies ownership (`403`), validates JPG/PNG/WebP `<=5MB`, mints signed upload URL to private `delivery-proofs`. |
| `PATCH /api/orders/:id/status` | `{ status: 'picked_up' }` | Calls `rider_mark_picked_up` RPC as rider JWT. |
| `POST /api/orders/:id/deliver` | `{ otp, proofStorageKey?, proofUrl?, recipientName?, codCollected?, codAmount? }` | Server-side OTP verification + DB lockout (`delivery_otp_attempts`, `429` at 5 failures), proof key confinement, COD check, `delivery_status_history` insert. |
| `GET /api/orders/:id/contact` | — | Ownership-checked & stage-gated (`picked_up`, `in_transit`, `out_for_delivery`, `arrived_customer`). Never exposes raw customer phone; returns masked display + `MASKED_CALL_PROXY_NUMBER`. |

---

## 5. History, Settings, Notifications, Push, Tickets & Deletion (`src/lib/partnerLifecycleRouter.ts`)
*All require `requireRider`.*

| Method & Path | Request / Query | Notes |
| :--- | :--- | :--- |
| `GET /api/orders/history` | `?status=all\|delivered\|cancelled\|rejected&q=&from=&to=` | Rider-owned historical orders with sensitive fields stripped & IST date filter. |
| `GET /api/partner/settings` | — | Fetches persistent preferences (`en`/`hi`/`bn`, map app, alert toggles). |
| `PUT /api/partner/settings` | `{ pushAlerts?, orderSound?, orderVibration?, shiftReminders?, mapApp?, language? }` | Upserts `partner_settings`. |
| `GET /api/partner/notifications` | — | Returns inbox notifications + `unreadCount` + relative timestamps. |
| `POST /api/partner/notifications/read-all` | — | Marks all rider notifications read. |
| `POST /api/partner/notifications/:id/read` | `:id` (UUID) | Marks single notification read (`owner`-scoped). |
| `POST /api/partner/push-token` | `{ token, platform: 'web'\|'android'\|'ios' }` | **Already supports `'android'` platform!** Upserts `partner_push_tokens`. |
| `GET /api/partner/support-tickets` | — | Lists partner's own support tickets. |
| `POST /api/partner/support-tickets` | `{ category, deliveryId?, subject, description }` | Creates ticket (`201 Created`). |
| `DELETE /api/partner/me` | `{ confirmation: 'DELETE', reason? }` | Soft-deactivates (`409 ACTIVE_DELIVERY_EXISTS` if carrying active order), deletes push tokens, logs `partner_audit_logs`, clears refresh cookie. |

---

## 6. Admin & Operations RBAC Endpoints (`src/lib/adminRouter.ts`)
*All mounted under `/api/admin`, protected by `requireAdmin` + `requireAdminPermission`. Riders receive `403`.*

| Method & Path | Permission | Known Audit Issue |
| :--- | :--- | :--- |
| `GET /api/admin/partners` | `partners:read` | — |
| `GET /api/admin/partners/:id` | `partners:read` | **`AUD-R01` & `AUD-R02`:** column name mismatches on `partner_documents` & `partner_payout_accounts`. |
| `PATCH /api/admin/partners/:id/kyc` | `partners:kyc` | — |
| `PATCH /api/admin/partners/:id/status` | `partners:status` | — |
| `GET /api/admin/fleet/live` | `fleet:read` | — |
| `GET /api/admin/deliveries/active` | `deliveries:read` | **`AUD-R03`:** queries `attempts` instead of `failed_attempts`. |
| `POST /api/admin/orders/:id/assign` | `orders:assign` | **`AUD-R04`:** writes `assignment_expires_at` / `'assigned'` instead of `offer_expires_at` / `'offered'`. |
| `GET /api/admin/partners/:id/earnings` | `earnings:read` | — |
| `POST /api/admin/incentives` | `incentives:write` | — |
| `GET /api/admin/complaints` | `complaints:read` | — |
| `PATCH /api/admin/complaints/:id` | `complaints:write` | — |
| `POST /api/admin/announcements` | `announcements:write` | — |
| `GET /api/admin/analytics/sla` | `analytics:read` | — |
| `GET /api/admin/audit-logs` | `audit:read` | — |
