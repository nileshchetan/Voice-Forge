# VoiceForge AI — Firestore Security Specification

## 1. Data Invariants
1. **Strict Ownership Isolation**: Every document across `/users`, `/users/{uid}/private`, `/projects`, `/presets`, and `/audioHistory` belongs to a single verified user (`ownerId == request.auth.uid`, `request.auth.token.email_verified == true`).
2. **PII Split Collection**: User email and consent flags are stored exclusively inside `/users/{userId}/private/info` and are unreadable by any user other than `userId`.
3. **Referential Integrity**: An `AudioHistoryEntry` in `/audioHistory/{entryId}` cannot be created unless its referenced `projectId` exists in `/projects/{projectId}` and belongs to `request.auth.uid`.
4. **Immutability & Temporal Integrity**: `ownerId` and `createdAt` are immutable after creation; `createdAt == request.time` on create and `updatedAt == request.time` on update.
5. **Terminal Archival**: Once a `StudioProject` reaches `status == 'archived'`, non-restore field edits are blocked unless explicitly transitioning status back to `'active'` via the dedicated restore action.
6. **Bounded Fields & No Raw Binary Blobs**: Every string and array is strictly size-bounded (e.g., `tags.size() <= 10`, `scriptText.size() <= 20000`, IDs match `^[a-zA-Z0-9_\-]+$` and `<= 128` chars).

## 2. The "Dirty Dozen" Attack Payloads (All Must Yield PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Reading `/projects/proj_1` without `request.auth`.
2. **Unverified Email Write**: Creating a project when `request.auth.token.email_verified == false`.
3. **Identity Spoofing on Create**: User A creating `/presets/p1` with `ownerId: "user_B"`.
4. **Shadow / Ghost Field Injection**: Creating `/presets/p1` with extra field `isAdmin: true`.
5. **Cross-User PII Read**: User B attempting `get` on `/users/user_A/private/info`.
6. **Path ID Poisoning**: Creating `/projects/a_1500_char_junk_id...` or invalid chars `../admin`.
7. **Owner Reassignment on Update**: User A updating `/projects/proj_1` to set `ownerId: "user_B"`.
8. **Backdated Timestamp Spoofing**: Creating `/projects/proj_1` with a client-forged `createdAt` not equal to `request.time`.
9. **Value Poisoning on Allowed Update Field**: Updating `/projects/proj_1` with `name: 12345` (non-string) or a 10KB name string.
10. **Unbounded Array / Tag Poisoning**: Creating `/presets/p1` with `tags` containing 15 elements or a non-string element `[42]`.
11. **Orphaned Audio History Reference**: Creating `/audioHistory/h1` pointing to a nonexistent or another user's `projectId`.
12. **Unfiltered Collection Scraping**: Attempting `list` on `/presets` without a `where('ownerId', '==', request.auth.uid)` filter matching `resource.data.ownerId == request.auth.uid`.
