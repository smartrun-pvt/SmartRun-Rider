# CODEBASE_AUDIT.md — SmartRUN Delivery Partner App (Stage 1 Audit)
*Evidence-based audit of repository `smartrun-pvt/SmartRun-Rider` for Kolkata on-demand construction materials & electrical products delivery.*

---

## 1. Executive Summary
This repository implements the **SmartRUN Delivery Partner / Rider App** (React 19 + Vite 8 + Express 4 + Firebase Auth/Firestore + shared Supabase PostgreSQL). It does **not** contain the SmartRUN customer storefront, cart, checkout, payment gateway, or admin web console; those live in external apps sharing the same Supabase project (`auth.users`, `delivery_partners`, `deliveries`, `rider_location_history`, `rider_earnings`, `rider_payouts`, `rider_shifts`) and RPCs.

- **What already works:** Express server with security headers, strict CORS, rate limits, Zod validation, `requireRider` middleware, Firebase Phone OTP helper (`phoneAuthHelpers.ts`, 6/6 tests passing), pure delivery state machine (`deliveryWorkflow.ts`, 8/8 tests passing), hardened owner-only Firestore rules (`firestore.rules`, passes ESLint cleanly), multi-stage `Dockerfile`, `/health` & `/healthz` probes, and a polished mobile-first Phase 1 UI shell (`DO_NOT_TOUCH.md`).
- **Core production blockers:** Registration drops document/bank data; `OrderWorkflowView` swallows backend errors and exposes delivery OTPs in UI; no real Supabase session refresh or live data hydration in `App.tsx`; no real GPS `watchPosition` tracking; single-instance in-memory OTP/location guards; missing backend endpoints for documents, history filters, notifications, FCM, support, account deletion, and admin ops; and geographic/brand drift (Bengaluru, EatFit, Pizza/Burger King) instead of **Kolkata construction & electrical materials**.

---

## 2. Repository Architecture Snapshot
| Layer | Key Files | Current Role |
| :--- | :--- | :--- |
| **Frontend Shell** | `src/App.tsx` (3,725 LOC), `src/main.tsx`, `src/index.css` | 4-tab mobile dashboard (`Order`, `Earning`, `My Shifts`, `Profile`), onboarding, support modal, URL path sync (`/`, `/login`, `/register`) |
| **Onboarding & Auth UI** | `src/components/OnboardingFlow.tsx`, `LoginPage.tsx`, `PartnerRegistrationPage.tsx` | Splash/Welcome gate, Yellow/White split Phone OTP login, 6-step registration wizard |
| **Delivery UI** | `src/components/OrderWorkflowView.tsx` (1,518 LOC) | Demo queue dispatch, alert countdown, pickup checklist, OTP/proof steps, delivered history list |
| **Profile UI** | `src/components/profile/*` (10 files, 1,414 LOC total) | Burgundy/Gold identity card + Earning, KYC, Notifications, Settings, Policies, Delete, Sign Out |
| **Client Libraries** | `src/lib/apiClient.ts`, `firebase.ts`, `phoneAuthHelpers.ts`, `deliveryWorkflow.ts`, `alertSound.ts`, `supabaseClient.ts` | In-memory bearer API client, Firebase Phone Auth + reCAPTCHA host, pure state machine, Web Audio chime |
| **Backend Server** | `server.ts`, `src/lib/routes.ts` (1,631 LOC), `authMiddleware.ts`, `env.ts`, `guards.ts`, `logger.ts`, `schemas.ts`, `supabase.ts`, `firebaseAdmin.ts`, `types.ts` | Express API on `0.0.0.0:$PORT`, Zod schemas, Firebase ID token verification, Supabase admin & user-scoped RPC clients |
| **Firestore & Tests** | `firebase-blueprint.json`, `firestore.rules`, `firestore.rules.test.ts`, `deliveryWorkflow.test.ts`, `phoneAuthHelpers.test.ts` | Owner-only `/riders/{riderId}` profile rules; 14 passing `node:test` unit tests |
| **Infra & Memory** | `Dockerfile`, `.dockerignore`, `.env.example`, 8 root `.md` docs | Cloud Run containerization & AI handoff docs |

---

## 3. Existing Order Creation, Assignment & Tracking Flow
- **Customer Order Creation (External):** Occurs outside this repository in the SmartRUN customer app, writing orders/deliveries into the shared Supabase PostgreSQL database.
- **Rider Discovery & Lifecycle (This Repo):**
  1. `GET /api/orders` invokes user-scoped Supabase RPC `rider_my_deliveries` (`auth.uid()`).
  2. `POST /api/orders/:id/accept` invokes `rider_accept_delivery` or `rider_reject_delivery`.
  3. `PATCH /api/orders/:id/status` accepts only `{ status: "picked_up" }` and invokes `rider_mark_picked_up`.
  4. `POST /api/orders/:id/deliver` validates OTP + optional HTTPS `proofUrl` + `recipientName`, applies `otpAttemptGuard`, and invokes `rider_complete_delivery`.
  5. `POST /api/location` writes `rider_location_history`, updates `delivery_partners.current_lat/lng`, and updates `deliveries.current_lat/lng` scoped to the assigned rider.
- **Key Gap:** No frontend component currently calls `riderApi.getOrders()`, `getEarnings()`, `getPayouts()`, `getShifts()`, or `getMe()` to hydrate real backend data; UI runs entirely on in-memory demo arrays.

---

## 4. Prioritized Audit Findings

### CRITICAL
| ID | Issue | Affected Files | Business Impact | Recommended Solution |
| :--- | :--- | :--- | :--- | :--- |
| **AUD-001** | **Registration silently discards bank & document fields** — `POST /api/auth/register` validates `documents`, `bankAccountHolder`, `bankAccountNumber`, `bankIfsc` then inserts only basic columns into `delivery_partners`. No real binary upload exists. | `src/lib/routes.ts:585-599`, `src/components/PartnerRegistrationPage.tsx:402-498` | Admin cannot review KYC documents or settle payouts; partner bank/UPI details are permanently lost on submission. | Add private object storage upload (`partner-kyc-docs` bucket with signed URLs) + new `partner_documents` and `partner_payout_accounts` tables (encrypted/masked) written atomically on registration. |
| **AUD-002** | **Silent API error swallowing in delivery & shift mutations** — `respondToOrder`, `markPickedUp`, `completeDelivery`, and `bookShift` use `.catch(() => {})` and advance UI anyway. | `src/components/OrderWorkflowView.tsx:276-280,310-314,388-396`, `src/App.tsx:2426-2432` | Rider sees order as accepted/delivered even after backend rejects with `409` (already taken), `403`, `400` (wrong OTP), or `429`. Causes ghost deliveries and payout disputes. | Gate live mutations behind real API response when authenticated; separate Demo preview mode explicitly behind a flag/unauthenticated state; show actionable error banners & retry. |
| **AUD-003** | **Client-side OTP exposure & bypass** — Delivery OTP UI literally displays `Customer PIN: {activeJob.deliveryOtp}` and validates locally instead of calling backend. | `src/components/OrderWorkflowView.tsx:322-343,1277-1279`, `src/lib/deliveryWorkflow.ts:46` | Completely defeats Proof-of-Delivery security; any rider can mark an order delivered without meeting the customer. | Remove `deliveryOtp` from production API payloads and UI; submit entered OTP directly to `POST /api/orders/:id/deliver` and render server error/lockout state. |
| **AUD-004** | **Fake "Quick Doorstep Proof" bypasses photo capture** — Sets hardcoded filename string without image bytes or uploading `proofUrl`. | `src/components/OrderWorkflowView.tsx:369-374,390` | Fraudulent completion claims with zero verifiable photo proof during customer disputes. | Require real camera/file upload via signed storage URL in live mode; send verified HTTPS `proofUrl` to `POST /api/orders/:id/deliver`. |

### HIGH
| ID | Issue | Affected Files | Business Impact | Recommended Solution |
| :--- | :--- | :--- | :--- | :--- |
| **AUD-005** | **In-memory OTP & location guards reset across Cloud Run instances** | `src/lib/guards.ts:16-117` | Multi-instance scaling allows attackers to bypass the 5-OTP lockout and 1/3s GPS throttle by hitting different containers. | Persist OTP attempt counters, lockouts, and last location timestamps in PostgreSQL (atomic `UPDATE ... RETURNING`) or Redis/Memorystore. |
| **AUD-006** | **Mock-only dashboard & unsafe default `isOnline: true`** | `src/App.tsx:2158,2165-2179`, `src/components/profile/ProfileEarningPage.tsx:12-26` | Signed-in riders see fake earnings (`₹1,010`/`₹9,776`), fake shifts, and default to Online before KYC check. | Default `isOnline` to `false`; hydrate `getMe`, `getOrders`, `getEarnings`, `getPayouts`, `getShifts` upon authenticated session with loading/empty/error states. |
| **AUD-007** | **No backend account deletion/deactivation route** | `src/components/profile/AccountDeletePage.tsx:32-40`, `src/App.tsx:2343-2350` | App claims account deletion was submitted while only logging out locally; fails Play Store / DPDP compliance. | Add `DELETE /api/partner/me` creating a tracked deactivation request, setting `is_online=false` and blocking new assignments after active orders complete. |
| **AUD-008** | **Auth user lookup scans up to 2,000 users sequentially** | `src/lib/routes.ts:188-217` | Severe latency spikes and login failures once shared customer+rider pool exceeds 2,000 auth users. | Query indexed `delivery_partners` / DB RPC lookup by normalized phone or email instead of paginating `supabaseAdmin.auth.admin.listUsers`. |
| **AUD-009** | **Session reload drops Bearer token + `503`/network auth bypass** | `src/lib/apiClient.ts:6`, `src/App.tsx:2272-2289`, `src/components/LoginPage.tsx:491-511` | After refresh, UI shows signed-in rider while `inMemoryAccessToken` is `null`. Also `503`/network error lets unapproved riders enter dashboard UI via Firestore fallback. | Add `POST /api/auth/refresh` backed by `HttpOnly; Secure; SameSite=None; Partitioned` refresh cookie (or re-exchange fresh Firebase ID token silently on reload); block dashboard access for unapproved accounts unless explicitly in demo mode. |
| **AUD-010** | **No real GPS tracking (`watchPosition`), offline persistence, or active delivery recovery** | `src/components/OrderWorkflowView.tsx:240-256` | Reloading or backgrounding mid-delivery loses active delivery progress, checklist, and stops live customer tracking. | Implement `navigator.geolocation.watchPosition` with permission handling, backoff retry queue, and server-authoritative recovery via `GET /api/orders` on mount/foreground. |
| **AUD-011** | **Missing partner & admin backend APIs** | `src/lib/routes.ts` | Cannot support pickup arrival, destination arrival, proof-of-pickup, history search/filters, settings sync, notifications/FCM, support tickets, or admin dispatch/approval. | See `API_GAP_ANALYSIS.md` for full prioritized endpoint specification. |
| **AUD-012** | **Missing required onboarding fields & `suspended` status** | `src/components/PartnerRegistrationPage.tsx`, `src/lib/schemas.ts`, `src/lib/types.ts` | Missing profile photo, address, emergency contact, DL number/expiry, UPI payout option, RC/insurance docs, and distinct `suspended` account gating. | Extend registration form, Zod schemas, and `delivery_partners` / companion tables (backward-compatible nullable columns). |

### MEDIUM
| ID | Issue | Affected Files | Business Impact | Recommended Solution |
| :--- | :--- | :--- | :--- | :--- |
| **AUD-013** | **Brand & geography mismatch (Kolkata vs Bengaluru/EatFit/Food)** | `metadata.json:2-3`, `src/App.tsx:216,238,252,266`, `src/lib/deliveryWorkflow.ts:112-236`, `src/components/profile/ProfileTabView.tsx:72,131`, `ProfileSettingsPage.tsx:206` | Shows `EatFit Delivery Partner`, `Pizza Hut`, `Burger King`, `Dominos`, Bengaluru hubs, and Kannada (`kn`) instead of Kolkata construction/electrical materials and Bengali (`bn`). | Update demo/seed copy and language options to Kolkata (Salt Lake, Park Street, New Town, Howrah, Ballygunge), Bengali (`bn`), and construction/electrical SKUs. *(Note: `metadata.json` app rename avoided per lock rules unless explicitly requested.)* |
| **AUD-014** | **Direct customer phone exposure without stage/masking guard** | `src/components/OrderWorkflowView.tsx:1166`, `src/lib/deliveryWorkflow.ts:35` | Rider retains raw customer phone outside active drop-off window; privacy risk. | Return contact phone only while delivery is `assigned`/`picked_up`/`arrived_customer`, or route via masked call bridge. |
| **AUD-015** | **Production `SESSION_SECRET` random fallback & missing headers** | `src/lib/env.ts:18,51`, `server.ts:21-26` | Rotating ephemeral secret in prod invalidates deterministic auth derivation on restart; missing HSTS in prod. | Fail fast if `SESSION_SECRET` missing in production; add HSTS (prod) and iframe-safe CSP headers. |
| **AUD-016** | **Monolithic `src/App.tsx` (3,725 LOC) & `src/lib/routes.ts` (1,631 LOC)** | `src/App.tsx`, `src/lib/routes.ts` | High regression risk and hard code navigation across Earnings, Shifts, and Orders. | Incrementally split Earnings/Shifts views and modularize Express routers (`auth`, `partner`, `orders`, `location`, `earnings`, `shifts`, `admin`) without altering locked UI markup. |
| **AUD-017** | **Unused dependencies & dead code** | `package.json` (`@google/genai`), `src/lib/supabaseClient.ts` | Unnecessary bundle/install weight; misleading capability declarations. | Remove unused `@google/genai` (only when AI features confirmed unneeded) or wire `supabaseClient.ts` solely for authorized Realtime subscriptions. |
| **AUD-018** | **Hardcoded `'10 Aug 2026'` date, fabricated KYC filenames, & non-persisted Settings/Notifications** | `src/lib/deliveryWorkflow.ts:507`, `DocumentsKycPage.tsx:62-76`, `src/App.tsx:2174-2179` | Wrong dates in live earnings feed, misleading `"aadhaar_verified.pdf"` fallback, settings reset on refresh. | Format real `new Date()` date labels; show `"Not uploaded"` when absent; persist settings & notifications in DB. |
| **AUD-019** | **No Web App Manifest / Service Worker / FCM push** | `index.html`, `public/` | Rider cannot receive background push notifications when app is backgrounded or closed; no PWA installability. | Add manifest, Service Worker, and Firebase Cloud Messaging token registration (`POST /api/partner/push-token`). |
| **AUD-020** | **No executable Firestore rules emulator test & JS/TS ESLint coverage** | `firestore.rules.test.ts`, `eslint.config.mjs` | Dirty-Dozen cases are static data only; TypeScript/React files are not linted by ESLint. | Add emulator runner script + TypeScript ESLint config alongside `@firebase/eslint-plugin-security-rules`. |

### LOW
| ID | Issue | Affected Files | Business Impact | Recommended Solution |
| :--- | :--- | :--- | :--- | :--- |
| **AUD-021** | **Duplicate `favicon.ico` & reference PNGs in `public/assets/aistudio/`** | `/favicon.ico`, `/public/favicon.ico`, `/public/assets/aistudio/*` | Bloats static `dist/` copy in Cloud Run image. | Consolidate favicon into `public/favicon.ico` and exclude unused screenshots from production build. |
| **AUD-022** | **Runtime `PGRST202` / `42703` schema probing** | `src/lib/routes.ts:142-182` | Doubles query latency on every fallback column hit and obscures true DB schema. | Lock exact Supabase column/param names after inspecting production schema and remove fallbacks once verified. |
| **AUD-023** | **Doc drift (`CONTEXT_SNAPSHOT.md`, `BUG_LOG.md`)** | `CONTEXT_SNAPSHOT.md:38`, `BUG_LOG.md:8,22` | Stale instructions about onboarding bypass, `vite` dev command, and floating dock vs docked bottom bar. | Reconcile docs in Stage 1/2 (preserve locked UI specs in `DO_NOT_TOUCH.md`). |

---

## 5. Responsive, Error Handling & Accessibility Check
- **Mobile responsiveness:** `index.html` includes `viewport-fit=cover`; `LoginPage` handles mobile `visualViewport` keyboard lift; bottom dock uses `max-w-md mx-auto grid grid-cols-4 h-16`; earnings filter strip uses `grid-cols-4`. Needs browser verification at `320px`, `360px`, and `390px` for `OrderWorkflowView`, `PartnerRegistrationPage`, and `ProfileTabView` modals.
- **Error & loading states:** `ErrorBoundary.tsx` wraps root `App`. However, `App.tsx` lacks skeleton loaders, retry banners, and offline connectivity banner (`navigator.onLine`) when hydrated from real APIs.
- **Accessibility:** Semantic buttons and `aria-label` attributes are well-used on Login, Settings, and Bottom Nav. Add `aria-live="polite"` on alert countdown/status changes and focus trapping inside modals (`LoginPage` policy modal, Support modal, Shift confirmation modal).

---

## 6. Dependency Review (`package.json`)
| Package | Status | Action |
| :--- | :--- | :--- |
| `react@19.0.1`, `vite@8.3.0`, `tailwindcss@4.3.3`, `express@4.21.2`, `zod@4.6.7`, `firebase@13.5.0`, `firebase-admin@14.5.1`, `@supabase/supabase-js@2.120.0`, `express-rate-limit@8.7.5`, `lucide-react@0.546.0`, `motion@12.23.24` | Active & required | Keep; verify versions via lockfile audit on upgrades. |
| `@google/genai@^2.4.0` | Unused in repo | Remove only if server-side AI features are not planned. |
| `bun.lock` | Removed during migration | Keep npm-only (`package-lock.json`). |
| Missing for production | — | Consider `ioredis` (only if multi-instance Redis rate/OTP locks chosen over Postgres) and `firebase` messaging / PWA plugin when enabling FCM. |

---

## 7. Security Posture Summary
- **Verified Safeguards:** Non-wildcard origin-checked CORS (`server.ts:29-59`), `trust proxy` enabled, bounded JSON payload (`64kb`), global & auth rate limiters, phone/token log redaction (`src/lib/logger.ts`), server-only service keys (no `VITE_` secret leaks), strict Firestore owner-only rules (ESLint clean), and Zod schema validation on all existing `/api/*` routes.
- **Key Open Risks:** `AUD-001` (dropped KYC/bank), `AUD-003` (client OTP exposure), `AUD-004` (fake proof bypass), `AUD-005` (in-memory guards), `AUD-009` (no refresh flow + `503` fallback login), `AUD-014` (unmasked phone), and `AUD-015` (ephemeral prod `SESSION_SECRET`).
