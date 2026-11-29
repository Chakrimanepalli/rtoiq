# Security Specification — ReturnShield D2C (Phase 0 TDD)

## 1. Data Invariants & Relational Ownership
1. **Default-Deny Catch-All**: All unmatched paths are unconditionally denied (`allow read, write: if false;`).
2. **Verified Identity Gate**: Every write operation across `/users`, `/orders`, `/reviews`, and `/notifications` requires an authenticated user (`request.auth != null`) with `request.auth.token.email_verified == true`.
3. **Tenant & PII Isolation**:
   - `/users/{userId}` contains seller email and store configuration. Only the owner (`request.auth.uid == userId`) can `get`, `create`, or `update` their own profile. `list` and `delete` are forbidden on `/users`.
   - `/orders/{orderId}`, `/reviews/{reviewId}`, and `/notifications/{notificationId}` are strictly tenant-isolated via `ownerId == request.auth.uid`. Every `get` and `list` rule evaluates `resource.data.ownerId == request.auth.uid` on the server.
4. **Parent Existence Check (Relational Integrity)**: Creating an order, review, or notification requires that the seller's parent profile `/users/$(request.auth.uid)` exists (`exists(/databases/$(database)/documents/users/$(request.auth.uid))`).
5. **Temporal Integrity, Immutability & No Plan Fields**:
   - `createdAt` and `updatedAt` must equal `request.time`.
   - `ownerId`, `uid`, and `createdAt` are immutable across all updates.
   - Client writes of any plan or billing fields (`planId`, `billingCycle`) on `/users/{userId}` or writes to `/subscriptions/{subscriptionId}` are unconditionally rejected.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Payload 1 (Identity Spoofing on Order Create)**: Authenticated user `uid_attacker` creates `/orders/ord_1` with `ownerId: "uid_victim"` -> Rejected by `data.ownerId == request.auth.uid`.
2. **Payload 2 (Shadow Field Injection on User Profile)**: Owner updates `/users/uid_1` with extra field `isAdmin: true` -> Rejected by `hasOnly` in `isValidUserProfile` and `affectedKeys().hasOnly(...)`.
3. **Payload 3 (Unverified Email Write)**: Authenticated user with `email_verified: false` writes to `/orders/ord_1` -> Rejected by `isVerifiedUser()`.
4. **Payload 4 (Cross-Tenant Order List Scraping)**: Authenticated user queries `/orders` without `where('ownerId', '==', uid)` -> Rejected by `allow list: if isSignedIn() && existing().ownerId == request.auth.uid`.
5. **Payload 5 (ID Poisoning / 2KB Document ID)**: Attacker targets `/orders/<2000-char-id>` -> Rejected by `isValidId(orderId)`.
6. **Payload 6 (Timestamp Forgery)**: Client passes backdated `createdAt` timestamp on `/orders/ord_1` -> Rejected by `incoming().createdAt == request.time`.
7. **Payload 7 (Orphaned Write Without User Profile)**: Authenticated user without `/users/{uid}` document creates `/orders/ord_1` -> Rejected by `hasUserProfile()`.
8. **Payload 8 (Immutable Owner Transfer on Review Update)**: Owner updates `/reviews/rev_1` changing `ownerId` or `customerId` -> Rejected by immutability guard and `affectedKeys().hasOnly(['decision', 'notes', 'riskScoreAtReview', 'updatedAt'])`.
9. **Payload 9 (Denial-of-Wallet Oversized String in Notes)**: Owner writes a 50,000-character string to `notes` in `/reviews/rev_1` -> Rejected by `data.notes.size() <= 500`.
10. **Payload 10 (Forbidden Plan Field Write on User Profile)**: Owner attempts to write `planId` or `billingCycle` on `/users/uid_1` -> Rejected by `hasOnly` in `isValidUserProfile` and `affectedKeys().hasOnly(...)`.
11. **Payload 11 (Removed Subscriptions Collection Write)**: Authenticated user attempts to create or update `/subscriptions/sub_1` -> Rejected by global default-deny catch-all (`allow read, write: if false`).
12. **Payload 12 (PII Blanket Read on `/users/{otherUid}`)**: Authenticated user `uid_attacker` attempts `get` on `/users/uid_victim` -> Rejected by `isOwner(userId)`.

