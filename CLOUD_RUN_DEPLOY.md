# CLOUD_RUN_DEPLOY.md — Google Cloud Run Production Deployment Runbook
*Stage 12 Complete — Production Containerization, Migrations, Secrets & Smoke-Test Checklist*

---

## 1. Cloud Run Specifications
- **Target Runtime:** Google Cloud Run (Fully Managed Serverless Containers, stateless)
- **Recommended Region:** `asia-south1` (Mumbai — lowest latency for Kolkata hubs; `asia-southeast1` supported)
- **Container Port:** Default `8080` (dynamically read via `$PORT`)
- **Host Binding:** `0.0.0.0`
- **Trust Proxy:** Enabled (`app.set('trust proxy', 1)`) for accurate rate-limiting & multi-hop `X-Forwarded-Host` origin verification
- **Concurrency:** `80` requests per container instance
- **CPU / Memory:** `1 vCPU`, `512MiB`
- **Liveness Probe:** `GET /health` or `GET /healthz` (`200 OK` when process is running; timeout `3s`, period `10s`)
- **Readiness Probe:** `GET /readyz` (`200 OK` only when required env vars, `SESSION_SECRET >= 32 chars`, and Supabase reachability pass; returns `503` with zero secret values otherwise)

---

## 2. Multi-Stage Production Dockerfile & `.dockerignore`
- **Stage 1 (`builder`):** Installs dependencies and runs `npm run build` (`dist/` includes `manifest.json`, `sw.js`, and PWA PNG icons).
- **Stage 2 (`runner`):** Installs production dependencies + `tsx`, copies `dist`, `server.ts`, `src/lib` (with `*.test.ts` stripped), `tsconfig.json`, and `firebase-applet-config.json`, adds Docker `HEALTHCHECK` against `/healthz`, drops privileges to `USER node`, and runs `npx --no-install tsx server.ts` on `PORT=8080`.
- **Cache Rules (`server.ts`):** `sw.js`, `manifest.json`, and SPA HTML fallback emit `Cache-Control: no-cache` in production so security updates propagate immediately.
- **`.dockerignore`:** Excludes `node_modules`, `dist`, `.git`, `.env*` (keeping `.env.example`), logs, `.aistudio`, `.playwright-cli`, and `coverage`.

---

## 3. Supabase Migrations & Storage Setup (Apply Staging -> Production)
Run in exact order on the shared SmartRUN Supabase PostgreSQL database:
1. `supabase/migrations/20261223_01_stage4_auth_kyc_payouts.sql`
2. `supabase/migrations/20261223_02_stage6_assignment_concurrency.sql`
3. `supabase/migrations/20261223_03_stage7_pickup_delivery_otp.sql`
4. `supabase/migrations/20261223_04_stage8_location_contact.sql`
5. `supabase/migrations/20261223_05_stage9_settings_notifications_tickets.sql`
6. `supabase/migrations/20261223_06_stage10_admin_rbac.sql`

Provision two **private** Supabase Storage buckets (public access **OFF**, max `5 MB`):
- `partner-kyc-docs` (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`)
- `delivery-proofs` (`image/jpeg`, `image/png`, `image/webp`)

Seed authorized operators into `public.admin_users`:
- Allowed roles: `super_admin`, `ops_admin`, `finance_admin`, `support_admin` (`is_active = true`).

---

## 4. Environment Variables & Secrets (`.env.example`)
**Never place server secrets in `VITE_*` variables or commit `.env` files.**

| Variable | Required | Scope | Source |
| :--- | :--- | :--- | :--- |
| `SUPABASE_URL` | Yes | Server | Google Secret Manager |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | Server ONLY | Google Secret Manager |
| `SUPABASE_ANON_KEY` | Yes | Server | Google Secret Manager |
| `SESSION_SECRET` | Yes (>= 32 chars in prod) | Server ONLY | Google Secret Manager |
| `FIREBASE_SERVICE_ACCOUNT` | Yes (raw or base64 JSON) | Server ONLY | Google Secret Manager |
| `APP_URL` | Yes | Server | Cloud Run service URL |
| `ALLOWED_ORIGINS` | Recommended | Server | Comma-separated exact origins |
| `MASKED_CALL_PROXY_NUMBER` | Optional | Server | Exotel / Knowlarity virtual relay number |
| `VITE_SUPABASE_URL` | Build-time | Client (public) | Vite build arg |
| `VITE_SUPABASE_ANON_KEY` | Build-time | Client (public) | Vite build arg |
| `VITE_FIREBASE_VAPID_KEY` | Optional (Web Push) | Client (public) | Firebase Cloud Messaging console |

---

## 5. Firebase Console Checklist
- Add the production Cloud Run domain (`*.run.app`) and any custom domain to **Firebase Authentication -> Settings -> Authorized domains** (required for Phone OTP reCAPTCHA).
- Review and harden `firestore.rules` before broad public rollout, and deploy rules when updated.
- Run `@firebase/rules-unit-testing` against the Firebase Emulator Suite in CI.

---

## 6. Google Cloud Run Deploy Command
```bash
gcloud run deploy smartrun-partner \
  --source . \
  --region asia-south1 \
  --allow-unauthenticated \
  --port 8080 \
  --memory 512Mi \
  --cpu 1 \
  --concurrency 80 \
  --min-instances 0 \
  --max-instances 10 \
  --set-env-vars="NODE_ENV=production,APP_URL=https://<your-service-url>,ALLOWED_ORIGINS=https://<your-service-url>,MASKED_CALL_PROXY_NUMBER=<optional-proxy>" \
  --set-secrets="SUPABASE_URL=SUPABASE_URL:latest,SUPABASE_SERVICE_ROLE_KEY=SUPABASE_SERVICE_ROLE_KEY:latest,SUPABASE_ANON_KEY=SUPABASE_ANON_KEY:latest,SESSION_SECRET=SESSION_SECRET:latest,FIREBASE_SERVICE_ACCOUNT=FIREBASE_SERVICE_ACCOUNT:latest"
```

---

## 7. Post-Deploy Live Smoke-Test Checklist
- [ ] `GET /healthz` returns `200 OK`
- [ ] `GET /readyz` returns `200 OK` (`databaseReachable: true`, `envConfigured: true`, `sessionSecretValid: true`)
- [ ] `GET /manifest.json` & `GET /sw.js` return `200 OK` with `Cache-Control: no-cache`
- [ ] `GET /api/orders/history` & `GET /api/admin/partners` return `401` when unauthenticated
- [ ] Untrusted `OPTIONS` preflight returns `403 Origin not allowed`
- [ ] Phone OTP login sets `HttpOnly; Secure; SameSite=None; Partitioned` refresh cookie and survives reload
- [ ] Unapproved/suspended partner cannot toggle Online (`403`)
- [ ] Dual-partner concurrent order accept yields one `200` and one `409 ALREADY_ASSIGNED`
- [ ] Delivery completion requires server-verified OTP, real uploaded proof in `delivery-proofs`, and COD checkbox when cash
- [ ] Active-delivery partner cannot self-delete (`409 ACTIVE_DELIVERY_EXISTS`)
- [ ] Admin routes return `403` for partner JWTs and `200` for seeded `admin_users` roles
