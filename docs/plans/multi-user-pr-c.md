# Multi-Organizer PR-C (Email/Password Auth, Email Verification & Cleanup) Implementation Plan

> **For agentic workers:** Triển khai tuần tự từng bước theo chu trình TDD. Đánh dấu `[x]` ngay sau khi hoàn tất mỗi bước. **TUYỆT ĐỐI KHÔNG chạy `git commit`, `git push`, `git reset`, `git checkout` làm mất thay đổi, `npm run deploy:rules`, hay chạm vào môi trường Production.** **KHÔNG sửa `firestore.rules`.**

**Goal:** Bổ sung đăng ký/đăng nhập **Email + Mật khẩu**, luồng **xác thực email bắt buộc** (nút kiểm tra lại, gửi lại có cooldown 60 giây, tự động kiểm tra qua `document.visibilitychange` throttle 3 giây trên điện thoại, nhắc kiểm tra mục Spam/Quảng cáo), **Quên mật khẩu**, cơ chế fallback `actionCodeSettings` khi gặp `auth/unauthorized-continue-uri` trên PR preview URL, cập nhật trải nghiệm WebView Zalo/Messenger trên `/login` và `/t/:tripId`, dọn `VITE_ADMIN_UID` khỏi env guard & `.env.example`, đồng thời cập nhật đồng bộ `docs/DEPLOY.md`, `DESIGN.md`, `AGENTS.md`. **Không thay đổi `firestore.rules`.**

**Architecture:** Mở rộng `src/data/auth.ts` với các hàm thuần kiểm thử độc lập (`sendEmailActionWithFallback`, `refreshUserEmailVerification`) và các wrapper Firebase Auth (`signInWithEmail`, `signUpWithEmail`, `resendVerificationEmail`, `sendPasswordReset`, `refreshEmailVerification`). Tại `AdminLogin` (`/login`), bổ sung `Tabs` *Đăng nhập / Đăng ký* và giao diện *Quên mật khẩu* dùng các component shadcn/ui sẵn có (`Tabs`, `Input`, `Label`, `Separator`, `Alert`, `Button`, `Card`), giữ nguyên hoạt động Email/Password trong WebView Zalo/Messenger và chỉ thay nút Google bằng cảnh báo mở Safari/Chrome. Mở rộng trạng thái `unverified` từ bản tối thiểu của PR-B thành màn hình chờ xác thực đầy đủ, tự động kiểm tra lại khi người dùng quay từ app Mail về trình duyệt. Cuối cùng dọn `VITE_ADMIN_UID` khỏi `scripts/build-env-guard.ts` và `.env.example`, giữ nguyên `firestore.rules`.

**Tech Stack:** React 19, React Router v7, TypeScript (strict), Vite, Firebase Modular JS SDK (`firebase/auth`), shadcn/ui (`tabs`, `input`, `label`, `separator`, `alert`, `button`, `card`, `skeleton`, `sonner`), Vitest, `@testing-library/react`.

**Spec:** `docs/multi-user-auth-design.md` (v3 — đặc biệt §4.2 mục 2 & 4, §4.3, §4.4, §6.2, §6.3, §7 PR-C, §8.2).

## Global Constraints

- **Không chạy git ghi lịch sử / không deploy:** Không chạy `git commit`, `git push`, `git reset`, `git checkout` làm mất thay đổi, `firebase deploy`, `npm run deploy:rules`.
- **Không sửa `firestore.rules`:** Toàn bộ rules Multi-User đã hoàn thiện và deploy ở PR-B; PR-C chỉ thay đổi tầng Auth client, UI, env guard và tài liệu.
- **Không thêm dependency mới:** Tái sử dụng hoàn toàn các UI primitives đã có trong `src/components/ui/`.
- **Không đổi tên file `Admin*.tsx`:** Giữ nguyên `src/pages/AdminLogin.tsx` và các file `Admin*.tsx`.
- **Ngôn ngữ tài liệu mã nguồn (`AGENTS.md`):** Header tiếng Việt đầu file, TSDoc tiếng Việt (`@param`, `@returns`, `@throws`) trên mọi symbol và field export mới/sửa, comment tiếng Việt giải thích *tại sao* cho các edge case (race condition `reload()` → `getIdToken(true)`, fallback `auth/unauthorized-continue-uri`, throttle `visibilitychange`, cooldown 60s), tên test bằng tiếng Việt.

## Review Focus

1. **Chống race condition khi xác thực email (`refreshEmailVerification` — §4.2 #2):** Bắt buộc gọi `await user.reload()`, kiểm tra `user.emailVerified === true`, rồi mới gọi `await user.getIdToken(true)` để ép Firebase phát lại `onIdTokenChanged` với JWT mới mang `claims.email_verified === true`. Nếu bỏ qua `getIdToken(true)`, `useAuth()` vẫn đọc claim cũ là `false`.
2. **Fallback `actionCodeSettings` trên Preview URL (`sendEmailActionWithFallback` — §4.3 #2):** Luôn truyền `{ url: `${window.location.origin}/login` }` khi gửi email xác thực hoặc reset mật khẩu; nếu Firebase ném `auth/unauthorized-continue-uri` (xảy ra trên PR preview `<hash>-trip-split...workers.dev` do Firebase không hỗ trợ wildcard), tự động gọi lại hành động đó **không kèm `actionCodeSettings`**. Không nuốt các lỗi khác (`auth/too-many-requests`, `auth/quota-exceeded`, `auth/network-request-failed`).
3. **Tạo tài khoản xong nhưng lỗi gửi email xác thực (`signUpWithEmail`):** `createUserWithEmailAndPassword` tự đăng nhập người dùng ở trạng thái `unverified`. Nếu bước gọi `sendEmailActionWithFallback` ngay sau đó thất bại (vd. chạm hạn mức `auth/quota-exceeded` hoặc rớt mạng), phải trả về `{ verificationEmailSent: false, verificationErrorMessage }` để UI cảnh báo rõ thay vì ném lỗi chung khiến người dùng tưởng tài khoản chưa được tạo.
4. **Tự kiểm tra khi quay lại trình duyệt trên màn hình `unverified` (`document.visibilitychange` — §4.2 #4):** Lắng nghe `visibilitychange` khi `document.visibilityState === 'visible'`, throttle tối thiểu 3.000 ms giữa các lần tự kiểm tra và chống gọi chồng chéo khi đang kiểm tra. Khi chạy ngầm không bật toast lỗi gây phiền nếu mạng chập chờn.
5. **WebView Zalo/Messenger ở PR-C (§6.2):** Trên `/login` trong WebView, form Email/Password (Đăng nhập, Đăng ký, Quên mật khẩu) **vẫn hiển thị và dùng bình thường**; chỉ thay phần nút *"Tiếp tục với Google"* bên dưới dấu phân cách bằng cảnh báo + nút *Copy link, mở bằng Safari/Chrome*. Ở chân trang `/t/:tripId` trong WebView, cung cấp **cả** liên kết `/login?next=...` (để chủ chuyến đăng nhập bằng Email/Mật khẩu) **lẫn** nút *Copy link, mở bằng Safari/Chrome* (nếu muốn đăng nhập Google).
6. **Dọn `VITE_ADMIN_UID` an toàn (PR-C #4):** Xóa `VITE_ADMIN_UID` khỏi `REQUIRED_PROD_ENV` trong `scripts/build-env-guard.ts`, cập nhật `scripts/build-env-guard.test.ts` (từ 6 lỗi xuống 5 lỗi khi thiếu env prod) và xóa khỏi `.env.example`. Không xóa `.env.local` / `.env.production.local` trên máy người dùng và ghi chú trong `docs/DEPLOY.md` về việc giữ biến trên Cloudflare ~2 tuần sau PR-B nếu cần đường rollback.

---

## Danh sách File Sửa trong PR-C (12 files)

- **Modify:** `src/data/auth.ts` — bổ sung interface `ReloadableAuthUser`, `SignUpResult`; hàm thuần kiểm thử được `sendEmailActionWithFallback`, `refreshUserEmailVerification`; các hàm Auth `signInWithEmail`, `signUpWithEmail`, `resendVerificationEmail`, `sendPasswordReset`, `refreshEmailVerification`.
- **Modify:** `src/data/auth.test.ts` — unit test cho `sendEmailActionWithFallback`, `refreshUserEmailVerification`, `signUpWithEmail` (cả nhánh gửi email thành công lẫn thất bại sau khi tạo user), `signInWithEmail`, `sendPasswordReset`, và rà soát đủ bảng lỗi `getAuthErrorMessage` (§4.4).
- **Modify:** `src/pages/AdminLogin.tsx` — giao diện `Tabs` *Đăng nhập / Đăng ký* (kiểm tra mật khẩu ≥ 6 ký tự, khớp mật khẩu xác nhận), chế độ *Quên mật khẩu* (hiện thông báo trung tính kèm nhắc mục Spam/Quảng cáo), nút Google (ẩn riêng khi ở WebView Zalo/Messenger nhưng vẫn giữ form Email/Password), và màn hình `unverified` đầy đủ (*"Tôi đã xác thực email — Tiếp tục"*, *"Gửi lại email xác thực"* cooldown 60s, *"Đăng xuất"*, ghi chú Spam, `visibilitychange` throttle 3s).
- **Modify:** `src/pages/AdminLogin.test.tsx` — test UI cho tab Đăng nhập/Đăng ký, validation client, Quên mật khẩu, WebView giữ form Email/Password và chỉ ẩn nút Google, màn hình `unverified` (bấm kiểm tra lại, cooldown 60s khi gửi lại, đăng xuất, `visibilitychange` throttle 3s).
- **Modify:** `src/pages/TripPage.tsx` — cập nhật chân trang WebView khi `!isTripOwner` để chủ chuyến vừa bấm vào `/login?next=...` (Email/Mật khẩu) vừa có nút *Copy link, mở bằng Safari/Chrome* (Google).
- **Modify:** `src/pages/TripPage.test.tsx` — cập nhật & bổ sung test chân trang WebView có cả link đăng nhập lẫn nút Copy link mở Safari/Chrome.
- **Modify:** `scripts/build-env-guard.ts` — xóa `VITE_ADMIN_UID` khỏi `REQUIRED_PROD_ENV`.
- **Modify:** `scripts/build-env-guard.test.ts` — cập nhật fixture & kỳ vọng test (5 biến bắt buộc khi build production).
- **Modify:** `.env.example` — xóa dòng `VITE_ADMIN_UID=`, giữ nguyên 4 biến Firebase + `VITE_USE_EMULATOR`.
- **Modify:** `docs/DEPLOY.md` — cập nhật mô hình 5 biến env (không còn `VITE_ADMIN_UID`), ghi chú Authorized domains không hỗ trợ wildcard `*.workers.dev` (preview PR chỉ test được Email/Password), cấu hình template email tiếng Việt (`vi`) trên Firebase Console và lưu ý giữ biến cũ khi trong cửa sổ rollback.
- **Modify:** `DESIGN.md` — đồng bộ mô tả Multi-Organizer (routes `/login`, `/trips`, `/friends`, Email/Password + Google, `ownerUid`, `users/{uid}/friends`, loại bỏ `VITE_ADMIN_UID`).
- **Modify:** `AGENTS.md` — cập nhật Access model (Multi-Organizer với Google + Email/Password bắt buộc `email_verified`) để khớp trạng thái code sau PR-C.

---

### Task 1: Mở rộng `src/data/auth.ts` cho Email/Password, Xác thực Email & Fallback `actionCodeSettings`

**Files:**
- Modify: `src/data/auth.ts`
- Modify: `src/data/auth.test.ts`

**Interfaces:**
- Consumes: `firebase/auth` (`createUserWithEmailAndPassword`, `signInWithEmailAndPassword`, `sendEmailVerification`, `sendPasswordResetEmail`, `ActionCodeSettings`).
- Produces (exports mới trong `src/data/auth.ts`):
  - `ReloadableAuthUser` (`{ emailVerified: boolean; reload: () => Promise<void>; getIdToken: (forceRefresh?: boolean) => Promise<string> }`)
  - `SignUpResult` (`{ verificationEmailSent: boolean; verificationErrorMessage?: string }`)
  - `sendEmailActionWithFallback(sendFn, continueUrl): Promise<void>` — truyền `{ url: continueUrl }`, bắt riêng `auth/unauthorized-continue-uri` để gọi lại không truyền `ActionCodeSettings`.
  - `refreshUserEmailVerification(user: ReloadableAuthUser | null): Promise<boolean>` — gọi `reload()`, trả `false` nếu `!user.emailVerified`, ngược lại gọi `getIdToken(true)` và trả `true`.
  - `signInWithEmail(email: string, password: string): Promise<void>`
  - `signUpWithEmail(email: string, password: string): Promise<SignUpResult>`
  - `resendVerificationEmail(): Promise<void>`
  - `sendPasswordReset(email: string): Promise<void>`
  - `refreshEmailVerification(): Promise<boolean>`

- [x] **Step 1: Viết các unit test thất bại (Red) trong `src/data/auth.test.ts`**

Bổ sung các `describe` vào `src/data/auth.test.ts`:
1. `describe('sendEmailActionWithFallback')`:
   - Gọi `sendFn` với `{ url: continueUrl }` khi thành công ngay lần đầu (không gọi lần 2).
   - Khi lần gọi đầu ném `{ code: 'auth/unauthorized-continue-uri' }`, tự động gọi lại `sendFn` lần 2 không truyền `actionCodeSettings` (`undefined`).
   - Khi ném mã lỗi khác (vd. `auth/quota-exceeded` hoặc `auth/too-many-requests`), ném lại nguyên lỗi đó và không fallback.
2. `describe('refreshUserEmailVerification')`:
   - Trả về `false` ngay khi `user === null`.
   - Gọi `reload()`; nếu `emailVerified` vẫn `false` thì không gọi `getIdToken(true)` và trả `false`.
   - Gọi `reload()`; khi `emailVerified` thành `true` thì gọi `getIdToken(true)` theo đúng thứ tự và trả `true`.
3. `describe('getAuthErrorMessage')`:
   - Bổ sung kiểm chứng đủ các mã của luồng Email/Password trong `docs/multi-user-auth-design.md` §4.4 (`auth/invalid-credential`, `auth/wrong-password`, `auth/user-not-found`, `auth/email-already-in-use`, `auth/weak-password`, `auth/invalid-email`, `auth/too-many-requests`).
4. `describe('Email/Password auth wrappers')` (mock `firebase/auth` bằng `vi.mock` hoặc kiểm chứng logic `signUpWithEmail` khi `sendEmailVerification` lỗi):
   - `signUpWithEmail` tạo user xong và gửi email xác thực thành công → `{ verificationEmailSent: true }`.
   - `signUpWithEmail` tạo user thành công nhưng gửi email xác thực lỗi (vd. `auth/quota-exceeded`) → trả `{ verificationEmailSent: false, verificationErrorMessage: ... }` thay vì ném lỗi.

- [x] **Step 2: Chạy `npx vitest run src/data/auth.test.ts` để xác nhận các test mới FAIL**

Run: `npx vitest run src/data/auth.test.ts`
Expected: **FAIL** vì các export mới chưa tồn tại trong `src/data/auth.ts`.

- [x] **Step 3: Cài đặt các hàm Auth PR-C trong `src/data/auth.ts` theo `AGENTS.md`**

1. Thêm import `ActionCodeSettings`, `createUserWithEmailAndPassword`, `sendEmailVerification`, `sendPasswordResetEmail`, `signInWithEmailAndPassword` từ `'firebase/auth'`.
2. Khai báo `ReloadableAuthUser`, `SignUpResult` kèm TSDoc tiếng Việt đầy đủ cho interface và từng field.
3. Cài đặt `sendEmailActionWithFallback` và `refreshUserEmailVerification` (tách thuần để unit test không phụ thuộc mạng thật).
4. Cài đặt `buildLoginContinueUrl()` (lấy `${window.location.origin}/login` khi có `window`, làm `continueUrl` cho email).
5. Cài đặt `signInWithEmail`, `signUpWithEmail`, `resendVerificationEmail`, `sendPasswordReset`, `refreshEmailVerification` với TSDoc `@param`, `@returns`, `@throws` đầy đủ bằng tiếng Việt.

- [x] **Step 4: Chạy lại `npx vitest run src/data/auth.test.ts` để xác nhận PASS**

Run: `npx vitest run src/data/auth.test.ts`
Expected: Toàn bộ test trong `src/data/auth.test.ts` **PASS**.

---

### Task 2: Giao diện `AdminLogin` (`/login`) đầy đủ & WebView Footer trên `TripPage`

**Files:**
- Modify: `src/pages/AdminLogin.tsx`
- Modify: `src/pages/AdminLogin.test.tsx`
- Modify: `src/pages/TripPage.tsx`
- Modify: `src/pages/TripPage.test.tsx`

**Interfaces:**
- Consumes (`AdminLogin.tsx`): `useAuth`, `signInWithGoogle`, `signInWithEmail`, `signUpWithEmail`, `resendVerificationEmail`, `sendPasswordReset`, `refreshEmailVerification`, `signOut`, `getAuthErrorMessage` từ `@/data/auth`; các UI component `Tabs`, `TabsList`, `TabsTrigger`, `TabsContent`, `Input`, `Label`, `Separator`, `Alert`, `Button`, `Card` từ `@/components/ui/*`.
- Produces:
  - `AdminLogin` xử lý đủ 4 trạng thái `loading`, `signed-out`, `unverified`, `verified`:
    - `signed-out`: `Tabs` **Đăng nhập** / **Đăng ký** + liên kết **Quên mật khẩu?** (mở form gửi email reset + thông báo trung tính nhắc kiểm tra Thư rác/Quảng cáo); bên dưới dấu phân cách hiển thị nút **Tiếp tục với Google** trên trình duyệt thường hoặc cảnh báo + nút **Copy link, mở bằng Safari/Chrome** trong WebView (giữ nguyên form Email/Password dùng bình thường trong WebView — §6.2).
    - `unverified`: màn hình chờ xác thực email gồm địa chỉ email đang đăng nhập, nhắc kiểm tra hộp thư **Thư rác (Spam) / Quảng cáo**, nút **Tôi đã xác thực email — Tiếp tục** (`refreshEmailVerification()`), nút **Gửi lại email xác thực** (`resendVerificationEmail()` kèm đếm ngược cooldown 60 giây), nút **Đăng xuất**, và lắng nghe `document.visibilitychange` (throttle 3 giây) để tự gọi `refreshEmailVerification()` trên điện thoại (§4.2 #4).
  - `TripPage` (`TripLoadedView` footer khi `!isAdmin`): trong WebView hiển thị **cả** link `<Link to="/login?next=...">Bạn là người tạo chuyến? Đăng nhập bằng Email/Mật khẩu</Link>` lẫn nút **Copy link, mở bằng Safari/Chrome** (dành cho Google Sign-In).

- [x] **Step 1: Viết các component test thất bại (Red) trong `src/pages/AdminLogin.test.tsx` và `src/pages/TripPage.test.tsx`**

1. Trong `src/pages/AdminLogin.test.tsx`:
   - Cập nhật mock `@/data/auth` bao gồm `signInWithEmail`, `signUpWithEmail`, `resendVerificationEmail`, `sendPasswordReset`, `refreshEmailVerification`.
   - Test tab **Đăng nhập** bằng Email + Mật khẩu: gọi `signInWithEmail(email, password)` khi submit hợp lệ; hiển thị thông báo lỗi tiếng Việt từ `getAuthErrorMessage` nếu thất bại.
   - Test tab **Đăng ký**: chặn submit và báo lỗi rõ nếu mật khẩu < 6 ký tự hoặc mật khẩu xác nhận không khớp; gọi `signUpWithEmail(email, password)` khi hợp lệ và hiện cảnh báo nếu `verificationEmailSent === false`.
   - Test chế độ **Quên mật khẩu**: nhập email, gọi `sendPasswordReset(email)`, hiển thị xác nhận trung tính kèm lưu ý kiểm tra Thư rác/Quảng cáo và nút quay lại Đăng nhập.
   - Test WebView Zalo/Messenger ở PR-C (§6.2): **vẫn hiển thị form Email/Password** hoạt động bình thường, đồng thời ẩn nút Google và thay bằng cảnh báo + nút *Copy link, mở bằng Safari/Chrome*.
   - Test màn hình `unverified` đầy đủ:
     - Hiển thị email đang chờ xác thực và nhắc kiểm tra Thư rác (Spam) / Quảng cáo.
     - Bấm *Tôi đã xác thực email — Tiếp tục* gọi `refreshEmailVerification()`; nếu trả về `false` hiện nhắc chưa thấy xác thực.
     - Bấm *Gửi lại email xác thực* gọi `resendVerificationEmail()` và khóa nút với đếm ngược 60s.
     - Bấm *Đăng xuất* gọi `signOut()`.
     - Sự kiện `document.visibilitychange` về `'visible'` tự gọi `refreshEmailVerification()` và bị throttle 3 giây nếu kích hoạt liên tiếp trong 3s.
2. Trong `src/pages/TripPage.test.tsx`:
   - Cập nhật test WebView footer (§6.2): khi mở `/t/:tripId` trong WebView Zalo/Messenger, vừa có link tới `/login?next=%2Ft%2Ftrip123456` (đăng nhập Email/Mật khẩu) vừa có nút *Copy link, mở bằng Safari/Chrome*.

- [x] **Step 2: Chạy test component để xác nhận FAIL (Red)**

Run: `npx vitest run src/pages/AdminLogin.test.tsx src/pages/TripPage.test.tsx`
Expected: **FAIL** vì `AdminLogin.tsx` chưa có tab Email/Password / màn `unverified` đầy đủ và `TripPage.tsx` WebView footer chưa có link `/login?next=...`.

- [x] **Step 3: Cài đặt UI `AdminLogin.tsx` và cập nhật footer WebView trong `TripPage.tsx`**

1. Trong `src/pages/AdminLogin.tsx`:
   - Chỉnh tiêu đề/mô tả card phù hợp cho cả Email/Mật khẩu lẫn Google.
   - Cài đặt panel `signed-out` gồm: `Tabs` (`login` / `register`) + panel `forgot` chuyển đổi gọn; validate tối thiểu email rỗng, mật khẩu < 6 ký tự, mật khẩu nhập lại không khớp; hiển thị inline error rõ ràng (`Alert variant="destructive"`) bên cạnh toast; phần bên dưới `Separator` giữ nút Google ở trình duyệt thường và cảnh báo + nút Copy link trong WebView.
   - Cài đặt panel `unverified` đầy đủ với `cooldownSeconds` đếm ngược 60s (`useEffect` interval 1s dọn sạch khi unmount), `lastAutoCheckRef` throttle 3.000 ms cho `document.visibilitychange`, và nhắc mục Thư rác/Quảng cáo.
   - Cập nhật TSDoc tiếng Việt đầu file và trên component/hàm handler.
2. Trong `src/pages/TripPage.tsx`:
   - Ở footer khi `!isAdmin && inEmbeddedWebView`, giữ nút *Copy link, mở bằng Safari/Chrome* và bổ sung link `<Link to={...}>Bạn là người tạo chuyến này? Đăng nhập Email/Mật khẩu</Link>` trỏ tới `/login?next=${encodeURIComponent(\`/t/${trip.id}\`)}`.

- [x] **Step 4: Chạy lại `npx vitest run src/pages/AdminLogin.test.tsx src/pages/TripPage.test.tsx` để xác nhận PASS**

Run: `npx vitest run src/pages/AdminLogin.test.tsx src/pages/TripPage.test.tsx`
Expected: Toàn bộ test trong hai file **PASS**.

---

### Task 3: Dọn `VITE_ADMIN_UID` khỏi Build Env Guard & `.env.example`

**Files:**
- Modify: `scripts/build-env-guard.ts`
- Modify: `scripts/build-env-guard.test.ts`
- Modify: `.env.example`

- [x] **Step 1: Cập nhật `scripts/build-env-guard.test.ts` (Red)**

1. Xóa `VITE_ADMIN_UID` khỏi `PROD_ENV` trong `scripts/build-env-guard.test.ts`.
2. Cập nhật test `'chặn và liệt kê từng biến bắt buộc đang trống hoặc chỉ có khoảng trắng'` để kiểm tra `VITE_FIREBASE_API_KEY` và `VITE_FIREBASE_PROJECT_ID` (không còn `VITE_ADMIN_UID`).
3. Cập nhật test `'báo đủ mọi lỗi khi build bằng cấu hình .env.local của emulator'` kỳ vọng `toHaveLength(5)` (1 lỗi `VITE_USE_EMULATOR=true` + 4 biến Firebase).

- [x] **Step 2: Chạy `npx vitest run scripts/build-env-guard.test.ts` để xác nhận FAIL (Red)**

Run: `npx vitest run scripts/build-env-guard.test.ts`
Expected: **FAIL** vì `REQUIRED_PROD_ENV` vẫn còn `'VITE_ADMIN_UID'`.

- [x] **Step 3: Xóa `VITE_ADMIN_UID` khỏi `scripts/build-env-guard.ts` và `.env.example`**

1. Xóa `'VITE_ADMIN_UID'` khỏi `REQUIRED_PROD_ENV` trong `scripts/build-env-guard.ts`.
2. Xóa 2 dòng chú thích/khai báo `VITE_ADMIN_UID=` khỏi `.env.example`.

- [x] **Step 4: Chạy lại `npx vitest run scripts/build-env-guard.test.ts` để xác nhận PASS**

Run: `npx vitest run scripts/build-env-guard.test.ts`
Expected: Toàn bộ 6 tests trong `scripts/build-env-guard.test.ts` **PASS**.

---

### Task 4: Đồng bộ Tài liệu (`docs/DEPLOY.md`, `DESIGN.md`, `AGENTS.md`) & Kiểm chứng Toàn bộ Hệ thống

**Files:**
- Modify: `docs/DEPLOY.md`
- Modify: `DESIGN.md`
- Modify: `AGENTS.md`

- [x] **Step 1: Cập nhật `docs/DEPLOY.md`**

1. Mục 3 (Biến môi trường): cập nhật từ 6 biến xuống **5 biến** (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`, `VITE_USE_EMULATOR`); ghi chú lịch sử có thể giữ `VITE_ADMIN_UID` trên Cloudflare nếu đang trong cửa sổ rollback 2 tuần sau PR-B.
2. Mục 2 & 4 (Firebase Auth & Preview PR): ghi rõ **Authorized domains không hỗ trợ wildcard `*.workers.dev`**, nên domain Preview PR (`<hash>-trip-split...workers.dev`) chỉ kiểm thử được đăng nhập **Email/Mật khẩu** (Google Popup báo `auth/unauthorized-domain`), và ghi nhận cài đặt Firebase Console cho PR-C (bật provider **Email/Password**, đặt mẫu email Template language sang **Tiếng Việt (`vi`)**).

- [x] **Step 2: Cập nhật `DESIGN.md` và `AGENTS.md` để khớp thực tế kiến trúc Multi-Organizer**

1. Trong `DESIGN.md`:
   - Cập nhật Quyết định D6, mục 3, mục 5, mục 6 (`Friend` tại `users/{uid}/friends/{friendId}`, `Trip` có `ownerUid`), mục 7 (`isVerifiedUser()`, `isTripOwner()`, thiết lập Auth bật Google + Email/Password và mẫu email tiếng Việt), mục 9 (routes `/login`, `/trips`, `/trips/new`, `/trips/:tripId`, `/friends` + redirect `/admin/*`), mục 10 (`.env.example` bỏ `VITE_ADMIN_UID`), mục 12.2 (tổng quan test rules Multi-User).
   - Bảo toàn nguyên văn các công thức/ví dụ chia tiền mục 8 (`@example` trong `src/lib` đang tham chiếu các số liệu này).
2. Trong `AGENTS.md`:
   - Cập nhật mục `Access model` mô tả chính xác mô hình **Multi-Organizer** (Google Sign-In + Email/Password, bắt buộc `email_verified == true` trong `firestore.rules`, sở hữu chuyến qua `ownerUid` và danh bạ qua `users/{uid}/friends`, giữ nguyên vai trò khách `/t/<10-char>`).

- [x] **Step 3: Kiểm chứng `firestore.rules` không bị sửa và chạy đủ bộ lệnh kiểm tra**

1. Kiểm tra `git diff -- firestore.rules` rỗng (không sửa rules ở PR-C).
2. Chạy lần lượt toàn bộ bộ kiểm tra (PowerShell):
   - `npm run typecheck`
   - `npm run lint`
   - `npm test`
   - `npm run test:rules`
   - `$env:SKIP_ENV_GUARD='1'; npm run build`
3. Xác nhận 100% pass (không có test fail hoặc skip ngoài ý muốn) và rà soát `git status --short` trước khi báo cáo kết quả cho người dùng tự review và commit.
