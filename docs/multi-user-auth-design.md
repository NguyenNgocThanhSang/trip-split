# TripSplit — Thiết kế Chuyển đổi sang Đa người dùng (Multi-Organizer Auth — v3)

> **Trạng thái**: Đã chốt sau 2 vòng phản biện kiến trúc (Sẵn sàng triển khai theo 3 PR)  
> **Tài liệu nền tảng**: `AGENTS.md`, `DESIGN.md`, `docs/DEPLOY.md`, `docs/notes/member-identity-rollback.md`  
> **Ràng buộc bất biến**: Chi phí **0đ** (Firebase Spark + Cloudflare Workers Static Assets), **không dựng backend riêng**, **không dùng Cloud Functions / Cloud Storage**, giữ nguyên trải nghiệm khách mở link `/t/<tripId>` không cần đăng nhập.

---

## Changelog v3 (Tổng hợp chỉnh sửa bắt buộc từ vòng review 2)

- **PR-A (Bridge Rules & Mirror Migrate)**:
  - **A1**: Định nghĩa tường minh `d_validFriendBridge(d)` (thay `updatedAt == request.time` bằng `createdAt is timestamp && updatedAt is timestamp`) và ghi nguyên đối tượng `Timestamp` gốc từ `/friends` (không dùng `serverTimestamp()`).
  - **A2**: Đổi từ sao chép 1 chiều sang **đồng bộ kiểu mirror** (`set` ghi đè toàn bộ `/friends/{id}` sang `users/{adminUid}/friends/{id}` **và xóa** các doc dư ở `users/{adminUid}/friends` không còn trong `/friends`); đảm bảo lũy đẳng (idempotent) khi bấm nhiều lần trong suốt giai đoạn PR-A → PR-B.
  - **A3**: `createTrip` ghi luôn `ownerUid` ngay từ PR-A; rule `create` ở Bridge kiểm tra `!('ownerUid' in request.resource.data) || request.resource.data.ownerUid == request.auth.uid` để không sinh chuyến mồ côi.
  - **A4**: Siết rule `update` của `trips` ở Bridge: nhánh sửa thường bắt buộc `request.resource.data.get('ownerUid', request.auth.uid) == request.auth.uid` và cấm đổi/xóa `ownerUid` đã có; nhánh migrate giữ `!('ownerUid' in resource.data) && diff.affectedKeys().hasOnly(['ownerUid']) && ownerUid == request.auth.uid` bằng `updateDoc(ref, { ownerUid })`.
  - **A5 & A6**: Hộp thao tác trên `AdminTrips.tsx` hiện kết quả hậu kiểm tường minh (`missingOwnerTripsCount === 0` và đối chiếu số lượng `/friends` ↔ `users/{uid}/friends`); bổ sung đủ 9 ca kiểm thử rules bắt buộc cho PR-A.
- **PR-B (Multi-Organizer với Google Sign-In)**:
  - **B1**: Bổ sung `.catch(() => user.emailVerified)` cho `user.getIdTokenResult()` để không kẹt `loading` khi mở app lúc offline mà JWT đã hết hạn, kèm unit test nhánh reject.
  - **B2**: Retry listener `useTripList` và `useFriends` khi gặp `permission-denied` gắn theo **sự kiện đổi token** (`tokenRevision` trong deps của `useEffect`, tối đa 1 lần cho mỗi token), không dùng `setTimeout` cố định.
  - **B3**: `/login` xử lý giao diện cho trạng thái `unverified` ngay từ PR-B (thẻ *"Tài khoản này chưa xác thực email"* kèm nút Đăng xuất), chặn trắng trang / vòng lặp redirect.
  - **B4 & B5**: Component redirect `/admin/*` trong React Router v7 đổi `pathname` giữ nguyên `search` với `replace` (`/admin` → `/login`), đồng thời cập nhật toàn bộ link nội bộ `/admin/...` sang route mới; kiểm tra `?next=` bắt đầu bằng `/` và không bắt đầu bằng `//`, `AdminGuard` tự đính kèm `?next=` khi chuyển về `/login`.
  - **B6**: Trong WebView Zalo/Messenger ở PR-B (chưa có Email/Password), cả link chân trang `/t/:tripId` lẫn trang `/login` hiển thị nút **Copy link, mở bằng Safari/Chrome** thay cho nút Google.
  - **B7**: `signOut` chạy `Promise.race([waitForPendingWrites(db), timeout(2500)])` bất kể `navigator.onLine`; nếu hết timeout mà còn ghi chờ thì hỏi xác nhận; không gọi `terminate`/`clearIndexedDbPersistence` và ghi rõ đánh đổi giữ cache trên điện thoại cá nhân.
  - **B8**: Runbook bắt buộc bấm đồng bộ mirror lần cuối và xác nhận hậu kiểm bằng `0` dưới Bridge Rules ngay trước `deploy:rules` của PR-B; ghi rõ phạm vi dữ liệu khi rollback và xóa code migrate tạm ở PR-B.

---

## 1. Bối cảnh & Yêu cầu Nghiệp vụ (BA Analysis)

### 1.1. Hiện trạng (As-Is) và Điểm nghẽn
Hiện tại TripSplit vận hành theo mô hình **1 Quản trị viên duy nhất (Single Admin)**:
- Xác thực bằng Google Sign-In nhưng khóa cứng 1 UID duy nhất ở cả hai nơi: biến môi trường `VITE_ADMIN_UID` phía giao diện (`src/data/auth.ts`, `scripts/build-env-guard.ts`) và hàm `isAdmin()` trong `firestore.rules`.
- Bất kỳ người dùng nào khác đăng nhập Google đều bị chặn ở màn hình *"Tài khoản này không có quyền admin"* (`src/pages/AdminLogin.tsx`).
- Hai bảng dữ liệu `trips/{tripId}` và `friends/{friendId}` nằm phẳng ở cấp gốc (root) mà **không có trường định danh chủ sở hữu**. Câu truy vấn `useTripList()` và `useFriends()` đọc toàn bộ collection mà không lọc theo người tạo.

### 1.2. Mục tiêu chuyển đổi (To-Be — Đã chốt với Chủ dự án)

| # | Hạng mục nghiệp vụ | Quyết định đã chốt |
| :--- | :--- | :--- |
| **R1** | **Mô hình đa người dùng** | **Đa chủ chuyến đi (Multi-Organizer)**: Ai đăng nhập cũng có không gian riêng để tự tạo chuyến đi & danh bạ bạn bè của mình. Thành viên đi chung trong chuyến vẫn mở link `/t/<10-ký-tự>` để xem tổng kết, quét QR, ghi nhận thanh toán mà **không cần đăng nhập**. |
| **R2** | **Phương thức đăng nhập** | Hỗ trợ song song **Email + Mật khẩu** (Đăng ký, Đăng nhập, Quên mật khẩu) VÀ **Đăng nhập 1 chạm bằng Google**. |
| **R3** | **Chính sách mở tài khoản** | **Mở tự do (Self-service Sign-up)** nhưng **bắt buộc xác thực email (`email_verified == true`)** trước khi được phép tạo/quản lý dữ liệu cá nhân trên Firestore. |
| **R4** | **Dữ liệu Production hiện có** | **Bảo toàn 100%** các chuyến đi & danh bạ thật đang có trên project `trip-split-4da89`, gán quyền sở hữu về tài khoản hiện tại của chủ dự án (`BdmGrQUlwkdSxvcPNpNG1qIdKCk1`), giữ nguyên mọi URL `/t/<tripId>` đã chia sẻ. |

### 1.3. Phạm vi loại trừ (Non-Goals — Rút kinh nghiệm từ PR #1 đã rollback)
- **KHÔNG** thay đổi mô hình quyền của khách trên trang `/t/<tripId>` (không làm link cá nhân `?k=`, không bắt thành viên tham gia chuyến phải đăng nhập).
- **KHÔNG** làm tính năng đồng quản trị nhiều người (Co-Host) trên cùng một chuyến đi.
- **KHÔNG** thay đổi logic chia tiền (`split`, `balances`, `settle`), VietQR động, QR MoMo tĩnh hay nhắc nợ.
- **KHÔNG** đổi tên hàng loạt file component hiện có (`Admin*.tsx`) để giữ git diff nhỏ gọn, dễ review và dễ rollback.

---

## 2. Phân tích Phương án & Đánh đổi Kỹ thuật (Trade-offs)

### 2.1. Cách ly danh bạ bạn bè (`friends`)
- **Chọn: Chuyển vào subcollection theo từng người dùng `users/{uid}/friends/{friendId}`**
  - Phân tách vật lý theo đường dẫn; `firestore.rules` đơn giản và chặt chẽ (`request.auth.uid == uid`); client chỉ gọi `collection(db, 'users', uid, 'friends')` không sợ quên `where`; giữ nguyên 100% schema `FriendDoc` và hàm `validFriend(d)`.
  - Dữ liệu cũ ở `/friends/{friendId}` trên Production được đồng bộ kiểu mirror sang `/users/<adminUid>/friends/{friendId}` (giữ nguyên mã `friendId`, `createdAt`, `updatedAt`) và **giữ nguyên bản gốc `/friends` tối thiểu 2 tuần** sau PR-B để bảo toàn đường rollback.

### 2.2. Cách ly chuyến đi (`trips`)
- **Chọn: Giữ root collection `trips/{tripId}`, thêm trường bắt buộc bất biến `ownerUid: string`**
  - Bảo toàn nguyên vẹn định dạng URL chia sẻ `/t/<10-ký-tự>` cho khách và giữ sống toàn bộ các link đã gửi qua Zalo/Messenger; không làm lộ `uid` của chủ chuyến trên URL công khai.
  - Truy vấn danh sách chuyến của tôi: `query(collection(db, 'trips'), where('ownerUid', '==', uid))` dùng single-field index tự động sẵn có của Firestore; sắp xếp giảm dần theo `createdAt` ở client → **không cần composite index**.

### 2.3. Giá trị trường `Expense.createdBy` và `Payment.markedBy`
- **Chọn: Giữ nguyên kiểu `'admin' | 'guest'` trong dữ liệu lưu trữ Firestore** (`'admin'` mang ngữ nghĩa là *chủ chuyến đi*).
  - Hai trường này không hiển thị chuỗi thô lên giao diện mà chỉ dùng kiểm tra `=== 'guest'` cho quyền sửa/xóa của khách. Giữ nguyên giúp **không phải chạm hay migrate bất kỳ document nào** trong `expenses` và `payments` trên Production.

### 2.4. Vai trò thật sự của ràng buộc xác thực Email (`email_verified == true`)
- Kiểm tra `request.auth.token.email_verified == true` trong `firestore.rules` giải quyết 2 mục tiêu bảo mật cốt lõi:
  1. **Chống chiếm trước email người khác (Pre-registration Squatting)** và xác minh người tạo chuyến thực sự sở hữu hộp thư đó (hỗ trợ khôi phục mật khẩu về sau).
  2. Ngăn tạo hàng loạt `trips` và `friends` bằng email ảo mà không cần chủ dự án duyệt tay.

---

## 3. Mô hình Dữ liệu Chi tiết (Firestore Schema)

```ts
// src/data/types.ts

/** Hồ sơ bạn bè trong ngăn danh bạ riêng: users/{uid}/friends/{friendId} */
export interface FriendDoc {
  name: string;               // 1..40 ký tự
  bankBin?: string;           // 6 chữ số NAPAS
  bankShortName?: string;     // 1..30 ký tự
  accountNo?: string;         // 1..25 ký tự
  accountName?: string;       // 1..60 ký tự, IN HOA KHÔNG DẤU
  momoQrDataUrl?: string;     // <= 100.000 ký tự, data:image/(webp|jpeg|png);base64,...
  createdAt: Timestamp;       // == request.time khi tạo mới, bất biến khi sửa
  updatedAt: Timestamp;       // == request.time
}

/** Chuyến đi tại root collection: trips/{tripId} (tripId = 10 ký tự [a-z0-9]) */
export interface TripDoc {
  ownerUid: string;           // Ở PR-A là `ownerUid?: string` (cho chuyến cũ chưa đồng bộ); từ PR-B là `ownerUid: string` bắt buộc, bất biến
  name: string;               // 1..100 ký tự
  startDate?: string;         // YYYY-MM-DD
  endDate?: string;           // YYYY-MM-DD
  members: Member[];          // 2..20 phần tử (snapshot từ danh bạ của ownerUid)
  memberIds: string[];        // đồng bộ độ dài & thứ tự với members
  allowGuestExpenses: boolean;
  locked: boolean;
  createdAt: Timestamp;       // == request.time khi tạo, bất biến khi sửa
  updatedAt: Timestamp;       // == request.time
}

// Subcollections giữ nguyên 100% cấu trúc hiện tại:
// - trips/{tripId}/expenses/{expenseId} (createdBy: 'admin' | 'guest')
// - trips/{tripId}/payments/{paymentId} (markedBy: 'admin' | 'guest')
// - trips/{tripId}/memberQrs/{memberId} (dataUrl, updatedAt)
```

---

## 4. Cơ chế Xác thực & Vòng đời Token (`src/data/auth.ts` — từ PR-B & PR-C)

### 4.1. Máy trạng thái xác thực phía Client (`AuthState`)

```ts
export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
}

export type AuthState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'unverified'; user: AuthUser; tokenRevision: number }
  | { status: 'verified'; user: AuthUser; tokenRevision: number };
```

### 4.2. Phòng chống Race Condition `reload()` / `onIdTokenChanged`, Fallback Offline & Retry theo Token
Đã kiểm chứng trực tiếp mã nguồn `@firebase/auth` (`reload` tại `dist/esm/index.js`) và `@firebase/firestore` (`FirebaseAuthCredentialsProvider`):
- Khi gọi `await user.reload()`, SDK cập nhật `user.emailVerified = true` rồi gọi ngay `_notifyListenersIfCurrent(user)` → kích hoạt `onIdTokenChanged` **trước khi** `getIdToken(true)` kịp lấy JWT mới. Ở khoảnh khắc đó, `user.emailVerified === true` nhưng JWT gửi lên Firestore vẫn mang `claims.email_verified === false`.
- **Quy tắc bắt buộc khi cài đặt (B1 & B2)**:
  1. **Suy luận `verified` từ `claims` của JWT kèm `.catch()` fallback sang `user.emailVerified` khi mất mạng**:
     Khi thiết bị mở app lúc offline mà JWT cũ trong bộ nhớ đã quá hạn 1 giờ, `user.getIdTokenResult()` sẽ cố gọi mạng để refresh token và bị reject. Nếu không có `.catch()`, `useAuth` sẽ kẹt vĩnh viễn ở trạng thái `'loading'`.
     ```ts
     let generation = 0;
     const unsubscribe = onIdTokenChanged(auth, (user) => {
       const currentGen = ++generation;
       if (!user) {
         setState({ status: 'signed-out' });
         return;
       }
       void user
         .getIdTokenResult()
         .then((r) => r.claims.email_verified === true)
         .catch(() => user.emailVerified)
         .then((verified) => {
           if (currentGen === generation) {
             setState(authStateFor(user, verified, currentGen));
           }
         });
     });
     ```
     *(Bắt buộc có unit test cho nhánh `getIdTokenResult()` bị reject rơi về `user.emailVerified`).*
  2. **Trong `refreshEmailVerification()` (PR-C)**:
     ```ts
     export async function refreshEmailVerification(): Promise<boolean> {
       const user = auth.currentUser;
       if (!user) return false;
       await user.reload();
       if (!user.emailVerified) return false;
       // Ép cấp mới JWT: khi hoàn tất, SDK tự phát lại onIdTokenChanged với tokenRevision mới và claims.email_verified === true
       await user.getIdToken(true);
       return true;
     }
     ```
  3. **Retry listener gắn theo sự kiện đổi Token, KHÔNG dùng độ trễ cố định (`B2`)**:
     Đưa `tokenRevision` (tăng mỗi khi `onIdTokenChanged` nhận token mới) vào mảng phụ thuộc của `useTripList(ownerUid, tokenRevision)` và `useFriends(ownerUid, tokenRevision)`. Nếu listener gặp `permission-denied`, nó đánh dấu lỗi ở `tokenRevision` hiện tại; ngay khi token đổi sang revision mới, `useEffect` tự hủy listener chết và đăng ký lại đúng 1 lần cho mỗi token mới (không dùng `setTimeout` mù).
  4. **Tự động kiểm tra trên điện thoại (PR-C)**: Ở màn hình `unverified`, lắng nghe `document.visibilitychange` (throttle 3 giây) để khi người dùng bấm link xác thực bên app Mail rồi quay lại trình duyệt, app tự gọi `refreshEmailVerification()`.

### 4.3. Hành vi trùng Email, `actionCodeSettings` và Giới hạn Domain Preview
1. **Trùng địa chỉ Email giữa các phương thức ("One account per email address")**:
   - Nếu ai đó tạo trước tài khoản Email/Password **chưa xác thực** bằng một địa chỉ `@gmail.com`, khi chủ thật của Gmail đó bấm *"Tiếp tục với Google"*, Firebase coi Google là nhà cung cấp tin cậy cho `@gmail.com` nên **tự động gỡ mật khẩu chưa xác minh và giữ nguyên `uid`** cho chủ Gmail.
   - Với email tên miền riêng (Google Workspace, Yahoo/Outlook gắn Google) không thuộc diện auto-trusted, đăng nhập chéo có thể trả về mã `auth/account-exists-with-different-credential`.
2. **Giới hạn `Authorized domains` của Firebase Auth với Cloudflare Preview URL**:
   - Firebase Auth **không hỗ trợ wildcard `*.workers.dev`**. Trong *Authorized domains* chỉ khai báo `localhost` và domain thật `trip-split.nguyensang2032003.workers.dev`.
   - Trên link Preview của từng PR (`<hash>-trip-split...workers.dev`), chỉ kiểm thử được đăng nhập **Email/Password**; nút Google Popup sẽ báo `auth/unauthorized-domain`.
   - Khi gửi mail xác thực (`sendEmailVerification`) hoặc đặt lại mật khẩu (`sendPasswordResetEmail`): truyền `actionCodeSettings = { url: `${window.location.origin}/login` }` nhưng **bắt lỗi `auth/unauthorized-continue-uri` để tự động gọi lại không kèm `actionCodeSettings`**.
3. **Cấu hình Email trên Firebase Console**:
   - Đổi ngôn ngữ mẫu email (*Authentication → Templates → Template language*) sang **Tiếng Việt (`vi`)**.
   - Nhắc rõ trên màn hình chờ xác thực email: thư từ `noreply@...firebaseapp.com` hay rơi vào mục **Thư rác (Spam) / Quảng cáo**.

### 4.4. Bảng ánh xạ mã lỗi Firebase Auth sang tiếng Việt (`getAuthErrorMessage`)

| Mã lỗi Firebase Auth | Thông báo tiếng Việt hiển thị |
| :--- | :--- |
| `auth/invalid-credential`, `auth/wrong-password`, `auth/user-not-found` | Email hoặc mật khẩu không đúng. Nếu trước đây bạn dùng Google, hãy chọn "Tiếp tục với Google". |
| `auth/email-already-in-use` | Email này đã được đăng ký. Vui lòng chuyển sang tab Đăng nhập hoặc dùng Quên mật khẩu. |
| `auth/account-exists-with-different-credential` | Email này đã liên kết với phương thức đăng nhập khác. Hãy thử đăng nhập bằng Google hoặc mật khẩu cũ. |
| `auth/weak-password` | Mật khẩu cần có ít nhất 6 ký tự. |
| `auth/invalid-email` | Địa chỉ email không đúng định dạng. |
| `auth/too-many-requests`, `auth/quota-exceeded` | Hệ thống đang giới hạn gửi yêu cầu liên tiếp hoặc chạm hạn mức email trong ngày. Vui lòng thử lại sau. |
| `auth/unauthorized-domain` | Tên miền hiện tại chưa được cấp phép đăng nhập Google (bản xem trước chỉ hỗ trợ đăng nhập Email/Mật khẩu). |
| `auth/user-disabled` | Tài khoản này đã bị vô hiệu hóa. |
| `auth/popup-closed-by-user`, `auth/cancelled-popup-request` | Bạn đã đóng cửa sổ đăng nhập Google. |
| `auth/popup-blocked` | Trình duyệt đang chặn cửa sổ bật lên. Vui lòng cho phép popup rồi thử lại. |
| `auth/network-request-failed` | Không có kết nối mạng. Vui lòng kiểm tra và thử lại. |

---

## 5. Phân quyền & Hai Phiên bản `firestore.rules` (Bridge Rules → Multi-User Rules)

### 5.1. Bản 1: Bridge Rules (Triển khai ở PR-A — Làm cầu nối Mirror Migrate & Đích Rollback)

Bản rules cầu nối này giữ nguyên `isAdmin()` theo UID hiện tại của chủ dự án, đồng thời áp dụng đầy đủ các ràng buộc **A1, A3, A4**:
1. Cho phép đồng bộ danh bạ kiểu **mirror** từ `/friends` sang `/users/{adminUid}/friends` giữ nguyên đối tượng `Timestamp` gốc (`createdAt` và `updatedAt`).
2. Cho phép `createTrip` ở PR-A ghi sẵn `ownerUid == request.auth.uid` để không tạo thêm chuyến mồ côi.
3. Cho phép gắn `ownerUid` đúng 1 lần cho chuyến cũ mà không làm thay đổi `updatedAt`, đồng thời cho phép sửa chuyến bình thường (cả có và chưa có `ownerUid`) miễn không đổi/xóa `ownerUid` đã có.

```javascript
// Các hàm validator và rule trọng tâm của Bridge Rules (PR-A):

// Kiểm tra người gửi request có phải admin duy nhất hiện tại hay không.
function isAdmin() {
  return request.auth != null && request.auth.uid == 'BdmGrQUlwkdSxvcPNpNG1qIdKCk1';
}

// Kiểm tra schema chuyến đi ở giai đoạn cầu nối: chấp nhận trường ownerUid tùy chọn (1..128 ký tự).
function validTrip(d) {
  return d.keys().hasOnly(['ownerUid','name','startDate','endDate','members','memberIds',
                           'allowGuestExpenses','locked','createdAt','updatedAt'])
    && d.keys().hasAll(['name','members','memberIds','allowGuestExpenses','locked',
                        'createdAt','updatedAt'])
    && (!('ownerUid' in d) || isText(d.ownerUid, 128))
    && isText(d.name, 100)
    && (!('startDate' in d) || isDate(d.startDate))
    && (!('endDate' in d) || isDate(d.endDate))
    && d.members is list && d.members.size() >= 2 && d.members.size() <= 20
    && d.memberIds is list && d.memberIds.size() == d.members.size()
    && d.allowGuestExpenses is bool && d.locked is bool
    && d.updatedAt == request.time;
}

// Kiểm tra schema bạn bè khi đồng bộ mirror sang users/{uid}/friends: giữ nguyên createdAt & updatedAt gốc dạng timestamp (A1).
function d_validFriendBridge(d) {
  return d.keys().hasOnly(['name','bankBin','bankShortName','accountNo','accountName',
                           'momoQrDataUrl','createdAt','updatedAt'])
    && d.keys().hasAll(['name','createdAt','updatedAt'])
    && isText(d.name, 40)
    && (!('bankBin' in d) || (d.bankBin is string && d.bankBin.matches('^[0-9]{6}$')))
    && (!('bankShortName' in d) || isText(d.bankShortName, 30))
    && (!('accountNo' in d) || isText(d.accountNo, 25))
    && (!('accountName' in d) || isText(d.accountName, 60))
    && (!('momoQrDataUrl' in d) || isQrDataUrl(d.momoQrDataUrl))
    && d.createdAt is timestamp
    && d.updatedAt is timestamp;
}

// Giữ nguyên match /friends/{friendId} cho frontend PR-A đọc/ghi, VÀ mở thêm ngăn mirror mới:
match /users/{uid}/friends/{friendId} {
  // Chỉ admin được đọc hoặc xóa bản ghi dư khi đồng bộ mirror trong đúng ngăn UID của mình.
  allow read, delete: if isAdmin() && request.auth.uid == uid;
  // Chỉ admin được tạo mới hoặc ghi đè hồ sơ bạn bè vào ngăn UID của mình với timestamp gốc hợp lệ.
  allow create, update: if isAdmin() && request.auth.uid == uid
    && d_validFriendBridge(request.resource.data);
}

match /trips/{tripId} {
  allow get: if true;
  allow list: if isAdmin();

  // Admin tạo chuyến mới: nếu có gửi ownerUid thì bắt buộc phải bằng đúng UID của admin (A3).
  allow create: if isAdmin()
    && tripId.matches('^[a-z0-9]{10}$')
    && validTrip(request.resource.data)
    && (!('ownerUid' in request.resource.data) || request.resource.data.ownerUid == request.auth.uid)
    && request.resource.data.createdAt == request.time;

  // Admin cập nhật chuyến: (1) sửa bình thường giữ bất biến ownerUid đã có, HOẶC (2) gắn ownerUid lần đầu bảo toàn updatedAt (A4).
  allow update: if isAdmin() && (
    (validTrip(request.resource.data)
      && request.resource.data.createdAt == resource.data.createdAt
      && request.resource.data.get('ownerUid', request.auth.uid) == request.auth.uid
      && (!('ownerUid' in resource.data)
          || ('ownerUid' in request.resource.data && request.resource.data.ownerUid == resource.data.ownerUid)))
    ||
    (!('ownerUid' in resource.data)
      && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['ownerUid'])
      && request.resource.data.ownerUid == request.auth.uid)
  );

  allow delete: if isAdmin();
  // ... subcollections expenses, payments, memberQrs giữ nguyên như hiện tại trong PR-A ...
}
```

### 5.2. Bản 2: Multi-User Rules chính thức (Triển khai từ PR-B trở đi)

```javascript
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {

    // ---------- helpers ----------

    // Chỉ chấp nhận người dùng đã đăng nhập VÀ đã xác thực email.
    function isVerifiedUser() {
      return request.auth != null && request.auth.token.email_verified == true;
    }

    // Kiểm tra người gọi có phải chủ sở hữu của document chuyến đi t hay không.
    function isTripOwner(t) {
      return isVerifiedUser() && t.get('ownerUid', null) == request.auth.uid;
    }

    function tripPath(tripId) { return /databases/$(db)/documents/trips/$(tripId); }
    function tripExists(tripId) { return exists(tripPath(tripId)); }
    function trip(tripId) { return get(tripPath(tripId)).data; }

    function isMoney(v)        { return v is int && v >= 1 && v <= 1000000000; }
    function isText(v, max)    { return v is string && v.size() >= 1 && v.size() <= max; }
    function isOptText(v, max) { return v is string && v.size() <= max; }
    function isDate(v)         { return v is string && v.matches('^[0-9]{4}-[0-9]{2}-[0-9]{2}$'); }
    function isQrDataUrl(v) {
      return v is string && v.size() <= 100000
        && v.matches('^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$');
    }
    function exactKeys(d, keys) { return d.keys().hasOnly(keys) && d.keys().hasAll(keys); }

    // ---------- validators ----------

    function validTrip(d) {
      return d.keys().hasOnly(['ownerUid','name','startDate','endDate','members','memberIds',
                               'allowGuestExpenses','locked','createdAt','updatedAt'])
        && d.keys().hasAll(['ownerUid','name','members','memberIds','allowGuestExpenses','locked',
                            'createdAt','updatedAt'])
        && isText(d.ownerUid, 128)
        && isText(d.name, 100)
        && (!('startDate' in d) || isDate(d.startDate))
        && (!('endDate' in d) || isDate(d.endDate))
        && d.members is list && d.members.size() >= 2 && d.members.size() <= 20
        && d.memberIds is list && d.memberIds.size() == d.members.size()
        && d.allowGuestExpenses is bool && d.locked is bool
        && d.updatedAt == request.time;
    }

    function validExpense(d, t) {
      return exactKeys(d, ['name','amount','payerId','participantIds','fixedAmounts',
                           'note','date','createdBy','createdAt','updatedAt'])
        && isText(d.name, 100)
        && isMoney(d.amount)
        && d.payerId in t.memberIds
        && d.participantIds is list
        && d.participantIds.size() >= 1 && d.participantIds.size() <= 20
        && d.participantIds.hasOnly(t.memberIds)
        && d.fixedAmounts is map
        && d.fixedAmounts.keys().hasOnly(d.participantIds)
        && isOptText(d.note, 200)
        && isDate(d.date)
        && d.updatedAt == request.time;
    }

    function validPayment(d, t) {
      return exactKeys(d, ['fromId','toId','amount','note','markedBy','paidAt'])
        && d.fromId in t.memberIds && d.toId in t.memberIds && d.fromId != d.toId
        && isMoney(d.amount)
        && isOptText(d.note, 120)
        && d.paidAt == request.time;
    }

    function validFriend(d) {
      return d.keys().hasOnly(['name','bankBin','bankShortName','accountNo','accountName',
                               'momoQrDataUrl','createdAt','updatedAt'])
        && d.keys().hasAll(['name','createdAt','updatedAt'])
        && isText(d.name, 40)
        && (!('bankBin' in d) || (d.bankBin is string && d.bankBin.matches('^[0-9]{6}$')))
        && (!('bankShortName' in d) || isText(d.bankShortName, 30))
        && (!('accountNo' in d) || isText(d.accountNo, 25))
        && (!('accountName' in d) || isText(d.accountName, 60))
        && (!('momoQrDataUrl' in d) || isQrDataUrl(d.momoQrDataUrl))
        && d.updatedAt == request.time;
    }

    // ---------- collections ----------

    // Ngăn danh bạ riêng biệt cho từng người dùng đã xác thực email.
    match /users/{uid}/friends/{friendId} {
      allow read, delete: if isVerifiedUser() && request.auth.uid == uid;
      allow create: if isVerifiedUser() && request.auth.uid == uid
        && validFriend(request.resource.data)
        && request.resource.data.createdAt == request.time;
      allow update: if isVerifiedUser() && request.auth.uid == uid
        && validFriend(request.resource.data)
        && request.resource.data.createdAt == resource.data.createdAt;
    }

    match /trips/{tripId} {
      // Ai biết mã tripId 10 ký tự đều mở xem được chuyến đi.
      allow get: if true;
      // Dùng truy cập trường trực tiếp `resource.data.ownerUid` để bộ phân tích query tĩnh của Firestore
      // chứng minh được mệnh đề `where('ownerUid', '==', uid)` luôn hợp lệ.
      allow list: if isVerifiedUser() && resource.data.ownerUid == request.auth.uid;
      // Người dùng đã xác thực email tự tạo chuyến đi mới do chính họ sở hữu.
      allow create: if isVerifiedUser()
        && tripId.matches('^[a-z0-9]{10}$')
        && validTrip(request.resource.data)
        && request.resource.data.ownerUid == request.auth.uid
        && request.resource.data.createdAt == request.time;
      // Chỉ chủ chuyến được cập nhật và tuyệt đối không được thay đổi ownerUid hay createdAt.
      allow update: if isTripOwner(resource.data)
        && validTrip(request.resource.data)
        && request.resource.data.ownerUid == resource.data.ownerUid
        && request.resource.data.createdAt == resource.data.createdAt;
      // Chỉ chủ chuyến được xóa chuyến đi.
      allow delete: if isTripOwner(resource.data);

      match /expenses/{expenseId} {
        allow read: if tripExists(tripId);

        allow create: if tripExists(tripId)
          && validExpense(request.resource.data, trip(tripId))
          && request.resource.data.createdAt == request.time
          && ( (isTripOwner(trip(tripId)) && request.resource.data.createdBy == 'admin')
            || (trip(tripId).allowGuestExpenses && !trip(tripId).locked
                && request.resource.data.createdBy == 'guest') );

        allow update: if tripExists(tripId)
          && validExpense(request.resource.data, trip(tripId))
          && request.resource.data.createdAt == resource.data.createdAt
          && request.resource.data.createdBy == resource.data.createdBy
          && ( isTripOwner(trip(tripId))
            || (trip(tripId).allowGuestExpenses && !trip(tripId).locked
                && resource.data.createdBy == 'guest') );

        allow delete: if tripExists(tripId)
          && ( isTripOwner(trip(tripId))
            || (trip(tripId).allowGuestExpenses && !trip(tripId).locked
                && resource.data.createdBy == 'guest') );
      }

      match /payments/{paymentId} {
        allow read: if tripExists(tripId);

        allow create: if tripExists(tripId)
          && validPayment(request.resource.data, trip(tripId))
          && ( (isTripOwner(trip(tripId)) && request.resource.data.markedBy == 'admin')
            || (!trip(tripId).locked && request.resource.data.markedBy == 'guest') );

        allow update: if false;

        allow delete: if tripExists(tripId)
          && ( isTripOwner(trip(tripId))
            || (!trip(tripId).locked && resource.data.markedBy == 'guest') );
      }

      match /memberQrs/{memberId} {
        allow read: if tripExists(tripId);
        // Dùng existsAfter/getAfter để createTrip ghi trip mới và memberQrs trong cùng một writeBatch nguyên tử.
        allow create, update: if existsAfter(tripPath(tripId))
          && isTripOwner(getAfter(tripPath(tripId)).data)
          && memberId in getAfter(tripPath(tripId)).data.memberIds
          && exactKeys(request.resource.data, ['dataUrl','updatedAt'])
          && isQrDataUrl(request.resource.data.dataUrl)
          && request.resource.data.updatedAt == request.time;
        allow delete: if tripExists(tripId) && isTripOwner(trip(tripId));
      }
    }

    match /{document=**} {
      allow read, write: if false;
    }
  }
}
```

---

## 6. Định tuyến, Giao diện (UI/UX) & Xử lý Tình huống Biên (PR-B & PR-C)

### 6.1. Định tuyến, Redirect `/admin/*` & Bảo vệ `?next=` (`B4`, `B5`)
- **Giữ nguyên tên file component** (`AdminLogin.tsx`, `AdminTrips.tsx`, `AdminTripEdit.tsx`, `AdminFriends.tsx`, `AdminGuard.tsx`) để git diff gọn nhẹ.
- **Route chính thức từ PR-B**:
  - `/login` → `AdminLogin`
  - `/trips` → `AdminTrips` (bảo vệ bởi `AdminGuard`)
  - `/trips/new`, `/trips/:tripId` → `AdminTripEdit` (bảo vệ bởi `AdminGuard`)
  - `/friends` → `AdminFriends` (bảo vệ bởi `AdminGuard`)
- **Component `<LegacyAdminRedirect />` cho `/admin` và `/admin/*` trong React Router v7 (`B4`)**:
  - Vì `<Navigate to="/trips/:tripId" />` không tự nội suy tham số động, viết một component nhỏ đọc `useLocation()`: nếu `pathname === '/admin'` hoặc `'/admin/'` thì dẫn sang `'/login'`, còn `/admin/<phần-còn-lại>` đổi thành `/<phần-còn-lại>`, **giữ nguyên `location.search`** và dùng `replace`.
  - Đồng thời cập nhật toàn bộ đường dẫn điều hướng nội bộ (kiểm tra bằng `grep '/admin'`) trong `AdminGuard.tsx`, `AdminLogin.tsx`, `AdminTripEdit.tsx`, `AdminTrips.tsx`, `AdminFriends.tsx`, `HomePage.tsx`, `TripPage.tsx` sang đường dẫn mới.
- **Tham số chuyển hướng sau đăng nhập `?next=` (`B5`)**:
  - Hàm thuần `sanitizeNextPath(raw: string | null): string` chỉ chấp nhận chuỗi bắt đầu bằng `'/'` và **không** bắt đầu bằng `'//'` (mặc định trả về `'/trips'` nếu rỗng hoặc không hợp lệ — chống Open Redirect).
  - Khi người dùng chưa `verified` truy cập vào route bảo vệ (vd: `/trips/abc1234567`), `AdminGuard` chuyển hướng tới `/login?next=<encodeURIComponent(pathname + search)>`. Sau khi `verified`, `AdminLogin` điều hướng về `sanitizeNextPath(searchParams.get('next'))`.

### 6.2. Trải nghiệm Đăng nhập, Trạng thái `unverified` & WebView Zalo/Messenger (`B3`, `B6`)
- **Xử lý trạng thái `unverified` ngay từ PR-B (`B3`)**:
  - Ở PR-B (khi chỉ mới bật Google Sign-In, chưa có UI Email/Password), nếu có tài khoản Google trả về `claims.email_verified !== true`, trang `/login` hiển thị thẻ cảnh báo *"Tài khoản này chưa xác thực email"* kèm email đang đăng nhập và nút **Đăng xuất** (tuyệt đối không để màn hình trắng hay vòng lặp redirect `/trips` ↔ `/login`).
  - Sang PR-C: mở rộng thẻ `unverified` thành màn hình chờ xác thực đầy đủ (*"Tôi đã xác thực email — Tiếp tục"*, *"Gửi lại email xác thực"* có cooldown 60s, *"Đăng xuất"*).
- **Nhận diện trình duyệt nhúng Zalo/Messenger (`B6`)**:
  - Ở **PR-B** (chưa có Email/Password): khi `isEmbeddedWebView(navigator.userAgent)` là `true`, cả trang `/login` lẫn khu vực link dành cho chủ chuyến ở chân trang `/t/:tripId` hiển thị hướng dẫn mở bằng trình duyệt ngoài kèm nút **"Copy link, mở bằng Safari/Chrome"** thay cho nút đăng nhập Google (vốn bị chặn bởi `disallowed_useragent`).
  - Ở **PR-C** (đã có Email/Password): trên `/login` trong WebView, form Email/Password vẫn dùng được bình thường, chỉ thay phần nút Google bên dưới bằng cảnh báo + nút Copy link mở Safari/Chrome.

### 6.3. Các tình huống biên trên Trang Chuyến đi & Khi Đăng xuất (`B7`)
1. **Chủ chuyến mở link `/t/:tripId` từ trong Zalo**:
   - Khi `!isTripOwner`, ở cuối `TripPage` hiển thị liên kết nhỏ: nếu là trình duyệt thường hiện *"Bạn là người tạo chuyến này? Đăng nhập"* dẫn tới `/login?next=/t/${trip.id}`; nếu đang trong WebView ở PR-B thì hiện nút *"Bạn là người tạo chuyến? Copy link mở bằng Safari/Chrome"*.
2. **Người dùng A đang đăng nhập, mở link `/t/<tripB>` của bạn là B**:
   - `isTripOwner = auth.status === 'verified' && trip.ownerUid === auth.user.uid` → bằng `false`. A tham gia chuyến của B như khách bình thường mà không cần đăng xuất.
3. **Người dùng B mở thẳng URL sửa chuyến `/trips/<tripA>` của A**:
   - `AdminTripEdit` kiểm tra `trip.ownerUid !== user.uid` và hiện cảnh báo không có quyền chỉnh sửa kèm nút chuyển sang `/t/<tripA>`.
4. **Đăng xuất & Đánh đổi Offline Cache (`B7`)**:
   - Khi bấm Đăng xuất: luôn chạy `Promise.race([waitForPendingWrites(db), timeout(2500)])` **bất kể `navigator.onLine` báo gì** (vì `navigator.onLine` trên di động có thể báo dương tính giả khi mất mạng thực tế).
   - Nếu hết 2.5 giây timeout mà vẫn còn thao tác ghi chờ đồng bộ (`hasPendingWrites()`), hiển thị xác nhận với người dùng trước khi thực sự gọi `firebaseSignOut(auth)` (cho phép người dùng hủy đăng xuất để giữ phiên chờ có mạng, hoặc chấp nhận đăng xuất ngay).
   - **Đánh đổi được ghi nhận rõ**: **Không** gọi `terminate(db)` hay `clearIndexedDbPersistence(db)`. Dữ liệu cache IndexedDB của tài khoản trước vẫn còn lưu cục bộ trên thiết bị (nhưng các listener UI của tài khoản mới chỉ truy vấn theo `uid` mới nên không hiển thị lẫn). Đánh đổi này là phù hợp với ứng dụng dùng trên điện thoại cá nhân nhằm bảo toàn cache xem offline `/t/:tripId` và không xóa mất các ghi nhận đang xếp hàng.

---

## 7. Chiến lược Triển khai 3 PR & Runbook Golive / Rollback (`A2`, `A5`, `B8`)

### PR-A: Bridge Rules + Đồng bộ Mirror trong App (Zero-Key, Không đổi UX người dùng)
1. Cập nhật `firestore.rules` sang **Bridge Rules** (§5.1) và viết đủ bộ test rules **A6**.
2. Cập nhật `createTrip` ghi `ownerUid` của admin ngay khi tạo chuyến mới (**A3**).
3. Thêm `src/data/migration.ts` thực hiện đồng bộ lũy đẳng:
   - Dùng `updateDoc(doc(db, 'trips', id), { ownerUid })` gắn `ownerUid` cho mọi chuyến chưa có trường này (bảo toàn `updatedAt` — **A4**).
   - Đồng bộ **mirror** `/friends` → `users/{adminUid}/friends`: `set` ghi đè mọi doc từ `/friends/{id}` sang `users/{adminUid}/friends/{id}` giữ nguyên `Timestamp` gốc (`createdAt`, `updatedAt` — **A1**), và xóa mọi doc ở `users/{adminUid}/friends` không còn nằm trong `/friends` (**A2**).
   - Chạy hậu kiểm đọc lại dữ liệu, trả về số chuyến thiếu `ownerUid` và số lượng bạn bè hai bên (**A5**).
4. Trên `AdminTrips.tsx` (chỉ admin truy cập được): hiển thị hộp thao tác đồng bộ kèm bảng kết quả hậu kiểm rõ ràng (**A5**). Giữ nguyên việc đọc/ghi danh bạ ở `/friends` cũ trong suốt PR-A.
5. **Runbook Golive PR-A**:
   - Chạy `npm run deploy:rules` để đưa Bridge Rules lên `trip-split-4da89`.
   - Merge PR-A → chờ Cloudflare Workers deploy xong → đăng nhập `/admin/trips` bấm nút đồng bộ → xác nhận hậu kiểm báo `0` chuyến thiếu `ownerUid` và số bạn bè hai bên khớp nhau.
   - Ghi nhận commit `firestore.rules` của PR-A làm **Đích Rollback chuẩn**.

### PR-B: Mở Multi-Organizer với Google Sign-In (`ownerUid` + `users/{uid}/friends`)
1. Xóa file `src/data/migration.ts` và hộp đồng bộ tạm trên `AdminTrips.tsx` (**B8**).
2. Chuyển `firestore.rules` sang **Multi-User Rules** chính thức (§5.2).
3. Nâng cấp `auth.ts` (**B1**), `trips.ts` & `friends.ts` (**B2**), hệ thống route + redirect `/admin/*` (**B4**, **B5**), trạng thái `unverified` tối thiểu (**B3**), xử lý WebView Zalo/Messenger (**B6**) và luồng đăng xuất an toàn (**B7**).
4. **Runbook Golive & Rollback PR-B (`B8`)**:
   - **Bước bắt buộc ngay trước khi deploy PR-B**: mở bản Production hiện tại (đang chạy PR-A Bridge Rules), **bấm nút đồng bộ mirror lần cuối cùng** và xác nhận kết quả hậu kiểm báo **`0` chuyến thiếu `ownerUid`** + **số bạn bè hai bên khớp tuyệt đối** (vì sau khi lên rules PR-B sẽ không còn truy vấn được chuyến thiếu `ownerUid` hay `/friends` gốc nữa).
   - Chạy `npm run deploy:rules` *(chấp nhận cửa sổ ~1–2 phút trang admin cũ báo lỗi đọc danh sách trong lúc chờ Cloudflare build xong; trang khách `/t/<tripId>` không bị ảnh hưởng)*.
   - Merge PR-B → kiểm tra tài khoản chủ cũ thấy đủ chuyến đi & danh bạ; thử đăng nhập bằng tài khoản Google thứ 2 tạo chuyến riêng.
   - **Giữ nguyên** collection `/friends` cũ trên Firestore và biến `VITE_ADMIN_UID` trên Cloudflare ít nhất 2 tuần.
   - **Phạm vi khi phải Rollback PR-B về PR-A**:
     - Rollback bản build trên Cloudflare + deploy lại Bridge Rules của commit PR-A.
     - Toàn bộ chuyến đi của chủ dự án (cả cũ lẫn mới tạo ở PR-B) đọc/sửa/khóa sổ bình thường 100%.
     - Các chuyến do người dùng khác đã tạo trong thời gian chạy PR-B **vẫn mở xem và ghi nhận chi tiêu/thanh toán qua link khách `/t/<tripId>` bình thường**, nhưng người tạo chuyến đó tạm thời không mở được màn hình sửa chuyến cho tới khi lên lại bản đa người dùng.
     - Những người bạn mới thêm vào `users/{uid}/friends` trong thời gian chạy PR-B sẽ không hiện ở danh bạ `/friends` cũ của PR-A (nhưng vẫn còn nguyên trong `users/{uid}/friends`).

### PR-C: Đăng ký / Đăng nhập Email + Mật khẩu, Xác thực Email & Quên mật khẩu
1. Không đổi `firestore.rules`.
2. Bổ sung Email/Password auth, `refreshEmailVerification`, fallback `actionCodeSettings` cho Preview URL và toàn bộ bảng dịch lỗi (§4.3, §4.4).
3. Hoàn thiện UI `Tabs` *Đăng nhập / Đăng ký*, *Quên mật khẩu*, màn hình *Chờ xác thực email* đầy đủ (§6.2).
4. Xóa `VITE_ADMIN_UID` khỏi `scripts/build-env-guard.ts` và `.env.example`; cập nhật `DESIGN.md`, `AGENTS.md`, `docs/DEPLOY.md`.

---

## 8. Kế hoạch Kiểm thử Bắt buộc

### 8.1. Kiểm thử PR-A (`A6`)
- **`tests/rules/firestore.rules.test.ts`**:
  1. Gắn `ownerUid` lần đầu cho chuyến chưa có `ownerUid`, giữ nguyên `updatedAt` → **PASS**.
  2. Gắn `ownerUid` lần 2 trên chuyến đã có `ownerUid` → **FAIL**.
  3. Gắn `ownerUid` của UID khác (`!= request.auth.uid`) → **FAIL**.
  4. Gắn `ownerUid` kèm đổi trường khác (`locked`, `name`...) không qua luồng sửa hợp lệ → **FAIL**.
  5. Sửa chuyến đã có `ownerUid` bằng payload `updateTrip` chuẩn (giữ nguyên `ownerUid`, `updatedAt == request.time`) → **PASS**; cố đổi hoặc xóa `ownerUid` khi sửa → **FAIL**.
  6. Tạo chuyến mới có `ownerUid == request.auth.uid` → **PASS**; tạo chuyến có `ownerUid` của người khác → **FAIL**.
  7. Mirror friend vào `users/{adminUid}/friends/{id}` giữ nguyên `createdAt`/`updatedAt` gốc (tạo mới, ghi đè, xóa) → **PASS**.
  8. Tài khoản khác hoặc khách đọc/ghi/xóa `users/{adminUid}/friends` → **FAIL**.
  9. Toàn bộ bộ kiểm thử quyền khách & schema hiện có vẫn xanh 100%.
- **`tests/data/data.test.ts` & `src/pages/AdminTrips.test.tsx`**:
  - Kiểm thử tích hợp `syncLegacyDataForAdmin` trên Emulator: giữ nguyên `updatedAt` của trip, mirror thêm/sửa/xóa bạn bè khớp 1-1 và lũy đẳng khi chạy lặp lại.
  - Kiểm thử giao diện hộp đồng bộ và hiển thị hậu kiểm trên `AdminTrips`.

### 8.2. Kiểm thử PR-B & PR-C
- Unit test `auth.test.ts` bao phủ nhánh `getIdTokenResult()` thành công và **nhánh reject fallback sang `user.emailVerified`** (**B1**), `sanitizeNextPath` (**B5**), `isEmbeddedWebView` (**B6**) và bảng lỗi Auth.
- Rules test cho Multi-User Rules: chặn `email_verified: false`, `allow list` có/không có `where('ownerUid', '==', uid)`, cách ly hoàn toàn Alice ↔ Bob.
- Component tests cho `/login` (gồm trạng thái `unverified` ở PR-B và form đầy đủ ở PR-C), redirect `/admin/*` giữ `search`, và quyền `isTripOwner` trên `TripPage` / `AdminTripEdit`.
