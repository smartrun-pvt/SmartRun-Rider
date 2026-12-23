# DELIVERY_WORKFLOW_ANALYSIS.md — Order Lifecycle & Delivery Partner Workflow Analysis
*Read-Only Audit of `smartrun-pvt/SmartRun-Rider` — No Source or Schema Files Modified*

> **Scope Boundary:** Customer ordering (catalogue, cart, checkout, payment capture, `orders`/`order_items` creation, and customer-facing live order tracking UI) lives **outside this repository** in the separate SmartRUN customer application. This report traces what this repository expects from the shared backend and every workflow step implemented inside the Delivery Partner BFF & PWA.

---

## 1. End-to-End Lifecycle (Customer Order → Partner Delivery → Settlement)

```text
[EXTERNAL: Customer App]
  Browse Catalogue → Cart → Checkout → Payment (online | cash/COD)
    → Creates rows in shared `orders`, `order_items`, and `deliveries` (status: 'pending')
    → (Not present in this repo)

[SHARED BACKEND — THIS REPO: Express BFF + Supabase PostgreSQL RPCs]
  1. Offer Creation / Dispatch
     `pending` → `offered` (with `offer_expires_at`, countdown default 45s)
  2. Partner Accept / Reject / Timeout (Row-Locked `FOR UPDATE`)
     - Accept: `offered` / `pending` / `ready_for_pickup` → `assigned` (single winner `200`, others `409`)
     - Reject: `rider_reject_delivery` → requeued / `rejected`
     - Timeout: `requeue_expired_delivery_offers()` / `POST /api/orders/:id/timeout` → back to `pending`
  3. Pickup Leg
     `assigned` → `navigating_pickup` → `arrived_pickup` (`POST /api/orders/:id/arrived-pickup`)
     → Item Checklist Verification (all items must be checked)
     → `picked_up` (`PATCH /api/orders/:id/status` `{ status: 'picked_up' }`)
  4. Customer Drop Leg
     `picked_up` → `in_transit` / `out_for_delivery` (`navigating_customer`)
     → `arrived_customer` (`POST /api/orders/:id/arrived-customer`)
  5. Handover Verification & Proof
     - Delivery OTP check (`delivery_otp_attempts`, max 5 wrong attempts → `429` lockout)
     - Recipient name check (`>= 2` chars)
     - Proof photo upload (`POST /api/orders/:id/proof-url` → signed PUT to `delivery-proofs`)
     - COD collection confirmation (mandatory when `paymentMode === 'cash'`)
  6. Completion & Earnings Update
     `POST /api/orders/:id/deliver` → `delivered`
     → `delivery_status_history` audit row
     → Partner earnings (`rider_earnings`) & `earnings_updated`
```

---

## 2. Client-Side State Machine (`src/lib/deliveryWorkflow.ts`)
The frontend enforces a strict linear state machine via `ALLOWED_STAGE_TRANSITIONS`:

| From Stage | Allowed Next Stage(s) | Guard / Trigger |
| :--- | :--- | :--- |
| `waiting` | `alert` | Incoming delivery alert |
| `alert` | `waiting`, `assigned` | Reject / timeout → `waiting`; accept while online → `assigned` |
| `assigned` | `navigating_pickup` | Open navigation to hub/store |
| `navigating_pickup` | `arrived_pickup` | `POST /api/orders/:id/arrived-pickup` |
| `arrived_pickup` | `verifying_items` | Open item checklist |
| `verifying_items` | `picked_up` | `areAllItemsVerified()` (100% checked) + `PATCH /api/orders/:id/status` |
| `picked_up` | `navigating_customer` | Customer masked contact unlocks |
| `navigating_customer` | `arrived_customer` | `POST /api/orders/:id/arrived-customer` |
| `arrived_customer` | `verifying_otp` | Handover screen opened |
| `verifying_otp` | `uploading_proof` | Valid OTP (`4–8` digits) + recipient name (`>= 2` chars) |
| `uploading_proof` | `delivered` | Valid JPG/PNG/WebP proof (`<= 5 MB`) + COD confirmation if `cash` |
| `delivered` | `earnings_updated` | Settlement summary refresh |
| `earnings_updated` | `waiting` | Return to idle online queue |

**Key Domain Constants:**
- `MAX_DELIVERY_OTP_ATTEMPTS = 5`
- `MAX_PROOF_FILE_BYTES = 5 * 1024 * 1024` (5 MB)
- `ALLOWED_PROOF_MIME_TYPES = Set(['image/jpeg', 'image/png', 'image/webp'])`
- `DELIVERY_SLA_MINUTES = 60`
- `calculateJobPayout`: `max(0, round((basePay + surgePay + tipAmount) * 100) / 100)`
- `applyCompletedDeliveryToTodayEarnings`: Preserves strict equality `basePay + surgePay + tips + incentive + adjustments === total`

---

## 3. Atomic Assignment & Concurrency (`src/lib/orderAssignment.ts` & DB RPCs)
- **PostgreSQL Row Locking:** Concurrent partner accept requests resolve strictly to **one `200 OK` winner** and **`N - 1` `409 Conflict`** responses (`ALREADY_ASSIGNED` or `OFFER_EXPIRED`).
- **Error Classification (`classifyAssignmentRpcError`):**
  - `expired` → `409 OFFER_EXPIRED`
  - `40001` / `23505` / `already assigned|accepted|taken` → `409 ALREADY_ASSIGNED`
  - `P0002` / `not found` → `404 NOT_FOUND`
  - `42501` / `forbidden` → `403 FORBIDDEN`
  - Fallback → `400 INVALID_STATE`
- **Offer Countdown:** `resolveOfferRemainingSeconds()` derives remaining TTL from server `offer_expires_at` (default fallback `45s`).
- **Expiration Sweep:** `GET /api/orders` best-effort triggers `requeue_expired_delivery_offers()`, returning expired `offered` rows to `pending`.

---

## 4. Proof Upload, Delivery OTP & COD Handover (`src/lib/deliveryCompletion.ts`)
- **Storage Isolation:** Private bucket `delivery-proofs`.
- **Key Confinement:** `buildDeliveryProofStorageKey()` produces `${safePartner}/${safeDelivery}/${uuid}.${ext}` and `isValidDeliveryProofKey()` rejects prefix mismatches, path traversal (`..`, `\`), and disallowed extensions.
- **Server-Side OTP Gate:** Plaintext OTP is stripped from `GET /api/orders` responses. Verification happens server-side on `POST /api/orders/:id/deliver` with persistent DB lockout tracked in `delivery_otp_attempts` (`429` at 5 failures).
- **COD Guard:** `canCompleteDeliveryChecks()` rejects `paymentMode === 'cash'` unless `codConfirmed === true` (and backend validates `codCollected` / `codAmount`).

---

## 5. Real-Time GPS Tracking & Offline Resilience (`src/lib/locationTracker.ts`)
| Parameter | Value | Purpose |
| :--- | :--- | :--- |
| `ACTIVE_DELIVERY_MIN_INTERVAL_MS` | `5,000 ms` (5s) | High-frequency tracking during active delivery |
| `IDLE_ONLINE_MIN_INTERVAL_MS` | `20,000 ms` (20s) | Battery-friendly tracking while waiting online |
| `SERVER_HARD_MIN_INTERVAL_MS` | `3,500 ms` (3.5s) | Client hard floor matching server throttle (`429` + `Retry-After`) |
| `SIGNIFICANT_MOVE_METERS` | `30 m` | Triggers early ping after `>= 3.5s` when moving |
| `MAX_QUEUED_LOCATION_PINGS` | `25` | Bounded FIFO retry queue (drops oldest; flushes **latest** ping on reconnect) |
| Urban ETA Heuristic | `22 km/h` | Kolkata default driving speed (`estimateEtaMinutes`, clamped `8–65 km/h`) |

- **Server Authorization:** `POST /api/location` permits pings when partner is online **or** owns an active delivery (prevents offline toggle from killing customer ETA mid-drop).
- **DB Writes:** Appends to `rider_location_history` and updates `delivery_partners` + `deliveries.current_lat/lng`.
- **Android Mapping:** Native Android must replace `BrowserLocationTracker` with a **Foreground Location Service** + `FusedLocationProviderClient` + `WorkManager` retry flush so tracking survives screen lock and backgrounding.

---

## 6. Stage-Gated Masked Customer Contact (`GET /api/orders/:id/contact`)
- **Strict Stage Gate (`CUSTOMER_CONTACT_ALLOWED_STAGES`):**
  - Client: `picked_up`, `navigating_customer`, `arrived_customer`, `verifying_otp`, `uploading_proof`
  - Server: `picked_up`, `in_transit`, `out_for_delivery`, `arrived_customer`
- **Privacy Design:** Raw customer phone numbers are never returned to the rider client. Responses return masked display strings (e.g., `+91 ••••••1234`) plus `MASKED_CALL_PROXY_NUMBER`.
- **Direct `tel:` Usage Check:**
  - `OrderWorkflowView.tsx:1338`: vendor hub phone (`storePhone`) only.
  - `OrderWorkflowView.tsx:1630`: `maskedProxyNumber` from `GET /api/orders/:id/contact`.
  - `App.tsx:4009`: toll-free partner support helpline (`tel:18002089999`).

---

## 7. Partner Onboarding & Approval Branch (`resolveApprovalBranch`)
- Registration (`POST /api/auth/register`) forces `pending`, `is_active: false`, `is_online: false`.
- KYC documents upload via `POST /api/partner/documents/upload-url` to private bucket `partner-kyc-docs` (JPG/PNG/WebP/PDF `<= 5 MB`).
- Payout bank accounts stored AES-256-GCM encrypted in `partner_payout_accounts`.
- `verified` → Dashboard & Go Online unlocked; `rejected` → Resubmit flow; `pending` → Review wait screen (`PUT /api/partner/status { isOnline: true }` returns `403`).

---

## 8. Verified Workflow Gaps & Bugs (Do NOT Fix in Audit)
| ID | Impact | Exact Location |
| :--- | :--- | :--- |
| **`AUD-R03`** | Active deliveries endpoint silently reports `otpLocked: false` because it queries `attempts` instead of `failed_attempts`. | `src/lib/adminRouter.ts:600-601` vs `migrations/20261223_03_stage7_pickup_delivery_otp.sql:32` |
| **`AUD-R04`** | Admin manual assign writes `assignment_expires_at` and `status = 'assigned'`, whereas `requeue_expired_delivery_offers()` scans `offer_expires_at` and `status = 'offered'`. Admin-assigned timeouts will never auto-requeue. | `src/lib/adminRouter.ts:700-704` vs `migrations/20261223_02_stage6_assignment_concurrency.sql:6,202` |
| **`AUD-R06`** | `POST /api/partner/push-token` stores Android FCM tokens, but **no live FCM HTTP v1 dispatcher worker** exists to send push alerts for new orders, reassignments, or KYC updates. | `src/lib/partnerLifecycleRouter.ts` / backend |
| **`AUD-R07`** | **No WebSocket/SSE stream** exists on Express; clients must poll `GET /api/orders` (or add Supabase Realtime with RLS). | `server.ts`, `src/lib/ordersRouter.ts` |
| **`AUD-R08`** | Base customer/shared table DDL (`orders`, `order_items`, `deliveries`, `delivery_partners`, `rider_earnings`, `rider_payouts`, `rider_shifts`) and legacy RPC DDL (`rider_my_deliveries`, `rider_mark_picked_up`, `rider_complete_delivery`) are outside this repo. | External Supabase DB |
