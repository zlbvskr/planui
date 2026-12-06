# Security Specification: PlanUI Firestore Sync

## 1. Data Invariants
1. **Strict Multi-Tenant Isolation**: All synced collections live exclusively under `/users/{userId}/{tableName}/{recordId}`. Any authenticated user (`request.auth != null && request.auth.uid == userId`) may read, list, create, update, or delete documents exclusively under their own `{userId}` namespace — no email allowlist is imposed.
2. **Table Allowlist & Path Binding**: `{tableName}` must belong to the 19 allowed PlanUI tables (16 domain tables plus `assistantThreads`, `assistantMessages`, and `assistantMemory`). Every non-settings document must satisfy `data.id == recordId`; `settings` must use `recordId == 'singleton'` and `data.singleton == 'app'`.
3. **Settings Local-Only Isolation**: `settings` payloads must never sync or store device-local `theme`.
4. **Settings Non-Deletion**: `settings/singleton` cannot be tombstoned (`deleted: true`).
5. **Tombstone Shape Invariant**: When `deleted == true`, `data` must be `null`. When `deleted == false`, `data` must be a bounded map containing valid `id`, `createdAt`, `updatedAt`, and `schemaVersion == 1`.
6. **Temporal & Clock-Skew Integrity**: `serverUpdatedAt` must equal `request.time`; `clientModifiedAt` must be an integer `>= 0` and `<= request.time.toMillis() + 300000` (5-minute clock-skew cap).
7. **Strict Envelope Keys & ID Hardening**: Document keys must match `['data', 'deleted', 'clientModifiedAt', 'deviceId', 'serverUpdatedAt']` with no shadow/ghost keys; path IDs and `deviceId` must match `^[a-zA-Z0-9_-]+$` within 128 characters.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Cross-User Read/Write Spoofing**: Authenticated `userA` attempts to write to `/users/userB/tasks/task-1`.
2. **Cross-User List / Read Snooping**: Authenticated `userA` attempts to list or get documents under `/users/userB/tasks`.
3. **Unallowed Collection Shadow Path**: User writes to `/users/userA/admins/admin-1` or `/users/userA/unknownTable/row-1`.
4. **Shadow / Ghost Field Injection**: Write includes extra top-level field `isAdmin: true` or `role: "admin"` on `SyncEnvelope`.
5. **Client-Forged `serverUpdatedAt`**: Payload sets `serverUpdatedAt` to a client-supplied timestamp instead of `serverTimestamp()` (`request.time`).
6. **Clock-Skew Overflow**: `clientModifiedAt` set to `request.time.toMillis() + 3600000` (+1 hour, exceeding +5 minute cap).
7. **Resource / ID Poisoning**: `recordId` or `deviceId` contains invalid characters (`../etc`) or exceeds 128 characters.
8. **Record ID Mismatch**: Path is `/users/userA/tasks/task-1` while `data.id` is `task-2`.
9. **Settings Singleton Violation**: Writing `/users/userA/settings/not-singleton` or leaking `theme` inside `data`.
10. **Settings Singleton Deletion**: Writing `{ deleted: true, data: null }` to `/users/userA/settings/singleton`.
11. **Malformed Non-Null Tombstone**: Writing `{ deleted: true, data: { id: "task-1" } }` instead of `data: null`.
12. **Blanket Unauthenticated Access / Cross-User Delete**: Unauthenticated read/list/write on `/users/userA/tasks` or cross-user `deleteDoc` on `/users/userB/tasks/task-1`.
