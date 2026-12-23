# DELIVERY_PARTNER_AUDIT.md — Comprehensive Read-Only Repository Audit
*Repository: `smartrun-pvt/SmartRun-Rider` | Mode: Strictly Read-Only | Date: 2026-12-23*

---

## 1. Executive Summary
This repository (`smartrun-pvt/SmartRun-Rider`) is **NOT** the SmartRUN customer storefront and **NOT** a native Android Gradle/Kotlin project. It is a **full-stack Delivery Partner web/PWA application** (React 19 + Vite 8 + Express 4) built to communicate with the shared SmartRUN backend (Supabase PostgreSQL + Storage + Firebase Auth/Firestore).

- **Existing Frontend:** React 19.0.1, TypeScript 7.0.2, Vite 8.3.0, Tailwind CSS 4.3.3, `motion` 12.23.24, `lucide-react` 0.546.0, PWA (`public/manifest.json`, `public/sw.js`, PNG icons).
- **Existing Backend:** Node.js 22 / Express 4.21.2 (`server.ts`) mounting modular Express routers (`routes.ts`, `ordersRouter.ts`, `partnerLifecycleRouter.ts`, `adminRouter.ts`) with Zod 4.6.7 validation and `express-rate-limit` 8.7.5.
- **Database & Auth:** Dual-provider setup:
  - **Firebase** (`firebase` 13.5.0, `firebase-admin` 14.5.1): Phone OTP authentication + owner-isolated `/riders/{riderId}` Firestore profile sync (`ai-studio-smartrunrider-59f021af-17b8-4a81-a4a5-e91285106edc`).
  - **Supabase** (`@supabase/supabase-js` 2.120.0): Primary operational database (PostgreSQL + RLS + SECURITY DEFINER RPCs) and private Storage (`partner-kyc-docs`, `delivery-proofs`).
- **Android Native Project:** **Not present.** Zero `android/`, `build.gradle`, `settings.gradle`, `AndroidManifest.xml`, or Kotlin/Java source files exist in this repository.

---

## 2. Complete Repository Structure (Top-Level & Key Modules)
- **Root config & infra:** `server.ts`, `vite.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `package.json`, `bun.lock`, `Dockerfile`, `.dockerignore`, `.env.example`, `metadata.json`, `index.html`, `firebase-applet-config.json`, `firebase-blueprint.json`, `firestore.rules`, `firestore.rules.test.ts`, `security_spec.md`.
- **PWA & static assets (`public/`):** `manifest.json`, `sw.js`, `icon.svg`, `pwa-192x192.png`, `pwa-512x512.png`, `pwa-maskable-512x512.png`, `apple-touch-icon.png`, `assets/aistudio/*`.
- **UI shell & components (`src/`):** `main.tsx`, `App.tsx`, `index.css`, `hooks/usePWAInstall.ts`, `components/{ConnectivityBanner,ErrorBoundary,LoginPage,OnboardingFlow,OrderWorkflowView,PartnerRegistrationPage,PWAInstallButton,SupportTicketPanel}.tsx`, `components/profile/{AccountDeletePage,DocumentsKycPage,NotificationsPage,PrivacyPolicyPage,ProfileEarningPage,ProfileSettingsPage,ProfileTabView,RiderDeliveryPolicyPage,SignOutPage,TermsOfServicePage}.tsx`.
- **Shared business logic & backend (`src/lib/`):**
  - *Isomorphic/reusable domain logic:* `deliveryWorkflow.ts`, `orderAssignment.ts`, `deliveryCompletion.ts`, `locationTracker.ts`, `kolkataHubs.ts`, `dashboardHydration.ts`, `stage9Helpers.ts`, `adminRbac.ts`, `phoneAuthHelpers.ts`, `schemas.ts`.
  - *Server-only Express modules:* `env.ts`, `logger.ts`, `supabase.ts`, `firebaseAdmin.ts`, `authMiddleware.ts`, `partnerSecurity.ts`, `guards.ts`, `routes.ts`, `ordersRouter.ts`, `partnerLifecycleRouter.ts`, `adminRouter.ts`.
  - *Client-only modules:* `apiClient.ts`, `firebase.ts`, `supabaseClient.ts`, `alertSound.ts`.
  - *Test suites (11 files, 74 unit/QA tests):* `*.test.ts`.
- **Database migrations (`supabase/migrations/`):** 6 additive SQL files (`20261223_01` through `20261223_06`).
- **Existing project docs (16 `.md` files):** `API_CONTRACTS.md`, `API_GAP_ANALYSIS.md`, `ARCHITECTURE_FLOW.md`, `BUG_LOG.md`, `CHAOS_TESTS.md`, `CLOUD_RUN_DEPLOY.md`, `CODEBASE_AUDIT.md`, `CONTEXT_SNAPSHOT.md`, `DATABASE_CHANGE_PLAN.md`, `DELIVERY_PARTNER_ARCHITECTURE.md`, `DELIVERY_PARTNER_REQUIREMENTS.md`, `DO_NOT_TOUCH.md`, `IMPLEMENTATION_ROADMAP.md`, `SECURITY_AND_HACK_LOG.md`, `walkthrough.md`.

---

## 3. Verified Scope: What Exists vs. What Is Missing in This Repo
| Capability | Status in This Repository | Notes |
| :--- | :--- | :--- |
| Customer storefront / cart / checkout / order creation | **ABSENT** | Lives in a separate SmartRUN customer repository sharing Supabase. |
| Customer live order tracking UI | **ABSENT** | Backend writes `rider_location_history` & `deliveries.current_lat/lng` for the external customer app to read. |
| Delivery partner web/PWA app | **PRESENT** | Complete UI + auth + KYC + order workflow + earnings + shifts + settings + notifications + support tickets + account delete. |
| Delivery partner Express REST API (`/api/*`) | **PRESENT** | 40+ endpoints covering auth, partner lifecycle, orders, GPS, earnings, payouts, shifts, and admin RBAC. |
| Admin & Ops dashboard UI | **ABSENT** | Only backend `/api/admin/*` RBAC endpoints exist here. |
| Native Android app (Kotlin / Compose / Gradle) | **ABSENT** | Must be created as a separate repository/project consuming `/api/*`. |

---

## 4. Technical Limitations & Verified Bugs Discovered (Read-Only Findings)
| Severity | ID | Location | Finding & Impact |
| :--- | :--- | :--- | :--- |
| **HIGH** | `AUD-R01` | `src/lib/adminRouter.ts:295` vs `migrations/01:43` | `GET /api/admin/partners/:id` selects `partner_documents.rejection_reason`, but SQL migration defines `rejection_note`. Error is swallowed (`!docsRes.error`), silently returning `documents: []`. |
| **HIGH** | `AUD-R02` | `src/lib/adminRouter.ts:299` vs `migrations/01:55-68` | `GET /api/admin/partners/:id` selects `bank_ifsc`, `bank_account_masked`, `verification_status` from `partner_payout_accounts`, while SQL migration defines `ifsc_code`, `account_last4`, `is_verified`. Silently returns `payoutAccount: null`. |
| **HIGH** | `AUD-R03` | `src/lib/adminRouter.ts:600-601` vs `migrations/03:32` | `GET /api/admin/deliveries/active` queries `delivery_otp_attempts.attempts`, while SQL migration defines `failed_attempts`. Silently reports `otpLocked: false` for all deliveries. |
| **HIGH** | `AUD-R04` | `src/lib/adminRouter.ts:700-704` vs `migrations/02:6,202` | `POST /api/admin/orders/:id/assign` writes `assignment_expires_at` and sets `status = 'assigned'`, whereas migration `02` defines `offer_expires_at` and `requeue_expired_delivery_offers()` only scans `status = 'offered'`. Admin-assigned timeouts will not auto-requeue. |
| **MEDIUM** | `AUD-R05` | `src/lib/routes.ts:557` (refresh cookie) | Native Android apps cannot rely on browser `HttpOnly; SameSite=None; Partitioned` cookies seamlessly across OkHttp clients without a CookieJar or explicit secure refresh-token mode (e.g., encrypted Android Keystore + dedicated header/body contract for native clients). |
| **MEDIUM** | `AUD-R06` | `src/lib/partnerLifecycleRouter.ts` / `ordersRouter.ts` | No live FCM HTTP v1 sender service exists yet in backend code (`partner_push_tokens` are stored, but push dispatch worker is not implemented). |
| **MEDIUM** | `AUD-R07` | `src/lib/routes.ts:1260` | No WebSocket / SSE push channel exists on Express; Android/web clients must poll `GET /api/orders` or subscribe to Supabase Realtime with RLS. |
| **MEDIUM** | `AUD-R08` | `src/lib/routes.ts:18` & `supabase/migrations/` | All 6 SQL migrations live in the repo but cannot be confirmed applied to the live shared Supabase DB from this sandbox (no Supabase env vars configured here). |
| **LOW** | `AUD-R09` | `metadata.json:2-3` | Still contains legacy `"EatFit Delivery Partner"` metadata text (locked by platform environment rule). |
| **LOW** | `AUD-R10` | `DO_NOT_TOUCH.md:190` | Documentation drift: still references Bengaluru demo address (`100 Feet Road, Indiranagar`) even though Kolkata hubs replaced it in code. |
| **LOW** | `AUD-R11` | `src/lib/routes.ts:271` | Express backend runs `POST /api/auth/login` by verifying Firebase Phone ID token and mapping to Supabase Auth via password derived from `SESSION_SECRET` (`deriveInitialAuthPassword`). Rotating `SESSION_SECRET` requires care so existing mapped Supabase Auth accounts still exchange sessions cleanly. |
| **LOW** | `AUD-R12` | `src/lib/routes.ts:104` | Unused legacy helper `formatIsoDate` may still exist in `routes.ts` after IST bucket extraction (non-breaking). |

---

## 5. Security Posture Summary (Read-Only)
- **Strengths verified:**
  - Server-side `env.ts` keeps `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, and `FIREBASE_SERVICE_ACCOUNT` strictly server-side and fails fast if `SESSION_SECRET < 32` chars in production.
  - `requireRider` validates Supabase JWT, active status, and `suspended` status on every partner route; `requireAdmin` reads `public.admin_users` or JWT `app_metadata.role` (never `user_metadata`).
  - Plaintext delivery OTPs are stripped from `GET /api/orders` and `GET /api/orders/history` and verified strictly server-side with DB-backed lockout (`delivery_otp_attempts`).
  - Customer phone numbers are masked and stage-gated via `GET /api/orders/:id/contact` (`MASKED_CALL_PROXY_NUMBER`); `OrderWorkflowView.tsx:1338` exposes a direct `tel:` link only for the vendor hub (`storePhone`) and line `1630` uses the masked proxy number.
  - `firestore.rules` uses default-deny, owner-only `/riders/{riderId}` reads, immutable `kycStatus`/`createdAt`, `request.time` server timestamps, and passes `@firebase/eslint-plugin-security-rules`.
  - Zero `dangerouslySetInnerHTML`, `innerHTML`, `eval`, wildcard CORS, or `bun audit` vulnerabilities (506 packages checked).
- **External / Android Security Considerations:**
  - Android native app must store tokens strictly in `EncryptedSharedPreferences` / Android Keystore (never plaintext `SharedPreferences`).
  - `firestore.rules` covers only `/riders/{riderId}`; any future Firestore collections for real-time tracking or offers must be added to `firebase-blueprint.json`, hardened, and tested against the Firebase Emulator Suite.
  - Production requires verifying Supabase RLS policies on base shared tables (`delivery_partners`, `deliveries`, `rider_earnings`, `rider_payouts`, `rider_shifts`, `orders`, `order_items`) because their base `CREATE TABLE` DDL is **not** in this repository.
