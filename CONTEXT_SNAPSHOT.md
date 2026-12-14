# CONTEXT_SNAPSHOT.md — Multi-AI Handoff Brain
*Last Updated: Complete SmartRUN Flowchart Workflow (Onboarding + Live Delivery Lifecycle + Earnings/Notifications Sync)*

## 1. Tech Stack
- **Frontend:** React 19.0.1, TypeScript 7.0, Vite 8.3, Tailwind CSS 4.3, Motion 12.23, Lucide Icons
- **Backend:** Node.js, Express 4.21, tsx, `@supabase/supabase-js`, `firebase-admin`, `zod`, `express-rate-limit`
- **Deployment Target:** Google Cloud Run (Multi-stage `Dockerfile`, Port 8080/3000, Host `0.0.0.0`, Stateless)

## 2. Directory Tree
```
/
├── Dockerfile / .dockerignore  # Multi-stage Cloud Run container build
├── .env.example                # Cloud Run secret keys & client-safe placeholders
├── index.html                  # HTML5 entry with mobile viewport-fit=cover
├── package.json                # Dependencies, dev/start/build/lint scripts
├── server.ts                   # Express API + Cloud Run probes + Vite dev middleware
├── src/
│   ├── App.tsx                 # Locked Phase 1 UI Shell + Onboarding, Order, Earnings, Shifts, Profile wiring
│   ├── components/
│   │   ├── OnboardingFlow.tsx  # Splash Screen -> Welcome / Onboarding ("Already Registered?")
│   │   ├── LoginPage.tsx       # Responsive 2-step Phone OTP Rider Login screen
│   │   ├── PartnerRegistrationPage.tsx # 6-step Registration -> Admin Verification (Pending/Rejected/Approved)
│   │   ├── OrderWorkflowView.tsx # Full Delivery Lifecycle (Offline -> Wait -> Alert -> Pickup -> Verify -> Drop -> OTP -> Proof -> Earnings)
│   │   └── profile/            # ProfileTabView + 9 dedicated sub-pages (Earning, KYC, Notifications, Setting, Policies, Delete, Sign Out)
│   ├── index.css / main.tsx    # Tailwind CSS v4 entrypoint & React root
│   └── lib/
│       ├── deliveryWorkflow.ts # Pure delivery state machine, OTP lockout, proof validation, earnings reconciliation
│       ├── deliveryWorkflow.test.ts # node:test unit suite (8/8 passing)
│       ├── alertSound.ts       # Web Audio API chime + Vibration alert helper honoring Settings
│       ├── apiClient.ts        # Browser typed API client (in-memory Bearer token + AbortController)
│       ├── authMiddleware.ts   # requireRider middleware (Supabase JWT -> delivery_partners)
│       └── env.ts / firebase.ts / firebaseAdmin.ts / guards.ts / logger.ts / routes.ts / schemas.ts / supabase.ts / supabaseClient.ts / types.ts
└── vite.config.ts              # Vite bundle configuration
```

## 3. UI & Backend Status
- **[LOCKED] Phase 1 UI (`src/App.tsx`):** Strictly preserved per `DO_NOT_TOUCH.md` (Top Header, Online/Offline switch, `New Order`/`Delivered` tabs, Earnings 3-tier drilldown, My Shifts 5-day strip + blurred SVG sections, Burgundy/White-Gold Profile hero, Bottom Dock).
- **[COMPLETED] Complete SmartRUN Partner Flowchart (`OnboardingFlow.tsx`, `PartnerRegistrationPage.tsx`, `OrderWorkflowView.tsx`, `deliveryWorkflow.ts`):**
  - Splash Screen -> Welcome/Onboarding (`Yes` -> Login OTP, `No` -> 6-step Partner Registration -> Admin Verification `Approved`/`Pending`/`Rejected`).
  - Live Delivery Lifecycle: Online/Offline gate -> Waiting -> Sound+Vibration New Order Alert (Accept/Decline) -> Assigned -> Navigate to Store -> Arrived -> Item Verification Checklist -> Confirm Pickup -> Navigate to Customer -> Arrived -> Recipient & OTP Verification (max 5 lockout) -> Proof Photo Upload -> Mark Delivered -> Atomic Today's Earnings, Delivery History & Notifications sync.
- **[COMPLETED] Phase 2 Backend (`server.ts` + `src/lib/*`):** Full Zod-validated `/api/*` endpoints, KYC gate, OTP brute-force cap, location throttle, rate limiting, and Cloud Run health probes.

## 4. Immediate Next Step
Configure Cloud Run secrets (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SESSION_SECRET`, `FIREBASE_SERVICE_ACCOUNT`) for production deployment.
