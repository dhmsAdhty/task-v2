# .dhims Firestore Security Specification

## 1. Data Invariants
- Every document lives inside `/users/{userId}` and belongs strictly to the authenticated user whose `request.auth.uid == userId` and `request.auth.token.email_verified == true`.
- `ownerId` and `createdAt` are immutable after document creation.
- All timestamps (`createdAt`, `updatedAt`) are strictly verified against `request.time`.
- All IDs match `^[a-zA-Z0-9_\-]+$` with length <= 128.
- Unknown/shadow fields are strictly rejected via `hasAll` + `hasOnly` on create and `affectedKeys().hasOnly(...)` on update.
- `categories` array on `UserProfile` is bounded (`size() >= 1 && size() <= 16`) and checks first element type.
- Cross-user `get`, `list`, `create`, `update`, and `delete` are denied by default.

## 2. Dirty Dozen Attack Payloads (Expected: PERMISSION_DENIED)
1. Cross-user task create: `ownerId` set to another user's UID under `/users/victim/tasks/t1`.
2. Unverified email write: valid shape written with `email_verified: false`.
3. Shadow field injection on create: `{ ..., isAdmin: true }` in `UserProfile`.
4. Shadow field injection on update: updating `title` + `role: 'admin'` on `TaskItem`.
5. Owner mutation attack: updating `ownerId` on `TaskItem` or `DesignFile`.
6. Timestamp spoofing: creating a `TaskItem` with client-supplied past/future `createdAt`.
7. Oversized ID poisoning: document ID longer than 128 chars or containing invalid chars.
8. Oversized string DoW: `title` > 160 chars or `notes` > 1000 chars or `note` > 4000 chars.
9. Invalid status enum: setting `status: 'hacked'` instead of `todo|in_progress|done`.
10. Unbounded categories array: setting 20 categories or non-string first item.
11. Invalid date format: `date: '27-12-2026'` instead of `YYYY-MM-DD`.
12. Unauthenticated list query: listing `/users/{userId}/tasks` without auth.
