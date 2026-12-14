# Security Specification — Firestore Rules (Phase 0)

## 1. Data Invariants
1. **Owner-Only PII Isolation (`/riders/{riderId}`):** Rider documents contain sensitive PII (`phone`). Only the authenticated owner whose `request.auth.uid == riderId` may `get`, `create`, or `update` their own document. Collection-wide `list` and client-side `delete` are strictly denied.
2. **Verified Phone Identity:** Standard writes require an authenticated, verified Firebase user (`request.auth.token.phone_number` present or `email_verified == true`), and `data.phone` must match `request.auth.token.phone_number`.
3. **Anti-Self-Approval (`kycStatus`):** Clients may only initialize `kycStatus` as `'pending'` on creation and cannot mutate `kycStatus`, `uid`, `phone`, or `createdAt` on update.
4. **Strict Key & Size Enforcement:** Document IDs must match `^[a-zA-Z0-9_-]+$` (`<= 128` chars), keys must strictly match `['uid', 'phone', 'name', 'kycStatus', 'createdAt', 'updatedAt', 'lastLoginAt']`, and all strings/timestamps must satisfy strict length and `request.time` rules.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read (`get` /riders/uid_1):** `auth: null` -> `PERMISSION_DENIED`.
2. **Cross-User PII Read (`get` /riders/uid_2 as uid_1):** Authenticated as `uid_1` reading `uid_2` -> `PERMISSION_DENIED`.
3. **Collection Scraping (`list` /riders):** Authenticated rider attempting to list `/riders` -> `PERMISSION_DENIED`.
4. **UID Spoofing on Create:** Authenticated as `uid_1` creating `/riders/uid_1` with `uid: "uid_2"` -> `PERMISSION_DENIED`.
5. **Phone Number Spoofing on Create:** Authenticated as `uid_1` (`+919876543210`) creating with `phone: "+919999999999"` -> `PERMISSION_DENIED`.
6. **KYC Self-Approval on Create:** Creating `/riders/uid_1` with `kycStatus: "verified"` -> `PERMISSION_DENIED`.
7. **Shadow Field Injection on Create:** Adding `"isAdmin": true` or `"role": "admin"` -> `PERMISSION_DENIED`.
8. **KYC Escalation on Update:** Updating `kycStatus` from `"pending"` to `"verified"` -> `PERMISSION_DENIED`.
9. **Immutable `createdAt` Tampering on Update:** Changing `createdAt` during an update -> `PERMISSION_DENIED`.
10. **Client-Forged Timestamp:** Submitting a client-side `Date` instead of `request.time` for `updatedAt` or `lastLoginAt` -> `PERMISSION_DENIED`.
11. **ID Poisoning / Denial of Wallet:** Using a 200-char or invalid-character `riderId`, or a 5,000-char `name` -> `PERMISSION_DENIED`.
12. **Client-Side Document Deletion:** Attempting `deleteDoc` on `/riders/uid_1` -> `PERMISSION_DENIED`.
