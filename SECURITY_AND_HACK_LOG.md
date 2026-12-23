# SECURITY_AND_HACK_LOG.md — Adversarial Red-Team Checklist
*Adversarial Analysis of Phase 1 UI & Cloud Run Architecture*

---

## 1. Vulnerabilities Identified & Remediations

### VULN-001: Rapid Double-Click & Toggle Race Condition
- **Attack Vector:** An automated script or jittery user clicks the Online/Offline button 50 times in 1 second.
- **Risk:** Without debouncing or optimistic locking, out-of-order network responses could leave the backend in the opposite state of the UI knob, causing unexpected customer orders while the partner believes they are offline.
- **Defense Implemented:** 
  1. UI optimistic state updates with debounced API dispatch (350ms lead time).
  2. In-flight request cancellation using `AbortController`.
  3. Server-side idempotency using an incrementing revision timestamp.

### VULN-002: Container Filesystem State Mutability (Cloud Run Anti-Pattern)
- **Attack Vector:** An attacker exhausts disk space or crashes containers by having the backend write local session files, logs, or profile picture uploads to the container's ephemeral root filesystem.
- **Risk:** Memory exhaustion, container instance eviction, and lost session state across auto-scaled Cloud Run instances.
- **Defense Implemented:**
  1. Strictly stateless server design in `server.ts`.
  2. No writable local directories permitted in production.
  3. All asset uploads and sessions will be offloaded to Cloud Storage and external managed databases.

### VULN-003: Client-Side Status Spoofing
- **Attack Vector:** An unauthenticated or unauthorized user alters `localStorage` or manipulates client state to force `isOnline: true`.
- **Risk:** Partner appears online to customers even if their account is suspended or billing payment is past due.
- **Defense Implemented:**
  1. Server authoritative status enforcement: backend rejects store orders if the database record is offline.
  2. Session validation on every status mutation endpoint.

### VULN-004: Inconsistent Multi-Tier Navigation History & Deep State Trapping
- **Attack Vector:** Rapid switching across tabs (`daily`, `week`, `month`) while deep in a nested drilldown (`Month -> Week -> Day`), leaving dangling child state pointers.
- **Risk:** Unhandled null references, incorrect header titles, or trapped UI state where back navigation cannot return to root.
- **Defense Implemented:** 
  1. Cascading state sanitization in all period tab switchers and main list click handlers (`setSelectedDayFromWeek(null)`, `setSelectedWeekFromMonth(null)`).
  2. Strict single-step stepback logic in the header tailless back button (`Day -> Week -> Month -> Main`).

### VULN-005: Visual Contrast Degradation & Fragile Image CDN Exposure
- **Attack Vector:** External image URLs failing due to ad-blockers, offline network states, or rate limits; or low-opacity photographic backdrops washing out high-priority shift booking text.
- **Risk:** Broken image icons, UI rendering stalls, or unreadable shift times failing WCAG AA legibility standards.
- **Defense Implemented:**
  1. Zero external network dependencies: All sunrise, noon sun, and night sundown backgrounds are self-contained vector SVGs with embedded gradients and CSS blur filters.
  2. Multi-layer contrast protection: Container uses an atmospheric white veil (`bg-white/40`), and slot buttons use `bg-white/90 backdrop-blur-xs` with dark slate typography (`text-slate-900`), delivering a 10:1+ contrast ratio.
  3. Booking state integrity: Date-isolated persistence in `bookedSlotsByDate[dateId]` prevents cross-date slot state contamination.

### VULN-006: Delivery OTP Brute-Force & Concurrent Race-Condition Bypass
- **Attack Vector:** Attacker fires 20 simultaneous `POST /api/orders/:id/deliver` requests guessing 4-digit delivery OTPs to prematurely mark an order delivered.
- **Risk:** Unauthorized order completion, fraud payouts, and customer disputes.
- **Defense Implemented:**
  1. Strict `otpAttemptGuard` enforces max 5 failed OTP attempts per `(riderId, deliveryId)` before locking with `429`.
  2. Per-delivery in-flight concurrency lock (`acquireInFlight` / `releaseInFlight`) blocks parallel race-condition attempts with `409`.
  3. RPC `rider_complete_delivery` executes strictly with the rider's own Supabase JWT (`req.supabaseUser`), preserving DB-level ownership checks.

### VULN-007: Unverified KYC Rider Going Online & Offline Location Spoofing/Flooding
- **Attack Vector:** Rider with `kyc_status='pending'` or `'rejected'` sends `PUT /api/partner/status { isOnline: true }`, or floods `POST /api/location` while offline or at 50 req/sec, or passes another rider's `deliveryId` (IDOR).
- **Risk:** Unverified riders accepting deliveries, database write exhaustion in `rider_location_history`, and hijacking live customer tracking maps for other deliveries.
- **Defense Implemented:**
  1. `PUT /api/partner/status` strictly blocks `isOnline: true` unless `req.rider.kyc_status === 'verified'` (`403`).
  2. `POST /api/location` rejects offline riders (`403`), enforces `locationThrottleGuard` (max 1 call per 3s per rider, returning `429` + `Retry-After`), validates coordinate bounds (`-90..90`, `-180..180`) with Zod, and scopes `deliveries` updates to `.eq('id', deliveryId).eq('delivery_partner_id', rider.id)`.

### VULN-008: Raw Phone PII Leakage in Cloud Run Logs & Service Role Key Exposure
- **Attack Vector:** Logging `req.body`, phone numbers, OTPs, or Firebase tokens into Cloud Logging, or bundling `SUPABASE_SERVICE_ROLE_KEY` / `FIREBASE_SERVICE_ACCOUNT` into Vite client assets.
- **Risk:** Regulatory PII leakage and full database compromise.
- **Defense Implemented:**
  1. All backend logs pass through `src/lib/logger.ts` which automatically masks phone numbers (`maskPhone`) and redacts tokens/OTPs/secrets.
  2. `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, and `FIREBASE_SERVICE_ACCOUNT` are server-only (`process.env`, no `VITE_` prefix); browser helper `src/lib/supabaseClient.ts` uses only `VITE_SUPABASE_ANON_KEY`.
  3. Non-wildcard origin-checked CORS on `/api` + `trust proxy` + `express-rate-limit` on all `/api` routes.

### VULN-009: Registration Self-Approval, Malicious Document Filenames & Unsafe Proof URLs
- **Attack Vector:** An attacker submits `POST /api/auth/register` attempting to inject `kyc_status: "verified"`, `is_active: true`, path-traversal filenames (`../../etc/passwd`), or `javascript:` / `http://127.0.0.1` URLs in `POST /api/orders/:id/deliver` `proofUrl`.
- **Risk:** Bypassing admin KYC verification, logging sensitive bank/phone PII, or injecting unsafe URLs into delivery records.
- **Defense Implemented:**
  1. `POST /api/auth/register` strips unknown fields via strict Zod schema and hardcodes `kyc_status: 'pending'`, `is_active: false`, `is_online: false` server-side under `authRateLimiter`.
  2. Document filenames are restricted to safe alphanumeric/dot/dash characters (`<= 120` chars) and client file picker validates MIME types (`JPG`, `PNG`, `WebP`, `PDF`) and `5 MB` max size; bank account numbers are masked (`••••1234`) in UI state and never logged.
  3. `proofUrl` on `POST /api/orders/:id/deliver` enforces `https://` protocol and rejects `localhost`/`127.0.0.1`.

### VULN-010: Client-Side Order Lifecycle Skipping, Offline Acceptance & Malicious Delivery Proof Uploads
- **Attack Vector:** A rider attempts to accept an incoming order after switching Offline, confirm pickup without checking every order item, brute-force customer delivery OTPs, or upload executable/oversized files (`shell.php`, `payload.svg`, >5 MB) as delivery proof.
- **Risk:** Unassigned/offline order races, missing-item customer disputes, fraudulent drop completion, or unsafe blob/filename injection in Delivery History.
- **Defense Implemented:**
  1. Pure state machine (`src/lib/deliveryWorkflow.ts`) enforces strict stage transitions (`canTransitionDeliveryStage`), blocks order acceptance while offline (`canAcceptIncomingOrder`), and keeps `Confirm Pickup` disabled until `areAllItemsVerified` returns `true`.
  2. `verifyDeliveryOtpAttempt` mirrors backend `otpAttemptGuard` with a hard 5-attempt lockout and mandatory non-empty recipient name before advancing to proof upload.
  3. `validateDeliveryProofFile` restricts delivery proof uploads to `image/jpeg`, `image/png`, and `image/webp` up to `5 MB` and strips unsafe filename characters before storing or rendering metadata; all authenticated mutations still route through server-enforced `riderApi` endpoints with KYC and ownership verification.

---

## 2. Stage 11 Full Security Audit & 20-Scenario Verification

### VULN-011: Multi-Hop Proxy `X-Forwarded-Host` Parsing & Stale Service Worker Caching in Production *(Fixed)*
- **Attack Vector:** Behind multi-hop Cloud Run / CDN proxies, `x-forwarded-host` can arrive as a comma-separated list (`primary.host, internal.local`), breaking exact origin matching; separately, caching `sw.js` or `manifest.json` with a 1-hour `maxAge` delays browser adoption of security-patched Service Workers.
- **Defense Implemented (`server.ts`):**
  1. Normalized `x-forwarded-host` by extracting the first comma-delimited host entry before comparing against `new URL(origin).host`.
  2. Added `Idempotency-Key` to `Access-Control-Allow-Headers` on origin-verified requests while keeping untrusted `OPTIONS` requests rejected with `403`.
  3. Set `Cache-Control: no-cache` on `sw.js`, `manifest.json`, and SPA HTML fallback responses in production static serving.

### Audit Verification Summary (Stage 11)
- **Automated Tests:** 74/74 passing across 11 suites including `src/lib/stage11QaScenarios.test.ts` (all 20 QA scenarios + 12 Dirty Dozen Firestore rules invariants).
- **Firestore Security Rules ESLint:** `npx eslint firestore.rules` passed with 0 errors/warnings.
- **Dependency Audit:** `bun audit` checked 506 packages — **0 vulnerabilities found**.
- **Static Sink Scan:** 0 high-risk XSS, command injection, wildcard CORS, hardcoded credential, or `localStorage` token sinks found in `src/` or `server.ts`.
- **Note on External Firestore Rules:** Review and harden `firestore.rules` in the Firebase Console before broad public rollout, and run the live `@firebase/rules-unit-testing` emulator suite once the Firebase Emulator CLI is available in CI.


