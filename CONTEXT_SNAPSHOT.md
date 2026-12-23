# CONTEXT_SNAPSHOT.md — Multi-AI Handoff Brain
*Last Updated: Stage 5 Complete — Default Offline, Live Dashboard Hydration & Connectivity Banner*

## 1. Tech Stack
- **Frontend:** React 19.0.1, TypeScript 7.0, Vite 8.3, Tailwind CSS 4.3, Motion 12.23, Lucide Icons, Google Fonts (`Baloo 2` + `Plus Jakarta Sans` + `JetBrains Mono`)
- **Backend:** Node.js 22, Express 4.21, tsx, `@supabase/supabase-js`, `firebase-admin`, `zod`, `express-rate-limit`
- **Deployment Target:** Google Cloud Run (Multi-stage `Dockerfile`, Port 3000 dev / 8080 prod, Host `0.0.0.0`, Stateless)

## 2. Directory Tree
```
/
├── Dockerfile / .dockerignore / .env.example / bun.lock
├── supabase/migrations/20261223_01_stage4_auth_kyc_payouts.sql # Additive schema + RLS + RPC
├── CODEBASE_AUDIT.md / DELIVERY_PARTNER_REQUIREMENTS.md / DELIVERY_PARTNER_ARCHITECTURE.md
├── API_GAP_ANALYSIS.md / DATABASE_CHANGE_PLAN.md / IMPLEMENTATION_ROADMAP.md
├── BUG_LOG.md / DO_NOT_TOUCH.md / API_CONTRACTS.md / ARCHITECTURE_FLOW.md
├── SECURITY_AND_HACK_LOG.md / CHAOS_TESTS.md / CLOUD_RUN_DEPLOY.md / security_spec.md
├── server.ts                   # Express API + /health + Vite dev middleware
├── firestore.rules / firebase-blueprint.json / firebase-applet-config.json
├── src/
│   ├── App.tsx                 # Locked Phase 1 UI shell (default Offline + live API hydration)
│   ├── components/
│   │   ├── ConnectivityBanner.tsx # Offline connectivity & data-sync retry banner
│   │   ├── LoginPage.tsx       # Yellow/White split Phone OTP Login (bypass removed)
│   │   ├── OnboardingFlow.tsx  # Shown once per sessionStorage unless ?autostart=1
│   │   ├── PartnerRegistrationPage.tsx # 6-step onboarding + signed KYC upload + Bank/UPI payout
│   │   ├── OrderWorkflowView.tsx # Delivery lifecycle UI (open AUD-002/003/004 fixes)
│   │   └── profile/            # ProfileTabView + 9 sub-pages (live ProfileEarningPage & honest fallbacks)
│   └── lib/                    # routes, apiClient, authMiddleware, partnerSecurity, dashboardHydration (+29/29 tests)
```

## 3. UI & Backend Status
- **[LOCKED] Phase 1 UI (`DO_NOT_TOUCH.md`):** Preserved intact; verified visually at `390x844` with zero overflow.
- **[DONE] Stage 1–5:** Audit/architecture docs, Kolkata hubs/SKUs/Bengali (`bn`), `HttpOnly` refresh cookie (`/api/auth/refresh`, `/api/auth/logout`), CSRF checks, fail-fast `SESSION_SECRET`, `find_auth_user_id_by_phone_or_email` RPC, `POST /api/partner/documents/upload-url`, encrypted payouts with rollback, `suspended` enforcement, **default `isOnline = false`**, `GET /api/partner/dashboard` (IST KPIs + masked payout account), live earnings/payouts/shifts hydration, `ConnectivityBanner`, zero signed-in mock leakage. 29/29 unit tests, `compile_applet`, `tsc --noEmit`, `curl`, and mobile Playwright checks passed.
- **[OPEN — CRITICAL/HIGH]:** `.catch(() => {})` swallows order/shift API errors (`AUD-002`); OTP exposed client-side (`AUD-003`); fake proof capture (`AUD-004`); in-memory guards (`AUD-005`); missing `DELETE /api/partner/me` & admin RBAC routes (`AUD-007`,`AUD-011`); raw `tel:` exposure (`AUD-014`).

## 4. Immediate Next Step
Await approval to begin **Stage 6 (Assignment, Concurrency `409`, Request Timeout & Remove `.catch(() => {})` Silent Swallowing)**. External prerequisite for live flows: configure Supabase env vars + `FIREBASE_SERVICE_ACCOUNT` + `SESSION_SECRET` (>=32 chars), apply `supabase/migrations/20261223_01_stage4_auth_kyc_payouts.sql`, and create private bucket `partner-kyc-docs`.
