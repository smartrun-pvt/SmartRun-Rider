# CHAOS_TESTS.md — Edge-Case & cURL Test Suite
*Adversarial and Edge-Case Test Suite for Smartrun Partner App*

---

## 1. Backend cURL Test Suite (Local & Cloud Run)

### A. Health Check Liveness Probes (`/health` and `/healthz`)
```bash
curl -sS -i http://localhost:3000/healthz
```
- **Expected:** `200 OK` with `{ "status": "ok", "service": "smartrun-partner-app" }`.

### B. Firebase Phone OTP Login (Malformed & Unregistered)
```bash
# Missing/short token -> 400 Zod validation error
curl -sS -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"idToken":"short"}'

# Unregistered or inactive rider -> 403 "Not registered, contact support"
curl -sS -X POST http://localhost:3000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"idToken":"<valid-firebase-phone-id-token>"}'
```

### C. Unauthorized Access Rejection (`requireRider`)
```bash
curl -sS -i http://localhost:3000/api/partner/me
```
- **Expected:** `401 Unauthorized`.

### D. KYC Gate on Going Online (`PUT /api/partner/status`)
```bash
# Rider with kyc_status != 'verified' attempting to go online -> 403
curl -sS -X PUT http://localhost:3000/api/partner/status \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"isOnline": true}'
```

### E. Delivery OTP Brute-Force Cap (`POST /api/orders/:id/deliver`)
```bash
# Send 6 wrong OTP attempts sequentially -> attempts 1..5 return 400, 5th/6th locks with 429
for i in 1 2 3 4 5 6; do
  curl -sS -w " [HTTP %{http_code}]\n" -X POST http://localhost:3000/api/orders/del_101/deliver \
    -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" \
    -d '{"otp":"0000"}'
done
```

### F. Location Throttle (Max 1 Call per 3s) & Offline Guard (`POST /api/location`)
```bash
# Two rapid calls within 3s -> 1st succeeds (if online), 2nd returns 429 with Retry-After
curl -sS -w " [HTTP %{http_code}]\n" -X POST http://localhost:3000/api/location \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"lat":12.9716,"lng":77.5946,"accuracy":5,"speed":4.2}'
curl -sS -w " [HTTP %{http_code}]\n" -X POST http://localhost:3000/api/location \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"lat":12.9717,"lng":77.5947,"accuracy":5,"speed":4.2}'
```

### G. Earnings, Payouts, Orders & Shift Booking
```bash
curl -sS "http://localhost:3000/api/orders" -H "Authorization: Bearer $TOKEN"
curl -sS "http://localhost:3000/api/earnings?range=week" -H "Authorization: Bearer $TOKEN"
curl -sS "http://localhost:3000/api/payouts" -H "Authorization: Bearer $TOKEN"
curl -sS "http://localhost:3000/api/shifts?from=2026-12-05&to=2026-12-09" -H "Authorization: Bearer $TOKEN"
curl -sS -X PUT http://localhost:3000/api/shifts/book \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"dateId":"2026-12-05","slotId":"morn-1","action":"book"}'
```

---

## 2. Frontend Chaos & Stress Tests

### Test 1: Rapid Toggle Click Storm on Compact Switch
- **Action:** Execute 40 clicks within 2 seconds on the compact solid green/red switch.
- **Pass Criteria:**
  - Knob animates smoothly using spring physics without flying off-bounds (`x: 0` to `x: 62`).
  - Label text fades seamlessly between "Online" and "Offline" without layout thrashing.
  - No frame drop below 55 FPS.

### Test 2: Ultra-Narrow Screen (320px Width) Sub-Navbar Fit
- **Action:** Render the `Order` tab on a 320px mobile viewport (iPhone SE 1st gen).
- **Pass Criteria:**
  - The 3 rectangular stage buttons (`Preparing (3)`, `Ready (2)`, `Picked Up (5)`) fit into `grid-cols-3` without wrapping into extra lines, breaking container bounds, or causing horizontal body overflow.
  - Button text remains legible with `truncate` safety.

### Test 3: Phone Gesture Swipe Accuracy & Diagonal Scroll Protection
- **Action:**
  1. Swipe horizontally left across the main feed area (`deltaX < -40`). Stage advances from `Preparing` to `Ready`.
  2. Swipe horizontally right across the feed area (`deltaX > 40`). Stage returns from `Ready` to `Preparing`.
  3. Perform a vertical scroll drag (`deltaY > 60` with `Math.abs(deltaY) > Math.abs(deltaX)`).
- **Pass Criteria:**
  - Horizontal swipe switches stages with animated Framer Motion transitions.
  - Normal vertical list scrolling is NOT intercepted or blocked by the gesture listener.

### Test 4: Tab Isolation Check (Second Navbar Visibility)
- **Action:** Switch from `Order` tab to `Profile` tab in the floating bottom dock.
- **Pass Criteria:**
  - The second navbar row with the 3 rectangular stage buttons vanishes completely.
  - Returning to `Order` instantly restores the sub-navbar with the active stage preserved.

### Test 5: 3-Tier Month -> Week -> Day Drilldown and Unwind Test
- **Action:**
  1. Click `MONTH` tab in sticky edge-to-edge navbar.
  2. Click `AUGUST 2026` row -> opens `MonthEarningsInsideView` displaying weeks list.
  3. Click `04 Aug-10 Aug` row -> opens `WeekEarningsInsideView` displaying days list.
  4. Click `Sun, 10 Aug` row -> opens `DailyEarningsInsideView` displaying transaction activity.
  5. Click tailless back button: cleanly steps back to `WeekEarningsInsideView`.
  6. Click tailless back button: cleanly steps back to `MonthEarningsInsideView`.
  7. Click tailless back button: returns to main Earnings view.
- **Pass Criteria:**
  - No white-screens or runtime exceptions.
  - Header dynamic title reflects each level's name (`Sun, 10 Aug` -> `04 Aug-10 Aug` -> `AUGUST 2026` -> `EARNINGS`).
  - Total amounts and duty hours across all 3 tiers reconcile with 100% mathematical accuracy.

### Test 6: Shift Time Slots Ascending Order & Clean Booking Verification
- **Action:**
  1. Navigate to `My Shifts` tab from bottom navbar.
  2. Verify that Morning slots appear in strict order: `06:00 AM - 09:00 AM`, `07:00 AM - 11:00 AM`, `09:00 AM - 12:00 PM`.
  3. Verify that Afternoon slots appear in strict order: `12:00 PM - 03:00 PM`, `03:00 PM - 06:00 PM`.
  4. Verify that Evening slots appear in strict order: `06:00 PM - 09:00 PM`, `07:00 PM - 11:00 PM`, `09:00 PM - 12:00 AM`.
  5. Inspect slot buttons: zero rupee amounts (`₹`), zero "Est. payout", and zero bonus/surge tags.
  6. Inspect background visuals: verify transparent blurry Sunrise, Noon Sun, and Night Sundown backgrounds render behind each section without clipping or text obscuration.
  7. Click any slot: confirmation modal opens with clean shift time, duration, and status (no money/bonus). Click confirm: circular tick turns green with checkmark.
- **Pass Criteria:**
  - Clean UI presentation with high contrast readability.
  - Toggling dates in the 5-day rolling strip preserves date-specific booked slot states.

### Test 7: Login Page Input Fuzzing, Autofill Leading-0 Strip & Progressive Send OTP Safety
- **Action:**
  1. Open `Sign In` (`LoginPage`) on mobile (`390×844` — verify top yellow / bottom white split) and desktop (`1280×800` — verify cross-diagonal yellow/white split, `SmartRun Rider` Baloo neon lockup with starting logo, and centered `© 2026 SmartRun Material Pvt. Ltd.` footer).
  2. Paste `09876543210` or `+91 09876543210` into the horizontal underline `Mobile Number` input: verify leading `0` / `91` are stripped cleanly to `9876543210`.
  3. Type digits `1` through `9` one at a time: verify `"Send OTP"` remains grey background while letters turn black progressively one-by-one, then on digit `10` (`9876543210`) the entire button fills yellow.
  4. Attempt clicking `Send OTP` before checking acknowledgments -> verify inline alert prompts user to accept policies. Toggle `Agree All` -> verify both `Agree to Rider Policy` and `Agree to our Terms of Service and Privacy Policy` become checked, and tapping `Rider Policy` / `Terms of Service` / `Privacy Policy` opens inline modal without clearing the entered phone number.
  5. Tap `Sign Out` -> tap `Sign Out` in confirmation modal from `Profile` tab and verify session clears and partner resets `Offline`.
- **Pass Criteria:**
  - Non-numeric characters and leading `0`s from autofill are stripped cleanly; invalid numbers or unchecked policies block submission with an inline alert.
  - Double-clicking `Send OTP` or `Verify & Sign In` never triggers duplicate submissions (`isSubmitting` lock).
  - Signing out immediately clears in-memory auth tokens (`riderApi.logout()`) and Firebase session with zero tokens persisted in `localStorage`/`sessionStorage`.

### Test 8: Redesigned Profile Demo Fallback & Modular Sub-Page Navigation
- **Action:**
  1. Open `Profile` tab while signed out: verify top Burgundy & White-Gold card shows Demo Name (`Demo Rider`), Demo Number (`+91 90000 00000`), Demo Email, Demo D.O.B, and Demo Address in a vertical stack beside the left avatar.
  2. Open each button in Section 2 (`Earning`, `Setting`, `Privacy Policy`, `Terms of Services`, `Rider Policy / Delivery Policy`, `Account Delete`, red `Sign Out`) and verify each opens its own dedicated simple page with a tailless back arrow returning cleanly to Profile.
  3. Tap green `Sign In`, complete OTP login with a valid number (`9876543210`), and verify the Profile hero updates from Demo details to the signed-in rider's name and phone.
  4. Open `Account Delete`: verify the delete button stays disabled until exact `DELETE` is typed, and submitting clears the session, switches partner `Offline`, and restores Demo details.
- **Pass Criteria:**
  - Zero dead clicks across all 8 buttons; no double header when inside sub-pages.
  - High contrast legibility across the burgundy and white-gold hero section on mobile (375px) and desktop (1440px).

### Test 9: Partner Registration 6-Step Onboarding, Documents & KYC, and Notifications
- **Action:**
  1. Open `Sign In` -> tap `Register as Partner` -> walk through all 6 steps: Basic Details -> Mobile OTP -> Upload Documents (test invalid file type rejection) -> Vehicle Details (test invalid plate rejection) -> Bank Account Details (test mismatched account numbers & invalid IFSC rejection) -> Submit Application -> Admin Verification Pending screen.
  2. Open `Profile` -> `Documents & KYC`: verify KYC status (`Pending Admin Verification`), uploaded document filenames, vehicle plate, and masked bank account (`•••• •••• 1234`) appear accurately.
  3. Open `Profile` -> `Notifications`: tap `Mark all read` and verify unread count clears to `All caught up`.
  4. Send malformed `POST /api/auth/register` with invalid IFSC or path-traversal filename (`../secret.pdf`) -> verify `400 Bad Request` with Zod field errors.
- **Pass Criteria:**
  - Server always forces `kyc_status: 'pending'` and `is_active: false`; raw phone and bank account numbers never appear unmasked in logs.

### Test 10: Complete SmartRun Rider Delivery Lifecycle & Earnings Sync
- **Action:**
  1. Launch app at `/` -> confirm Partner Dashboard opens directly (no intermediate welcome/onboarding blocker) and `Profile -> Sign In` opens the redesigned `LoginPage`.
  2. In `Order` tab -> toggle `Online/Offline` switch to `Offline` -> verify `You are Offline` screen blocks incoming alerts; toggle back to `Online` -> verify `Waiting for Delivery Request` transitions to `New Order Alert` (`#SR-9401`) with countdown and Sound/Vibration status.
  3. Tap `Decline` -> verify return to waiting and dispatch of next order (`#SR-9402`); tap `Accept Order` -> progress through `Navigate to Store / Warehouse` -> `Arrive at Pickup Location` -> `Verify Order & Items`.
  4. Attempt tapping `Confirm Pickup` before checking all item checkboxes -> verify button remains disabled until every item is verified.
  5. Confirm pickup -> `Navigate to Customer` -> `Arrive at Customer Location` -> `Verify Delivery OTP / Recipient` -> submit invalid OTP `0000` -> verify inline alert and attempt counter decrement (locks after 5 failed tries).
  6. Submit valid OTP -> attach proof (reject non-image or >5 MB files; allow JPG/PNG/WebP or quick capture) -> tap `Mark Order Delivered`.
  7. Verify `Order Delivered · Earnings Updated` (`+₹90 Credited`), check `Delivered` tab shows `#SR-9402` at top with uppercase AM/PM timestamp, check `Earning` tab updated Today's Total (`₹1,008` -> `₹1,098`) and `SEE DETAILS` includes `#SR-9402`, and check `Profile -> Notifications` logged the payout credit.
- **Pass Criteria:**
  - Zero console errors, zero horizontal overflow on 390px mobile viewport, and locked Phase 1 header/navbar/earnings/shifts visuals remain untouched.
  - Pure unit tests (`npx --yes tsx --test src/lib/deliveryWorkflow.test.ts`) pass 8/8.
