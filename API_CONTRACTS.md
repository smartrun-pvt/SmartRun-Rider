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
- **Response `200 OK`:** `{ "success": true, "orders": [] }`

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
  - `403` if rider is offline (`is_online === false`).
  - `429` (+ `Retry-After`) if called more than once per 3 seconds per rider.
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
- Requires `kyc_status === 'verified'` and `is_online === true` when `action === 'accept'`.
- **Response `200 OK`:** `{ "success": true, "orderId": "...", "status": "assigned" | "rejected", "updatedAt": "..." }`

### `POST /api/orders/:id/deliver` (`requireRider`, Optional Delivery Proof)
- Accepts optional `proofUrl` (strictly `https://` URL, non-localhost) and optional `recipientName` alongside required `otp`.
