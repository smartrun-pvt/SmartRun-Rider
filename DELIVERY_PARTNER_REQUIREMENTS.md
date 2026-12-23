# DELIVERY_PARTNER_REQUIREMENTS.md — Product & Feature Specification
*SmartRUN India — Kolkata Construction Materials & Electrical Products Delivery Partner App*

---

## 1. Operational Context (Kolkata)
- **Domain:** On-demand delivery of construction materials (cement bags, TMT/conduit bundles, adhesives, plumbing fittings) and electrical equipment (wires, cables, MCBs, DB boxes, switchgear, LED lighting, fans, meters).
- **Primary Service Region:** Kolkata metropolitan hubs (Salt Lake Sector V, New Town Action Area I/II, Park Street, Ballygunge, Kasba, Behala, Howrah).
- **Languages:** English (`en`), Hindi (`hi`), and **Bengali (`bn`)** *(replaces existing Kannada `kn` option)*.
- **Vehicle Classes:** Motorbike (light electrical parcels), Scooter, Electric EV, 3-Wheeler / Cargo E-Rickshaw, Mini Pickup / Tempo (heavy construction loads).
- **Protected External Systems:** Existing customer auth/registration, product catalogue, cart, checkout, payment gateway, order creation, live customer tracking, production APIs, Android configs, and SEO remain untouched.

---

## 2. Functional Requirements & Current Status Matrix

| Module | Requirement | Status | Gap / Notes |
| :--- | :--- | :--- | :--- |
| **1. Auth & Registration** | Mobile login + 6-digit OTP | Partial | Firebase Phone OTP + `/api/auth/login` work; needs silent session refresh (`AUD-009`) and strict active/approved gating. |
| | Registration fields (name, phone, email, vehicle, RC, bank) | Partial | Exists in `PartnerRegistrationPage`; backend drops bank & docs (`AUD-001`). |
| | Missing fields: profile photo, address, emergency contact, DL number/expiry, UPI option, document file upload | Missing | Must add in Stage 4 (`AUD-012`). |
| | Statuses: `pending`, `approved`/`verified`, `rejected`, **`suspended`** | Partial | `suspended` missing in UI/rules/status banner; unapproved partners can still toggle UI demo flow (`AUD-006`, `AUD-009`). |
| **2. Dashboard** | Online/Offline status, today/weekly earnings, today/pending/total deliveries, rating, available requests | Partial | Locked Phase 1 UI shell covers tabs & earnings; needs live KPI hydration from backend (`AUD-006`). |
| **3. Online/Offline** | Prominent switch; Online = eligible + GPS updates + alerts + push; Offline = no new orders, keep active delivery | Partial | Switch locked in header; must default `false`, handle GPS permission denial, network drop, and preserve active order across restart (`AUD-010`). |
| **4. Request Mgmt** | Order ID, customer name, privacy-controlled contact, pickup/drop, items, qty, weight/dimensions, distance, ETA, instructions, payment mode | Partial | Demo UI shows most fields; missing weight/handling class, instructions, backend atomic timeout/reassignment, and strict `409` concurrency UI handling (`AUD-002`). |
| **5. Pickup Mgmt** | Store/vendor details, nav, `ARRIVED AT PICKUP`, item checklist, proof of pickup, backend + customer sync | Partial | Missing `POST /api/orders/:id/arrived-pickup`, optional pickup photo proof, and real API sync (`AUD-002`, `AUD-011`). |
| **6. Live GPS & Nav** | Current location, pickup/drop route, distance, ETA, interval updates, background strategy, permission handling | Missing | Static mock coords sent on button clicks only; needs `watchPosition`, Google Maps / approved integration, retry queue, and stage-gated location privacy (`AUD-010`). |
| **7. Delivery Completion** | `ARRIVED AT DESTINATION`, contact customer, server-verified OTP / POD, mandatory photo upload, COD payment collection confirm, `ORDER DELIVERED` | Partial | OTP is displayed in UI & checked locally (`AUD-003`); quick fake proof bypass exists (`AUD-004`); COD confirmation checkbox missing. |
| **8. Earnings & Payouts** | Today/weekly/monthly, per-delivery, incentives, bonuses, adjustments, pending/completed payouts, payout history, masked bank/UPI | Partial | Locked 3-tier Earnings UI exists; needs real backend hydration, pending vs completed payout status split, and removal of food-merchant names (`AUD-006`, `AUD-013`). |
| **9. Delivery History** | Completed, cancelled, rejected requests; date/time, order ID, earnings, status; date filter & search | Partial | Only shows completed deliveries in memory without search, date filters, or cancelled/rejected records (`AUD-011`). |
| **10. Notifications** | Assignment, cancellation, pickup, arrival, delivery, earnings, incentives, announcements, verification; sound/vibration/push | Partial | In-memory list + Web Audio chime + Vibration exist; needs persistent backend feed, FCM push notifications, permission prompt, and cancellation/announcement categories. |
| **11. Admin & Ops** | View/approve/reject/suspend partners, online fleet map, assign/reassign orders, monitor active deliveries, earnings, incentives, complaints, SLA metrics | Missing | Integrate into existing SmartRUN Admin architecture via new RBAC-protected `/api/admin/*` endpoints (do not build duplicate admin app). |

---

## 3. 21-Screen Inventory & Coverage Map
| # | Screen | Current File / Component | Status |
| :--- | :--- | :--- | :--- |
| 1 | Splash Screen | `src/components/OnboardingFlow.tsx` (phase `splash`) | Built (Phase 1) |
| 2 | Login Screen | `src/components/LoginPage.tsx` (`/login`) | Built (Locked) |
| 3 | OTP Verification | `src/components/LoginPage.tsx` (step `otp`) & `PartnerRegistrationPage.tsx` | Built (Locked) |
| 4 | Registration | `src/components/PartnerRegistrationPage.tsx` (`/register`) | Needs extra fields (`AUD-012`) |
| 5 | Document Verification | `PartnerRegistrationPage.tsx` (`documents`) & `DocumentsKycPage.tsx` | Needs real upload (`AUD-001`) |
| 6 | Approval Pending | `PartnerRegistrationPage.tsx` (`verification`) | Needs `suspended` + resubmit flow |
| 7 | Home Dashboard | `src/App.tsx` (`activeTab === 'order'`) | Needs live KPI summary & API hydration |
| 8 | Online/Offline Dashboard | `src/App.tsx` header switch + `OrderWorkflowView.tsx` | Needs GPS/network states + default Offline |
| 9 | New Delivery Request | `OrderWorkflowView.tsx` (`stage === 'alert'`) | Needs real queue, timeout & `409` handling |
| 10 | Delivery Details | `OrderWorkflowView.tsx` (`assigned` / `alert`) | Needs instructions, load weight, privacy controls |
| 11 | Pickup Navigation | `OrderWorkflowView.tsx` (`navigating_pickup`) | Needs live GPS + route preview |
| 12 | Pickup Confirmation | `OrderWorkflowView.tsx` (`arrived_pickup`, `verifying_items`) | Needs `arrived-pickup` API + pickup proof |
| 13 | Customer Navigation | `OrderWorkflowView.tsx` (`navigating_customer`) | Needs live GPS + ETA + masked call |
| 14 | Delivery OTP Verification | `OrderWorkflowView.tsx` (`verifying_otp`) | Must remove exposed PIN & verify server-side |
| 15 | Delivery Completion | `OrderWorkflowView.tsx` (`uploading_proof`, `earnings_updated`) | Needs real photo upload + COD confirmation |
| 16 | Earnings Dashboard | `src/App.tsx` (`activeTab === 'earning'`) | Locked UI; wire live API + Kolkata copy |
| 17 | Delivery History | `OrderWorkflowView.tsx` (`delivered` sub-tab) | Needs search, date filter, cancelled/rejected |
| 18 | Notifications | `src/components/profile/NotificationsPage.tsx` | Needs API persistence + FCM push |
| 19 | Partner Profile | `src/components/profile/ProfileTabView.tsx` | Locked Hero; wire real data + emergency contact |
| 20 | Help & Support | Support Modal in `src/App.tsx` | Needs issue ticket API (`POST /api/support/tickets`) |
| 21 | Settings | `src/components/profile/ProfileSettingsPage.tsx` | Needs DB sync + Bengali (`bn`) + GPS/Push status |

---

## 4. Non-Functional Requirements
- **Performance:** Cold start < 2s on Cloud Run; API P95 < 400ms; throttled GPS writes (3–5s moving, 30s stationary).
- **Security:** Zero plaintext OTPs/secrets/bank credentials; RBAC (`partner` vs `admin`); server-authoritative status transitions; atomic order acceptance locks; signed expiring KYC/proof URLs.
- **Reliability:** Idempotency keys on `accept`, `pickup`, `deliver`, `bookShift`; offline retry queue for telemetry; active delivery restored after reload/restart.
- **UI/UX Protection:** All locked Phase 1 layouts in `DO_NOT_TOUCH.md` preserved verbatim.
