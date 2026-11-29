# Multi-Organizer PR-B (Google Sign-In & Data Isolation) Implementation Plan

> **For agentic workers:** Triển khai tuần tự từng bước theo chu trình TDD. Đánh dấu `[x]` ngay sau khi hoàn tất mỗi bước. **TUYỆT ĐỐI KHÔNG chạy `git commit`, `git push`, `npm run deploy:rules` hay chạm vào môi trường Production.** Không làm trước PR-C (Email/Password).

**Goal:** Chuyển đổi toàn bộ tầng phân quyền (`firestore.rules`), lớp xác thực (`src/data/auth.ts`), lớp dữ liệu (`trips`, `friends`) và giao diện quản lý sang mô hình **Đa chủ chuyến đi (Multi-Organizer)** dùng Google Sign-In, cách ly hoàn toàn chuyến đi & danh bạ giữa các tài khoản trong khi giữ nguyên trải nghiệm khách xem `/t/:tripId` không cần đăng nhập.

**Architecture:** Thay thế `isAdmin()` cố định UID bằng `isVerifiedUser()` (`request.auth.token.email_verified == true`) và `isTripOwner(t)`. Chuyến đi ở `trips/{tripId}` bắt buộc trường `ownerUid` bất biến và truy vấn bằng `where('ownerUid', '==', uid)`; danh bạ bạn bè chuyển hẳn sang `users/{uid}/friends/{friendId}`; xóa code migrate tạm của PR-A. Phía client đọc trạng thái `verified` từ JWT claims qua `onIdTokenChanged` kèm `.catch()` fallback offline (**B1**), retry listener theo `tokenRevision` (**B2**), xử lý trạng thái `unverified` tối thiểu (**B3**), chuẩn hóa định tuyến `/login`, `/trips`, `/friends` + `<LegacyAdminRedirect />` giữ nguyên `search` (**B4**, **B5**), hỗ trợ WebView Zalo/Messenger (**B6**) và chờ `waitForPendingWrites` có timeout 2.5s khi đăng xuất (**B7**).

**Tech Stack:** React 19, React Router v7, TypeScript (strict), Vite, Firebase Modular JS SDK v13 (`firebase/firestore`, `firebase/auth`), shadcn/ui, Vitest, `@testing-library/react`, `@firebase/rules-unit-testing` (Firestore Emulator).

**Spec:** `docs/multi-user-auth-design.md` (v3 — đặc biệt §4.1–§4.2, §5.2, §6, §7 PR-B, §8.2).

## Global Constraints

- **Không chạy git ghi lịch sử / không deploy**: Không chạy `git commit`, `git push`, `git reset`, `git checkout`, `firebase deploy`, `npm run deploy:rules`.
- **Chỉ làm PR-B**: Chưa thêm form Email/Password hay màn hình gửi lại email xác thực của PR-C; **giữ nguyên** `VITE_ADMIN_UID` trong `scripts/build-env-guard.ts` và `.env.example` (chỉ dọn ở PR-C để bảo toàn đường rollback).
- **Không thêm dependency mới, không đổi tên các file `Admin*.tsx`**.
- **Ngôn ngữ tài liệu mã nguồn (`AGENTS.md`)**: Header tiếng Việt đầu file, TSDoc tiếng Việt (`@param`, `@returns`, `@throws`, `@example` cho `src/lib/*`) trên mọi export & field interface, comment tiếng Việt giải thích *tại sao* trên mọi helper và dòng `allow` trong `firestore.rules`, tên test bằng tiếng Việt.
- **Ủy quyền `firestore.rules`**: Mọi chỉnh sửa trực tiếp trên `firestore.rules` phải giao cho subagent `firestore-rules-author`, sau đó kiểm chứng bằng `npm run test:rules`.
- **Không gọi `terminate(db)` hay `clearIndexedDbPersistence(db)`** khi đăng xuất (**B7**).

## Review Focus

1. **`getIdTokenResult()` reject khi offline với JWT đã quá hạn (B1)**: Nếu không có `.catch(() => user.emailVerified)`, `useAuth()` sẽ kẹt ở `'loading'` mãi mãi khi người dùng mở lại app lúc mất sóng → phải có unit test ép `getIdTokenResult` reject trả đúng fallback `user.emailVerified` và kiểm chứng biến `generation` bỏ qua kết quả cũ khi đổi phiên nhanh (Task 2).
2. **Tài khoản Google có `claims.email_verified !== true` rơi vào vòng lặp `/trips` ↔ `/login` (B3)**: Nếu `/login` không có nhánh hiển thị trạng thái `'unverified'`, `AdminGuard` đẩy về `/login` trong khi `/login` lại không xử lý `'unverified'` → phải hiển thị thẻ *"Tài khoản này chưa xác thực email"* kèm nút Đăng xuất (Task 4).
3. **Open Redirect qua `?next=` và mất query string khi redirect `/admin/*` (B4, B5)**: `?next=//evil.com` hoặc `?next=https://evil.com` phải bị loại bỏ về `'/trips'`; truy cập `/admin/trips/abc1234567?foo=1` phải chuyển thành `/trips/abc1234567?foo=1` (không nội suy sai `:tripId` thành chuỗi thô) (Task 2 & Task 4).
4. **Người dùng B (đã đăng nhập hợp lệ) mở link `/t/<tripA>` hoặc gõ thẳng `/trips/<tripA>` của người dùng A**: Trên `/t/<tripA>`, `isTripOwner` phải bằng `false` (ẩn menu `⋮`, ghi khoản chi/thanh toán với `'guest'`, không gây `permission-denied`); trên `/trips/<tripA>`, phải chặn form sửa và hiển thị cảnh báo kèm nút mở `/t/<tripA>` (Task 5).
5. **Bấm Đăng xuất khi còn thao tác ghi offline chưa lên server (B7)**: `waitForPendingWrites(db)` bị treo quá 2.5s phải bật `AlertDialog` xác nhận thay vì im lặng làm kẹt hàng đợi của tài khoản cũ (Task 5).

---

## Danh sách File Sửa / Tạo / Xóa trong PR-B

- **Delete**: `src/data/migration.ts` — dọn bỏ code migrate tạm của PR-A (**B8**).
- **Modify**: `firestore.rules` — chuyển sang Multi-User Rules chính thức (§5.2) qua subagent `firestore-rules-author`.
- **Modify**: `tests/helpers/env.ts` — bỏ đọc regex UID cứng; thêm `ALICE_UID`, `BOB_UID`, `UNVERIFIED_UID` và helper tạo context `email_verified: true/false`.
- **Modify**: `tests/rules/firestore.rules.test.ts` — kiểm thử toàn diện Multi-User Rules (`allow list` có/không có `where`, chặn `email_verified: false`, cách ly chéo Alice ↔ Bob, bất biến `ownerUid`, giữ xanh quyền khách).
- **Modify**: `tests/data/data.test.ts` — bỏ test `migration.ts`, cập nhật `saveFriend`/`deleteFriend`/`createTrip` theo `ownerUid` và thêm test cách ly danh bạ Alice ↔ Bob trên Emulator.
- **Create**: `src/lib/authUtils.ts` & `src/lib/authUtils.test.ts` — hàm thuần `sanitizeNextPath` (**B5**) và `isEmbeddedWebView` (**B6**) kèm `@example` và unit test.
- **Modify**: `src/data/types.ts` — nâng `TripDoc.ownerUid` từ tùy chọn sang bắt buộc (`ownerUid: string`), cập nhật TSDoc.
- **Modify**: `src/data/auth.ts` & `src/data/auth.test.ts` — thay `AdminState`/`useAdmin` bằng `AuthState`/`useAuth` (`onIdTokenChanged` + `resolveEmailVerified` có `.catch()` **B1**, `tokenRevision`, `getAuthErrorMessage`, `waitForPendingWritesWithTimeout` **B7**).
- **Modify**: `src/data/trips.ts` — `useTripList(ownerUid, tokenRevision)` dùng `query(..., where('ownerUid', '==', ownerUid))` và tự đăng ký lại khi `tokenRevision` đổi (**B2**).
- **Modify**: `src/data/friends.ts` — chuyển `useFriends(ownerUid, tokenRevision)`, `saveFriend(db, ownerUid, f)`, `deleteFriend(db, ownerUid, id)` sang `users/{ownerUid}/friends` kèm retry theo `tokenRevision` (**B2**).
- **Modify**: `src/components/AdminGuard.tsx` — dùng `useAuth()`, đẩy về `/login?next=...` khi chưa `verified` (**B4**, **B5**).
- **Modify**: `src/App.tsx` & **Create**: `src/App.test.tsx` — mở route `/login`, `/trips`, `/trips/new`, `/trips/:tripId`, `/friends`, bổ sung `<LegacyAdminRedirect />` giữ nguyên `search` (**B4**).
- **Modify**: `src/pages/HomePage.tsx` — dùng `useAuth()`, dẫn sang `/trips` (nếu đã `verified`) hoặc `/login` (nếu chưa).
- **Modify**: `src/pages/AdminLogin.tsx` & **Create**: `src/pages/AdminLogin.test.tsx` — dùng `useAuth()`, điều hướng theo `?next=` (**B5**), hiển thị thẻ `unverified` tối thiểu (**B3**), nhận diện WebView Zalo/Messenger hiện nút *Copy link, mở bằng Safari/Chrome* (**B6**).
- **Modify**: `src/pages/AdminTrips.tsx` & `src/pages/AdminTrips.test.tsx` — xóa hộp đồng bộ PR-A, hiển thị email tài khoản đang đăng nhập, truyền `(uid, tokenRevision)` vào `useTripList`, đổi toàn bộ link sang `/trips/*` & `/friends`, bổ sung `AlertDialog` xác nhận đăng xuất khi `waitForPendingWritesWithTimeout` quá 2.5s (**B7**).
- **Modify**: `src/pages/AdminTripEdit.tsx` & `src/pages/AdminTripEdit.test.tsx` — truyền `(uid, tokenRevision)` vào `useFriends`, chặn sửa nếu `trip.ownerUid !== uid`, đổi toàn bộ link sang `/trips` & `/friends`.
- **Modify**: `src/pages/AdminFriends.tsx` & `src/pages/AdminFriends.test.tsx` — truyền `(uid, tokenRevision)` vào `useFriends`/`saveFriend`/`deleteFriend`, đổi link quay về `/trips`.
- **Modify**: `src/pages/TripPage.tsx` & `src/pages/TripPage.test.tsx` — tính `isTripOwner = auth.status === 'verified' && trip.ownerUid === auth.user.uid`, đổi link menu `⋮` sang `/trips/${trip.id}`, bổ sung dòng chân trang *"Bạn là người tạo chuyến này? Đăng nhập"* (hoặc nút Copy link khi trong WebView Zalo/Messenger **B6**).

---

### Task 1: Multi-User Rules (`firestore.rules`) & Kiểm thử Cách ly trên Emulator

**Files:**
- Modify: `tests/helpers/env.ts`
- Modify: `tests/rules/firestore.rules.test.ts`
- Modify: `firestore.rules` *(ủy quyền cho subagent `firestore-rules-author`)*

**Interfaces:**
- Consumes: `docs/multi-user-auth-design.md` (§5.2).
- Produces:
  - `ALICE_UID`, `BOB_UID`, `UNVERIFIED_UID`, `verifiedDb`, `unverifiedDb`, `guestDb`, `seedTrip` (mặc định `ownerUid: ALICE_UID`) trong `tests/helpers/env.ts`.
  - Luật bảo mật Multi-User chính thức trên `firestore.rules`.

- [x] **Step 1: Cập nhật `tests/helpers/env.ts` và viết bộ test thất bại (Red) cho Multi-User Rules trong `tests/rules/firestore.rules.test.ts`**

1. Trong `tests/helpers/env.ts`:
   - Xóa `readAdminUidFromRules()` và `ADMIN_UID`.
   - Export `ALICE_UID = 'alice-uid-001'`, `BOB_UID = 'bob-uid-002'`, `UNVERIFIED_UID = 'unverified-uid-003'`.
   - Export helper `verifiedDb(env, uid = ALICE_UID, email = `${uid}@example.com`)`, `unverifiedDb(env, uid = UNVERIFIED_UID, email = 'unverified@example.com')`, `guestDb(env)`.
   - Cập nhật `seedTrip` gán mặc định `ownerUid: ALICE_UID`.
2. Trong `tests/rules/firestore.rules.test.ts`:
   - Cập nhật toàn bộ ca test hiện hữu dùng `aliceDb = () => verifiedDb(env, ALICE_UID)`, `bobDb = () => verifiedDb(env, BOB_UID)`, `unverified = () => unverifiedDb(env)`, `guest = () => guestDb(env)`.
   - Thay khối Bridge Rules (PR-A) bằng bộ test Multi-User Rules đầy đủ:
     - **allow list**: `query(collection(aliceDb(), 'trips'), where('ownerUid', '==', ALICE_UID))` → **PASS**; `getDocs(collection(aliceDb(), 'trips'))` (không có `where`) → **FAIL**; `query(collection(aliceDb(), 'trips'), where('ownerUid', '==', BOB_UID))` bởi Alice → **FAIL**; `guest` và `unverified` query `where('ownerUid', ...)` → **FAIL**.
     - **Chặn tài khoản chưa xác thực email (`email_verified: false`)**: `unverified` không thể tạo/sửa/xóa `trips` dù `ownerUid == UNVERIFIED_UID`, không thể đọc/ghi `users/${UNVERIFIED_UID}/friends`.
     - **Cách ly chéo Alice ↔ Bob**:
       - Bob không thể sửa/xóa chuyến của Alice, không thể ghi/xóa `memberQrs` trên chuyến của Alice, không thể tạo khoản chi `createdBy: 'admin'` hay thanh toán `markedBy: 'admin'` trên chuyến của Alice (nhưng Bob vẫn `getDoc` được chuyến của Alice và tạo khoản `'guest'` khi Alice bật `allowGuestExpenses`).
       - Bob không thể đọc/ghi/xóa `users/${ALICE_UID}/friends`, nhưng Bob CRUD bình thường trong `users/${BOB_UID}/friends`.
       - Collection `/friends` gốc bị chặn hoàn toàn kể cả với Alice đã xác thực email.
     - **Bất biến `ownerUid`**: Alice không thể tạo chuyến thiếu `ownerUid` hoặc `ownerUid: BOB_UID`, không thể đổi `ownerUid` hay xóa bằng `deleteField()` khi sửa chuyến.

- [x] **Step 2: Chạy `npm run test:rules` để xác nhận các test Multi-User mới FAIL**

Run: `npm run test:rules`
Expected: **FAIL** (do `firestore.rules` vẫn là bản Bridge Rules dùng UID cứng).

- [x] **Step 3: Ủy quyền subagent `firestore-rules-author` cập nhật `firestore.rules` sang Multi-User Rules (§5.2)**

Yêu cầu cài đặt chính xác theo §5.2 (`isVerifiedUser()`, `isTripOwner(t)`, `validTrip(d)` bắt buộc `ownerUid`, `allow list: if isVerifiedUser() && resource.data.ownerUid == request.auth.uid;`, xóa `match /friends/{friendId}` & `d_validFriendBridge`, mở `match /users/{uid}/friends/{friendId}` với `validFriend(d)` chuẩn `createdAt == request.time` / bất biến khi update, `memberQrs` dùng `existsAfter`/`getAfter` cho create/update và `tripExists`/`isTripOwner` cho delete), cập nhật Assumed Data Model và comment tiếng Việt đầy đủ theo `AGENTS.md`.

- [x] **Step 4: Chạy lại `npm run test:rules` để kiểm chứng `firestore.rules.test.ts` PASS**

Run: `npm run test:rules`
Expected: `tests/rules/firestore.rules.test.ts` **PASS** 100% *(lưu ý `tests/data/data.test.ts` sẽ được cập nhật ngay ở Task 3)*.

---

### Task 2: Hàm thuần `src/lib/authUtils.ts` & Nâng cấp `src/data/auth.ts` (`B1`, `B5`, `B6`, `B7`)

**Files:**
- Create: `src/lib/authUtils.ts`
- Create: `src/lib/authUtils.test.ts`
- Modify: `src/data/auth.ts`
- Modify: `src/data/auth.test.ts`

**Interfaces:**
- Consumes: `firebase/auth` (`onIdTokenChanged`, `GoogleAuthProvider`, `signInWithPopup`, `signOut`), `firebase/firestore` (`waitForPendingWrites`, `Firestore`).
- Produces:
  - `src/lib/authUtils.ts`:
    - `sanitizeNextPath(raw: string | null): string` (chỉ nhận chuỗi bắt đầu bằng `'/'` và không bắt đầu bằng `'//'`, mặc định `'/trips'`).
    - `isEmbeddedWebView(userAgent: string): boolean` (nhận diện Zalo, FBAN/FBAV/Messenger, Instagram, Line).
  - `src/data/auth.ts`:
    - `AuthUser`, `AuthState` (`loading | signed-out | unverified | verified` kèm `tokenRevision: number`),
    - `authStateFor(user: AuthUser | null, isEmailVerified: boolean, tokenRevision: number): AuthState`,
    - `resolveEmailVerified(user: { emailVerified: boolean; getIdTokenResult: () => Promise<{ claims: Record<string, unknown> }> }): Promise<boolean>` (**B1**: `.then(r => r.claims.email_verified === true).catch(() => user.emailVerified)`),
    - `getAuthErrorMessage(error: unknown): string` (đủ mã lỗi gồm `auth/unauthorized-domain`, `auth/account-exists-with-different-credential`, `auth/popup-closed-by-user`, `auth/popup-blocked`, `auth/network-request-failed`, `auth/too-many-requests`, `auth/quota-exceeded`, `auth/user-disabled`),
    - `waitForPendingWritesWithTimeout(firestore: Firestore, timeoutMs?: number): Promise<'synced' | 'timed-out'>` (**B7**),
    - `useAuth(): AuthState`, `signInWithGoogle()`, `signOut()`.

- [x] **Step 1: Viết các unit test thất bại (Red) trong `src/lib/authUtils.test.ts` và `src/data/auth.test.ts`**

1. `src/lib/authUtils.test.ts`:
   - `sanitizeNextPath`: chấp nhận `'/trips/abc'`, `'/t/k3x9p2qm7a?pay=a.b'`; từ chối `null`, `''`, `'//evil.com'`, `'https://evil.com'`, `'javascript:alert(1)'`, `'trips'` → đều trả `'/trips'`.
   - `isEmbeddedWebView`: trả `true` cho User-Agent của Zalo iOS/Android, Facebook/Messenger (`FBAN`, `FBAV`), Instagram, Line; trả `false` cho Safari iOS, Chrome Android/Desktop.
2. `src/data/auth.test.ts`:
   - `authStateFor`: kiểm tra `null` → `signed-out`, `isEmailVerified = false` → `unverified` kèm `user` & `tokenRevision`, `isEmailVerified = true` → `verified` kèm `user` & `tokenRevision`.
   - `resolveEmailVerified` (**B1**):
     - Trả `true` khi `getIdTokenResult()` trả `claims.email_verified === true`.
     - Trả `false` khi `getIdTokenResult()` trả `claims.email_verified === false` **kể cả khi `user.emailVerified === true`** (ngăn race sau `reload()`).
     - **Nhánh reject bắt buộc (B1)**: khi `getIdTokenResult()` bị reject lỗi mạng, fallback trả `true` nếu `user.emailVerified === true` và trả `false` nếu `user.emailVerified === false`.
   - `getAuthErrorMessage`: kiểm tra ánh xạ tiếng Việt cho `auth/unauthorized-domain`, `auth/account-exists-with-different-credential`, `auth/popup-blocked`, `auth/network-request-failed`, lỗi lạ.

- [x] **Step 2: Chạy `npx vitest run src/lib/authUtils.test.ts src/data/auth.test.ts` để xác nhận FAIL**

Run: `npx vitest run src/lib/authUtils.test.ts src/data/auth.test.ts`
Expected: **FAIL** do chưa tồn tại `authUtils.ts` và các export mới trong `auth.ts`.

- [x] **Step 3: Tạo `src/lib/authUtils.ts` và cập nhật `src/data/auth.ts`**

Cài đặt đầy đủ theo `Interfaces` ở trên (TSDoc tiếng Việt kèm `@example` trong `src/lib/authUtils.ts`), sử dụng `onIdTokenChanged` + biến đếm `generation` chống race bất đồng bộ trong `useAuth()`, và `Promise.race([waitForPendingWrites(firestore), timeout])` trong `waitForPendingWritesWithTimeout` (dọn `clearTimeout` trong `finally`).

- [x] **Step 4: Chạy lại unit tests cho `authUtils` và `auth` để xác nhận PASS**

Run: `npx vitest run src/lib/authUtils.test.ts src/data/auth.test.ts`
Expected: **PASS** 100%.

---

### Task 3: Chuyển Lớp Dữ liệu sang Multi-Organizer (`trips`, `friends`, `types`) & Xóa `migration.ts` (`B2`, `B8`)

**Files:**
- Delete: `src/data/migration.ts`
- Modify: `src/data/types.ts`
- Modify: `src/data/trips.ts`
- Modify: `src/data/friends.ts`
- Modify: `tests/data/data.test.ts`

**Interfaces:**
- Consumes: `db`, `TripDoc` (`ownerUid: string`), `FriendDoc`.
- Produces:
  - `useTripList(ownerUid: string, tokenRevision?: number): TripListState` (dùng `query(collection(db, 'trips'), where('ownerUid', '==', ownerUid))`, deps `[ownerUid, tokenRevision]`).
  - `useFriends(ownerUid: string, tokenRevision?: number): FriendsState` (đọc `collection(db, 'users', ownerUid, 'friends')`, deps `[ownerUid, tokenRevision]`).
  - `saveFriend(firestore: Firestore, ownerUid: string, f: FriendInput): Promise<string>` và `deleteFriend(firestore: Firestore, ownerUid: string, id: string): Promise<void>` thao tác trên `users/{ownerUid}/friends/{id}`.

- [x] **Step 1: Cập nhật `tests/data/data.test.ts` (Red)**

- Xóa import & test `syncLegacyDataForAdmin` (đã dọn theo **B8**).
- Dùng `verifiedDb(env, ALICE_UID)` và `verifiedDb(env, BOB_UID)` thay cho `ADMIN_UID`.
- Cập nhật `saveFriend(db, ALICE_UID, ...)` và `deleteFriend(db, ALICE_UID, ...)` kiểm tra ghi đúng vào `users/${ALICE_UID}/friends/{friendId}` và thêm test cách ly danh bạ: Alice tạo bạn `sang`, Bob tạo bạn `minh` ở ngăn riêng `users/${BOB_UID}/friends`, xác nhận dữ liệu tách biệt hoàn toàn và Bob không đọc được bạn của Alice.
- Thêm test kiểm chứng `query(collection(aliceDb, 'trips'), where('ownerUid', '==', ALICE_UID))` chỉ trả chuyến của Alice khi cả Alice và Bob cùng có chuyến trên Firestore.

- [x] **Step 2: Chạy `npm run test:rules` để xác nhận `tests/data/data.test.ts` FAIL**

Run: `npm run test:rules`
Expected: **FAIL** do `saveFriend`/`deleteFriend` chưa nhận `ownerUid` và còn ghi vào `/friends`.

- [x] **Step 3: Xóa `src/data/migration.ts` và cập nhật `src/data/types.ts`, `src/data/trips.ts`, `src/data/friends.ts`**

- Xóa file `src/data/migration.ts`.
- Trong `src/data/types.ts`: đổi `TripDoc.ownerUid` thành bắt buộc (`ownerUid: string`), cập nhật TSDoc `FriendDoc` sang `users/{uid}/friends/{friendId}`.
- Trong `src/data/trips.ts`: `useTripList(ownerUid: string, tokenRevision = 0)` — nếu `!ownerUid` trả `{ status: 'ok', trips: [] }` không mở listener; ngược lại đăng ký `onSnapshot(query(collection(db, 'trips'), where('ownerUid', '==', ownerUid)), ...)` với deps `[ownerUid, tokenRevision]` (**B2**: tự đăng ký lại đúng 1 lần mỗi khi `tokenRevision` đổi sau `permission-denied`, không dùng `setTimeout`).
- Trong `src/data/friends.ts`:
  - `useFriends(ownerUid: string, tokenRevision = 0)`: đăng ký `onSnapshot(collection(db, 'users', ownerUid, 'friends'), ...)` với deps `[ownerUid, tokenRevision]` (**B2**).
  - `saveFriend(firestore, ownerUid, f)` & `deleteFriend(firestore, ownerUid, id)`: kiểm tra `ownerUid.trim()` không rỗng và đọc/ghi vào `users/{uid}/friends/{id}`.

- [x] **Step 4: Chạy lại `npm run test:rules` để xác nhận toàn bộ `tests/` (Rules + Data) đều PASS**

Run: `npm run test:rules`
Expected: **PASS** 100% cả `tests/rules/firestore.rules.test.ts` và `tests/data/data.test.ts`.

---

### Task 4: Định tuyến Mới, `<LegacyAdminRedirect />`, `AdminGuard`, `HomePage` & `AdminLogin` (`B3`, `B4`, `B5`, `B6`)

**Files:**
- Modify: `src/components/AdminGuard.tsx`
- Modify: `src/App.tsx`
- Create: `src/App.test.tsx`
- Modify: `src/pages/HomePage.tsx`
- Modify: `src/pages/AdminLogin.tsx`
- Create: `src/pages/AdminLogin.test.tsx`

**Interfaces:**
- Consumes: `useAuth`, `signInWithGoogle`, `signOut`, `getAuthErrorMessage` từ `src/data/auth.ts`; `sanitizeNextPath`, `isEmbeddedWebView` từ `src/lib/authUtils.ts`.
- Produces:
  - `LegacyAdminRedirect` và bộ route `/login`, `/trips`, `/trips/new`, `/trips/:tripId`, `/friends` + redirect `/admin` & `/admin/*` trong `src/App.tsx`.
  - Màn hình đăng nhập hỗ trợ `?next=`, trạng thái `unverified` tối thiểu (**B3**) và cảnh báo WebView Zalo/Messenger (**B6**).

- [x] **Step 1: Viết các component test thất bại (Red) trong `src/App.test.tsx` và `src/pages/AdminLogin.test.tsx`**

1. `src/App.test.tsx`:
   - Kiểm tra `<LegacyAdminRedirect />`:
     - `/admin` → `/login`
     - `/admin/trips?foo=1` → `/trips?foo=1`
     - `/admin/trips/abc1234567?tab=edit` → `/trips/abc1234567?tab=edit`
     - `/admin/friends` → `/friends`
   - Kiểm tra `AdminGuard`: khi `signed-out` hoặc `unverified` truy cập `/trips/abc1234567?x=1` → điều hướng sang `/login?next=%2Ftrips%2Fabc1234567%3Fx%3D1`.
2. `src/pages/AdminLogin.test.tsx`:
   - Khi `verified`: tự chuyển sang `sanitizeNextPath(next)` (vd. `?next=/t/trip123` → `/t/trip123`; `?next=//evil.com` → `/trips`).
   - Khi `unverified` (**B3**): hiển thị thẻ *"Tài khoản này chưa xác thực email"* kèm email và nút *"Đăng xuất"*, gọi `signOut()` khi bấm.
   - Khi `signed-out` trên trình duyệt thường: hiện nút *"Tiếp tục với Google"*, gọi `signInWithGoogle()` khi bấm.
   - Khi `signed-out` trong WebView Zalo/Messenger (**B6**): ẩn nút Google, hiện thông báo chặn WebView và nút *"Copy link, mở bằng Safari/Chrome"*.

- [x] **Step 2: Chạy `npx vitest run src/App.test.tsx src/pages/AdminLogin.test.tsx` để xác nhận FAIL**

Run: `npx vitest run src/App.test.tsx src/pages/AdminLogin.test.tsx`
Expected: **FAIL**.

- [x] **Step 3: Cập nhật `AdminGuard.tsx`, `App.tsx`, `HomePage.tsx` và `AdminLogin.tsx`**

- `AdminGuard.tsx`: dùng `useAuth()`; khi `loading` hiện Skeleton; khi `status !== 'verified'` chuyển `<Navigate to={`/login?next=${encodeURIComponent(`${location.pathname}${location.search}`)}`} replace />`.
- `App.tsx`: định nghĩa `LegacyAdminRedirect`, gắn `/login`, các route bảo vệ `/trips`, `/trips/new`, `/trips/:tripId`, `/friends`, và `/admin` + `/admin/*` trỏ về `<LegacyAdminRedirect />`.
- `HomePage.tsx`: dùng `useAuth()`, nút chính tới `/trips` ("Vào chuyến đi của tôi") nếu `verified` hoặc `/login` ("Đăng nhập / Tạo chuyến đi") nếu chưa.
- `AdminLogin.tsx`: dùng `useAuth()`, xử lý đủ 4 trạng thái (`loading`, `verified` → `Navigate` tới `sanitizeNextPath`, `unverified` → thẻ cảnh báo + nút Đăng xuất, `signed-out` → kiểm tra `isEmbeddedWebView(navigator.userAgent)` để hiện nút Copy link hoặc nút Google dùng `getAuthErrorMessage`).

- [x] **Step 4: Chạy lại tests cho `App` và `AdminLogin` để xác nhận PASS**

Run: `npx vitest run src/App.test.tsx src/pages/AdminLogin.test.tsx`
Expected: **PASS** 100%.

---

### Task 5: Cập nhật `AdminTrips`, `AdminTripEdit`, `AdminFriends`, `TripPage` & Dọn sạch `/admin/...` (`B4`, `B6`, `B7`, `B8`)

**Files:**
- Modify: `src/pages/AdminTrips.tsx` & `src/pages/AdminTrips.test.tsx`
- Modify: `src/pages/AdminTripEdit.tsx` & `src/pages/AdminTripEdit.test.tsx`
- Modify: `src/pages/AdminFriends.tsx` & `src/pages/AdminFriends.test.tsx`
- Modify: `src/pages/TripPage.tsx` & `src/pages/TripPage.test.tsx`

**Interfaces:**
- Consumes: `useAuth`, `signOut`, `waitForPendingWritesWithTimeout` từ `src/data/auth.ts`; `isEmbeddedWebView` từ `src/lib/authUtils.ts`; `useTripList(uid, tokenRevision)`, `useFriends(uid, tokenRevision)`, `saveFriend(db, uid, ...)`, `deleteFriend(db, uid, ...)`.
- Produces: Toàn bộ 4 trang hoạt động theo `uid` của người dùng hiện tại, không còn đường dẫn nội bộ `/admin/...`.

- [x] **Step 1: Cập nhật các test giao diện (Red)**

1. `src/pages/AdminTrips.test.tsx`: thay test hộp đồng bộ PR-A bằng test Multi-Organizer:
   - Hiển thị email tài khoản đang đăng nhập (`alice@example.com`), truyền `('alice-uid', 1)` cho `useTripList`, các link điều hướng trỏ tới `/friends`, `/trips/new`, `/trips/t1`.
   - Bấm Đăng xuất khi `waitForPendingWritesWithTimeout` trả `'synced'` → gọi `signOut()` ngay.
   - Bấm Đăng xuất khi `waitForPendingWritesWithTimeout` trả `'timed-out'` (**B7**) → mở hộp thoại xác nhận; bấm *"Ở lại"* không gọi `signOut()`, bấm *"Vẫn đăng xuất"* mới gọi `signOut()`.
2. `src/pages/AdminTripEdit.test.tsx`:
   - Mock `useAuth` trả `{ status: 'verified', user: { uid: 'alice-uid', email: 'alice@example.com', displayName: 'Alice' }, tokenRevision: 1 }`.
   - Cập nhật route test sang `/trips/new`, `/trips/:tripId`, `/trips` và `existingTrip` có `ownerUid: 'alice-uid'`.
   - Thêm test: khi mở sửa chuyến có `ownerUid: 'bob-uid'` (khác `alice-uid`) → ẩn form sửa, hiện cảnh báo không phải người tạo chuyến cùng link tới `/t/trip123456` và `/trips`.
3. `src/pages/AdminFriends.test.tsx`:
   - Mock `useAuth` trả `alice-uid`, kiểm tra `useFriends('alice-uid', 1)`, `saveFriend(db, 'alice-uid', ...)` và `deleteFriend(db, 'alice-uid', ...)`.
4. `src/pages/TripPage.test.tsx`:
   - Mock `useAuth` thay cho `useAdmin`, thêm `ownerUid: 'alice-uid'` cho `sampleTrip`.
   - Thêm test:
     - Khi đăng nhập đúng chủ chuyến (`alice-uid`) → hiện nút menu quản trị `⋮` (mục chỉnh sửa dẫn tới `/trips/trip123456`).
     - Khi đăng nhập bằng tài khoản khác (`bob-uid`) → **ẩn** menu `⋮`, thêm thanh toán gửi `'guest'`, và hiện dòng *"Bạn là người tạo chuyến này? Đăng nhập"*.
     - Khi mở trong WebView Zalo/Messenger lúc chưa phải chủ chuyến (**B6**) → hiện nút *"Copy link, mở bằng Safari/Chrome"* ở chân trang.

- [x] **Step 2: Chạy `npm test` để xác nhận các test giao diện vừa sửa FAIL**

Run: `npm test`
Expected: **FAIL** ở 4 file test vừa cập nhật.

- [x] **Step 3: Cập nhật `AdminTrips.tsx`, `AdminTripEdit.tsx`, `AdminFriends.tsx` và `TripPage.tsx`**

- `AdminTrips.tsx`: xóa hộp đồng bộ PR-A & import `migration`; dùng `useAuth()`, hiện `auth.user.email` gọn dưới tiêu đề, truyền `(uid, tokenRevision)` vào `useTripList`, đổi toàn bộ link sang `/friends`, `/trips/new`, `/trips/${trip.id}`; xử lý đăng xuất qua `waitForPendingWritesWithTimeout(db, 2500)` + `AlertDialog` xác nhận khi `'timed-out'` (**B7**).
- `AdminTripEdit.tsx`: dùng `useAuth()`, truyền `(uid, tokenRevision)` vào `useFriends`, truyền `uid` vào `createTrip`, bổ sung màn hình chặn khi `isEditing && tripState.trip.ownerUid !== uid`, đổi toàn bộ link sang `/trips`, `/trips/${newTripId}`, `/friends`.
- `AdminFriends.tsx`: dùng `useAuth()`, truyền `(uid, tokenRevision)` vào `useFriends`, truyền `uid` vào `saveFriend`/`deleteFriend`, đổi link quay lại sang `/trips`.
- `TripPage.tsx`: thay `useAdmin()` bằng `useAuth()`, tính `isTripOwner = authState.status === 'verified' && tripState.trip.ownerUid === authState.user.uid`, đổi link menu `⋮` sang `/trips/${trip.id}`, bổ sung chân trang cho `!isTripOwner` theo **B6** (link `/login?next=/t/${trip.id}` trên trình duyệt thường hoặc nút Copy link trong WebView).

- [x] **Step 4: Grep kiểm tra không còn đường dẫn `/admin` nội bộ lạc lõng và chạy toàn bộ bộ lệnh kiểm chứng**

Run:
```powershell
Select-String -Path "src\**\*.ts*" -Pattern "/admin"
npm run typecheck
npm run lint
npm test
npm run test:rules
$env:SKIP_ENV_GUARD="1"; npm run build
```
Expected:
- Grep `/admin` trong `src/` **chỉ còn duy nhất** trong `src/App.tsx` (khối `<LegacyAdminRedirect />`) và `src/App.test.tsx`.
- Toàn bộ 5 lệnh kiểm chứng thoát với mã `0`.

---

## Rủi ro của PR-B & Runbook Golive / Rollback (`B8`)

1. **Rủi ro chuyến/bạn bè cũ chưa đồng bộ lần cuối trước khi lên Multi-User Rules**:
   - *Giảm thiểu (Bắt buộc)*: **Ngay trước khi chạy `npm run deploy:rules` của PR-B**, mở Production hiện đang chạy PR-A Bridge Rules, bấm **"Đồng bộ chuyến đi & danh bạ"** lần cuối cùng và xác nhận hậu kiểm báo **`0` chuyến thiếu `ownerUid`** và danh bạ **`Đã khớp`**.
2. **Khoảng trống ~1–2 phút giữa `deploy:rules` và Cloudflare build xong**:
   - Trang `/t/<tripId>` của khách hoạt động bình thường 100%; chỉ trang `/admin/trips` cũ đang mở có thể báo lỗi đọc danh sách cho tới khi reload bản mới.
3. **Phạm vi Rollback nếu PR-B gặp sự cố**:
   - Rollback bản build trên Cloudflare + deploy lại Bridge Rules từ commit PR-A (`a2ce18b`).
   - Giữ collection `/friends` cũ và biến `VITE_ADMIN_UID` trên Cloudflare ít nhất 2 tuần.
   - Chuyến đi do user khác tạo ở PR-B vẫn mở được bằng link khách `/t/<tripId>`, nhưng chủ chuyến đó tạm thời mất quyền sửa; bạn bè mới thêm ở PR-B không hiện trong `/friends` của PR-A (nhưng không bị mất trong `users/{uid}/friends`).
