# Multi-Organizer PR-A (Bridge Rules & Mirror Migration) Implementation Plan

> **For agentic workers:** Triển khai tuần tự từng bước theo chu trình TDD. Đánh dấu `[x]` ngay sau khi hoàn tất mỗi bước. **TUYỆT ĐỐI KHÔNG chạy `git commit`, `git push`, `npm run deploy:rules` hay chạm vào môi trường Production.**

**Goal:** Triển khai Bridge Rules và công cụ đồng bộ dữ liệu kiểu mirror ngay trong ứng dụng cho tài khoản Admin hiện tại, tạo đích Rollback an toàn trước khi mở Multi-Organizer ở PR-B.

**Architecture:** Giữ nguyên cơ chế xác thực 1 Admin hiện hành và đường đọc/ghi `/friends` của giao diện cũ; mở rộng `firestore.rules` để chấp nhận `ownerUid` tùy chọn trên `trips` (kèm nhánh gắn `ownerUid` 1 lần không làm nhảy `updatedAt`) và mở ngăn `users/{adminUid}/friends` nhận bản sao nguyên gốc `Timestamp`. `createTrip` ghi sẵn `ownerUid` từ PR-A, còn màn hình `AdminTrips` cung cấp hộp thao tác đồng bộ mirror lũy đẳng kèm hậu kiểm trực tiếp.

**Tech Stack:** React 19, TypeScript (strict), Vite, Firebase Modular JS SDK v13 (`firebase/firestore`, `firebase/auth`), Vitest, `@testing-library/react`, `@firebase/rules-unit-testing` (Firestore Emulator).

**Spec:** `docs/multi-user-auth-design.md` (v3 — đặc biệt §5.1, §7 PR-A, §8.1).

## Global Constraints

- **Không chạy git ghi lịch sử / không deploy**: Không chạy `git commit`, `git push`, `git reset`, `git checkout`, `firebase deploy`, `npm run deploy:rules`.
- **Không thêm dependency mới, không đổi tên file `Admin*.tsx`**.
- **Ngôn ngữ tài liệu mã nguồn (`AGENTS.md`)**: Mọi file sửa/tạo mới phải có header `/** ... */` đầu file bằng tiếng Việt, TSDoc tiếng Việt đầy đủ (`@param`, `@returns`, `@throws`), comment giải thích *tại sao* trên mọi helper và mọi dòng `allow` trong `firestore.rules`, tên test bằng tiếng Việt.
- **Tiền tệ & dữ liệu**: Không đụng vào subcollections `expenses`, `payments`, `memberQrs` khi migrate; bảo toàn nguyên vẹn `createdAt` và `updatedAt` gốc của cả `trips` (khi gắn `ownerUid`) lẫn `friends` (khi mirror sang `users/{uid}/friends`).
- **Ủy quyền `firestore.rules`**: Mọi chỉnh sửa trực tiếp trên file `firestore.rules` phải thực hiện qua subagent chuyên trách `firestore-rules-author`, sau đó kiểm chứng ngay bằng `npm run test:rules`.

## Review Focus

1. **Ghi đè hoặc xóa ngược `ownerUid` khi sửa chuyến bằng `updateTrip` hoặc `deleteField()`**: Nếu chuyến đã có `ownerUid`, gọi `updateDoc(ref, { ..., ownerUid: deleteField(), updatedAt: serverTimestamp() })` không được lọt qua `request.resource.data.get('ownerUid', request.auth.uid) == request.auth.uid` → rule phải kiểm tra `'ownerUid' in request.resource.data && request.resource.data.ownerUid == resource.data.ownerUid` khi `'ownerUid' in resource.data` (test trong Task 1).
2. **Xóa bạn bè ở `/friends` sau lần đồng bộ đầu tiên**: Nếu Admin xóa 1 người ở `/friends` rồi bấm đồng bộ lại, bản ghi cũ trong `users/{adminUid}/friends` phải bị xóa theo để hai bên khớp tuyệt đối 1-1 chứ không bị dư (test trong Task 2).
3. **Bảo toàn `Timestamp` gốc khi đồng bộ mirror nhiều lần**: Chạy `syncLegacyDataForAdmin` lần 2 không được làm nhảy `updatedAt` của các chuyến đã có `ownerUid`, và `createdAt`/`updatedAt` trong `users/{adminUid}/friends` vẫn bằng đúng mili-giây của `/friends` (test trong Task 2).
4. **Chuyến mới tạo trong giai đoạn chạy PR-A**: Nếu Admin tạo chuyến mới sau khi lên PR-A nhưng quên bấm lại nút đồng bộ trước PR-B, chuyến đó phải có sẵn `ownerUid == admin.uid` ngay từ lúc gọi `createTrip` để không thành chuyến mồ côi (test trong Task 2 & Task 3).
5. **Bấm nút đồng bộ liên tiếp (Double-click)**: Nút đồng bộ trên `AdminTrips.tsx` phải khóa (`disabled`) trong suốt lúc đang chạy để tránh hai lượt ghi batch đè nhau, và hiển thị rõ lỗi nếu Firestore từ chối (test trong Task 3).

---

## Danh sách File Sửa / Tạo trong PR-A

- **Modify**: `firestore.rules` — nâng cấp lên Bridge Rules (§5.1: `validTrip` nhận `ownerUid` tùy chọn, `d_validFriendBridge`, `match /users/{uid}/friends/{friendId}`, siết `create`/`update` trên `/trips/{tripId}`).
- **Modify**: `tests/rules/firestore.rules.test.ts` — thêm nhóm kiểm thử số 8 gồm đầy đủ 9 kịch bản Bridge Rules (**A6**).
- **Modify**: `src/data/types.ts` — thêm trường tùy chọn `ownerUid?: string` vào `TripDoc`.
- **Modify**: `src/data/trips.ts` — cập nhật `createTrip(firestore, ownerUid, input, qrs)` ghi trường `ownerUid` ngay khi tạo chuyến mới (**A3**).
- **Create**: `src/data/migration.ts` — hàm `syncLegacyDataForAdmin(firestore, adminUid)` gắn `ownerUid` cho chuyến thiếu, mirror `/friends` ↔ `users/{adminUid}/friends` và chạy hậu kiểm (**A1, A2, A4, A5**).
- **Modify**: `tests/data/data.test.ts` — cập nhật các lời gọi `createTrip` kèm `ADMIN_UID` và thêm test tích hợp trên Emulator cho `syncLegacyDataForAdmin`.
- **Modify**: `src/pages/AdminTripEdit.tsx` — lấy `admin.uid` từ `useAdmin()` truyền vào `createTrip`.
- **Modify**: `src/pages/AdminTripEdit.test.tsx` — mock `useAdmin` và kiểm tra `createTrip` nhận đúng `ownerUid`.
- **Modify**: `src/pages/AdminTrips.tsx` — hiển thị hộp thao tác đồng bộ dữ liệu đa người dùng kèm bảng kết quả hậu kiểm rõ ràng (**A5**).
- **Create**: `src/pages/AdminTrips.test.tsx` — kiểm thử giao diện hộp đồng bộ và hiển thị kết quả hậu kiểm trên `AdminTrips`.

---

### Task 1: Bridge Rules trên `firestore.rules` & Bộ kiểm thử Rules (`A1`, `A3`, `A4`, `A6`)

**Files:**
- Modify: `tests/rules/firestore.rules.test.ts`
- Modify: `firestore.rules` *(ủy quyền cho subagent `firestore-rules-author`)*

**Interfaces:**
- Consumes: `ADMIN_UID`, `makeEnv`, `seedTrip` từ `tests/helpers/env.ts`.
- Produces: Luật bảo mật Bridge Rules trên `firestore.rules` cho phép `trips.ownerUid` tùy chọn, nhánh migrate chỉ thêm `ownerUid`, và `users/{uid}/friends/{friendId}` dùng `d_validFriendBridge`.

- [x] **Step 1: Viết các test case thất bại (Red) cho Bridge Rules trong `tests/rules/firestore.rules.test.ts`**

Thêm khối `describe('8. Bridge Rules & đồng bộ dữ liệu đa người dùng (PR-A)', ...)` bao phủ toàn bộ yêu cầu **A6** và Review Focus #1:
1. Cho phép admin gắn `ownerUid == ADMIN_UID` lần đầu vào chuyến cũ chưa có `ownerUid` bằng `updateDoc(ref, { ownerUid: ADMIN_UID })` mà giữ nguyên `updatedAt` cũ (`Timestamp.fromMillis(1700000000000)`).
2. Chặn gắn `ownerUid` lần 2 (`updateDoc(ref, { ownerUid: ADMIN_UID })` khi chuyến đã có `ownerUid` và `updatedAt` cũ).
3. Chặn gắn `ownerUid` của UID khác (`'other-uid'`) ở cả nhánh migrate lẫn nhánh sửa thường có `updatedAt: serverTimestamp()`.
4. Chặn gắn `ownerUid` kèm sửa thêm trường khác (`{ ownerUid: ADMIN_UID, locked: true }`) khi không qua luồng sửa đầy đủ `updatedAt == request.time`.
5. Cho phép sửa chuyến đã có `ownerUid` bằng payload chuẩn (giữ nguyên `ownerUid`, `updatedAt: serverTimestamp()`), nhưng **chặn** đổi `ownerUid` sang giá trị khác hoặc xóa `ownerUid` bằng `deleteField()`.
6. Cho phép `create` chuyến mới có `ownerUid: ADMIN_UID` (cũng như không có `ownerUid` để tương thích frontend cũ), và **chặn** `create` chuyến có `ownerUid: 'other-uid'`.
7. Cho phép admin tạo mới, ghi đè (`setDoc`) và xóa (`deleteDoc`) hồ sơ trong `users/${ADMIN_UID}/friends/sang` với `createdAt` và `updatedAt` là `Timestamp.fromMillis(...)` gốc trong quá khứ; chặn payload sai schema (thiếu `name` hoặc `createdAt` không phải `Timestamp`).
8. Chặn `guestDb()` và `otherUserDb()` đọc, tạo, sửa, xóa trong `users/${ADMIN_UID}/friends/sang` cũng như trong `users/random-google-uid/friends/sang`.

- [x] **Step 2: Chạy `npm run test:rules` để xác nhận các test mới FAIL**

Run: `npm run test:rules`
Expected: Các test cũ PASS, khối `describe('8. Bridge Rules...')` mới **FAIL** (bị từ chối bởi `hasOnly` chưa có `ownerUid` và chưa có match `/users/{uid}/friends/{friendId}`).

- [x] **Step 3: Ủy quyền subagent `firestore-rules-author` cập nhật `firestore.rules` sang Bridge Rules (§5.1)**

Yêu cầu giữ đầy đủ comment tiếng Việt trên mọi helper và mọi dòng `allow`, cài đặt chính xác:
- `validTrip(d)` cho phép `'ownerUid'` tùy chọn (`isText(d.ownerUid, 128)`).
- `d_validFriendBridge(d)` kiểm tra schema giống `validFriend(d)` nhưng thay `d.updatedAt == request.time` bằng `d.createdAt is timestamp && d.updatedAt is timestamp`.
- `match /users/{uid}/friends/{friendId}` cho `isAdmin() && request.auth.uid == uid`.
- `/trips/{tripId}` `create` kiểm tra `(!('ownerUid' in request.resource.data) || request.resource.data.ownerUid == request.auth.uid)`.
- `/trips/{tripId}` `update` có 2 nhánh theo §5.1 (nhánh sửa chuẩn giữ bất biến `ownerUid` đã có + nhánh gắn `ownerUid` lần đầu dùng `diff(resource.data).affectedKeys().hasOnly(['ownerUid'])`).

- [x] **Step 4: Chạy lại `npm run test:rules` để xác nhận toàn bộ test rules đều PASS**

Run: `npm run test:rules`
Expected: **PASS** 100% (cả 7 nhóm test hiện hữu lẫn nhóm test số 8 mới).

---

### Task 2: Ghi `ownerUid` trong `createTrip` & Module Đồng bộ Mirror `src/data/migration.ts` (`A1`–`A5`)

**Files:**
- Modify: `src/data/types.ts`
- Modify: `src/data/trips.ts`
- Create: `src/data/migration.ts`
- Modify: `tests/data/data.test.ts`

**Interfaces:**
- Consumes: `db` / `Firestore`, `TripDoc`, `FriendDoc` từ `src/data/types.ts`.
- Produces:
  - `TripDoc.ownerUid?: string` trong `src/data/types.ts`.
  - `createTrip(firestore: Firestore, ownerUid: string, input: TripInput, qrs: Record<string, string>): Promise<string>` trong `src/data/trips.ts`.
  - `export interface LegacySyncReport` & `export async function syncLegacyDataForAdmin(firestore: Firestore, adminUid: string): Promise<LegacySyncReport>` trong `src/data/migration.ts`:
    ```ts
    export interface LegacySyncReport {
      tripsClaimed: number
      friendsWritten: number
      friendsRemoved: number
      totalTrips: number
      missingOwnerTripsCount: number
      legacyFriendsCount: number
      mirroredFriendsCount: number
      friendsMatched: boolean
    }
    ```

- [x] **Step 1: Viết các test tích hợp thất bại (Red) trong `tests/data/data.test.ts`**

1. Cập nhật 4 lời gọi `createTrip(db, ADMIN_UID, ...)` trong `tests/data/data.test.ts` và thêm khẳng định `expect(tripData.ownerUid).toBe(ADMIN_UID)`.
2. Thêm test `syncLegacyDataForAdmin gắn ownerUid bảo toàn updatedAt, mirror danh bạ khớp 1-1 và lũy đẳng khi chạy lại`:
   - Dùng `env.withSecurityRulesDisabled` tạo 1 chuyến cũ không có `ownerUid` với `createdAt = Timestamp.fromMillis(1700000000000)`, `updatedAt = Timestamp.fromMillis(1700005000000)`, 1 chuyến đã có `ownerUid: ADMIN_UID`, 2 bạn bè ở `/friends/sang` và `/friends/chung` (với `Timestamp` quá khứ cố định), và 1 bản ghi rác cũ ở `/users/${ADMIN_UID}/friends/ghost`.
   - Gọi `const r1 = await syncLegacyDataForAdmin(adminDb(), ADMIN_UID)`:
     - Kiểm tra `r1` trả về `tripsClaimed: 1`, `friendsWritten: 2`, `friendsRemoved: 1`, `totalTrips: 2`, `missingOwnerTripsCount: 0`, `legacyFriendsCount: 2`, `mirroredFriendsCount: 2`, `friendsMatched: true`.
     - Đọc lại chuyến cũ: `ownerUid === ADMIN_UID` và **`updatedAt.toMillis() === 1700005000000`** (không bị nhảy!).
     - Đọc lại `/users/${ADMIN_UID}/friends/sang`: `createdAt.toMillis()` và `updatedAt.toMillis()` khớp nguyên bản gốc; `/users/${ADMIN_UID}/friends/ghost` không còn tồn tại.
   - Xóa `/friends/chung` rồi gọi `const r2 = await syncLegacyDataForAdmin(adminDb(), ADMIN_UID)`:
     - Kiểm tra `r2.tripsClaimed === 0`, `r2.friendsRemoved === 1`, `r2.legacyFriendsCount === 1`, `r2.mirroredFriendsCount === 1`, `r2.friendsMatched === true`.

- [x] **Step 2: Chạy `npm run test:rules` để thấy `tests/data/data.test.ts` FAIL**

Run: `npm run test:rules`
Expected: **FAIL** do chưa tồn tại `@/data/migration` và `createTrip` chưa nhận `ownerUid`.

- [x] **Step 3: Cập nhật `src/data/types.ts`, `src/data/trips.ts` và tạo `src/data/migration.ts`**

- Trong `src/data/types.ts`: thêm `ownerUid?: string` vào `TripDoc` kèm TSDoc tiếng Việt.
- Trong `src/data/trips.ts`: đổi chữ ký `createTrip(firestore, ownerUid, input, qrs)`, kiểm tra `const trimmedOwnerUid = ownerUid.trim()` không rỗng (nếu rỗng ném `Error('Thiếu mã người tạo chuyến đi (ownerUid).')`) và lưu `ownerUid: trimmedOwnerUid` vào `tripData`.
- Trong `src/data/migration.ts`:
  - Đọc song song `/trips`, `/friends`, `/users/${adminUid}/friends`.
  - Với mỗi doc trong `/trips` chưa có `ownerUid`: gọi `await updateDoc(doc(firestore, 'trips', d.id), { ownerUid: adminUid })` (theo **A4**, giữ nguyên `updatedAt`).
  - Thực hiện ghi batch (chia tối đa 450 thao tác/batch): `batch.set(doc(firestore, 'users', adminUid, 'friends', fDoc.id), fDoc.data())` cho mọi doc trong `/friends` (giữ nguyên đối tượng `Timestamp` gốc theo **A1**), và `batch.delete(...)` cho mọi doc trong `users/${adminUid}/friends` không thuộc tập ID của `/friends` (theo **A2**).
  - Chạy hậu kiểm đọc lại `/trips`, `/friends`, `/users/${adminUid}/friends` để tính chính xác `missingOwnerTripsCount`, `legacyFriendsCount`, `mirroredFriendsCount` và `friendsMatched` (cùng kích thước và khớp từng ID).

- [x] **Step 4: Chạy lại `npm run test:rules` để xác nhận `tests/data/data.test.ts` và `tests/rules/firestore.rules.test.ts` đều PASS**

Run: `npm run test:rules`
Expected: **PASS** toàn bộ tests trong `tests/`.

---

### Task 3: Cập nhật `AdminTripEdit` & Hộp Đồng bộ Hậu kiểm trên `AdminTrips` (`A3`, `A5`)

**Files:**
- Modify: `src/pages/AdminTripEdit.tsx`
- Modify: `src/pages/AdminTripEdit.test.tsx`
- Modify: `src/pages/AdminTrips.tsx`
- Create: `src/pages/AdminTrips.test.tsx`

**Interfaces:**
- Consumes: `useAdmin()` từ `src/data/auth.ts`, `createTrip` từ `src/data/trips.ts`, `syncLegacyDataForAdmin` & `LegacySyncReport` từ `src/data/migration.ts`.
- Produces: Giao diện tạo chuyến mới truyền `admin.uid` vào `createTrip`; hộp thao tác đồng bộ kèm hiển thị hậu kiểm trên `AdminTrips.tsx`.

- [x] **Step 1: Cập nhật `src/pages/AdminTripEdit.test.tsx` và tạo `src/pages/AdminTrips.test.tsx` (Red)**

1. Trong `src/pages/AdminTripEdit.test.tsx`:
   - Mock `@/data/auth` trả về `useAdmin: () => ({ status: 'admin', uid: 'admin-uid-123' })`.
   - Sửa assertion của `mockCreateTrip` kiểm tra tham số thứ 2 là `'admin-uid-123'`: `const [, ownerUid, tripInput, qrs] = mockCreateTrip.mock.calls[0]`.
2. Tạo `src/pages/AdminTrips.test.tsx` (môi trường `jsdom`, viết tên test tiếng Việt):
   - Kiểm tra hộp *"Đồng bộ dữ liệu đa người dùng"* hiển thị số chuyến hiện đang thiếu `ownerUid` từ danh sách `trips`.
   - Khi bấm nút *"Đồng bộ chuyến đi & danh bạ"*: nút bị khóa (`disabled`) trong lúc chờ Promise, gọi đúng `syncLegacyDataForAdmin(db, 'admin-uid-123')`, và sau khi hoàn tất hiển thị rõ kết quả hậu kiểm gồm số chuyến thiếu `ownerUid` (`0 / 2`) và số bạn bè `/friends` so với `users/.../friends` (`5 / 5 — Đã khớp`).
   - Khi `missingOwnerTripsCount > 0` hoặc `friendsMatched === false` (hoặc hàm ném lỗi), hiển thị cảnh báo lỗi rõ ràng.

- [x] **Step 2: Chạy `npm test` để xác nhận các test giao diện mới FAIL**

Run: `npm test`
Expected: **FAIL** ở `AdminTripEdit.test.tsx` (lệch tham số `createTrip`) và `AdminTrips.test.tsx` (chưa có hộp đồng bộ).

- [x] **Step 3: Cài đặt thay đổi trong `src/pages/AdminTripEdit.tsx` và `src/pages/AdminTrips.tsx`**

- Trong `src/pages/AdminTripEdit.tsx`: gọi `const admin = useAdmin()`, lấy `const ownerUid = admin.status === 'admin' ? admin.uid : ''`, truyền `ownerUid` xuống `TripEditorForm` và gọi `createTrip(db, ownerUid, tripInput, qrs)`.
- Trong `src/pages/AdminTrips.tsx`:
  - Lấy `admin = useAdmin()`. Khi `admin.status === 'admin'`, hiển thị `Card` gọn ngay dưới thanh tiêu đề:
    - Dòng trạng thái: số chuyến đang tải chưa có `ownerUid` (`trips.filter((t) => !t.ownerUid).length`).
    - Nút `Button` (`min-h-11`, khóa khi `isSyncing`): *"Đồng bộ chuyến đi & danh bạ"*.
    - Khối kết quả hậu kiểm (`syncReport`): hiển thị rõ 2 chỉ số bắt buộc theo **A5**:
      - `Chuyến thiếu ownerUid: ${syncReport.missingOwnerTripsCount} / ${syncReport.totalTrips}`
      - `Danh bạ (/friends ↔ users/uid/friends): ${syncReport.legacyFriendsCount} ↔ ${syncReport.mirroredFriendsCount} (${syncReport.friendsMatched ? 'Đã khớp' : 'Lệch dữ liệu'})`

- [x] **Step 4: Chạy toàn bộ chuỗi lệnh kiểm chứng chất lượng của dự án**

Run:
```powershell
npm run typecheck
npm run lint
npm test
npm run test:rules
$env:SKIP_ENV_GUARD="1"; npm run build
```
Expected: Tất cả 5 lệnh đều thoát với mã `0` (xanh 100%, không có warning/error).

---

## Rủi ro của PR-A & Cách giảm thiểu

1. **Rủi ro lệch thứ tự deploy trên Production**: Nếu merge PR-A lên Cloudflare trước khi chạy `npm run deploy:rules`, nút tạo chuyến mới (`createTrip` có gửi `ownerUid`) và nút đồng bộ sẽ bị `firestore.rules` cũ từ chối (`permission-denied`).
   - *Giảm thiểu*: Tuân thủ đúng thứ tự Runbook — chạy `npm run deploy:rules` **trước** khi merge PR-A (frontend cũ vẫn chạy bình thường 100% dưới Bridge Rules).
2. **Rủi ro quên đồng bộ lại sau khi sửa `/friends`**: Giữa thời điểm chạy PR-A và trước khi lên PR-B, frontend vẫn ghi bạn bè mới vào `/friends` cũ.
   - *Giảm thiểu*: Nhờ cơ chế mirror lũy đẳng (**A2**) và hộp đồng bộ luôn hiển thị cho Admin trên `AdminTrips.tsx`, Runbook PR-B bắt buộc bấm đồng bộ mirror lần cuối ngay trước khi deploy rules PR-B (**B8**).

---

## Phác thảo Lộ trình các PR Tiếp theo (Chỉ làm khi có lệnh duyệt riêng)

### Đề mục PR-B: Mở Multi-Organizer với Google Sign-In *(Chưa triển khai)*
1. Xóa `src/data/migration.ts` và hộp đồng bộ tạm trên `AdminTrips.tsx`.
2. Chuyển `firestore.rules` sang Multi-User Rules (§5.2) + cập nhật `tests/helpers/env.ts` & `tests/rules/firestore.rules.test.ts` (Alice ↔ Bob, `email_verified: false`, `allow list` có/không có `where`).
3. Nâng cấp `src/data/auth.ts` (`onIdTokenChanged`, `getIdTokenResult()` kèm `.catch(() => user.emailVerified)` **B1**, `waitForPendingWrites` timeout 2.5s khi đăng xuất **B7**, `isEmbeddedWebView`, `sanitizeNextPath` **B5**).
4. Cập nhật `src/data/trips.ts` (`where('ownerUid', '==', uid)`) và `src/data/friends.ts` (`users/{uid}/friends`), kèm cơ chế retry theo `tokenRevision` (**B2**).
5. Cập nhật `App.tsx` (`/login`, `/trips`, `/friends` + `<LegacyAdminRedirect />` giữ `search` **B4**), cập nhật toàn bộ link `/admin/...` nội bộ, giao diện `unverified` tối thiểu ở `/login` (**B3**), xử lý WebView Zalo/Messenger (**B6**), quyền `isTripOwner` trên `TripPage` & chặn sửa chuyến người khác trên `AdminTripEdit`.

### Đề mục PR-C: Đăng ký / Đăng nhập Email + Mật khẩu & Hoàn thiện Tài liệu *(Chưa triển khai)*
1. Mở rộng `src/data/auth.ts`: `signUpWithEmail`, `signInWithEmail`, `sendResetPasswordEmail`, `resendVerificationEmail`, `refreshEmailVerification`, fallback `actionCodeSettings` cho Preview URL và bảng dịch lỗi đầy đủ (§4.3, §4.4).
2. Hoàn thiện giao diện `AdminLogin.tsx`: `Tabs` *Đăng nhập / Đăng ký*, ẩn/hiện mật khẩu, *Quên mật khẩu*, màn hình *Chờ xác thực email* đầy đủ kèm tự kiểm tra khi `visibilitychange`.
3. Xóa `VITE_ADMIN_UID` khỏi `scripts/build-env-guard.ts` và `.env.example`; cập nhật `DESIGN.md`, `AGENTS.md`, `docs/DEPLOY.md`.
