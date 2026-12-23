# CONTEXT_SNAPSHOT.md — Multi-AI Handoff Brain
*Last Updated: Stage 1 & 2 Complete — Full Codebase Audit & Architecture Planning*

## 1. Tech Stack
- **Frontend:** React 19.0.1, TypeScript 7.0, Vite 8.3, Tailwind CSS 4.3, Motion 12.23, Lucide Icons, Google Fonts (`Baloo 2` + `Plus Jakarta Sans` + `JetBrains Mono`)
- **Backend:** Node.js 22, Express 4.21, tsx, `@supabase/supabase-js`, `firebase-admin`, `zod`, `express-rate-limit`
- **Deployment Target:** Google Cloud Run (Multi-stage `Dockerfile`, Port 3000 dev / 8080 prod, Host `0.0.0.0`, Stateless)

## 2. Directory Tree
```
/
├── Dockerfile / .dockerignore / .env.example
├── CODEBASE_AUDIT.md / DELIVERY_PARTNER_REQUIREMENTS.md / DELIVERY_PARTNER_ARCHITECTURE.md
├── API_GAP_ANALYSIS.md / DATABASE_CHANGE_PLAN.md / IMPLEMENTATION_ROADMAP.md
├── BUG_LOG.md / DO_NOT_TOUCH.md / API_CONTRACTS.md / ARCHITECTURE_FLOW.md
├── SECURITY_AND_HACK_LOG.md / CHAOS_TESTS.md / CLOUD_RUN_DEPLOY.md / security_spec.md
├── server.ts                   # Express API + /health + Vite dev middleware (tsx server.ts)
├── firestore.rules / firebase-blueprint.json / firebase-applet-config.json
├── src/
│   ├── App.tsx                 # Locked Phase 1 UI shell (3,725 LOC; Orders, Earnings, Shifts, Profile)
│   ├── components/
│   │   ├── LoginPage.tsx       # Yellow/White split Phone OTP Login
│   │   ├── OnboardingFlow.tsx  # Shown once per sessionStorage unless bypassed
│   │   ├── PartnerRegistrationPage.tsx # 6-step Registration -> Admin Verification
│   │   ├── OrderWorkflowView.tsx # Delivery lifecycle UI (has open AUD-002/003/004 fixes)
│   │   └── profile/            # ProfileTabView + 9 sub-pages (Earning, KYC, Settings, Delete, etc.)
│   └── lib/                    # routes.ts (1,631 LOC), apiClient, authMiddleware, guards, schemas, deliveryWorkflow (+14/14 unit tests)
```

## 3. UI & Backend Status
- **[LOCKED] Phase 1 UI (`DO_NOT_TOUCH.md`):** Preserved untouched; zero `src/` edits made during Stage 1 & 2 audit.
- **[DONE] Runtime Migration:** Synced `APP_URL=` in `.env.example`; build, `tsc --noEmit`, 14/14 unit tests, and `eslint firestore.rules` pass; `/health` returns `200 OK` (note: `bun.lock` is still present at root).
- **[DONE] Stage 1 & 2 Docs:** All 7 audit/architecture docs written (`AUD-001`..`AUD-023`, `BUG-011`..`BUG-020`).
- **[OPEN — CRITICAL/HIGH]:** Registration drops KYC/bank fields (`AUD-001`); `.catch(() => {})` swallows API failures (`AUD-002`); OTP exposed client-side (`AUD-003`); fake proof capture (`AUD-004`); in-memory guards (`AUD-005`); `isOnline` defaults `true` with mock dashboard (`AUD-006`); missing refresh/upload/admin/`DELETE /api/partner/me` routes (`AUD-007`,`AUD-011`); `listUsers` scan (`AUD-008`); `503` login bypass (`AUD-009`).

## 4. Immediate Next Step
Await approval to begin **Stage 3 (Kolkata Copy & Locale Alignment)** or **Stage 4 (Auth, Refresh Cookies & Registration Persistence)**. Configure Supabase env vars (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`), `SESSION_SECRET`, additive SQL migrations, and private Storage buckets before live backend testing.
