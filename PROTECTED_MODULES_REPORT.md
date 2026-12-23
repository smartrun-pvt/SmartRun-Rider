# PROTECTED_MODULES_REPORT.md — Locked Modules, Infrastructure & Regression Guardrails
*Read-Only Audit derived directly from `DO_NOT_TOUCH.md` (Sections A–G, I–K + Infrastructure Locks) and Platform Constraints*

> **Rule:** Every module listed below is **strictly locked**. Neither backend hardening nor the new separate Delivery Partner Android app project may alter, restyle, rename, delete, or break these existing assets without explicit user approval.

---

## 1. Existing Web/PWA Locked UI Registry (`DO_NOT_TOUCH.md`)
*(Note: `DO_NOT_TOUCH.md` intentionally skips letter `H` — sections run `A` through `G`, then `I` through `K`.)*

| Section | File(s) | Protected Scope & Non-Negotiable Constraints |
| :--- | :--- | :--- |
| **A. Top Navigation Bar Shell** | `src/App.tsx` | Sticky `header.sticky.top-0` (`h-14 sm:h-16`, `bg-white/95 backdrop-blur-md`). Shows Online/Offline switch + Support button + Row 2 tabs **only** on `order` tab; other tabs show centered `h1` heading only. |
| **B. Online/Offline Switch** | `src/App.tsx` | Compact pill (`h-8 w-[94px] rounded-full p-1`), solid `bg-emerald-500` (Online) / `bg-red-500` (Offline), white sliding knob (`x: 0 ↔ 62`), spring physics, no dots on labels/knob. |
| **C. Second Navbar Row (Order Tabs)** | `src/App.tsx` | Pure text-type `New Order` / `Delivered` tabs centered with emerald `layoutId="activeOrderUnderline"` active line. Clean blank canvas when empty (legacy cards removed per Phase 1 lock). |
| **D. Customer Support Button & Modal** | `src/App.tsx` | Circular `Headphones` icon button opening 24/7 partner support modal with helpline (`tel:18002089999`) and chat. |
| **E. Phone Swipe Navigation** | `src/App.tsx` | Horizontal swipe (`new_order ↔ delivered`) with threshold `abs(deltaX) > 40 && abs(deltaX) > abs(deltaY) * 1.2` protecting vertical scroll. |
| **F. Docked Bottom Navigation Bar** | `src/App.tsx` | Fixed 4-column `h-16` bar (`Order` emerald `#059669`, `Earning` beige `#B08968`, `My Shifts` blue `#2563EB`, `Profile` aquamarine `#0D9488`). Inactive icons/labels solid black; no top indicator lines. |
| **G. Earnings Dashboard & 3-Tier Drill-Down** | `src/App.tsx` | Entire copy in CAPITAL LETTERS; tailless `ChevronLeft` back button (no text/pill); sticky edge-to-edge `DAILY / WEEK / MONTH` bar (orange active underline); 3-tier drill-down (`Month → Week → Day`) with `reduce`-based exact math guarantee (`Order Earnings + Tips + Adjustments === Total`); `formatDutyDaysAndHours` conversion; zero background pills on transaction badges; merchant names omitted in item rows; hidden global scrollbars. |
| **I. My Shifts 5-Day Rolling Strip** | `src/App.tsx` | Strictly 5 upcoming dates (today + 4 future, zero past dates); side-by-side cross-month headers (`OCT`, `NOV`); no month chevrons or `Current Month` badge; vertical day/date stack; emerald selected state. |
| **J. My Shifts Time Slots & Modal** | `src/App.tsx` | Per-date persistence (`bookedSlotsByDate`); strict ascending Morning (3) / Afternoon (2) / Evening (3) slots; blurred atmospheric backgrounds (`MorningSunriseBg`, `NoonSunBg`, `NightSundownBg`); unboxed headings; **zero rupee amounts/bonuses on slot buttons**; circle-tick design; clean Confirm/Cancel/Dismiss modal. |
| **K. Login Page & Modular Profile** | `src/components/LoginPage.tsx`, `src/components/profile/*` | Yellow/white split 2-step Phone OTP login (`/login`) with `Baloo 2` `SmartRun Rider` neon logo, progressive `Send OTP` CTA, 3 policy checkboxes with pink blink warning, 6-box OTP entry, `/register` link, and copyright footer (`2026 SmartRun Material Pvt. Ltd.`). Profile hero: burgundy & white-gold gradient card. Sub-pages: `ProfileEarningPage`, `ProfileSettingsPage`, `PrivacyPolicyPage`, `TermsOfServicePage`, `RiderDeliveryPolicyPage`, `AccountDeletePage` (typed `DELETE`), and merged green `Sign In` / red `Sign Out` button. |

---

## 2. Infrastructure, Build & Platform Locks
| File | Lock Type | Constraint |
| :--- | :--- | :--- |
| `vite.config.ts` | `DO_NOT_TOUCH.md` §2 | Retain Tailwind CSS v4 integration and port bindings. |
| `src/index.css` | `DO_NOT_TOUCH.md` §2 | Keep `@import "tailwindcss";` (do not downgrade to legacy CSS). |
| `server.ts` | `DO_NOT_TOUCH.md` §2 | Preserve production Express `dist` static serving and `/health` / `/healthz` / `/readyz` checks; bind `0.0.0.0:${PORT:-8080}`. |
| `metadata.json` | Platform Rule | Name/description must not be renamed on follow-up turns (`AUD-R09` notes legacy `"EatFit Delivery Partner"` string). |
| `Dockerfile` & `.dockerignore` | Cloud Run Readiness | Multi-stage stateless build; never store uploads or SQLite/sessions on container filesystem. |
| `.env.example` | Secrets Policy | Keep updated with env variable names only; never commit real keys. |
| `firestore.rules` & `firebase-blueprint.json` | Security Policy | Default-deny Firestore rules; keep ESLint-clean. |

---

## 3. External Customer-App Modules (Outside Repo — Must Remain Compatible)
The separate SmartRUN customer application depends on **backward compatibility** of the shared Supabase database and order status contract:
- Product catalogue, search, and inventory browsing
- Shopping cart and pricing calculations
- Checkout flow and payment gateway integration (`online` / `cash` COD)
- Order creation (`orders`, `order_items`, and initial `deliveries` row with `status = 'pending'`)
- Customer-facing live order tracking UI (reads `deliveries.status`, `deliveries.current_lat/lng`, and `delivery_status_history`)
- Customer OTP generation/delivery display (never expose plaintext OTP to rider APIs)

Any backend or DB migration made for the Android Delivery Partner app **must be strictly additive** (new columns nullable/defaulted, no breaking renames on shared `orders`/`deliveries` columns, no removal of existing web endpoints).

---

## 4. Documentation Drift & Minor Lock Observations
| ID | Finding | Recommendation |
| :--- | :--- | :--- |
| **`AUD-R09`** | `metadata.json:2-3` retains legacy `"EatFit Delivery Partner"` copy while the app is branded `SmartRun Rider`. | Leave locked unless user explicitly asks to update app metadata. |
| **`AUD-R10`** | `DO_NOT_TOUCH.md:190` lists demo address `100 Feet Road, Indiranagar, Bengaluru`, while operational code (`src/lib/kolkataHubs.ts`, `src/lib/deliveryWorkflow.ts`) uses **Kolkata hubs**. | Reconcile docs when user approves updates (do not change demo lock silently). |
| **Firestore Boot Read** | `src/lib/firebase.ts:86` executes `getDocFromServer(doc(db, 'test', 'connection'))` on import against default-deny rules, producing an expected denied read per boot. | Remove or gate behind debug flag during backend cleanup phase if approved. |
