# CONTEXT_SNAPSHOT.md — Multi-AI Handoff Brain
*Last Updated: Phase 2 Rider Backend API (Express + Supabase + Firebase Phone OTP Auth)*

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
│   ├── App.tsx                 # Locked Phase 1 UI (DO NOT TOUCH)
│   ├── index.css               # Tailwind CSS v4 entrypoint
│   ├── main.tsx                # React DOM root render
│   └── lib/
│       ├── apiClient.ts        # Browser typed API client (in-memory Bearer token)
│       ├── authMiddleware.ts   # requireRider middleware (Supabase JWT -> delivery_partners)
│       ├── env.ts              # Server env loader & ConfigError validators
│       ├── firebaseAdmin.ts    # Firebase Admin phone ID token verifier
│       ├── guards.ts           # Max 5 OTP attempt guard & 1/3s location throttle
│       ├── logger.ts           # Structured Cloud Run logger with phone PII masking
│       ├── routes.ts           # Zod-validated /api/* rider routes & rate limiters
│       ├── schemas.ts          # Zod request/query/param validation schemas
│       ├── supabase.ts         # Server Admin, Anon & user-scoped JWT Supabase clients
│       ├── supabaseClient.ts   # Browser-only Supabase client (anon key only)
│       └── types.ts            # Shared backend types & Express Request augmentation
└── vite.config.ts              # Vite bundle configuration
```

## 3. UI & Backend Status
- **[LOCKED] Phase 1 UI (`src/App.tsx`):** Untouched and protected per `DO_NOT_TOUCH.md` (Top Nav, Online/Offline switch, Order blank canvas, Earnings 3-tier drilldown, My Shifts 5-day rolling strip + atmospheric slot sections + confirmation modal, Profile, Bottom Navbar).
- **[COMPLETED] Phase 2 Backend (`server.ts` + `src/lib/*`):**
  - `POST /api/auth/login` (Firebase Phone OTP ID token verification -> `delivery_partners` active check -> Supabase auth user provisioning & session exchange, masked phone logs).
  - `requireRider` middleware + global `/api` rate limiting (`express-rate-limit`).
  - `GET /api/partner/me`, `PUT /api/partner/status` (KYC `verified` gate).
  - `GET /api/orders` (`rider_my_deliveries`), `PATCH /api/orders/:id/status` (`rider_mark_picked_up`), `POST /api/orders/:id/deliver` (`rider_complete_delivery` + max 5 OTP tries).
  - `POST /api/location` (online-only, max 1 req/3s, history + partner + rider-owned delivery coords).
  - `GET /api/earnings?range=daily|week|month`, `GET /api/payouts`, `GET /api/shifts?from=&to=`, `PUT /api/shifts/book`.
- **[PENDING] Phase 3 Integration:**
  - Connect UI screens to `src/lib/apiClient.ts` once Firebase Web Phone OTP login UI is requested.

## 4. Immediate Next Step
Configure Cloud Run secrets (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `SESSION_SECRET`, `FIREBASE_SERVICE_ACCOUNT`) and wire Phase 3 UI hooks when requested.
