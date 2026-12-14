# ARCHITECTURE_FLOW.md — Visual System State

```mermaid
graph TD
    subgraph Client ["Client Layer (React 19 + Tailwind v4 + Motion)"]
        ONBOARD["Splash & Welcome Onboarding (src/components/OnboardingFlow.tsx)<br/>Already Registered? Yes -> Login | No -> Partner Registration"]
        UI["Locked Phase 1 UI Shell (src/App.tsx)<br/>Top Online/Offline Toggle + 4-Tab Dashboard (Order, Earning, My Shifts, Profile)"]
        ORDER_UI["Live Order Delivery Workflow (src/components/OrderWorkflowView.tsx)<br/>Offline/Wait -> Sound+Vibration Alert -> Accept -> Nav/Pickup/Verify -> Nav/Drop/OTP/Proof -> Update Earnings"]
        PROFILE_UI["Modular Profile & 9 Sub-Pages (src/components/profile/*)<br/>Earning, Documents & KYC, Notifications, Setting, Policies, Delete, Sign Out"]
        LOGIN_UI["Rider Login Page (src/components/LoginPage.tsx)<br/>2-Step Phone + 6-Digit OTP Flow"]
        REG_UI["Partner Registration (src/components/PartnerRegistrationPage.tsx)<br/>Details -> OTP -> Docs -> Vehicle -> Bank -> Admin Verification (Pending/Rejected/Approved)"]
        API_CLIENT["Typed API Client (src/lib/apiClient.ts)<br/>In-Memory Bearer Token + AbortController"]
        SB_CLIENT["Browser Supabase Client (src/lib/supabaseClient.ts)<br/>VITE_SUPABASE_ANON_KEY only"]
        ONBOARD --> LOGIN_UI
        ONBOARD --> REG_UI
        ONBOARD --> UI
        UI --> ORDER_UI
        UI --> PROFILE_UI
        PROFILE_UI --> LOGIN_UI
        PROFILE_UI --> REG_UI
        LOGIN_UI --> REG_UI
        UI --> API_CLIENT
        ORDER_UI --> API_CLIENT
        LOGIN_UI --> API_CLIENT
        REG_UI --> API_CLIENT
    end

    subgraph CloudRun ["Google Cloud Run Container (Express + tsx — 0.0.0.0:$PORT)"]
        PROBES["GET /health & /healthz"]
        CORS["Strict Origin CORS + Security Headers"]
        RL["express-rate-limit<br/>Global /api (120/min) + /api/auth/* (15/15m)"]
        AUTH_LOGIN["POST /api/auth/login & POST /api/auth/register<br/>Firebase Phone OTP + Server-Authoritative Pending KYC"]
        MW["requireRider Middleware<br/>supabase.auth.getUser -> delivery_partners"]

        CORS --> RL
        RL --> AUTH_LOGIN
        RL --> MW

        MW --> R_ME["GET /api/partner/me"]
        MW --> R_STATUS["PUT /api/partner/status<br/>(KYC verified gate)"]
        MW --> R_ORDERS["GET /api/orders<br/>POST /api/orders/:id/accept<br/>PATCH /api/orders/:id/status<br/>POST /api/orders/:id/deliver (OTP + Proof + Max 5)"]
        MW --> R_LOC["POST /api/location<br/>(Online only + Max 1/3s throttle)"]
        MW --> R_FIN["GET /api/earnings?range=<br/>GET /api/payouts"]
        MW --> R_SHIFTS["GET /api/shifts<br/>PUT /api/shifts/book"]
    end

    subgraph External ["External Services (Shared SmartRun Infrastructure)"]
        FB["Firebase Admin Auth<br/>verifyIdToken(token, checkRevoked=true)"]
        SB_ADMIN["Supabase Admin Client<br/>(SERVICE_ROLE_KEY — server only)"]
        SB_USER["Supabase User-Scoped Client<br/>(Bearer JWT -> auth.uid() RLS/RPCs)"]
        DB[("Shared SmartRun PostgreSQL<br/>delivery_partners, deliveries,<br/>rider_location_history, rider_earnings,<br/>rider_payouts, rider_shifts")]

        AUTH_LOGIN --> FB
        AUTH_LOGIN --> SB_ADMIN
        MW --> SB_ADMIN
        R_STATUS --> SB_ADMIN
        R_LOC --> SB_ADMIN
        R_FIN --> SB_ADMIN
        R_SHIFTS --> SB_ADMIN
        R_ORDERS --> SB_USER
        SB_ADMIN --> DB
        SB_USER --> DB
    end

    API_CLIENT --> CORS
```

```mermaid
sequenceDiagram
    autonumber
    actor Rider as Delivery Partner
    participant App as Rider Client
    participant API as Express /api/auth/login
    participant FB as Firebase Admin
    participant SB as Supabase Auth & DB

    Rider->>App: Completes Firebase Phone OTP
    App->>API: POST /api/auth/login { idToken }
    API->>FB: verifyIdToken(idToken, true)
    FB-->>API: Decoded token (phone_number)
    API->>SB: SELECT * FROM delivery_partners WHERE phone IN (...)
    alt Not found or is_active = false
        API-->>App: 403 "Not registered, contact support"
    else Active Rider
        opt auth_user_id is null
            API->>SB: admin.createUser / link existing shared user
            API->>SB: UPDATE delivery_partners SET auth_user_id = ...
        end
        API->>SB: admin.generateLink(magiclink) + anon.verifyOtp()
        SB-->>API: Supabase Session (access_token, refresh_token)
        API-->>App: 200 { session, user, partner }
    end
    App->>API: GET /api/orders (Authorization: Bearer <access_token>)
    API->>SB: requireRider -> auth.getUser(token) -> RPC rider_my_deliveries (as rider)
    SB-->>API: Rider's deliveries
    API-->>App: 200 { success: true, orders }
```
