# Security Specification — ShweNovel Cloud Sync

## Data Invariants
1. **Strict Owner Isolation**: Every user document, book, translated chapter, glossary entry, and feedback lives under `/users/{userId}` and requires `request.auth != null`, `request.auth.uid == userId`, and `ownerUid == request.auth.uid`.
2. **Email Verification for Writes**: All create/update/delete operations require `request.auth.token.email_verified == true`.
3. **PII Isolation**: User email lives only inside `/users/{userId}` which is readable exclusively by the owning `uid`.
4. **Master Gate**: Every subcollection write and single-document read verifies the parent `/users/{userId}/books/{syncKey}` belongs to `request.auth.uid`.
5. **No API Keys in Cloud**: User API keys, base URLs, and saved API profiles are never synced to Firestore and remain strictly local in IndexedDB.
6. **Temporal & Immutable Integrity**: `createdAt` equals `request.time` on create and cannot change on update. `ownerUid`, `syncKey`, and `id` cannot change on update. `updatedAt` equals `request.time` on create/update.
7. **Strict Keys & Size Bounds**: Every document enforces `hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update, safe regex IDs (`^[a-zA-Z0-9_\-]+$`), and explicit `.size()` bounds on every string.
8. **Secure List Queries**: Every `allow list` validates `resource.data.ownerUid == request.auth.uid` (and `resource.data.syncKey == syncKey` for book subcollections) directly in rules.

## The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Cross-User Read/Write**: Authenticated as `userA`, attempt `get`/`create` on `/users/userB/books/bk_test`.
2. **Owner UID Spoofing**: Authenticated as `userA`, create `/users/userA/books/bk_test` with `ownerUid: "userB"`.
3. **Unverified Email Write**: Authenticated as `userA` with `email_verified: false`, create `/users/userA`.
4. **Shadow Field Injection**: Create `/users/userA/books/bk_test` with extra field `isAdmin: true` or `apiKey: "sk-..."`.
5. **ID Poisoning**: Create `/users/userA/books/bad$id;with spaces` or a 200-char document ID.
6. **SyncKey Mismatch**: Create `/users/userA/books/bk_aaa/chapters/ch_0` with `syncKey: "bk_bbb"`.
7. **Orphaned Subcollection Write**: Create chapter under `/users/userA/books/nonexistent_book/chapters/ch_0`.
8. **Immutable Field Mutation**: Update `ownerUid`, `syncKey`, or `createdAt` on an existing chapter/book/glossary/feedback.
9. **Client Timestamp Forgery**: Create or update a document with `createdAt` or `updatedAt` set to a forged past date instead of `request.time`.
10. **Value Poisoning (Oversized String)**: Update `translatedText` with a 200,000-character string or `notes` with a 5,000-character string.
11. **Invalid Enum Status / Category**: Create chapter with `status: "error"` or glossary entry with `category: "admin"`.
12. **PII Leak Attempt**: Authenticated as `userA`, attempt `get` or `list` on `/users/userB`.
