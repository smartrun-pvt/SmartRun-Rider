# DELIVERY_PARTNER_IMPLEMENTATION_PLAN.md — Native Android App Architecture & Phased Plan
*Read-Only Architecture Blueprint — Awaiting User Approval Before Any Implementation*

---

## 1. Recommended Architecture for the Separate Android App
Build a **separate repository/project** (e.g. `smartrun-rider-android`) using modern native Android standards communicating **exclusively** with the existing Cloud Run Express `/api/*` backend (never embedding Supabase `service_role` keys, encryption secrets, or direct privileged DB access in the APK).

| Layer | Recommended Stack | Rationale |
| :--- | :--- | :--- |
| **Language & UI** | Kotlin + Jetpack Compose + Material 3 | Modern declarative UI, crisp state handling, easy parity with locked SmartRun Rider visual tokens. |
| **Architecture** | Clean MVVM + Unidirectional StateFlow + Hilt DI | Testable separation of `ui/`, `domain/`, `data/remote/`, `data/local/`, `service/`. |
| **Networking** | Retrofit + OkHttp + Kotlinx Serialization | Adds `Authorization: Bearer <token>`, `Idempotency-Key`, timeouts, and atomic token refresh authenticator. |
| **Auth & Storage** | Firebase Phone Auth SDK + `EncryptedSharedPreferences` (Android Keystore) | Reuses existing Firebase Auth project; hardware-backed refresh token storage (requires `AUD-R05` backend mode). |
| **Background GPS** | Foreground Location Service + `FusedLocationProviderClient` + `WorkManager` | Survives screen lock/Doze mode; implements adaptive 5s/20s/30m throttle & offline flush to `POST /api/location`. |
| **Push Alerts** | Firebase Cloud Messaging (FCM HTTP v1) + High-Priority Channel | Requires backend FCM dispatcher worker (`AUD-R06`) to wake app on new delivery offers even when backgrounded. |
| **Proof Camera** | CameraX + EXIF stripping/compression (`<= 5 MB`) | Direct binary `PUT` to signed URLs from `/api/orders/:id/proof-url` and `/api/partner/documents/upload-url`. |
| **Maps & Navigation** | Google Maps SDK (in-app) + Google Maps `Intent` fallback | Matches `mapApp` preference (`google` / `in_app`) and Kolkata hub coordinates (`22.58` / `88.41` area). |
| **Localization** | Android String Resources (`values/`, `values-hi/`, `values-bn/`) | Parity with backend `partner_settings.language` (`en`, `hi`, `bn`). |
| **Local Cache** | Room (encrypted or non-PII queue only) | Caches pending location pings & read-only shift/settings metadata; wipes cleanly on logout/delete. |

**Architecture Boundary:**
```text
[Customer App (external)] ──┐
                            ▼
                 [Shared Supabase PostgreSQL + Private Storage]
                            ▲
[SmartRun Rider Web/PWA] ───┤ (existing locked repo)
                            │
[SmartRun Rider Android] ───┴──► [Shared Cloud Run Express /api/* BFF] ──► [FCM HTTP v1 Sender]
```

---

## 2. Reusable Logic to Port from This Repo to Kotlin
| Existing TypeScript File | Kotlin Target | What Transfers Directly |
| :--- | :--- | :--- |
| `src/lib/deliveryWorkflow.ts` | `domain/workflow/DeliveryStateMachine.kt` | Transition table, OTP attempt cap (`5`), proof MIME/size rules, `calculateJobPayout`, SLA (`60m`), IST math. |
| `src/lib/orderAssignment.ts` | `domain/orders/AssignmentErrorMapper.kt` | `409` error classification (`ALREADY_ASSIGNED`, `OFFER_EXPIRED`), countdown TTL math. |
| `src/lib/deliveryCompletion.ts` | `domain/orders/CompletionValidator.kt` | Proof key format validation, pre-completion OTP + recipient + photo + COD checklist. |
| `src/lib/locationTracker.ts` | `service/LocationThrottlePolicy.kt` | `5s`/`20s`/`3.5s` intervals, `30m` displacement rule, Haversine, `22 km/h` ETA, bounded `25`-ping queue. |
| `src/lib/kolkataHubs.ts` | `domain/geo/KolkataHubs.kt` | Hub metadata & IST formatting helpers. |
| `src/lib/stage9Helpers.ts` | `domain/i18n/` & `ui/settings/` | Shared preference models & language codes (`en`, `hi`, `bn`). |

---

## 3. Phased Implementation Roadmap

### Phase 0 — Shared Backend Fixes & DB Verification *(Modify This Repo Only After Approval)*
1. Fix verified `src/lib/adminRouter.ts` schema mismatches:
   - `AUD-R01`: `rejection_reason` → `rejection_note`
   - `AUD-R02`: `bank_ifsc`, `bank_account_masked`, `verification_status` → `ifsc_code`, `account_last4`, `is_verified`
   - `AUD-R03`: `delivery_otp_attempts.attempts` → `failed_attempts`
   - `AUD-R04`: `POST /api/admin/orders/:id/assign` → write `offer_expires_at` and `'offered'` (matching `requeue_expired_delivery_offers()`)
2. Add native mobile auth refresh mode (`AUD-R05`) + server-side logout token revocation.
3. Implement FCM HTTP v1 push dispatcher worker (`AUD-R06`) triggered on offer creation, reassignment, KYC decision, and admin announcements.
4. Decide real-time order update strategy (`AUD-R07`): adaptive polling (`GET /api/orders`) vs. Supabase Realtime channel with RLS vs. Express SSE.
5. Audit live Supabase DB to confirm migrations `01`–`06` and base shared table/RPC DDL are applied.
6. Document `SESSION_SECRET` rotation procedure (`AUD-R11`) and remove unused `formatIsoDate` (`AUD-R12`).

### Phase 1 — Android Foundation & Auth
- Scaffold Gradle/Kotlin/Compose project with Hilt, Retrofit/OkHttp, flavor configs (`dev`/`staging`/`prod`).
- Implement 2-step Firebase Phone OTP login, partner registration (`/register`), KYC document uploads (`partner-kyc-docs`), and `EncryptedSharedPreferences` refresh flow.
- Enforce Play Integrity / certificate pinning and `allowBackup="false"`.

### Phase 2 — Availability & Foreground GPS Service
- Home shell (Online/Offline switch gated by `kyc_status === 'verified'`).
- Foreground Service (`FOREGROUND_SERVICE_LOCATION`) with Android 14+ notification, runtime permission UX (`FINE` + `BACKGROUND`), `LocationThrottlePolicy`, and offline `WorkManager` flush to `POST /api/location`.

### Phase 3 — Order Offers, FCM Alerts & Atomic Acceptance
- High-priority FCM offer alert with sound/vibration honoring `partner_settings`, full-screen intent/overlay notification, server-synced countdown (`offer_expires_at`).
- Atomic Accept/Reject/Timeout calling `POST /api/orders/:id/accept` and `/timeout`, handling `409 ALREADY_ASSIGNED` / `OFFER_EXPIRED` gracefully.

### Phase 4 — Pickup, Navigation, Proof Upload, OTP & COD Handover
- Item verification checklist, `arrived-pickup`, `picked_up`, Google Maps navigation intent.
- Stage-gated masked calling (`GET /api/orders/:id/contact` — never expose raw customer phone).
- `arrived-customer`, CameraX proof capture + binary `PUT` to signed `delivery-proofs` URL, OTP + recipient + COD confirmation calling `POST /api/orders/:id/deliver`, handling `429` OTP lockout.

### Phase 5 — Earnings, Shifts, Settings, Localization & Account Lifecycle
- Capitalized 3-tier Earnings drill-down (`Month → Week → Day`) strictly preserving exact sums and IST buckets.
- My Shifts 5-day rolling calendar + ascending slots (zero money/bonus copy).
- Order history filters, inbox notifications, support tickets, `en`/`hi`/`bn` strings, policy WebViews/screens, and soft account deletion (`DELETE /api/partner/me` with typed `DELETE`).

### Phase 6 — Security, Chaos QA & Play Store Release
- Test concurrent accepts, airplane-mode drop/reconnect, OTP lockout, expired offer race, background GPS battery drain, token theft/expiry, and OEM battery optimization (Xiaomi/Oppo/Vivo/Samsung).
- Verify backward compatibility with locked web PWA and external customer app.
- Release signed AAB to Google Play Internal Testing → Production staged rollout.

---

## 4. Exact Files to Modify vs. Create

### Existing Repo Files Needing Modification *(Phase 0 Only)*
1. `src/lib/adminRouter.ts` — Fix `AUD-R01`, `AUD-R02`, `AUD-R03`, `AUD-R04`.
2. `src/lib/routes.ts` — Add native refresh-token mode (`AUD-R05`), optional revocation hook, clean unused `formatIsoDate` (`AUD-R12`).
3. `src/lib/authMiddleware.ts` — Accept optional device/session metadata for native mobile tokens & revocation check.
4. `src/lib/ordersRouter.ts` — Emit push dispatch events on new offer/requeue/status updates; optionally expose SSE stream (`AUD-R07`).
5. `src/lib/firebase.ts` — Gate or remove boot `test/connection` read.
6. `.env.example` — Add `FCM_PROJECT_ID` / `GOOGLE_APPLICATION_CREDENTIALS` (or service account secret env var name) and native token config vars.

### New Backend Files to Create *(Phase 0)*
1. `src/lib/fcmDispatcher.ts` — FCM HTTP v1 sender using Google service account/ADC with retry & stale-token cleanup from `partner_push_tokens`.
2. `src/lib/mobileAuth.ts` — Native refresh-token issuance, hashing, rotation, and revocation helpers.
3. `supabase/migrations/20261224_01_mobile_auth_sessions.sql` — Refresh session / revocation table with RLS (`service_role` only).
4. `supabase/migrations/20261224_02_fcm_dispatch_outbox.sql` — Durable push notification outbox table + status tracking.
5. `tests/android_contract.test.ts` — Contract tests covering `AUD-R01`–`AUD-R05` and FCM outbox behavior.

### New Separate Android Repository (`smartrun-rider-android/`)
- `settings.gradle.kts`, `build.gradle.kts`, `app/build.gradle.kts`, `app/src/main/AndroidManifest.xml`
- `app/src/main/java/in/smartrun/rider/` — `data/remote/*` (Retrofit API, AuthAuthenticator), `data/local/*` (Keystore/Room), `domain/*` (ported workflow/assignment/completion/location policies), `service/*` (`RiderLocationService`, `SmartRunMessagingService`, `LocationSyncWorker`), `ui/*` (Login, Register, Orders, ActiveDelivery, Earnings, Shifts, Profile, Settings, Support)
- `app/src/main/res/values/`, `values-hi/`, `values-bn/`
- `app/src/test/` & `app/src/androidTest/`

---

## 5. Database Changes Required (Strictly Additive)
- **No breaking renames** to `orders`, `order_items`, `deliveries`, `delivery_partners`, `rider_earnings`, `rider_payouts`, or `rider_shifts`.
- **New table `partner_refresh_sessions`**: stores hashed native refresh tokens, `device_id`, `platform`, `expires_at`, `revoked_at`, `last_used_at` (RLS deny client, `service_role` only).
- **New table `push_dispatch_outbox`**: stores `partner_id`, `event_type`, `payload_json`, `attempts`, `next_retry_at`, `sent_at`, `last_error` for reliable FCM delivery.
- **Verification Only:** Confirm migrations `01`–`06` and base shared RPCs (`rider_my_deliveries`, `rider_mark_picked_up`, `rider_complete_delivery`) exist and match column names in live Supabase.

---

## 6. API Endpoints Required (New or Enhanced)
| Endpoint | Status | Change |
| :--- | :--- | :--- |
| `POST /api/auth/login` | Enhance | Support optional `clientType: 'native'` header/body returning `refresh_token` in JSON for Keystore storage alongside existing cookie flow for web (`AUD-R05`). |
| `POST /api/auth/refresh` | Enhance | Accept `refresh_token` from JSON/header when `clientType === 'native'`; rotate atomically and revoke previous token. |
| `POST /api/auth/logout` | Enhance | Revoke active native refresh session server-side in `partner_refresh_sessions`. |
| `POST /api/partner/push-token` | Exists (Ready) | Already supports `platform: 'android'`; add `DELETE /api/partner/push-token` on logout to unlink device. |
| `GET /api/app/config` | **New (Optional)** | Minimum supported Android `versionCode` (force-update gate), feature flags, and hub list. |
| `GET /api/orders/stream` | **New (Optional)** | Authenticated SSE channel if polling is insufficient (`AUD-R07`). |
| `POST /api/location/batch` | **New (Optional)** | Flush queued offline pings in one request if full route trail is desired (current single-ping `POST /api/location` already works for latest point). |

---

## 7. Risk Matrix & Mitigations
| Risk | Severity | Mitigation |
| :--- | :--- | :--- |
| **Silent admin data loss (`AUD-R01`–`AUD-R04`)** | High | Fix column/status mismatches & add contract tests before Android rollout. |
| **Missing FCM sender (`AUD-R06`)** | High | Build `fcmDispatcher.ts` + durable outbox; never rely on background polling alone for urgent offers. |
| **Native token theft / session hijacking** | High | Store refresh tokens only in Android Keystore (`EncryptedSharedPreferences`), rotate on every refresh, revoke on logout/delete, set `allowBackup="false"`. |
| **External customer DB schema drift (`AUD-R08`)** | High | Pull and version base shared table/RPC DDL before modifying migrations; run all changes additively. |
| **OEM battery killers stopping GPS service** | Medium | Use Foreground Location Service with persistent notification, prompt users to exempt battery optimization, and fall back to WorkManager + `lastLocation`. |
| **`SESSION_SECRET` rotation locking out users (`AUD-R11`)** | Medium | Introduce versioned password derivation or migrate Supabase Auth users cleanly before rotating secret. |
| **Play Store Background Location Policy rejection** | Medium | Include prominent in-app disclosure modal before requesting `ACCESS_BACKGROUND_LOCATION` and prepare Play Console demo video. |
| **Duplicate network calls on flaky 4G** | Medium | Send `Idempotency-Key` on accept/deliver/payout/ticket mutations and enforce row-lock RPC checks. |
