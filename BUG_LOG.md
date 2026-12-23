# BUG_LOG.md — Anti-Regression Checklist
*Historical Registry of Bugs, Root Causes, and Permanent Guardrails*

---

### [x] BUG-001: Dev server failed to bind on launch
- **Root Cause:** Vite process attempted default local-only interface binding without `--host=0.0.0.0` and `--port=3000` specified in `package.json` scripts.
- **Permanent Guardrail:** Always keep `"dev": "vite --port=3000 --host=0.0.0.0"` in `package.json`, and ensure all Express server configurations read `process.env.PORT || 3000` (or 8080 in production) with host `0.0.0.0`.

---

### [x] BUG-002: Two distinct toggle capsules displayed instead of single pill with sliding circle
- **Root Cause:** Previous implementation created a segmented control showing two equal rectangular capsules ("Online" | "Offline") rather than the user's requested single pill track with an internal sliding circular glass button.
- **Permanent Guardrail:** The Online/Offline toggle must be a single cohesive pill track (`rounded-full`), with a single glossy circular slider knob that shifts left and right:
  - When knob is on the **right side**, the left of the pill displays **Online**.
  - When knob is on the **left side**, the right of the pill displays **Offline**.

---

### [x] BUG-003: Floating Dock Layout Shift on Mobile Viewports
- **Root Cause:** Absolute positioning without `viewport-fit=cover` and dynamic safe-area insets caused floating bottom nav overlap on iOS devices.
- **Permanent Guardrail:** Always use `fixed bottom-6 inset-x-0 mx-auto w-fit z-50` with `viewport-fit=cover` in `index.html` `<meta name="viewport">`.

---

### [x] BUG-004: Extraneous dot designs on Online/Offline labels and knob center
- **Root Cause:** Default status indicator dots and an inner knob circle were added, causing visual clutter against the pristine solid toggle design requested.
- **Permanent Guardrail:** Do NOT render status dots next to "Online" or "Offline" text, and do NOT place inner dots in the center of the circular knob. Keep the knob as a pure white circular slider.

---

### [x] BUG-005: Touch swipe gestures hijacking vertical page scrolling
- **Root Cause:** Horizontal touch delta triggers firing during natural vertical list scrolling.
- **Permanent Guardrail:** Enforce a diagonal scroll barrier: only trigger horizontal stage switches when `Math.abs(deltaX) > 40` AND `Math.abs(deltaX) > Math.abs(deltaY) * 1.2`.

---

### [x] BUG-006: Sub-navbar persisting on non-order tabs
- **Root Cause:** Navbar sub-tiers rendered unconditionally leak into other views.
- **Permanent Guardrail:** Wrap the second navbar row in a strict conditional guard `{activeTab === 'order' && (...) }`.

---

### [x] BUG-007: Tab underline misalignment and rectangular artifacts
- **Root Cause:** Rendering borders or background fills on tab buttons contradicts clean text-type tab styling and causes bounding-box clipping during animated transitions.
- **Permanent Guardrail:** Render text-type buttons with no background fills (`bg-transparent`) or rectangular borders. The active indicator must be positioned at `absolute bottom-0 inset-x-0` with `h-[2.5px] bg-emerald-500 rounded-full`, animated smoothly using `motion.div` with `layoutId="activeOrderUnderline"`.

---

### [x] BUG-008: Weekly earnings amount and duty time divergence between day rows and week summary
- **Root Cause:** Individual day rows in `WEEKLY_EARNINGS` had hardcoded amounts and duty minutes that did not sum to the week card totals, itemized breakdowns, or time spent.
- **Permanent Guardrail:** Always derive summary amounts and duty hours dynamically in `WeekEarningsInsideView` via `reduce` across `daysList`. In data stores, ensure all days satisfy mathematical equality: $\sum \text{day.amount} == \text{week.amount}$, $\sum \text{day.dutyMinutes} == \text{week.dutyMinutes}$, and $\text{basePay} + \text{tips} + \text{adjustments} == \text{amount}$.

---

### [x] BUG-009: Duty duration parser dropping day components in cumulative calculations
- **Root Cause:** `parseDutyMinutes` only matched `h` and `m` tokens with regex, causing strings formatted with days (e.g. `10 days 7 hrs` or `5 days 18 hrs`) to drop the day multiplier ($24 \times 60$) and corrupt time aggregations.
- **Permanent Guardrail:** `parseDutyMinutes` must regex-match `(\d+)\s*d(?:ays?)?` and multiply by $1440$ minutes in addition to parsing hours and minutes. Use `formatDutyDaysAndHours` for all month duration displays.

---

### [x] BUG-010: Shift time slots listed out of chronological order with extraneous payout/bonus clutter
- **Root Cause:** Slot definitions were declared out of start-time order (e.g. `07:00 AM - 11:00 AM` after `09:00 AM`, `07:00 PM - 11:00 PM` after `09:00 PM`) and featured expected earnings and surge bonus messages, causing confusion and clutter.
- **Permanent Guardrail:** All shift slot arrays across morning, afternoon, and evening sections must be sorted in strict ascending chronological start-time order. Time slot buttons must remain clean (time range, duration, and tag only), with zero money or bonus type messages.

---

## Open Findings — Stage 1 Codebase Audit (SmartRUN India Delivery Partner App)

> **Documentation Drift Notes:** `BUG-001` mentions `"dev": "vite --port=3000 --host=0.0.0.0"`, while the active full-stack script is `"dev": "tsx server.ts"` binding `0.0.0.0` on `process.env.PORT || 3000` (keep Express + Vite middleware binding `0.0.0.0`). `BUG-003` references a floating bottom dock; the locked UI uses a docked bottom navigation bar with `viewport-fit=cover` safe-area padding.

---

### [x] BUG-011 (CRITICAL / AUD-001): Registration silently drops KYC documents and bank payout details *(Code Complete — Migration Required)*
- **Root Cause:** `POST /api/auth/register` (`src/lib/routes.ts`) previously validated `documents`, `bankAccountHolder`, `bankAccountNumber`, and `bankIfsc`, then omitted them when inserting into `delivery_partners`. No real binary upload or signed URL storage existed.
- **Stage 4 Fix:** Added `POST /api/partner/documents/upload-url` for signed uploads to private `partner-kyc-docs` bucket, persisted `partner_documents` + AES-256-GCM encrypted `partner_payout_accounts` (Bank or UPI) with rollback on insert failures, and added `/supabase/migrations/20261223_01_stage4_auth_kyc_payouts.sql` (handles `42703`/`PGRST204`/`42P01`/`PGRST205` safely until migration is applied).
- **Permanent Guardrail:** Never mark registration complete until uploaded document metadata (`partner_documents`) and masked/encrypted payout records (`partner_payout_accounts`) are durably persisted via server-validated private Storage objects.

---

### [ ] BUG-012 (CRITICAL / AUD-002): Order workflow and shift booking swallow API errors and advance UI optimistically
- **Root Cause:** `OrderWorkflowView.tsx` (`276-280`, `310-314`, `388-396`) and `App.tsx` (`2426-2432`) attach `.catch(() => {})` to backend mutations and unconditionally transition local state (`assigned`, `picked_up`, `earnings_updated`, shift booked).
- **Permanent Guardrail:** Never advance delivery lifecycle or booking state on failed/aborted API calls. Always surface explicit error feedback, roll back or hold current state, and reconcile `409 Conflict` against authoritative backend state.

---

### [ ] BUG-013 (CRITICAL / AUD-003): Customer delivery OTP exposed in rider UI and verified client-side
- **Root Cause:** `OrderWorkflowView.tsx:1278` renders `Customer PIN: {activeJob.deliveryOtp}` directly on screen, and `handleVerifyOtpSubmit` (`322-343`) validates locally instead of calling `POST /api/orders/:id/deliver`.
- **Permanent Guardrail:** Never return or display plaintext customer delivery OTPs to the Delivery Partner client. All OTP checks and lockout counters must execute strictly server-side.

---

### [ ] BUG-014 (CRITICAL / AUD-004): Delivery proof capture fabricates filename without uploading photo
- **Root Cause:** `handleQuickCaptureProof` (`OrderWorkflowView.tsx:369-374`) synthesizes a fake filename with no camera/file upload, and `completeDelivery` (`390`) omits `proofUrl`.
- **Permanent Guardrail:** Delivery completion requiring proof must upload real binary media to private object storage via short-lived signed URLs and persist the verified object key server-side before marking delivered.

---

### [ ] BUG-015 (HIGH / AUD-005): OTP lockout and GPS throttle rely on in-memory container Maps
- **Root Cause:** `src/lib/guards.ts` stores lockout attempts and 1-per-3s location throttles inside process-local `Map`/`Set` structures, which reset on restart and diverge across horizontally scaled Cloud Run instances.
- **Permanent Guardrail:** Store security throttles, OTP attempt counters, and idempotency keys in PostgreSQL (or shared external store), never in container-local memory.

---

### [x] BUG-016 (HIGH / AUD-006): Dashboard defaults Online before auth/KYC check and renders hardcoded mock data
- **Root Cause:** `App.tsx` previously initialized `isOnline` to `true` before checking auth/approval status, and never hydrated `getDashboardSummary`, `getEarnings`, `getPayouts`, or `getShifts`. `ProfileEarningPage.tsx` and `ProfileTabView.tsx` also contained static signed-in demo values.
- **Stage 5 Fix:** Changed default `isOnline` to `false` (synced from backend only after auth & `approved` check); added `GET /api/partner/dashboard` (IST KPIs + masked payout account) and `src/lib/dashboardHydration.ts` (unit-tested); hydrated dashboard/earnings/payouts/shifts via `Promise.allSettled` with `AbortController`; added `ConnectivityBanner` for offline/error retry; removed all hardcoded mock values for signed-in riders across `App.tsx`, `ProfileEarningPage.tsx`, and `ProfileTabView.tsx`.
- **Permanent Guardrail:** Default `isOnline` to `false` until authenticated and `approved`. Hydrate dashboard KPIs, queues, earnings, payouts, and shifts from real backend endpoints with explicit loading/empty/error states.

---

### [ ] BUG-017 (HIGH / AUD-007 & AUD-011): Account deletion is client-only logout and admin/partner endpoints are missing
- **Root Cause:** `AccountDeletePage.tsx` + `App.tsx:2343-2350` only clear local session state with no `DELETE /api/partner/me`. Refresh, logout, upload signing, arrival milestones, settings, notifications, FCM tokens, support tickets, and `/api/admin/*` RBAC routes do not exist.
- **Permanent Guardrail:** Every destructive, approval, or preference action must execute a real authenticated backend endpoint with ownership/RBAC enforcement and audit logging.

---

### [x] BUG-018 (HIGH / AUD-008): Sequential `listUsers` scan for phone lookup during auth/registration *(Code Complete — Migration Required)*
- **Root Cause:** `findExistingSupabaseAuthUser` (`src/lib/routes.ts`) previously paginated `supabaseAdmin.auth.admin.listUsers` sequentially up to 2,000 accounts.
- **Stage 4 Fix:** Replaced the `listUsers` scan with indexed `find_auth_user_id_by_phone_or_email` SECURITY DEFINER RPC (revoked from `PUBLIC`, `anon`, and `authenticated`), defined in `/supabase/migrations/20261223_01_stage4_auth_kyc_payouts.sql`.
- **Permanent Guardrail:** Resolve partner auth identities via indexed database columns (`phone`/`firebase_uid`/`supabase_user_id`), never by scanning `auth.admin.listUsers`.

---

### [x] BUG-019 (HIGH / AUD-009 & AUD-015): Session drops on reload, 503 login bypass skips active check, and ephemeral secret fallback
- **Root Cause:** `apiClient.ts` held `access_token` only in memory and dropped `refresh_token`. `LoginPage.tsx` fell back to Firestore on `503`/network failure without verifying `delivery_partners.is_active`. `src/lib/env.ts` fell back to a random session secret even in production.
- **Stage 4 Fix:** Added `POST /api/auth/refresh` and `POST /api/auth/logout` with iframe-safe `HttpOnly` cookie (`smartrun_refresh`) + CSRF `Origin`/`X-Requested-With` validation + single-flight `apiClient.refreshSession()` retry; removed `503`/network login bypasses and unverified Firestore `onAuthStateChanged` session restore; added fail-fast `ConfigError` when `NODE_ENV === 'production'` and `SESSION_SECRET.length < 32`.
- **Permanent Guardrail:** Persist refresh tokens only in `HttpOnly; Secure; SameSite` cookies, never allow login fallback to bypass server-side approval/active checks, and fail fast at startup if `SESSION_SECRET` is unset in production.

---

### [ ] BUG-020 (MEDIUM / AUD-013, AUD-014 & AUD-018): Brand/geography drift, raw phone exposure, and hardcoded KYC/date strings *(Stage 3 & 4 partially resolved)*
- **Root Cause:** `metadata.json` (`EatFit Delivery Partner`), `deliveryWorkflow.ts` & `ProfileTabView.tsx` (Bengaluru locations, `KA01AB1234`, hardcoded `'10 Aug 2026'`), `ProfileSettingsPage.tsx` (Kannada instead of Bengali), and `App.tsx` (food-delivery merchant names) conflicted with SmartRUN India Kolkata construction/electrical operations. `OrderWorkflowView.tsx` exposes raw `tel:` customer numbers; `DocumentsKycPage.tsx` fabricated verified PDF filenames.
- **Stage 3 & 4 Status:** Completed Kolkata hub registry (`src/lib/kolkataHubs.ts`), electrical & construction SKUs, Bengali (`bn`) replacing Kannada (`kn`), `WB02` plate examples, dynamic `formatIstDateLabel()`, replaced food merchant names and meal shift tags, and removed fabricated KYC PDF/plate/IFSC defaults in `DocumentsKycPage.tsx` (now displays honest `'Not uploaded'` / `'—'` and `Account Suspended` card). **Still open:** `metadata.json` name (locked by environment rule), raw `tel:` exposure (`AUD-014`, Stage 8), and live Earnings dates (Stage 5/9).
- **Permanent Guardrail:** Align all copy, hubs, SKUs, and language options to SmartRUN India (Kolkata / Bengali + English + Hindi), gate customer phone access by active delivery stage (preferring masked calling), and display only backend-verified KYC metadata and dynamic `Asia/Kolkata` dates.

