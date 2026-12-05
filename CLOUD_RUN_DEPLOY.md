# CLOUD_RUN_DEPLOY.md — Google Cloud Run Deployment & Infra Guide
*Production Containerization & Deployment Checklist*

---

## 1. Cloud Run Specifications
- **Target Runtime:** Google Cloud Run (Fully Managed Serverless Containers)
- **Container Port:** Default `8080` (dynamically read via `$PORT`)
- **Host Binding:** `0.0.0.0`
- **Trust Proxy:** Enabled (`app.set('trust proxy', 1)`) for accurate rate-limiting behind Cloud Run LB
- **Concurrency:** `80` requests per container instance
- **CPU / Memory:** `1 vCPU`, `512MiB`
- **Health Check Paths:** `/health` and `/healthz` (initial delay: 0s, timeout: 3s, period: 10s)

---

## 2. Multi-Stage Production Dockerfile
Tracked directly in `/Dockerfile` and `/.dockerignore`:
- Stage 1 (`builder`): installs dependencies and builds static Vite assets into `/app/dist`.
- Stage 2 (`runner`): installs production dependencies + `tsx`, copies `dist`, `server.ts`, `src/lib`, and `tsconfig.json`, switches to non-root `USER node`, and runs `npx --no-install tsx server.ts` on `PORT=8080`.

---

## 3. Cloud Run Secrets & Environment Variables (`.env.example`)
**Never inject service role keys, session secrets, or Firebase admin JSON into client bundles (`VITE_*`).**

| Variable | Scope | Source |
| :--- | :--- | :--- |
| `SUPABASE_URL` | Server | Cloud Run Secret / Env |
| `SUPABASE_SERVICE_ROLE_KEY` | Server ONLY | Google Secret Manager |
| `SUPABASE_ANON_KEY` | Server (user-scoped RPCs) / Client (`VITE_SUPABASE_ANON_KEY`) | Cloud Run Env / Build Arg |
| `SESSION_SECRET` | Server ONLY | Google Secret Manager |
| `FIREBASE_SERVICE_ACCOUNT` | Server ONLY (raw JSON or base64 JSON) | Google Secret Manager |
| `APP_URL` | Server | Cloud Run Service URL |
| `ALLOWED_ORIGINS` | Server | Comma-separated allowed CORS origins |

---

## 4. Google Cloud Run CLI Deployment Command
```bash
gcloud run deploy smartrun-partner \
  --source . \
  --region asia-southeast1 \
  --allow-unauthenticated \
  --port 8080 \
  --memory 512Mi \
  --cpu 1 \
  --concurrency 80 \
  --min-instances 0 \
  --max-instances 10 \
  --set-secrets="SUPABASE_URL=SUPABASE_URL:latest,SUPABASE_SERVICE_ROLE_KEY=SUPABASE_SERVICE_ROLE_KEY:latest,SUPABASE_ANON_KEY=SUPABASE_ANON_KEY:latest,SESSION_SECRET=SESSION_SECRET:latest,FIREBASE_SERVICE_ACCOUNT=FIREBASE_SERVICE_ACCOUNT:latest"
```
