# TripSplit — System Design (MVP)

> Tài liệu thiết kế đã chốt, đủ chi tiết để bắt tay vào code. Spec gốc: `IDEA.md`.
> Bản này gộp bản thiết kế của Claude với các cải tiến lấy từ `DESIGN.agy.md` (bản Antigravity viết để so sánh).
> Khi đổi một quyết định ở đây, sửa luôn file này.

---

## 1. Bối cảnh & quyết định chính

Thay Google Sheet chia tiền đi chơi bằng web app mobile-first, **miễn phí 100%**, cho nhóm bạn ~10–15 người, 4–15 người/chuyến.

| # | Quyết định | Lý do |
|---|---|---|
| D1 | **Firebase (Firestore + Auth), gói Spark** | Free, không cần thẻ, **không tự pause** (Supabase free pause sau ~7 ngày không hoạt động), có realtime, có security rules. |
| D2 | **SPA tĩnh: React + Vite + TS**, không có backend, không Cloud Functions | App đọc/ghi thẳng Firestore; rules là lớp phân quyền duy nhất. Cloud Functions cần gói Blaze (có thẻ). |
| D3 | **UI: shadcn/ui + lucide-react + Tailwind** | Component sẵn (Drawer, Tabs, Toggle…), code nằm trong repo, nhẹ. |
| D4 | **Thanh toán là sổ cái giao dịch** (`payments`: A→B số X, cho phép trả một phần) | Kế hoạch "ai trả ai" tính lại mỗi khi sổ đổi; tick trên kế hoạch sẽ lệch/mất. Payment trừ vào số dư → kế hoạch luôn tính trên phần còn nợ. |
| D5 | **Trip ID ngẫu nhiên 10 ký tự** làm URL (`/t/k3x9p2qm7a`) + chặn `list` + `noindex` | Link = quyền truy cập; trang hiện STK ngân hàng → không được đoán ra, không bị index. |
| D6 | **Đa chủ chuyến đi (Multi-Organizer): Google Sign-In + Email/Mật khẩu (`email_verified == true`)** | PIN kiểm tra ở frontend thì bypass được. Ai đăng nhập & xác thực email cũng tự sở hữu chuyến đi (`ownerUid`) và danh bạ riêng (`users/{uid}/friends`); khách mở `/t/<tripId>` không cần đăng nhập. Chi tiết: `docs/multi-user-auth-design.md`. |
| D7 | **Danh bạ bạn bè trong MVP** | QR cần thông tin ngân hàng — nhập lại STK mỗi chuyến rất phiền. |
| D8 | **Hosting: Cloudflare Workers Static Assets** (auto deploy từ GitHub qua Workers Builds) | Free, băng thông không giới hạn, không sleep. **Đã chốt** (chủ dự án muốn tìm hiểu Cloudflare). Ban đầu chọn Cloudflare Pages; dự án được tạo dưới dạng Worker nên chuyển sang `wrangler.jsonc` (xem `docs/DEPLOY.md`). Firebase chỉ dùng cho Firestore + Auth. |
| D9 | **Tiền là số nguyên VND** (`int`), không bao giờ dùng float | VND không có đơn vị lẻ; chia phải khớp tổng tuyệt đối. |
| D10 | **Không dùng Cloud Storage.** Ảnh QR MoMo tĩnh nén client-side ≤ 70 KB, lưu dạng data URL trong Firestore | Cloud Storage for Firebase bắt buộc gói Blaze (đã kiểm tra: firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024). |
| D11 | **Ảnh thẻ tổng kết → giai đoạn 2** | Nút Copy + Web Share đủ cho MVP; chụp DOM có ảnh QR cross-origin dễ lỗi CORS. |

---

## 2. Free tier (0đ, không thẻ, không sleep)

| Dịch vụ | Gói | Giới hạn cần biết | Khi vượt |
|---|---|---|---|
| Cloud Firestore | Firebase Spark | 50.000 đọc · 20.000 ghi · 20.000 xóa / ngày; 1 GiB lưu trữ; 10 GiB/tháng tải ra | Bị chặn tới khi reset quota, không phát sinh phí |
| Firebase Auth | Firebase Spark | Google Sign-In & Email/Password miễn phí (không bật SMS — SMS cần Blaze) | — |
| Cloudflare Workers (Static Assets + Workers Builds) | Free | Request tới file tĩnh miễn phí, không giới hạn; build có hạn mức phút/tháng | Build bị chặn tới tháng sau |
| `img.vietqr.io` | Miễn phí, không key | Không có SLA | Luôn có fallback copy STK (mục 8) |

**Ước lượng cao điểm** (15 người đang đi chơi, 40 khoản chi/ngày, mỗi người mở app 5 lần/ngày): ~1.500 lượt đọc/ngày (~3% quota, nhờ cache offline), ~100 lượt ghi/ngày (~0,5%), ~150 KB dữ liệu/chuyến kể cả ảnh QR MoMo. Dư hàng chục lần.

**Cố ý không dùng:** Cloud Functions, Cloud Storage (đều cần Blaze).

---

## 3. Kiến trúc tổng thể

```
  Điện thoại / Desktop (trình duyệt)
  ┌──────────────────────────────────────────┐
  │ SPA React (Cloudflare Workers, file tĩnh)│
  │  ├─ src/lib     logic thuần (test được)  │
  │  ├─ src/data    Firestore hooks          │
  │  └─ src/pages   UI shadcn                │
  └───────┬──────────────────┬───────────────┘
          │ Firestore SDK    │ <img referrerpolicy="no-referrer">
          │ (realtime,       ▼
          │  offline cache)  img.vietqr.io  (ảnh QR động, free, không key)
          ▼
  Firebase (Spark)
   ├─ Firestore  ← security rules = phân quyền (ownerUid + users/{uid}/friends)
   └─ Auth       ← Google Sign-In & Email/Mật khẩu (bắt buộc email_verified)
```

- **Không có server code.** Mọi tính toán (chia tiền, số dư, kế hoạch trả) chạy ở client từ dữ liệu thô, memoize bằng `useMemo` → không lưu kết quả tính sẵn, không bao giờ lệch.
- **Realtime**: trang chuyến đi mở đúng 3 listener `onSnapshot`: `trips/{id}`, `expenses`, `payments`. `memberQrs` chỉ `getDoc` khi bấm xem QR MoMo.
- **Offline**: `initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) })` → mất sóng vẫn xem được chuyến đã mở; ghi được xếp hàng và đồng bộ khi có mạng (theo dõi `snapshot.metadata.hasPendingWrites`).

---

## 4. Stack & công cụ

| Lớp | Lựa chọn |
|---|---|
| Ngôn ngữ / build | TypeScript (strict), Vite |
| UI | React, React Router, Tailwind CSS, shadcn/ui, lucide-react, sonner (toast) |
| Dữ liệu | Firebase JS SDK (modular): `firebase/firestore`, `firebase/auth` |
| Test | Vitest (logic), `@firebase/rules-unit-testing` + Firestore Emulator (rules) |
| Local dev | Firebase Emulator Suite (Firestore 8080, Auth 9099, UI 4000) — cần Java 21+ (máy đã có Java 25) |
| CI/CD | GitHub Actions (`.github/workflows/ci.yml`) kiểm tra mỗi PR — không deploy; Cloudflare Workers Builds build & deploy khi merge `main`; rules deploy tay bằng `npm run deploy:rules`. Chi tiết: `docs/DEPLOY.md` |

Phiên bản: dùng bản mới nhất tại thời điểm scaffold, không chốt số cứng trong tài liệu này.

**Component shadcn cần add:** `button input label textarea card tabs drawer dialog alert-dialog toggle-group badge switch select command popover alert sonner skeleton separator dropdown-menu`.
**Icon lucide hay dùng:** `QrCode Copy Share2 Plus Check Lock Unlock Wallet Trash2 Pencil Users ArrowRight Undo2 WifiOff`.

Quy tắc UI:
- Dùng component shadcn có sẵn trước; component nghiệp vụ chỉ ghép từ chúng; không sửa tay `src/components/ui/` trừ khi bắt buộc.
- Mọi form/sheet đi qua `ResponsiveModal`: **Drawer** (bottom sheet) khi màn hình < 768px, **Dialog** trên desktop.

---

## 5. Cấu trúc thư mục

```
trip-split/
├─ src/
│  ├─ lib/                   # THUẦN — không import React/Firebase. Có test.
│  │  ├─ money.ts            # formatVND, formatSignedVND, parseVND
│  │  ├─ split.ts            # computeShares
│  │  ├─ balances.ts         # computeBalances
│  │  ├─ settle.ts           # settle
│  │  ├─ vietqr.ts           # buildVietQrUrl, toAscii
│  │  ├─ reminder.ts         # buildGroupReminder, buildPersonalReminder
│  │  ├─ id.ts               # randomId (crypto.getRandomValues)
│  │  ├─ authUtils.ts        # sanitizeNextPath (?next=), isEmbeddedWebView (Zalo/Messenger)
│  │  ├─ banks.ts            # danh sách ngân hàng tĩnh (BIN, code, tên ngắn)
│  │  ├─ image.ts            # nén ảnh QR MoMo (Canvas → WebP/JPEG ≤ 70 KB → data URL) — không test unit
│  │  └─ *.test.ts
│  ├─ data/
│  │  ├─ firebase.ts         # initializeApp, Firestore (offline cache), Auth, kết nối emulator
│  │  ├─ types.ts            # kiểu document Firestore (mục 6)
│  │  ├─ trips.ts            # useTrip, useTripList(ownerUid), createTrip, updateTrip, deleteTrip
│  │  ├─ expenses.ts         # useExpenses, addExpense, updateExpense, deleteExpense
│  │  ├─ payments.ts         # usePayments, addPayment, deletePayment
│  │  ├─ memberQrs.ts        # getMemberQr, setMemberQr
│  │  ├─ friends.ts          # useFriends(ownerUid), CRUD tại users/{uid}/friends
│  │  └─ auth.ts             # useAuth (onIdTokenChanged + JWT claims), Google + Email/Password + email verify, signOut
│  ├─ hooks/
│  │  ├─ useMe.ts            # "Bạn là ai" (localStorage theo tripId)
│  │  ├─ useOnlineStatus.ts
│  │  └─ useMediaQuery.ts    # cho ResponsiveModal
│  ├─ pages/
│  │  ├─ HomePage.tsx        # /
│  │  ├─ TripPage.tsx        # /t/:tripId
│  │  ├─ AdminLogin.tsx      # /login
│  │  ├─ AdminTrips.tsx      # /trips
│  │  ├─ AdminTripEdit.tsx   # /trips/new, /trips/:tripId
│  │  ├─ AdminFriends.tsx    # /friends
│  │  └─ NotFound.tsx
│  ├─ components/
│  │  ├─ ui/                 # shadcn (sinh bởi CLI)
│  │  ├─ ResponsiveModal.tsx # Drawer trên mobile, Dialog trên desktop
│  │  ├─ MoneyInput.tsx      # ô nhập tiền: gõ "190k" → preview 190.000đ
│  │  ├─ MemberChips.tsx     # chọn 1 (người ứng) / chọn nhiều (người tham gia)
│  │  ├─ ExpenseForm.tsx
│  │  ├─ SummaryTable.tsx    # Đã ứng | Phải chịu | Chênh lệch
│  │  ├─ SettlementList.tsx
│  │  ├─ QrSheet.tsx         # ảnh VietQR + fallback copy + tab QR MoMo
│  │  ├─ MarkPaidSheet.tsx   # xác nhận đã chuyển, sửa được số tiền (trả một phần)
│  │  ├─ PaymentsHistory.tsx
│  │  ├─ WhoAmI.tsx          # "Bạn là ai?"
│  │  ├─ ReminderActions.tsx # Copy / Share (nhóm & từng người)
│  │  ├─ OfflineBanner.tsx
│  │  └─ AdminGuard.tsx
│  ├─ App.tsx  main.tsx  index.css
├─ tests/rules/firestore.rules.test.ts
├─ public/
│  ├─ _headers               # header bảo mật (mục 7.3)
│  └─ robots.txt             # "User-agent: *" + "Disallow: /"
├─ index.html                # có <meta name="robots" content="noindex, nofollow">
├─ wrangler.jsonc            # Worker: dist/ + not_found_handling SPA (thay _redirects, vốn gây vòng lặp trên Workers)
├─ firestore.rules
├─ firestore.indexes.json
├─ firebase.json             # rules + cấu hình emulator (không có mục hosting)
├─ .firebaserc               # project mặc định
├─ .env.example
└─ components.json           # cấu hình shadcn
```

---

## 6. Mô hình dữ liệu (Firestore)

```ts
// src/data/types.ts
type VND = number; // luôn là số nguyên

interface Friend {                 // users/{uid}/friends/{friendId} — CHỈ chủ sở hữu `uid` đã xác thực email
  name: string;                    // 1..40
  bankBin?: string;                // 6 số NAPAS, vd "970436" (VCB)
  bankShortName?: string;          // "Vietcombank"
  accountNo?: string;              // 1..25
  accountName?: string;            // IN HOA KHÔNG DẤU, vd "NGUYEN VAN CHUNG"
  momoQrDataUrl?: string;          // data:image/...;base64 đã nén ≤ 100.000 ký tự
  createdAt: Timestamp; updatedAt: Timestamp;
}

interface Member {                 // bản sao lúc thêm vào chuyến (không chứa ảnh)
  id: string;                      // = friendId (ổn định trong chuyến)
  name: string;
  bankBin?: string; bankShortName?: string; accountNo?: string; accountName?: string;
  hasStaticQr: boolean;            // true nếu có memberQrs/{id}
}

interface Trip {                   // trips/{tripId}, tripId = randomId(10)
  ownerUid: string;                // UID chủ chuyến đi (bắt buộc, bất biến)
  name: string;                    // 1..100, "Đà Lạt 2026"
  startDate?: string;              // "2026-12-20"
  endDate?: string;
  members: Member[];               // 2..20
  memberIds: string[];             // = members.map(m => m.id) — để rules kiểm tra `in` / `hasOnly`
  allowGuestExpenses: boolean;     // mặc định false
  locked: boolean;                 // mặc định false
  createdAt: Timestamp; updatedAt: Timestamp;
}

interface Expense {                // trips/{tripId}/expenses/{expenseId}
  name: string;                    // 1..100, "Ăn sáng"
  amount: VND;                     // 1..1.000.000.000
  payerId: string;                 // ∈ trip.memberIds (không bắt buộc là người tham gia)
  participantIds: string[];        // 1..20, ⊆ trip.memberIds
  fixedAmounts: Record<string, VND>; // chỉ người có số cố định; {} nếu chia đều. keys ⊆ participantIds
  note: string;                    // 0..200, '' nếu trống
  date: string;                    // "2026-12-20"
  createdBy: 'admin' | 'guest';    // bất biến
  createdAt: Timestamp; updatedAt: Timestamp;
}

interface Payment {                // trips/{tripId}/payments/{paymentId}
  fromId: string;                  // người trả, ∈ trip.memberIds
  toId: string;                    // người nhận, ∈ trip.memberIds, ≠ fromId
  amount: VND;                     // số tiền thực tế đã chuyển (có thể là một phần)
  note: string;                    // 0..120
  markedBy: 'admin' | 'guest';     // bất biến
  paidAt: Timestamp;               // = request.time
}

interface MemberQr {               // trips/{tripId}/memberQrs/{memberId} — ảnh QR MoMo tĩnh
  dataUrl: string;                 // copy từ friend.momoQrDataUrl khi thêm thành viên
  updatedAt: Timestamp;
}
```

**Ghi chú thiết kế**
- `members` là **snapshot** từ danh bạ: đọc thông tin chuyến + STK cả nhóm chỉ tốn 1 lượt đọc, khách không bao giờ chạm `friends`, chuyến cũ không đổi khi bạn đổi STK. Trang sửa chuyến có nút "Cập nhật từ danh bạ".
- Ảnh QR MoMo tách ra `memberQrs` để document `trip` không phình (giới hạn 1 MiB) và không tốn lượt đọc nếu không ai xem.
- **Không cho xóa thành viên** đã có trong expense/payment nào (UI chặn, kèm lý do).
- **Xóa chuyến**: Firestore không tự xóa subcollection → client xóa `expenses`, `payments`, `memberQrs` theo batch rồi mới xóa `trip`.
- Không lưu phần chia, số dư hay kế hoạch trả — luôn tính từ `expenses` + `payments`.
- Mọi `createdAt`/`updatedAt`/`paidAt` ghi bằng `serverTimestamp()` (rules so với `request.time`).
- Index: không cần index tổ hợp; sắp xếp danh sách chi tiêu theo `date` rồi `createdAt` làm ở client (< 100 khoản/chuyến).

---

## 7. Phân quyền & bảo mật

### 7.1 Ma trận quyền

| Hành động | Khách / Người dùng khác (có link) | Chủ chuyến đi (`ownerUid`, `email_verified == true`) |
|---|---|---|
| Xem 1 chuyến, chi tiêu, thanh toán, QR MoMo | ✅ | ✅ |
| Liệt kê chuyến đi của mình (`where('ownerUid', '==', uid)`) | ❌ | ✅ *(chỉ chuyến do mình sở hữu)* |
| Tạo / sửa / xóa chuyến, tải ảnh QR MoMo | ❌ *(chống tráo STK/QR)* | ✅ *(chỉ chuyến của mình)* |
| Thêm chi tiêu | khi `allowGuestExpenses && !locked`, `createdBy == 'guest'` | ✅ |
| Sửa/xóa chi tiêu | chỉ khoản `createdBy == 'guest'`, khi `allowGuestExpenses && !locked` | ✅ mọi khoản |
| Ghi "Tôi đã chuyển" | khi `!locked`, `markedBy == 'guest'` | ✅ |
| Hoàn tác thanh toán | chỉ bản ghi `markedBy == 'guest'`, khi `!locked` | ✅ |
| Danh bạ bạn bè (`users/{uid}/friends`) | ❌ | ✅ *(chỉ ngăn của chính mình)* |

Mô hình tin cậy: khách không đăng nhập nên **ai có link đều có thể ghi thay người khác** — chấp nhận được với nhóm bạn thân. Rules chặn: tài khoản chưa xác thực email (`email_verified != true`), truy cập chéo chuyến/danh bạ của người dùng khác, ghi khi đã khóa, sai schema, tráo STK/QR, sửa khoản của chủ chuyến (`'admin'`), liệt kê chuyến không lọc `ownerUid`.

### 7.2 `firestore.rules` (Multi-Organizer Rules)

```
rules_version = '2';
service cloud.firestore {
  match /databases/{db}/documents {

    // ---------- helpers ----------
    function isVerifiedUser() {
      return request.auth != null && request.auth.token.email_verified == true;
    }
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
      // Rules không lặp được giá trị trong map → kiểm từng fixed & tổng fixed ≤ amount ở client (computeShares).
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
      allow get: if true;
      allow list: if isVerifiedUser() && resource.data.ownerUid == request.auth.uid;
      allow create: if isVerifiedUser()
        && tripId.matches('^[a-z0-9]{10}$')
        && validTrip(request.resource.data)
        && request.resource.data.ownerUid == request.auth.uid
        && request.resource.data.createdAt == request.time;
      allow update: if isTripOwner(resource.data)
        && validTrip(request.resource.data)
        && request.resource.data.ownerUid == resource.data.ownerUid
        && request.resource.data.createdAt == resource.data.createdAt;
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

        allow update: if false;   // muốn sửa thì xóa rồi tạo lại

        allow delete: if tripExists(tripId)
          && ( isTripOwner(trip(tripId))
            || (!trip(tripId).locked && resource.data.markedBy == 'guest') );
      }

      match /memberQrs/{memberId} {
        allow read: if tripExists(tripId);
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
      allow read, write: if false;   // mặc định chặn mọi thứ khác
    }
  }
}
```

### 7.3 Chống lộ link & thông tin ngân hàng
- Chặn `list` trên `trips`; ID 10 ký tự ngẫu nhiên (~31^10 ≈ 8×10^14 tổ hợp).
- `<meta name="robots" content="noindex, nofollow">` trong `index.html` + `public/robots.txt` chặn toàn bộ.
- `public/_headers` (Cloudflare Workers Static Assets dùng cùng định dạng với Pages):
  ```
  /*
    Referrer-Policy: no-referrer
    X-Content-Type-Options: nosniff
    X-Robots-Tag: noindex, nofollow
  ```
- Thẻ `<img>` VietQR đặt `referrerPolicy="no-referrer"` (trình duyệt hiện nay mặc định chỉ gửi domain, nhưng đặt rõ cho chắc).
- Khách không có quyền ghi nào lên `trips/{id}` (chứa STK) và `memberQrs` → không tráo được thông tin nhận tiền.

### 7.4 Thiết lập Auth
1. Authentication → Sign-in method → bật **Google** và **Email/Password**.
2. Authentication → Templates → Template language → chọn **Tiếng Việt (`vi`)** cho email xác thực và đặt lại mật khẩu.
3. Authentication → Settings → **Authorized domains**: chỉ thêm `localhost` và domain Cloudflare Workers thật (`trip-split.nguyensang2032003.workers.dev`). Firebase Auth **không hỗ trợ wildcard `*.workers.dev`**, nên URL preview của từng PR chỉ kiểm thử được đăng nhập **Email/Mật khẩu** (client tự fallback bỏ `actionCodeSettings` nếu gặp `auth/unauthorized-continue-uri`).
4. Dùng **`signInWithPopup`** cho Google, không dùng `signInWithRedirect`: app không host trên Firebase Hosting nên redirect dễ hỏng trên trình duyệt chặn cookie bên thứ ba (Safari, Chrome mới).
5. Phân quyền hoàn toàn dựa vào JWT `claims.email_verified == true` và `ownerUid == request.auth.uid` / `users/{uid}/friends` trong `firestore.rules` (không còn UID admin cứng).

---

## 8. Logic nghiệp vụ (`src/lib`)

### 8.1 `money.ts`
```ts
formatVND(190000)          // "190.000đ"  (chèn "." bằng regex, không phụ thuộc locale máy)
formatSignedVND(826250)    // "+826.250đ";  -273750 → "-273.750đ";  0 → "0đ"
parseVND(input, { allowZero = false } = {}): VND | null
```
`parseVND` hỗ trợ nhập nhanh các số hạng viết tắt nối bằng `+`/`-`, tính lần lượt từ trái sang phải; mỗi số hạng có thể có hậu tố tiền tệ riêng. Biểu thức phải hoàn chỉnh, tổng cuối vẫn tuân thủ biên `[allowZero ? 0 : 1, 1.000.000.000]`.

| Input | Kết quả |
|---|---|
| `45`, `190` (số nguyên trần 1–3 chữ số) | 45000, 190000 |
| `4500`, `45500`, `45.500` | 4500, 45500, 45500 |
| `190000`, `190.000`, `190,000`, `190 000`, `190.000đ`, `190000 vnd` | 190000 |
| `190k`, `190K` | 190000 |
| `45k5`, `45.5k`, `45,5k` | 45500 |
| `1tr`, `1m`, `1 triệu` | 1000000 |
| `1tr2`, `1.2tr`, `1,2tr`, `1m2` | 1200000 |
| `1tr25`, `1tr250` | 1250000 |
| `1tr05`, `1tr050`, `1tr50k` | 1050000 |
| `45k+35k` | 80000 |
| `200k - 20k + 15k5` | 195500 |
| `80.000đ + 15k` | 95000 |
| `1tr2 - 200k` | 1000000 |
| `0` với `allowZero: true` (ô số cố định) | 0 |
| `0` mặc định, `""`, `abc`, `-5k`, `45k+`, `12.34.56`, `> 1 tỷ` | null |

Quy tắc: chuẩn hóa Unicode NFC, `trim` + `toLowerCase`, dấu `−`/`–` được hiểu là `-`; bỏ hậu tố `đ`/`d`/`vnd`/`vnđ` ở cuối từng số hạng. Dấu `+` đầu được phép, dấu `-` đầu không. Số nguyên trần không có hậu tố hoặc dấu phân cách từ 1–3 chữ số được hiểu theo nghìn VND (`45` = 45.000); từ 4 chữ số trở lên là VND nguyên (`45500` = 45.500). Số có dấu phân cách hàng nghìn hoặc hậu tố tiền tường minh vẫn giữ cách hiểu hiện tại.
- Chỉ hỗ trợ `+` và `-`; từ chối toán tử liên tiếp, biểu thức cụt, số hạng sai định dạng và tràn số an toàn. Các phép tính thực hiện trái sang phải.
- Có hậu tố `k`/`tr`/`triệu`/`trieu`/`m`: `.`/`,` trước hậu tố là dấu thập phân; số sau hậu tố là phần lẻ đọc như chữ số thập phân (`1tr2` = 1,2tr; `1tr05` = 1,05tr; `45k5` = 45,5k); dạng ghép `XtrYk` = X triệu + Y nghìn.
- Không có hậu tố: `.`/`,`/khoảng trắng là dấu hàng nghìn, chỉ hợp lệ khi đúng nhóm 3 chữ số; số trần ngắn không dấu phân cách áp dụng quy tắc nghìn nêu trên.
- Kết quả làm tròn về số nguyên, kiểm biên `[allowZero ? 0 : 1, 1.000.000.000]`.

### 8.2 `split.ts`
```ts
computeShares(input: {
  amount: VND;
  participantIds: string[];
  fixedAmounts: Record<string, VND>;
  memberOrder: string[];          // trip.memberIds — quyết định thứ tự nhận 1đ lẻ
}): { ok: true; shares: Record<string, VND> }
  | { ok: false; error: SplitError; message: string }

type SplitError =
  | 'INVALID_AMOUNT'              // không nguyên / ≤ 0 / > 1 tỷ
  | 'NO_PARTICIPANTS'
  | 'FIXED_NOT_PARTICIPANT'       // có số cố định cho người không tham gia
  | 'INVALID_FIXED'               // fixed âm / không nguyên
  | 'FIXED_EXCEEDS_TOTAL'         // tổng fixed > amount
  | 'ALL_FIXED_MISMATCH';         // ai cũng fixed mà tổng ≠ amount
```
Thuật toán:
1. Khử trùng `participantIds`; kiểm lỗi theo bảng trên (message tiếng Việt để hiện thẳng lên form).
2. `fixedSum = Σ fixed`; `flex` = người tham gia không có fixed, **sắp theo `memberOrder`**.
3. `remainder = amount − fixedSum`; nếu `flex` rỗng (và remainder = 0) → xong.
4. `base = floor(remainder / flex.length)`, `extra = remainder − base × flex.length`.
5. Người flex thứ `i` nhận `base + (i < extra ? 1 : 0)`.

→ Bảo đảm `Σ shares == amount` chính xác. 1đ lẻ luôn rơi vào người đứng đầu theo thứ tự thành viên: đơn giản, ổn định giữa preview và sau khi lưu (không phụ thuộc expenseId).

Test bắt buộc:
- 190.000, Chung 45k, Mơ 45k, Sang + Phụng chia đều → 50k / 50k.
- 100.000 / 3 → 33.334, 33.333, 33.333; 10đ / 3 → 4, 3, 3.
- Chia nhóm nhỏ: xăng 100k chỉ Sang & Mơ → 50k mỗi người, người khác không có trong `shares`.
- Cố định toàn bộ khớp tổng → ok; lệch → `ALL_FIXED_MISMATCH`; vượt → `FIXED_EXCEEDS_TOTAL`; fixed = 0 hợp lệ.

### 8.3 `balances.ts`
```ts
computeBalances(members, expenses, payments)
  : { memberId; paid; owed; expenseNet; sent; received; balance }[]
```
- `paid` = Σ amount các khoản người đó ứng; `owed` = Σ share (qua `computeShares`; khoản lỗi bị bỏ qua và gắn cờ cảnh báo trên UI).
- `expenseNet = paid − owed`; `balance = expenseNet + sent − received`. Dương = được nhận lại; âm = còn phải trả.
- Bất biến: `Σ expenseNet == 0`, `Σ balance == 0` (test).

### 8.4 `settle.ts`
```ts
settle(balances, memberOrder): { fromId; toId; amount: VND }[]
```
1. Tách nợ (balance < 0, lấy trị tuyệt đối) và có (balance > 0); bỏ người bằng 0.
2. **Khớp chính xác trước**: cặp nợ/có bằng nhau đúng số tiền → ghép ngay một giao dịch, loại cả hai.
3. **Tham lam**: lặp — sắp giảm dần theo số tiền, hòa thì theo `memberOrder`; ghép nợ lớn nhất ↔ có lớn nhất, chuyển `min`, trừ hai bên, bỏ ai về 0.
4. Tối đa `n − 1` giao dịch; kết quả xác định (không nhảy giữa các lần render).

### 8.5 `vietqr.ts`
```ts
toAscii("Chung trả tiền Đà Lạt (đợt 1)!")  // "Chung tra tien Da Lat dot 1"
// NFD bỏ dấu, đ→d, Đ→D, bỏ ký tự ngoài [A-Za-z0-9 ], gộp khoảng trắng, trim
buildVietQrUrl({ bankBin, accountNo, accountName }, amount, note)
// https://img.vietqr.io/image/{bankBin}-{accountNo}-compact2.png
//   ?amount={amount}&addInfo={toAscii(note).slice(0,50)}&accountName={toAscii(accountName).toUpperCase()}
// (ghép query bằng URLSearchParams)
```
Nội dung mặc định: `"{Tên người trả} tra tien {Tên chuyến}"`, tối đa 50 ký tự.
`banks.ts`: snapshot tĩnh danh sách ngân hàng (BIN, code, tên ngắn) lấy một lần từ `https://api.vietqr.io/v2/banks`, commit vào repo — không gọi API lúc chạy.

### 8.6 `reminder.ts`
Nhắc cả nhóm:
```
💸 Chia tiền Đà Lạt 2026
💰 Tổng chi: 1.105.000đ
• Chung → Sang: 273.750đ
• Mơ → Sang: 273.750đ
✅ Đã trả: Phụng → Sang 278.750đ
Xem chi tiết & quét QR: https://<domain>/t/k3x9p2qm7a
```
(Hết nợ → `✅ Cả nhóm đã thanh toán xong!`)

Nhắc riêng từng người:
```
👋 Chung ơi, phần của bạn chuyến Đà Lạt 2026 là 273.750đ (chuyển cho Sang).
🏦 Vietcombank - 0123456789 (NGUYEN NGOC SANG)
📝 Nội dung: Chung tra tien Da Lat 2026
🔗 Quét QR điền sẵn tiền: https://<domain>/t/k3x9p2qm7a?pay=chung.sang
```
`?pay=<fromId>.<toId>` mở thẳng QR sheet của giao dịch đó (dấu `.` làm phân cách vì ID có thể chứa `-`; giao dịch không còn tồn tại thì bỏ qua).

### 8.7 `id.ts`
`randomId(10)` dùng `crypto.getRandomValues`, bảng ký tự `[a-z0-9]` bỏ ký tự dễ nhầm (`0 o 1 l i`). Rules chấp nhận `^[a-z0-9]{10}$`.

---

## 9. Route & màn hình

| Route | Ai | Nội dung |
|---|---|---|
| `/` | mọi người | Lời chào ngắn + nút "Đăng nhập / Tạo chuyến đi" (đã xác thực → `/trips`) |
| `/t/:tripId` | mọi người | Trang chuyến đi; `?pay=` mở thẳng QR |
| `/login` | mọi người | Tabs Đăng nhập / Đăng ký (Email + Mật khẩu), Quên mật khẩu, Tiếp tục với Google (trong WebView Zalo/Messenger giữ Email/Mật khẩu và thay nút Google bằng hướng dẫn mở Safari/Chrome), màn chờ xác thực email |
| `/trips` | chủ chuyến | Danh sách chuyến của tài khoản (`where('ownerUid', '==', uid)`, mới nhất trước), nút "Tạo chuyến", copy link, khóa/mở khóa nhanh, đăng xuất |
| `/trips/new`, `/trips/:tripId` | chủ chuyến | Tên, ngày, tick thành viên từ danh bạ riêng, "Cập nhật từ danh bạ", switch "Cho phép nhóm nhập", switch "Khóa sổ", copy link, xóa chuyến (confirm); chặn sửa nếu không phải `ownerUid` |
| `/friends` | chủ chuyến | CRUD danh bạ riêng (`users/{uid}/friends`): tên, chọn ngân hàng (Command search), STK, chủ TK, tải ảnh QR MoMo (nén bằng `image.ts`) |
| `/admin`, `/admin/*` | tương thích cũ | `<LegacyAdminRedirect />` chuyển `/admin` → `/login` và `/admin/...` → `/...` giữ nguyên `?search` |
| `*` | — | 404 |

Chủ chuyến đã xác thực khi mở `/t/:tripId` của chính mình thấy thêm menu `⋮`: sửa chuyến, bật/tắt khách nhập, khóa sổ, sửa/xóa mọi khoản. Nếu mở chuyến của người khác, UI ẩn menu `⋮` và chạy như thành viên khách bình thường.

### Trang chuyến đi `/t/:tripId` (mobile-first, thao tác một tay)
- **Header**: tên chuyến, ngày, tổng chi; badge `🔒 Đã khóa sổ` / `✏️ Cả nhóm cùng nhập`; nút Copy link, Nhắc nợ, đổi "Bạn là ai".
- **WhoAmI**: lần đầu mở → chọn tên mình (lưu `localStorage['tripsplit:me:<tripId>']`). Dùng để: hiện thẻ số dư của mình, đưa giao dịch liên quan lên đầu, điền sẵn người ứng và người trả.
- **`OfflineBanner`** dính dưới header khi mất mạng hoặc còn thay đổi chờ đồng bộ.
- **Tabs**:
  1. **Tổng kết & Thanh toán** *(mặc định)*
     - Thẻ to của tôi: "Bạn cần trả 165.000đ" / "Bạn được nhận lại 200.000đ" / "Bạn đã xong 🎉".
     - **Ai trả cho ai** (`SettlementList`): mỗi card "Chung → Sang **273.750đ**" + nút to **Quét QR** và **Đã chuyển** (≥ 44px), kèm nút nhỏ copy nhắc riêng. Hết nợ → "🎉 Cả nhóm đã thanh toán xong!".
     - **Bảng từng người** (`SummaryTable`): Đã ứng | Phải chịu | Chênh lệch (xanh `+Nhận lại`, đỏ `−Cần trả`, xám `Đã xong`).
     - **Lịch sử đã trả** (`PaymentsHistory`): kèm giờ, nút Hoàn tác (khi có quyền và chưa khóa).
  2. **Chi tiêu** — danh sách (tên, số tiền, người ứng, badge `Cả nhóm (4)` / `Sang, Mơ` / `Chia riêng`); chạm để xem phần chia từng người (+ Sửa/Xóa nếu có quyền); nút tròn **+** góc dưới phải khi là admin hoặc `allowGuestExpenses && !locked`.
- **ExpenseForm**: Tên → `MoneyInput` (`inputMode="text"` để gõ được `k`/`tr`, preview `= 190.000đ` ngay dưới) → Người ứng (chip chọn 1, mặc định là "tôi") → Người tham gia (chip chọn nhiều, mặc định tất cả, nút "Chọn tất cả/Bỏ hết") → mục thu gọn **"Chia không đều"**: ô `MoneyInput` cạnh từng người; ô trống hiện mờ `Tự tính: 50.000đ` → thanh trạng thái `✔ Khớp 190.000đ` hoặc `Alert` đỏ; nút Lưu khóa khi có lỗi. Ghi chú & ngày trong "Thêm chi tiết".
- **QrSheet**:
  - Có STK: ảnh VietQR + 3 nút copy (**STK**, **Số tiền**, **Nội dung**) + nút **Tôi đã chuyển** ở dưới.
  - **Ảnh QR lỗi / offline**: tự chuyển sang khối chữ ngân hàng, STK, chủ TK, số tiền, nội dung — mỗi dòng một nút copy.
  - `hasStaticQr`: thêm tab **QR MoMo** (`getDoc` `memberQrs` khi bấm).
  - Chưa có STK: báo nhẹ + nút xác nhận đã trả tiền mặt.
- **MarkPaidSheet**: điền sẵn số tiền gợi ý, **sửa được nếu trả một phần**, ghi chú tùy chọn → tạo `Payment`.
- **ReminderActions**: xem trước tin nhắn nhóm + **Copy** + **Chia sẻ** (Web Share API, không hỗ trợ thì copy).
- **Trạng thái**: Skeleton khi tải; chuyến mới chưa có khoản → "Thêm khoản chi đầu tiên"; trip không tồn tại → "Link không đúng hoặc chuyến đã bị xóa"; lỗi permission → toast "Chuyến đã khóa / chưa cho phép nhập"; khi `locked`, ẩn mọi nút ghi với khách.

**Chuẩn UI**: tiếng Việt; ngày `dd/MM/yyyy`; vùng chạm ≥ 44px; khung nội dung tối đa ~480px canh giữa trên desktop; tôn trọng `prefers-color-scheme`.

---

## 10. Cấu hình & môi trường

`.env.example`
```
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_APP_ID=
VITE_USE_EMULATOR=true
```
- Firebase web config **không phải bí mật** (bảo mật nằm ở rules); vẫn để qua env cho gọn. Trên Cloudflare khai báo cùng các biến ở Worker → Settings → **Build** → Variables (biến lúc build, không phải biến runtime); `VITE_USE_EMULATOR` để trống hoặc `false`. Build trên máy dùng `.env.production.local`. `vite build` tự dừng nếu cấu hình trỏ vào emulator/`demo-*` (`scripts/build-env-guard.ts`).
- Dev không cần project thật: `.firebaserc` dùng project `demo-tripsplit` → emulator không gọi lên cloud.
- `firebase.json`: `firestore.rules`, `firestore.indexes.json`, emulators `auth:9099`, `firestore:8080`, `ui:4000`.

**Scripts** (`package.json`)
| Lệnh | Việc |
|---|---|
| `npm run dev` | Vite dev server |
| `npm run emulators` | `firebase emulators:start --project demo-tripsplit` |
| `npm test` | Vitest cho `src/lib` |
| `npm run test:rules` | `firebase emulators:exec --only firestore "vitest run tests/rules"` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run build` | `tsc -b && vite build` |
| `npm run lint` | ESLint |

---

## 11. Thứ tự triển khai

1. **Scaffold**: `git init`; Vite React-TS; Tailwind; `npx shadcn@latest init` + add component ở mục 4; React Router; Vitest; ESLint; `public/_headers`, `robots.txt`; meta noindex. (Bản đầu dùng `public/_redirects`; đã thay bằng `wrangler.jsonc` khi deploy lên Workers.)
2. **`src/lib` theo TDD**: money → split → balances → settle → vietqr → reminder → id. Xong phần này là lõi đúng.
3. **Firebase local**: `firebase.json`, `.firebaserc` (demo), `firestore.rules`, test rules với emulator cho tới khi pass hết mục 12.2; `src/data/*`.
4. **Admin**: đăng nhập Google + guard, danh bạ (kèm nén ảnh QR MoMo), tạo/sửa/xóa chuyến.
5. **Trang chuyến đi**: WhoAmI, Tổng kết & Thanh toán, Chi tiêu + ExpenseForm, QrSheet + MarkPaidSheet + PaymentsHistory, ReminderActions, `?pay=`, OfflineBanner.
6. **Lên cloud**: tạo Firebase project thật (Spark), bật Firestore (`asia-southeast1`) + Auth Google; đẩy repo GitHub, nối Cloudflare Workers Builds (`npm run build`, deploy `npx wrangler deploy` theo `wrangler.jsonc`, biến build); thêm domain `.workers.dev` vào Authorized domains; đăng nhập lấy UID, dán vào rules, `firebase deploy --only firestore:rules`.
7. **Cập nhật `AGENTS.md`** với lệnh build/test thật.

---

## 12. Kiểm thử & nghiệm thu

### 12.1 Unit (`npm test`)
- Mọi bảng ví dụ ở mục 8; bất biến `Σ shares == amount`, `Σ balance == 0`.
- Bộ dữ liệu Google Sheet mẫu (Nhà nghỉ 575k, Cháo mực 260k, Tàu hủ 80k, Ăn sáng 190k chia riêng) → số dư từng người khớp sheet.
- Kịch bản thanh toán: Chung trả đủ → còn 0, kế hoạch bớt 1 giao dịch; Mơ **trả một phần** → còn đúng phần thiếu; sau đó thêm khoản "Gửi xe 20k" chia 4 → Chung hiện còn thiếu đúng 5.000đ.
- Khớp chính xác: A nợ 100k, B nợ 50k, C nhận 100k, D nhận 50k → đúng 2 giao dịch A→C, B→D.
- `toAscii`, cắt nội dung ≤ 50 ký tự, tin nhắc nợ chứa tên chuyến, danh sách và link.

### 12.2 Rules (`npm run test:rules`)
1. Khách `get` trip ✅; `list` trips không có `where('ownerUid', '==', uid)` hoặc `where` sang UID người khác ❌; chủ chuyến `list` với `where('ownerUid', '==', uid)` ✅.
2. Tài khoản chưa xác thực email (`email_verified == false`) bị chặn tạo/sửa/xóa/list `trips` và đọc/ghi `users/{uid}/friends` ❌.
3. Cách ly chéo Alice ↔ Bob: người dùng này không thể sửa/xóa chuyến, ghi/xóa `memberQrs`, tạo khoản `'admin'` hoặc đọc/ghi/xóa `users/{otherUid}/friends` của người kia ❌; collection `/friends` gốc bị chặn ❌.
4. Khách sửa trip (đổi STK, bật `allowGuestExpenses`, mở `locked`) ❌; khách ghi `memberQrs` ❌; chủ chuyến không thể đổi hoặc xóa `ownerUid` sau khi tạo ❌.
5. Khách thêm chi khi `allowGuestExpenses=false` ❌; `true` + `createdBy='guest'` ✅; giả `createdBy='admin'` ❌; `payerId` hoặc `participantIds` ngoài `memberIds` ❌; khi `locked` ❌.
6. Khách sửa/xóa khoản `createdBy='admin'` ❌ (kể cả khi bật cho phép nhập); khách đổi `createdBy` khi sửa ❌.
7. Payment: khách tạo khi chưa khóa ✅, khi khóa ❌; `fromId == toId` ❌; khách xóa payment `markedBy='admin'` ❌; update ❌.
8. Schema: `name` > 100 ký tự, `amount` âm / float, field lạ, `fixedAmounts` có key ngoài `participantIds`, `createdAt` giả ❌.
9. Đường dẫn ngoài các collection trên ❌.

### 12.3 Thủ công
- Chạy dev + emulator; tạo chuyến bằng admin; mở `/t/<id>` trong tab ẩn danh trên điện thoại (cùng Wi-Fi, `vite --host`).
- 2 thiết bị cùng mở thấy cập nhật realtime; bật chế độ máy bay vẫn xem được, QR chuyển sang khối copy.
- **Quét QR thật bằng app ngân hàng** kiểm tra STK, số tiền, nội dung không dấu (không cần chuyển thật).
- Nút Chia sẻ trên iOS Safari / Android Chrome mở được menu share sang Messenger/Zalo.
- Viewport 375px và desktop (Drawer ↔ Dialog); thao tác một tay.
- `npm run build` sạch lỗi TS.

---

## 13. Giai đoạn 2 (chưa làm)
- **Ảnh thẻ tổng kết + QR** (`html-to-image`): tải ảnh QR với `crossOrigin="anonymous"`; lỗi CORS thì xuất thẻ không kèm ảnh QR, chỉ có STK + số tiền + link.
- **Đính kèm ảnh bill**: không dùng được Cloud Storage nếu giữ 0đ không thẻ → Cloudflare R2 (cần kiểm tra điều kiện free tier) hoặc lưu ảnh nén mạnh ≤ 80 KB trong subcollection, giới hạn số lượng mỗi chuyến.
- **Thống kê cuối chuyến**: tính thuần trên client từ `expenses` (tổng, trung bình/người, top khoản, người ứng nhiều nhất).
- **Webhook Telegram/Discord**: cần giấu bot token → một Cloudflare Worker (free) làm proxy.
- Bộ lọc "Đang đi / Đã khóa sổ" và "Nhân bản chuyến" trên trang admin.
