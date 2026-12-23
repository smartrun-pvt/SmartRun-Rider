# API_CONTRACTS.md — Strict Schema Lock
*Contracts defining request/response shapes between Rider Frontend and Express/Supabase Backend*

---

## 1. Cloud Run Health Checks
- **Endpoints:** `GET /health` and `GET /healthz`
- **Response `200 OK`:**
```json
{
  "status": "ok",
  "service": "smartrun-partner-app",
  "timestamp": "2026-12-05T06:00:00.000Z",
  "uptime": 124.5
}
```
- **Readiness Endpoint:** `GET /readyz`
- **Response `200 OK`:** `{ "status": "ready", "service": "smartrun-partner-app", "checks": { "envConfigured": true, "databaseReachable": true, "sessionSecretValid": true }, "timestamp": "..." }`
- **Response `503 Service Unavailable`:** `{ "status": "not_ready", "service": "smartrun-partner-app", "checks": { ... }, "missingEnv": ["..."], "timestamp": "..." }` (never exposes secret values).

---

## 2. Rider Phone OTP Login & Session Cookies
- **Endpoint:** `POST /api/auth/login`
- **Auth:** Public (rate-limited: 15 req / 15 min per IP)
- **Request Body (Zod):** `{ "idToken": "<firebase-phone-id-token>" }`
- **Response `200 OK`:** Sets `HttpOnly` cookie `smartrun_refresh` (`Path=/api/auth`; `Secure; SameSite=None; Partitioned` on HTTPS/prod, `SameSite=Lax` on plain `http://localhost` dev). Returns `refresh_token: ""` in JSON body.
```json
{
  "success": true,
  "session": {
    "access_token": "<supabase-jwt>",
    "refresh_token": "",
    "expires_in": 3600,
    "expires_at": 1796454000,
    "token_type": "bearer"
  },
  "user": { "id": "<auth-user-uuid>", "phone": "+919876543210" },
  "partner": {
    "id": "ptr_9921448",
    "name": "Rider Name",
    "phone": "+919876543210",
    "email": null,
    "kyc_status": "verified",
    "account_status": "approved",
    "suspended_reason": null,
    "is_online": false,
    "is_active": true
  }
}
```
- **Error `403 Forbidden` (suspended):** `{ "success": false, "account_status": "suspended", "suspended_reason": "...", "error": "Account suspended..." }`
- **Error `403 Forbidden` (not registered / pending / rejected):** `{ "success": false, "error": "..." }`

### `POST /api/auth/refresh`
- **Auth:** `smartrun_refresh` `HttpOnly` cookie + CSRF guard (`Origin` allowlist or `X-Requested-With: SmartRunRider`).
- **Response `200 OK`:** Rotates `smartrun_refresh` cookie and returns `{ "success": true, "session": { ... }, "user": { ... }, "partner": { ... } }`.
- **Errors:** `403` untrusted origin / suspended account; `401` missing or expired refresh cookie.

### `POST /api/auth/logout`
- **Auth:** CSRF guard (`Origin` allowlist or `X-Requested-With: SmartRunRider`).
- **Response `200 OK`:** Clears `smartrun_refresh` cookie (`Max-Age=0`) and returns `{ "success": true }`.

---

## 3. Partner Profile & Online/Offline Status
*All endpoints below require `Authorization: Bearer <supabase-access-token>` (`requireRider`).*

### `GET /api/partner/me`
- **Response `200 OK`:**
```json
{
  "success": true,
  "partner": { "id": "ptr_9921448", "name": "Rider Name", "kyc_status": "verified", "is_online": true },
  "kyc_status": "verified"
}
```

### `GET /api/partner/dashboard`
- **Purpose:** Single round-trip live dashboard hydration (IST-scoped KPIs + masked payout account summary; never returns encrypted/raw bank or UPI numbers).
- **Response `200 OK`:**
```json
{
  "success": true,
  "partner": { "id": "ptr_9921448", "name": "Rider Name", "kyc_status": "verified", "account_status": "approved", "is_online": false },
  "kpis": {
    "todayDeliveries": 3,
    "pendingDeliveries": 1,
    "totalDeliveries": 42,
    "todayEarnings": 460,
    "weeklyEarnings": 3240,
    "rating": 4.9
  },
  "payoutAccount": { "method": "bank", "holder": "Rider Name", "masked": "XXXX4321" },
  "generatedAt": "2026-12-23T18:45:00.000Z"
}
```

### `PUT /api/partner/status`
- **Request Body (Zod):** `{ "isOnline": true }`
- **Guard:** Returns `403` if `isOnline: true` and `kyc_status !== 'verified'`.
- **Response `200 OK`:**
```json
{
  "success": true,
  "partnerId": "ptr_9921448",
  "isOnline": true,
  "updatedAt": "2026-12-05T06:05:00.000Z",
  "message": "Partner status is now Online. Ready to receive orders."
}
```

---

## 4. Rider Orders & Deliveries (User-Scoped Supabase RPCs)

### `GET /api/orders`
- Calls RPC `rider_my_deliveries` using rider's Bearer JWT (`auth.uid()`).
- Defensively strips plaintext OTP fields (`delivery_otp`, `deliveryOtp`, `customer_otp`, `otp`, `otp_hash`) before returning orders.
- **Response `200 OK`:** `{ "success": true, "serverTime": "...", "orders": [] }`

### `PATCH /api/orders/:id/status`
- **Request Body (Zod):** `{ "status": "picked_up" }`
- Calls RPC `rider_mark_picked_up` as the rider.
- **Response `200 OK`:**
```json
{
  "success": true,
  "orderId": "del_101",
  "status": "picked_up",
  "updatedAt": "2026-12-05T06:10:00.000Z",
  "data": null
}
```

### `POST /api/orders/:id/deliver`
- **Request Body (Zod):** `{ "otp": "4821" }` (4–8 digits)
- Calls RPC `rider_complete_delivery` as the rider.
- **Guard:** Max 5 wrong OTP attempts per `(riderId, deliveryId)` with concurrency lock (`429` once exhausted).
- **Response `200 OK`:**
```json
{
  "success": true,
  "orderId": "del_101",
  "status": "delivered",
  "updatedAt": "2026-12-05T06:25:00.000Z",
  "data": null
}
```

---

## 5. Rider Location Telemetry
- **Endpoint:** `POST /api/location`
- **Request Body (Zod):**
```json
{
  "lat": 12.9716,
  "lng": 77.5946,
  "accuracy": 8.5,
  "speed": 6.2,
  "deliveryId": "del_101"
}
```
- **Guards:**
  - `403` if rider is offline **unless** `deliveryId` belongs to the rider in an active delivery status (`assigned`, `arrived_pickup`, `picked_up`, `in_transit`, `out_for_delivery`, `arrived_customer`).
  - `429` (+ `Retry-After`) if called more than once per 3 seconds per rider (DB-backed via `check_and_record_location_ping` RPC across Cloud Run instances; memory fallback only when migration is not applied).
  - Ownership check enforced on `deliveries` update (`delivery_partner_id = rider.id`).
- **Response `200 OK`:**
```json
{
  "success": true,
  "lat": 12.9716,
  "lng": 77.5946,
  "accuracy": 8.5,
  "speed": 6.2,
  "deliveryUpdated": true,
  "updatedAt": "2026-12-05T06:12:00.000Z"
}
```

---

## 6. Earnings & Payouts

### `GET /api/earnings?range=daily|week|month`
- Aggregates `rider_earnings` for authenticated rider.
- **Response `200 OK`:**
```json
{
  "success": true,
  "range": "daily",
  "summary": {
    "totalAmount": 1010,
    "basePay": 750,
    "surgePay": 120,
    "tips": 140,
    "incentive": 0,
    "adjustments": 0,
    "ordersCount": 8,
    "dutyHours": "4h 30m on duty"
  },
  "items": []
}
```

### `GET /api/payouts`
- Returns `rider_payouts` for authenticated rider.
- **Response `200 OK`:**
```json
{
  "success": true,
  "payouts": [
    {
      "id": "pay_1",
      "amount": 4840,
      "status": "paid",
      "periodStart": "2026-11-23",
      "periodEnd": "2026-11-29",
      "referenceId": "UTR123456",
      "paidAt": "2026-12-01T10:00:00.000Z",
      "createdAt": "2026-12-01T09:00:00.000Z"
    }
  ]
}
```

---

## 7. Shifts & Slot Booking

### `GET /api/shifts?from=YYYY-MM-DD&to=YYYY-MM-DD`
- **Response `200 OK`:**
```json
{
  "success": true,
  "from": "2026-12-05",
  "to": "2026-12-09",
  "shifts": [],
  "bookedSlotsByDate": {
    "2026-12-05": ["morn-1", "eve-1"]
  }
}
```

### `PUT /api/shifts/book`
- **Request Body (Zod):**
```json
{
  "dateId": "2026-12-05",
  "slotId": "morn-1",
  "action": "book"
}
```
- **Response `200 OK`:**
```json
{
  "success": true,
  "dateId": "2026-12-05",
  "bookedSlotIds": ["morn-1"],
  "updatedAt": "2026-12-05T06:15:00.000Z"
}
```

---

## 8. Partner Registration & Order Accept / Proof Extensions

### `POST /api/partner/documents/upload-url` (Rate-Limited)
- **Auth:** Rider Bearer JWT **or** Firebase Phone `idToken` in body (for new applicants mid-onboarding).
- **Request Body (Zod):** `{ "docType": "aadhaar"|"pan"|"driving_license"|"vehicle_rc"|"vehicle_insurance"|"profile_photo", "mimeType": "image/jpeg"|"image/png"|"image/webp"|"application/pdf", "fileSizeBytes": 123456, "idToken": "<optional>" }`
- **Response `200 OK`:** `{ "success": true, "storageKey": "<owner>/<docType>/<uuid>.<ext>", "uploadUrl": "<signed-put-url>", "expiresIn": 300 }`
- **Errors:** `401` missing/invalid auth, `400` invalid MIME/size, `503` private `partner-kyc-docs` bucket unavailable.

### `POST /api/auth/register` (Rate-Limited, Public)
- Submits a new rider onboarding application for Admin Verification (always forces `kyc_status: "pending"`, `account_status: "pending"`, `is_active: false`, `is_online: false`). Persists `partner_documents` and AES-256-GCM encrypted `partner_payout_accounts` (bank or UPI) with rollback on insert failures.
- **Request Body (Zod):**
```json
{
  "fullName": "Arjun Sharma",
  "phone": "+919876543210",
  "email": "arjun.sharma@smartrun.in",
  "address": "Sector V, Salt Lake, Kolkata",
  "hubZone": "Salt Lake Sector V",
  "emergencyContactName": "Riya Sharma",
  "emergencyContactPhone": "+919830000000",
  "dlNumber": "WB0220200012345",
  "dlExpiry": "2030-05-12",
  "vehicleType": "bike",
  "vehicleNumber": "WB02AB1234",
  "documents": {
    "aadhaarFile": "aadhaar.pdf",
    "panFile": "pan.pdf",
    "licenseFile": "license.pdf",
    "aadhaarStorageKey": "<optional>",
    "panStorageKey": "<optional>",
    "licenseStorageKey": "<optional>",
    "vehicleRcStorageKey": "<optional>",
    "vehicleInsuranceStorageKey": "<optional>",
    "profilePhotoStorageKey": "<optional>"
  },
  "payoutMethod": "bank",
  "bankAccountHolder": "Arjun Sharma",
  "bankAccountNumber": "123456789012",
  "bankIfsc": "HDFC0001234",
  "upiId": "<optional when payoutMethod is upi>"
}
```
- **Response `201 Created`:**
```json
{
  "success": true,
  "applicationId": "partner_uuid",
  "kyc_status": "pending",
  "account_status": "pending",
  "payoutMasked": "XXXX9012",
  "storagePersisted": true,
  "submittedAt": "2026-12-23T18:00:00.000Z",
  "message": "Application submitted for admin verification."
}
```
- **Conflict `409 Conflict`:** Phone number already registered.

### `POST /api/orders/:id/accept` (`requireRider`)
- **Request Body (Zod):** `{ "action": "accept" | "reject" }`
- Requires `account_status === 'approved'` and `is_online === true` when `action === 'accept'`.
- Calls row-locked `rider_accept_delivery` (`SELECT ... FOR UPDATE`) or `rider_reject_delivery`.
- **Response `200 OK`:** `{ "success": true, "orderId": "...", "status": "assigned" | "rejected", "updatedAt": "..." }`
- **Conflict `409 Conflict`:** `{ "success": false, "code": "ALREADY_ASSIGNED" | "OFFER_EXPIRED", "error": "..." }`

### `POST /api/orders/:id/timeout` (`requireRider`)
- Notifies the backend that an incoming offer countdown reached `0` so expired offers requeue cleanly back to `'pending'` for reassignment.
- **Response `200 OK`:** `{ "success": true, "orderId": "...", "status": "pending", "reassigned": true, "updatedAt": "..." }`
- **Conflict `409 Conflict`:** Offer already accepted/closed by another state change.

### `POST /api/orders/:id/arrived-pickup` (`requireRider`)
- Calls `rider_mark_arrived_pickup` RPC to record `arrived_pickup_at` and transition delivery status.
- **Response `200 OK`:** `{ "success": true, "orderId": "...", "status": "arrived_pickup", "updatedAt": "...", "data": null }`

### `POST /api/orders/:id/arrived-customer` (`requireRider`)
- Calls `rider_mark_arrived_customer` RPC to record `arrived_customer_at` and transition delivery status.
- **Response `200 OK`:** `{ "success": true, "orderId": "...", "status": "arrived_customer", "updatedAt": "...", "data": null }`

### `POST /api/orders/:id/proof-url` (`requireRider`)
- Validates delivery ownership (returns `403` if assigned to another partner), MIME type (`image/jpeg`, `image/png`, `image/webp`), and size (max 5 MB).
- Mints short-lived signed upload URL to private `delivery-proofs` bucket scoped to `<partnerId>/<deliveryId>/<uuid>.<ext>`.
- **Request Body (Zod):** `{ "mimeType": "image/jpeg" | "image/png" | "image/webp", "fileSizeBytes": 123456 }`
- **Response `200 OK`:** `{ "success": true, "bucket": "delivery-proofs", "storageKey": "...", "uploadUrl": "...", "token": "...", "expiresIn": 300 }`
- **Errors:** `400` invalid metadata, `403` unassigned delivery, `503` storage bucket unavailable.

### `POST /api/orders/:id/deliver` (`requireRider`, Server-Side OTP + Proof + COD)
- **Request Body (Zod):** `{ "otp": "4821", "proofStorageKey": "<optional scoped key>", "proofUrl": "<optional https url>", "recipientName": "<optional>", "codCollected": true, "codAmount": 1200 }`
- Validates `proofStorageKey` path confinement to `(riderId, deliveryId)` (no traversal).
- Checks DB-backed lockout in `delivery_otp_attempts` (`429` once 5 wrong attempts reached; records failures via service-role-only `record_delivery_otp_failure` RPC).
- On success: persists `proof_storage_key`, `cod_collected`, `cod_collected_amount`, appends `delivery_status_history` row, and clears attempt counter.
- **Errors:** `400` wrong OTP (`attemptsRemaining`) or invalid proof key, `409` verification already in progress, `429` max wrong attempts reached.

### `GET /api/orders/:id/contact` (`requireRider`, Stage-Gated Masked Contact)
- Verifies delivery ownership (`403`/`404`) and restricts access strictly to active post-pickup delivery stages (`picked_up`, `in_transit`, `out_for_delivery`, `arrived_customer`).
- Never returns the customer's raw phone number. Returns masked display string and optional `MASKED_CALL_PROXY_NUMBER` relay.
- **Response `200 OK`:**
```json
{
  "success": true,
  "orderId": "del_101",
  "customerName": "Customer Name",
  "maskedPhone": "+91 ••••••2190",
  "callMode": "masked_proxy",
  "proxyNumber": "+913300000000"
}
```
- **Errors:** `403` unassigned delivery or disallowed stage, `404` delivery not found, `503` contact service unavailable.

---

## 9. History, Settings, Notifications, Push Tokens, Support Tickets & Account Deletion *(Stage 9)*
*All endpoints below require `Authorization: Bearer <supabase-access-token>` (`requireRider`) and scope strictly to `req.rider!.id`.*

### `GET /api/earnings?range=daily|week|month` *(IST Update)*
- Buckets (`daily`, Monday–Sunday `week`, `month`) are now calculated strictly in **`Asia/Kolkata` (IST)** via `getIstBucketInfo`.

### `GET /api/orders/history?status=all|delivered|cancelled|rejected&q=<search>&from=YYYY-MM-DD&to=YYYY-MM-DD`
- Returns rider-owned historical orders with sensitive fields (`delivery_otp`, `customer_phone`, etc.) stripped and filtered by status, IST date range, and free-text query.
- **Response `200 OK`:** `{ "success": true, "filters": { "status": "all", "q": "", "from": null, "to": null }, "orders": [], "count": 0 }`

### `GET /api/partner/settings` & `PUT /api/partner/settings`
- Persists partner preferences (`pushAlerts`, `orderSound`, `orderVibration`, `shiftReminders`, `mapApp`: `'google'|'apple'|'in_app'`, `language`: `'en'|'hi'|'bn'`) in `partner_settings`.
- **Response `200 OK`:** `{ "success": true, "settings": { ... }, "persisted": true }`

### `GET /api/partner/notifications`
- Lists recent rider notifications with computed relative timestamps.
- **Response `200 OK`:** `{ "success": true, "notifications": [], "unreadCount": 0 }`

### `POST /api/partner/notifications/:id/read` & `POST /api/partner/notifications/read-all`
- Marks one or all rider notifications as read (`:id` validated as UUID).
- **Response `200 OK`:** `{ "success": true, "updated": true }`

### `POST /api/partner/push-token`
- Registers a device push token (`token`: 20–1024 chars, `platform`: `'web'|'android'|'ios'`) in `partner_push_tokens`.
- **Response `200 OK`:** `{ "success": true, "platform": "web", "registeredAt": "..." }`

### `GET /api/partner/support-tickets` & `POST /api/partner/support-tickets`
- Lists or creates support tickets (`category`: `'order'|'payout'|'account'|'safety'|'general'`, optional `deliveryId`, `subject` 3–120 chars, `description` 8–1500 chars) in `partner_support_tickets`.
- **Response `201 Created` (`POST`):** `{ "success": true, "ticket": { "id": "...", "category": "order", "subject": "...", "description": "...", "status": "open", "created_at": "..." } }`

### `DELETE /api/partner/me`
- **Request Body (Zod):** `{ "confirmation": "DELETE", "reason": "<optional max 240 chars>" }`
- **Active-Delivery Guard (`409 Conflict`):** Blocks deletion (`ACTIVE_DELIVERY_EXISTS`) if the partner has any delivery in `assigned`, `arrived_pickup`, `picked_up`, `in_transit`, `out_for_delivery`, or `arrived_customer`.
- Soft-deactivates (`is_active = false`, `is_online = false`, `account_status = 'suspended'`, `deleted_at`, `deletion_reason`), removes `partner_push_tokens`, inserts `partner_audit_logs` (`partner_self_delete`), and clears the `smartrun_refresh` cookie (`Max-Age=0`).
- **Response `200 OK`:** `{ "success": true, "deactivatedAt": "...", "message": "Your partner account has been deactivated and signed out." }`

---

## 10. Admin & Operations RBAC Endpoints *(Stage 10)*
*All endpoints under `/api/admin/*` require `Authorization: Bearer <supabase-access-token>` verified by `requireAdmin` (role resolved strictly from active `public.admin_users` row or server-controlled JWT `app_metadata.role`; never `user_metadata`) plus least-privilege `requireAdminPermission`. Riders receive `403 Forbidden`.*

| Method & Path | Permission | Purpose |
| :--- | :--- | :--- |
| `GET /api/admin/partners?status=&online=&hub=&q=&limit=` | `partners:read` | List partners with sensitive fields masked & normalized `account_status`. |
| `GET /api/admin/partners/:id` | `partners:read` | Detailed view with masked payout summary & 5-min signed KYC doc URLs. |
| `PATCH /api/admin/partners/:id/kyc` | `partners:kyc` | Approve/reject KYC (`reason` required on reject) + notification + audit log. |
| `PATCH /api/admin/partners/:id/status` | `partners:status` | Activate/suspend partner (`reason` required on suspend; forces offline) + audit log. |
| `GET /api/admin/fleet/live` | `fleet:read` | Live coords of online or actively delivering partners + active order ref. |
| `GET /api/admin/deliveries/active` | `deliveries:read` | Active/pending deliveries with 60-min SLA countdown, stuck-pickup & OTP lockout flags. |
| `POST /api/admin/orders/:id/assign` | `orders:assign` | Assign/reassign order to approved, active, online partner (`409` if ineligible/closed). |
| `GET /api/admin/partners/:id/earnings` | `earnings:read` | Partner earnings ledger & component totals. |
| `POST /api/admin/incentives` | `incentives:write` | Issue incentive/adjustment (`finance_admin`/`super_admin`) + notification + audit log. |
| `GET /api/admin/complaints?status=&limit=` | `complaints:read` | List partner support tickets/complaints. |
| `PATCH /api/admin/complaints/:id` | `complaints:write` | Update ticket status (`open\|in_progress\|resolved\|closed`) + notification + audit log. |
| `POST /api/admin/announcements` | `announcements:write` | Broadcast announcement globally or by Kolkata `hubZone` + persist history + audit log. |
| `GET /api/admin/analytics/sla?days=7` | `analytics:read` | 60-min SLA compliance %, acceptance rate, avg pickup/drop times & hub breakdown. |
| `GET /api/admin/audit-logs?partnerId=&action=&limit=` | `audit:read` | Read append-only `partner_audit_logs` records. |


