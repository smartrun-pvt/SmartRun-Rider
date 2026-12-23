# IMPLEMENTATION_ROADMAP.md — Staged Delivery Plan
*Controlled 12-stage rollout protecting existing customer systems and locked Phase 1 UI (`DO_NOT_TOUCH.md`).*

---

## Stage Overview & Exit Criteria

| Stage | Scope | Key Deliverables | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **Stage 1** *(Current)* | Existing Codebase Audit | `CODEBASE_AUDIT.md`, `DELIVERY_PARTNER_REQUIREMENTS.md`, `BUG_LOG.md` updated | All critical/high/medium gaps mapped with line refs; zero code regressions. |
| **Stage 2** *(Current)* | Architecture & DB Planning | `DELIVERY_PARTNER_ARCHITECTURE.md`, `API_GAP_ANALYSIS.md`, `DATABASE_CHANGE_PLAN.md`, `IMPLEMENTATION_ROADMAP.md` | Backward-compatible SQL, API, and security architecture locked. |
| **Stage 3** | Design System & Kolkata Copy Alignment | Reusable primitives, Kolkata hub data (`Salt Lake`, `New Town`, `Park Street`, `Howrah`), electrical + construction SKUs, Bengali (`bn`) language option, remove leftover food merchant names (`Pizza Hut`, `Burger King`, `Dominos`) | Phase 1 locked visuals intact; mobile viewport verified at `360px` & `390px`. |
| **Stage 4** | Auth, Session Refresh & Full Registration | `POST /api/auth/refresh`, `POST /api/auth/logout`, `partner_documents` + `partner_payout_accounts` persistence, signed KYC upload URLs, address/emergency contact/DL/UPI fields, `suspended` status UI, replace `listUsers` scan (`AUD-008`), fail-fast `SESSION_SECRET` in prod, remove `503` login bypass (`AUD-009`) | Reload keeps signed-in session; registration persists docs/bank; unapproved/suspended riders cannot go online. |
| **Stage 5** | Live Dashboard Hydration & Default Offline | Default `isOnline = false`; hydrate `getMe`, `getEarnings`, `getPayouts`, `getShifts`, KPI counts (today/pending/total deliveries, rating); offline connectivity banner; skeleton/empty/error states | Signed-in rider sees real backend numbers with zero hardcoded mock leakage. |
| **Stage 6** | Assignment, Concurrency & Request Timeout | Modularize `src/lib/routes.ts`; atomic `rider_accept_delivery` RPC returning `409`; server-controlled request timeout & reassignment; remove `.catch(() => {})` silent swallowing (`AUD-002`) | Dual-partner concurrent accept test yields exactly one `200` and one `409`. |
| **Stage 7** | Pickup & Delivery Completion Workflow | `arrived-pickup`, `arrived-customer`, `proof-url` endpoints; mandatory real photo proof (remove fake quick-proof bypass `AUD-004`); server-side OTP verification (remove exposed PIN `AUD-003`); DB-backed OTP lockout (`AUD-005`); COD collection confirmation; `delivery_status_history` timeline | Cannot mark delivered without verified OTP, required photo, and COD confirmation (when cash). |
| **Stage 8** | Real GPS Tracking & Navigation | `src/lib/locationTracker.ts` using `navigator.geolocation.watchPosition`; adaptive interval & retry queue; active-delivery pings even if toggled offline; Google Maps routing & ETA; permission-denied fallback UI; stage-gated masked customer contact (`AUD-014`) | Live coordinates persist in `rider_location_history` and sync customer tracking view; GPS denial degrades gracefully. |
| **Stage 9** | Earnings (IST), History Filters & Notifications/FCM | IST (`Asia/Kolkata`) day buckets; `GET /api/orders/history` with search, date & status filters (`delivered`, `cancelled`, `rejected`); persistent `partner_settings` (`en`/`hi`/`bn`) & `partner_notifications`; Service Worker + `manifest.json` + FCM push token registration; real `DELETE /api/partner/me` & support tickets | History search/filter works; notifications & settings survive refresh; push permission handled cleanly. |
| **Stage 10** | Admin & Ops Integration | `requireAdmin` RBAC routes (`/api/admin/*`) for KYC approve/reject, suspend/activate, live fleet map, order assign/reassign, earnings/incentives, complaints, announcements, SLA analytics + `partner_audit_logs` | All admin ops tested with role enforcement (`403` for riders). |
| **Stage 11** | Security Audit, QA & 20-Scenario Verification | Run automated tests for all 20 QA scenarios (concurrent accept, offline mid-delivery, reload recovery, OTP brute force, GPS denial, network drop, unauthorized access, XSS/IDOR); runnable Firestore emulator suite; ESLint TS rules; Playwright visual check | All tests green; zero Critical/High open vulnerabilities. |
| **Stage 12** | Production Deployment (Cloud Run) | Apply Supabase migrations on staging -> prod; configure Secret Manager secrets + Storage buckets + Firebase Authorized Domains + FCM keys; deploy Cloud Run; smoke-test `/healthz`, `/readyz`, login, order lifecycle | Production readiness checklist 100% checked. |

---

## Stage Dependencies & Risk Mitigation
- **External Dependency:** Stages 4, 6, 7, 9, and 10 depend on applying additive SQL migrations in the shared SmartRUN Supabase project and provisioning private Storage buckets (`partner-kyc-docs`, `delivery-proofs`).
- **Demo Mode Boundary:** Keep Demo Preview mode **strictly isolated** to unauthenticated previews (clearly labeled) so production sign-in never falls back to fake data on errors.
- **Zero-Regression Gate:** After every stage, run `npx --yes tsx --test src/lib/*.test.ts`, `compile_applet`, and `lint_applet`, and verify protected entries in `DO_NOT_TOUCH.md`.
