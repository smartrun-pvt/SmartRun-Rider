# CONTEXT_SNAPSHOT.md — Multi-AI Handoff Brain
*Last Updated: Stage 12 Complete (12/12) — Cloud Run Production Readiness, `/readyz` Probe, Hardened Dockerfile & Launch Runbook*

## 1. Tech Stack
- **Frontend:** React 19.0.1, TypeScript 7.0, Vite 8.3, Tailwind CSS 4.3, Motion 12.23, Lucide Icons, Google Fonts (`Baloo 2` + `Plus Jakarta Sans` + `JetBrains Mono`)
- **Backend:** Node.js 22, Express 4.21, tsx, `@supabase/supabase-js`, `firebase-admin`, `zod`, `express-rate-limit`
- **Deployment Target:** Google Cloud Run (`asia-south1`, multi-stage `Dockerfile`, Port 3000 dev / 8080 prod, Host `0.0.0.0`, Stateless, non-root `USER node`)

## 2. Directory Tree
```
/
├── Dockerfile / .dockerignore / .env.example / bun.lock / walkthrough.md
├── public/ (manifest.json, sw.js, icon.svg, pwa-192/512/maskable PNGs, apple-touch-icon.png)
├── supabase/migrations/
│   ├── 20261223_01_stage4_auth_kyc_payouts.sql       # Auth/KYC/encrypted payouts + RPC
│   ├── 20261223_02_stage6_assignment_concurrency.sql # Row-locked accept + timeout + requeue
│   ├── 20261223_03_stage7_pickup_delivery_otp.sql    # Arrivals, proof key, COD, status history, DB OTP lockout
│   ├── 20261223_04_stage8_location_contact.sql       # DB GPS rate limit RPC + history indexes
│   ├── 20261223_05_stage9_settings_notifications_tickets.sql # Settings, notifications, push tokens, tickets, audit logs
│   └── 20261223_06_stage10_admin_rbac.sql            # admin_users RBAC, announcements & ops indexes
├── CODEBASE_AUDIT.md / DELIVERY_PARTNER_REQUIREMENTS.md / DELIVERY_PARTNER_ARCHITECTURE.md
├── API_GAP_ANALYSIS.md / DATABASE_CHANGE_PLAN.md / IMPLEMENTATION_ROADMAP.md
├── BUG_LOG.md / DO_NOT_TOUCH.md / API_CONTRACTS.md / ARCHITECTURE_FLOW.md
├── SECURITY_AND_HACK_LOG.md / CHAOS_TESTS.md / CLOUD_RUN_DEPLOY.md / security_spec.md
├── server.ts                   # Express API + /healthz + /readyz + proxy-safe CORS + no-cache SW/manifest
├── src/
│   ├── App.tsx                 # Locked Phase 1 UI shell (settings/notifications hydration, support tickets, real delete)
│   ├── hooks/usePWAInstall.ts  # Chromium install prompt + iOS Safari detection
│   ├── components/             # ConnectivityBanner, PWAInstallButton, SupportTicketPanel, OrderWorkflowView, profile/*
│   └── lib/                    # routes, ordersRouter, partnerLifecycleRouter, adminRouter, adminRbac (+74/74 tests)
```

## 3. UI & Backend Status
- **[LOCKED] Phase 1 UI (`DO_NOT_TOUCH.md`):** Preserved intact; `390x844` Playwright check confirmed zero overflow.
- **[COMPLETE] Stages 1–12:** Full audit & architecture, Kolkata hubs/SKUs/Bengali (`bn`), `HttpOnly` refresh cookies + CSRF, fail-fast `SESSION_SECRET`, signed KYC uploads + encrypted payouts, `suspended` status enforcement, default `isOnline = false`, live dashboard hydration, row-locked accept (`409`), arrival/proof/server OTP/COD, adaptive GPS + DB throttle + masked call relay, IST earnings, history filters, persistent settings/notifications, PWA assets, support tickets, real `DELETE /api/partner/me`, full `/api/admin/*` RBAC APIs + audit logs, proxy-safe CORS + `no-cache` SW/manifest, `/readyz` readiness probe, hardened `Dockerfile` (`HEALTHCHECK`, `*.test.ts` stripped, `USER node`), and full `CLOUD_RUN_DEPLOY.md` runbook.
- **Verification:** 74/74 tests, `compile_applet`, `tsc --noEmit`, `eslint firestore.rules`, `bun audit` (0 vulnerabilities), and live `curl` checks (`/healthz` `200`, `/readyz` `503` without secrets, protected routes `401`).

## 4. Production Launch Steps (External Ops)
1. Apply all 6 migrations in `/supabase/migrations/` (staging -> prod) and create private buckets `partner-kyc-docs` & `delivery-proofs`.
2. Seed operators in `public.admin_users`, configure Google Secret Manager secrets (`SUPABASE_*`, `SESSION_SECRET`, `FIREBASE_SERVICE_ACCOUNT`, optional `MASKED_CALL_PROXY_NUMBER`), and add Cloud Run domain to Firebase Authorized Domains.
3. Review/harden `firestore.rules`, deploy via `CLOUD_RUN_DEPLOY.md`, and run the post-deploy smoke-test checklist.




