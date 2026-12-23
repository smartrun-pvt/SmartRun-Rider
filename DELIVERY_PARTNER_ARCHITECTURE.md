# DELIVERY_PARTNER_ARCHITECTURE.md — Existing vs Proposed Architecture
*SmartRUN India Delivery Partner App — Google Cloud Run + Shared Supabase + Firebase Auth/FCM*

---

## 1. Architecture Principles
1. **Reuse Existing Stack:** Keep React 19 + Vite 8 + Tailwind v4 + Express 4 + TypeScript + Supabase PostgreSQL + Firebase Auth (Phone OTP). Do **not** introduce a new database or rewrite the web app into React Native unless a dedicated native wrapper (e.g., Capacitor/Android) is explicitly approved later.
2. **Backward Compatibility:** All DB migrations and API changes must be strictly additive so the external SmartRUN customer app and existing RPC contracts continue operating uninterrupted.
3. **Stateless Cloud Run Execution:** Remove all reliance on container-local mutable memory for security-critical state (OTP lockouts, GPS throttle, idempotency). Move shared guards to PostgreSQL (or Redis if traffic demands).
4. **Server-Authoritative Workflows:** Never trust client state for `kyc_status`, `is_active`, `is_online`, `deliveryOtp`, order ownership, or earnings math.

---

## 2. Existing Architecture (Current State)
- Single React SPA (`App.tsx` 3,725 LOC) holding mock arrays for Orders, Earnings, Shifts, Notifications, and Settings.
- `apiClient.ts` keeps Supabase JWT only in JS memory (lost on refresh, no refresh flow).
- `OrderWorkflowView.tsx` runs a client-side demo queue and swallows API errors via `.catch(() => {})`.
- Express backend (`server.ts` + monolithic `src/lib/routes.ts`) exposes 12 endpoints using in-memory `Map` guards (`guards.ts`).
- `POST /api/auth/register` discards document files & bank account details.
- Shared Supabase DB handles customer orders externally via RPCs (`rider_my_deliveries`, `rider_accept_delivery`, `rider_reject_delivery`, `rider_mark_picked_up`, `rider_complete_delivery`).

---

## 3. Proposed Production Architecture

```mermaid
graph TD
    subgraph Client ["SmartRUN Delivery Partner Client (PWA / Mobile-First Web)"]
        SHELL["Locked Phase 1 Shell (App.tsx)<br/>Header Switch + 4-Tab Dock"]
        AUTH_UI["Auth & Onboarding<br/>Login / OTP / Registration / Pending / Suspended"]
        WORKFLOW["Delivery Workflow Module<br/>Live Alert -> Pickup -> GPS Nav -> Server OTP -> Proof -> COD"]
        HIST_EARN["Earnings, Payouts & History<br/>Search / Date Filters / Live Reconciliation"]
        PROFILE_UI["Profile, KYC Docs, Settings (EN/HI/BN), Support, Notifications"]
        API_SVC["Centralized API Client<br/>Bearer JWT + Auto-Refresh + Idempotency Key + Retry/Abort"]
        GEO["GPS Tracker Service<br/>watchPosition + Permission Check + Offline Queue"]
        SW["Service Worker + FCM<br/>Background Push Alerts + PWA Install"]
    end

    subgraph CloudRun ["Express Backend on Cloud Run (0.0.0.0:$PORT, Stateless)"]
        SEC["CORS + Security Headers + Rate Limiter + Request ID"]
        MW_RIDER["requireRider (JWT + active + role=rider)"]
        MW_ADMIN["requireAdmin (JWT + role=admin/ops)"]
        R_AUTH["/api/auth/* (login, register, refresh, logout)"]
        R_PARTNER["/api/partner/* (me, status, documents, settings, push-token, delete)"]
        R_ORDERS["/api/orders/* (active, history, accept, reject, arrived-pickup, pickup, arrived-customer, deliver)"]
        R_LOC["/api/location (throttle + ownership + stage guard)"]
        R_FIN["/api/earnings & /api/payouts"]
        R_SHIFTS["/api/shifts & /api/shifts/book"]
        R_NOTIF["/api/notifications & /api/support/tickets"]
        R_ADMIN["/api/admin/* (partners KYC, suspend, assign/reassign, fleet map, incentives, complaints)"]
    end

    subgraph Data ["Shared SmartRUN Cloud Infrastructure"]
        FB_AUTH["Firebase Auth (Phone OTP) + FCM Push"]
        PG[("Supabase PostgreSQL<br/>Existing + Additive Partner Tables<br/>RLS + Atomic Assignment RPCs + Audit Logs")]
        STORAGE[("Private Object Storage<br/>partner-kyc-docs / delivery-proofs<br/>Signed Upload & Read URLs")]
        MAPS["Google Maps Directions / Navigation"]
    end

    SHELL --> WORKFLOW
    SHELL --> HIST_EARN
    SHELL --> PROFILE_UI
    AUTH_UI --> API_SVC
    WORKFLOW --> API_SVC
    WORKFLOW --> GEO
    WORKFLOW --> MAPS
    HIST_EARN --> API_SVC
    PROFILE_UI --> API_SVC
    GEO --> API_SVC
    API_SVC --> SEC
    SEC --> R_AUTH
    SEC --> MW_RIDER
    SEC --> MW_ADMIN
    MW_RIDER --> R_PARTNER
    MW_RIDER --> R_ORDERS
    MW_RIDER --> R_LOC
    MW_RIDER --> R_FIN
    MW_RIDER --> R_SHIFTS
    MW_RIDER --> R_NOTIF
    MW_ADMIN --> R_ADMIN
    R_AUTH --> FB_AUTH
    R_AUTH --> PG
    R_PARTNER --> PG
    R_PARTNER --> STORAGE
    R_ORDERS --> PG
    R_ORDERS --> STORAGE
    R_LOC --> PG
    R_FIN --> PG
    R_SHIFTS --> PG
    R_NOTIF --> PG
    R_NOTIF --> FB_AUTH
    R_ADMIN --> PG
```

---

## 4. Critical Backend Flow Guarantees
1. **Atomic Order Acceptance (Prevent Double Assignment):**
   - Server executes an atomic PostgreSQL RPC (`rider_accept_delivery`) using `SELECT ... FOR UPDATE` / conditional `UPDATE deliveries SET delivery_partner_id = $rider, status = 'assigned' WHERE id = $id AND status = 'pending_assignment' AND delivery_partner_id IS NULL AND assignment_expires_at > NOW()`.
   - Returns `409 Conflict` if another partner claimed it or timeout elapsed.
2. **Server-Authoritative Delivery OTP:**
   - Stored as a salted hash (`delivery_otp_hash`) or server-only column inaccessible to the rider API.
   - Wrong-attempt counter & lockout persist in PostgreSQL (`deliveries.otp_attempts`, `otp_locked_until`), safe across all Cloud Run instances.
3. **Proof-of-Pickup & Proof-of-Delivery:**
   - Client requests a short-lived signed upload URL (`POST /api/orders/:id/proof-url`), uploads binary image directly to private bucket (no container disk write!), then passes the verified storage object key to `/status` or `/deliver`.
   - Backend checks object existence/prefix ownership before completing delivery.
4. **Offline During Active Delivery:**
   - Going offline sets `delivery_partners.is_online = false` (stops dispatch & idle pings).
   - Existing `assigned` / `arrived_pickup` / `picked_up` / `arrived_customer` deliveries stay accessible, and active-delivery GPS pings continue only while an active delivery is in flight (clearly disclosed to the rider).
5. **Session Persistence (Refresh Token):**
   - `POST /api/auth/login` sets an `HttpOnly; Secure; SameSite=None; Partitioned` refresh cookie (scoped to `/api/auth`) while returning short-lived `access_token` kept strictly in JS memory.
   - On page reload, client calls `POST /api/auth/refresh` (CSRF-checked via `Origin` + `X-Requested-With`) to restore `access_token` seamlessly without `localStorage`.
6. **Admin Operations RBAC:**
   - Reuse existing SmartRUN Admin identity (Firebase Admin custom claim `role: 'admin'` or Supabase `app_metadata.role = 'admin'` / allowlisted admin email table). Every admin action writes an immutable entry to `partner_audit_logs`.

---

## 5. Modular Code Layout Target (Incremental Refactor)
- `src/server/routes/` — split monolithic `src/lib/routes.ts` into `auth.ts`, `partner.ts`, `orders.ts`, `location.ts`, `earnings.ts`, `shifts.ts`, `notifications.ts`, `support.ts`, `admin.ts`.
- `src/lib/locationTracker.ts` — `watchPosition` wrapper with permission state, adaptive interval, and bounded offline queue.
- `src/lib/i18n.ts` — lightweight `en` / `hi` / `bn` dictionary for Kolkata partners.
- Keep `src/App.tsx` locked visual shell intact; extract API hydration hooks (`useRiderSession`, `usePartnerDashboard`) instead of rewriting JSX.
