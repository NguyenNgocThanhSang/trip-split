/**
 * Script Node ESM tạo dữ liệu mẫu (mock data) cho Firebase Auth & Firestore Emulator cục bộ.
 * Chỉ kết nối tới Emulator (`127.0.0.1:9099` và `127.0.0.1:8080`, project `demo-tripsplit`)
 * — tuyệt đối không đọc `.env.production.local` hay chạm vào dự án Firebase production.
 */
import zlib from 'node:zlib'

const PROJECT_ID = 'demo-tripsplit'
const AUTH_EMULATOR_ORIGIN = 'http://127.0.0.1:9099'
const FIRESTORE_EMULATOR_ORIGIN = 'http://127.0.0.1:8080'
const FIRESTORE_DOCUMENTS_BASE = `${FIRESTORE_EMULATOR_ORIGIN}/v1/projects/${PROJECT_ID}/databases/(default)/documents`
const OWNER_AUTH_HEADERS = { Authorization: 'Bearer owner' }

const RESERVED_HELPER_EMAILS = new Set(['ban@tripsplit.dev', 'chuaxacthuc@tripsplit.dev'])
const DEFAULT_ADMIN_EMAIL = 'admin@tripsplit.dev'
const DEFAULT_TEST_PASSWORD = '123456'

/**
 * Phân tích tham số dòng lệnh (`--uid`, `--email`, `--reset`).
 *
 * @param {string[]} argv - Mảng tham số truyền vào (bỏ 2 phần tử đầu của `process.argv`)
 * @returns {{ uid?: string, email?: string, reset: boolean }} Cấu hình chạy script
 * @throws {Error} Khi thiếu giá trị sau `--uid` hoặc `--email`, hoặc truyền cờ không hợp lệ
 */
function parseCliArgs(argv) {
  /** @type {{ uid?: string, email?: string, reset: boolean }} */
  const options = { reset: false }

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--reset') {
      options.reset = true
    } else if (arg === '--uid') {
      const value = argv[i + 1]?.trim()
      if (!value) {
        throw new Error('Thiếu giá trị UID sau cờ --uid.')
      }
      options.uid = value
      i += 1
    } else if (arg === '--email') {
      const value = argv[i + 1]?.trim()
      if (!value) {
        throw new Error('Thiếu địa chỉ email sau cờ --email.')
      }
      options.email = value
      i += 1
    } else {
      throw new Error(`Tham số không hỗ trợ: ${arg}. Chỉ hỗ trợ --uid, --email, --reset.`)
    }
  }

  return options
}

/**
 * Tính mã CRC-32 chuẩn IEEE 802.3 cho từng chunk trong file ảnh PNG.
 *
 * @param {Buffer} buffer - Dữ liệu byte cần tính checksum
 * @returns {number} Giá trị CRC-32 không dấu 32-bit
 */
function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i += 1) {
    crc ^= buffer[i]
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) !== 0 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

/**
 * Đóng gói một chunk PNG hoàn chỉnh (`length` + `type` + `data` + `crc32`).
 *
 * @param {string} type - Tên chunk 4 ký tự ASCII (vd. `'IHDR'`, `'IDAT'`, `'IEND'`)
 * @param {Buffer} data - Dữ liệu nhị phân của chunk
 * @returns {Buffer} Buffer chunk PNG đầy đủ
 */
function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)

  const crcInput = Buffer.concat([typeBuf, data])
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(crcInput), 0)

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf])
}

/**
 * Tạo ảnh PNG đơn sắc dạng ma trận QR giả (120×120 px) bằng `node:zlib`,
 * trả về data URL `data:image/png;base64,...` hợp lệ theo regex `isQrDataUrl` trong `firestore.rules`.
 *
 * @param {number} seedSalt - Số nguyên nhỏ để tạo hoa văn khác nhau giữa từng thành viên
 * @returns {string} Chuỗi data URL PNG base64 (< 100.000 ký tự)
 */
function buildMockQrDataUrl(seedSalt) {
  const modules = 24
  const scale = 5
  const size = modules * scale // 120×120 px

  /**
   * Kiểm tra một ô (row, col) có thuộc 3 ô vuông định vị ở góc mã QR hay không.
   *
   * @param {number} r - Chỉ số hàng
   * @param {number} c - Chỉ số cột
   * @param {number} top - Hàng bắt đầu của góc định vị
   * @param {number} left - Cột bắt đầu của góc định vị
   * @returns {boolean} `true` nếu ô tô màu tối
   */
  function isFinderDark(r, c, top, left) {
    const dr = r - top
    const dc = c - left
    if (dr < 0 || dr >= 7 || dc < 0 || dc >= 7) return false
    if (dr === 0 || dr === 6 || dc === 0 || dc === 6) return true
    return dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4
  }

  // Tạo ảnh Grayscale 8-bit (colorType = 0): mỗi hàng gồm 1 byte filter (0) + `size` byte pixel
  const raw = Buffer.alloc(size * (1 + size), 255)
  for (let y = 0; y < size; y += 1) {
    const rowOffset = y * (1 + size)
    raw[rowOffset] = 0
    const mr = Math.floor(y / scale)

    for (let x = 0; x < size; x += 1) {
      const mc = Math.floor(x / scale)
      // Giữ viền trắng 1 module xung quanh giúp ảnh QR nhìn rõ trên nền sáng/tối
      if (mr === 0 || mc === 0 || mr === modules - 1 || mc === modules - 1) {
        continue
      }

      const inFinder =
        isFinderDark(mr, mc, 1, 1) ||
        isFinderDark(mr, mc, 1, modules - 8) ||
        isFinderDark(mr, mc, modules - 8, 1)

      const inFinderZone =
        (mr <= 8 && mc <= 8) ||
        (mr <= 8 && mc >= modules - 9) ||
        (mr >= modules - 9 && mc <= 8)

      const patternHash = (mr * 37 + mc * 53 + seedSalt * 19 + mr * mc * 7) % 11
      const isDark = inFinder || (!inFinderZone && patternHash < 5)

      if (isDark) {
        // Màu tím đậm MoMo-style ở mức xám (#1f1f1f)
        raw[rowOffset + 1 + x] = 31
      }
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 0 // grayscale
  ihdr[10] = 0 // compression
  ihdr[11] = 0 // filter
  ihdr[12] = 0 // interlace

  const compressed = zlib.deflateSync(raw)
  const pngBuffer = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ])

  return `data:image/png;base64,${pngBuffer.toString('base64')}`
}

/**
 * Chuyển một giá trị JS sang kiểu `Value` của Firestore REST API v1.
 * Số nguyên được đóng gói thành `integerValue` dạng chuỗi để khớp kiểm tra `v is int` trong `firestore.rules`.
 *
 * @param {unknown} value - Giá trị cần tuần tự hóa
 * @returns {Record<string, unknown>} Đối tượng Firestore Value tương ứng
 * @throws {Error} Khi gặp số thực không nguyên hoặc kiểu dữ liệu không hỗ trợ
 */
function toFirestoreValue(value) {
  if (typeof value === 'string') {
    return { stringValue: value }
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value }
  }
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      throw new Error(`Tiền hoặc số lượng trong Firestore phải là số nguyên, nhận: ${value}`)
    }
    return { integerValue: String(value) }
  }
  if (value instanceof Date) {
    return { timestampValue: value.toISOString() }
  }
  if (Array.isArray(value)) {
    return value.length > 0
      ? { arrayValue: { values: value.map((item) => toFirestoreValue(item)) } }
      : { arrayValue: {} }
  }
  if (value !== null && typeof value === 'object') {
    const fields = toFirestoreFields(/** @type {Record<string, unknown>} */ (value))
    return Object.keys(fields).length > 0 ? { mapValue: { fields } } : { mapValue: {} }
  }
  throw new Error(`Kiểu dữ liệu không được hỗ trợ khi ghi Firestore: ${typeof value}`)
}

/**
 * Chuyển một object JS phẳng/lồng nhau sang `fields` của Firestore REST API v1, tự động bỏ qua các khóa `undefined`.
 *
 * @param {Record<string, unknown>} obj - Dữ liệu document hoặc map cần chuyển đổi
 * @returns {Record<string, Record<string, unknown>>} Bản đồ `fields` chuẩn Firestore REST v1
 */
function toFirestoreFields(obj) {
  /** @type {Record<string, Record<string, unknown>>} */
  const fields = {}
  for (const [key, val] of Object.entries(obj)) {
    if (val === undefined) continue
    fields[key] = toFirestoreValue(val)
  }
  return fields
}

/**
 * Gọi HTTP tới Emulator cục bộ và ném lỗi rõ ràng nếu mã trạng thái không thành công.
 *
 * @param {string} url - Đường dẫn endpoint của Auth/Firestore Emulator
 * @param {RequestInit} [init] - Cấu hình fetch (method, headers, body)
 * @returns {Promise<any>} Payload JSON (hoặc `{}` nếu phản hồi rỗng)
 * @throws {Error} Khi kết nối thất bại hoặc HTTP status >= 400
 */
async function requestEmulatorJson(url, init = {}) {
  const res = await fetch(url, init)
  const text = await res.text()
  if (!res.ok) {
    throw new Error(`Lỗi Emulator (${res.status} ${res.statusText}) tại ${url}: ${text}`)
  }
  return text ? JSON.parse(text) : {}
}

/**
 * Kiểm tra cả Auth Emulator (`:9099`) và Firestore Emulator (`:8080`) có đang chạy hay không.
 *
 * @returns {Promise<void>} Hoàn tất nếu cả hai emulator đều phản hồi
 * @throws {Error} Khi một trong hai emulator chưa được khởi động
 */
async function ensureEmulatorsRunning() {
  try {
    await requestEmulatorJson(
      `${AUTH_EMULATOR_ORIGIN}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:query`,
      {
        method: 'POST',
        headers: { ...OWNER_AUTH_HEADERS, 'Content-Type': 'application/json' },
        body: '{}',
      },
    )
  } catch (error) {
    throw new Error(
      `Không kết nối được Firebase Auth Emulator tại ${AUTH_EMULATOR_ORIGIN}. Hãy chạy "npm run emulators" trước.\nChi tiết: ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  try {
    await requestEmulatorJson(`${FIRESTORE_DOCUMENTS_BASE}/trips?pageSize=1`, {
      headers: OWNER_AUTH_HEADERS,
    })
  } catch (error) {
    throw new Error(
      `Không kết nối được Firestore Emulator tại ${FIRESTORE_EMULATOR_ORIGIN}. Hãy chạy "npm run emulators" trước.\nChi tiết: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/**
 * Lấy danh sách toàn bộ tài khoản đang tồn tại trong Auth Emulator.
 *
 * @returns {Promise<Array<{ localId: string, email?: string, displayName?: string, emailVerified?: boolean }>>} Danh sách user
 */
async function listEmulatorAccounts() {
  const data = await requestEmulatorJson(
    `${AUTH_EMULATOR_ORIGIN}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:query`,
    {
      method: 'POST',
      headers: { ...OWNER_AUTH_HEADERS, 'Content-Type': 'application/json' },
      body: '{}',
    },
  )
  return Array.isArray(data.userInfo) ? data.userInfo : []
}

/**
 * Tìm tài khoản theo email trong Auth Emulator; nếu chưa có thì tạo mới với trạng thái `emailVerified` chỉ định.
 *
 * @param {object} params - Thông số tài khoản cần đảm bảo tồn tại
 * @param {string} params.email - Địa chỉ email đăng nhập
 * @param {string} params.password - Mật khẩu dùng cho Email/Password
 * @param {string} params.displayName - Tên hiển thị
 * @param {boolean} params.emailVerified - Cờ xác thực email trong JWT
 * @returns {Promise<{ uid: string, email: string, created: boolean }>} UID, email và cờ cho biết tài khoản mới được tạo hay tái sử dụng
 */
async function ensureAuthAccount({ email, password, displayName, emailVerified }) {
  const normalizedEmail = email.trim().toLowerCase()
  const accounts = await listEmulatorAccounts()
  const existing = accounts.find((acc) => acc.email?.toLowerCase() === normalizedEmail)

  if (existing) {
    return {
      uid: existing.localId,
      email: existing.email ?? email,
      created: false,
    }
  }

  const created = await requestEmulatorJson(
    `${AUTH_EMULATOR_ORIGIN}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts`,
    {
      method: 'POST',
      headers: { ...OWNER_AUTH_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: email.trim(),
        password,
        displayName,
        emailVerified,
      }),
    },
  )

  return {
    uid: created.localId,
    email: created.email ?? email.trim(),
    created: true,
  }
}

/**
 * Xác định UID chính sẽ sở hữu bộ dữ liệu mẫu chính:
 * Ưu tiên `--uid` → `--email` → user đã xác thực hiện có (khác tài khoản phụ) → tạo `admin@tripsplit.dev`.
 *
 * @param {{ uid?: string, email?: string }} options - Tùy chọn CLI
 * @returns {Promise<{ uid: string, email?: string, createdDefaultAdmin: boolean }>} Thông tin chủ chuyến đi chính
 */
async function resolvePrimaryAccount(options) {
  if (options.uid) {
    const accounts = await listEmulatorAccounts()
    const matched = accounts.find((acc) => acc.localId === options.uid)
    return {
      uid: options.uid,
      email: matched?.email,
      createdDefaultAdmin: false,
    }
  }

  if (options.email) {
    const acc = await ensureAuthAccount({
      email: options.email,
      password: DEFAULT_TEST_PASSWORD,
      displayName: 'Admin Demo',
      emailVerified: true,
    })
    return {
      uid: acc.uid,
      email: acc.email,
      createdDefaultAdmin: acc.created,
    }
  }

  const accounts = await listEmulatorAccounts()
  const existingOrganizer = accounts.find(
    (acc) =>
      acc.emailVerified === true &&
      (!acc.email || !RESERVED_HELPER_EMAILS.has(acc.email.toLowerCase())),
  )

  if (existingOrganizer) {
    return {
      uid: existingOrganizer.localId,
      email: existingOrganizer.email,
      createdDefaultAdmin: false,
    }
  }

  const createdAdmin = await ensureAuthAccount({
    email: DEFAULT_ADMIN_EMAIL,
    password: DEFAULT_TEST_PASSWORD,
    displayName: 'Admin Demo',
    emailVerified: true,
  })

  return {
    uid: createdAdmin.uid,
    email: createdAdmin.email,
    createdDefaultAdmin: true,
  }
}

/**
 * Xóa toàn bộ document trong Firestore Emulator (`--reset`).
 *
 * @returns {Promise<void>} Hoàn tất khi Firestore Emulator trống
 */
async function wipeFirestoreEmulator() {
  await requestEmulatorJson(
    `${FIRESTORE_EMULATOR_ORIGIN}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    {
      method: 'DELETE',
      headers: OWNER_AUTH_HEADERS,
    },
  )
}

/**
 * Ghi đè (upsert) một document Firestore tại đường dẫn tương đối `docPath` với quyền admin emulator.
 *
 * @param {string} docPath - Đường dẫn tài liệu dưới `documents/` (vd. `'trips/dalat2026a'`)
 * @param {Record<string, unknown>} data - Dữ liệu thô sẽ được chuyển thành Firestore fields
 * @returns {Promise<void>} Hoàn tất sau khi `PATCH` thành công
 */
async function setFirestoreDoc(docPath, data) {
  await requestEmulatorJson(`${FIRESTORE_DOCUMENTS_BASE}/${docPath}`, {
    method: 'PATCH',
    headers: { ...OWNER_AUTH_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: toFirestoreFields(data),
    }),
  })
}

/**
 * Xóa toàn bộ document hiện có trong một subcollection của chuyến đi trước khi seed lại,
 * giúp chạy `npm run seed` nhiều lần luôn idempotent và không để lại bản ghi thừa.
 *
 * @param {string} collectionPath - Đường dẫn collection tương đối dưới `documents/`
 * @returns {Promise<void>} Hoàn tất khi subcollection đã sạch
 */
async function clearCollectionDocs(collectionPath) {
  let pageToken = ''
  do {
    const querySuffix = pageToken
      ? `?pageSize=500&pageToken=${encodeURIComponent(pageToken)}`
      : '?pageSize=500'
    const listing = await requestEmulatorJson(
      `${FIRESTORE_DOCUMENTS_BASE}/${collectionPath}${querySuffix}`,
      { headers: OWNER_AUTH_HEADERS },
    )

    const docs = Array.isArray(listing.documents) ? listing.documents : []
    for (const item of docs) {
      if (typeof item?.name === 'string') {
        await requestEmulatorJson(`${FIRESTORE_EMULATOR_ORIGIN}/v1/${item.name}`, {
          method: 'DELETE',
          headers: OWNER_AUTH_HEADERS,
        })
      }
    }
    pageToken = typeof listing.nextPageToken === 'string' ? listing.nextPageToken : ''
  } while (pageToken)
}

/**
 * Chuyển dữ liệu bạn bè sang cấu trúc `Member` nhúng trong document `trips/{tripId}` (không kèm ảnh QR).
 *
 * @param {{ id: string, name: string, bankBin?: string, bankShortName?: string, accountNo?: string, accountName?: string, momoQrDataUrl?: string }} friend - Hồ sơ bạn bè nguồn
 * @returns {Record<string, unknown>} Bản sao `Member` hợp lệ schema
 */
function toTripMember(friend) {
  return {
    id: friend.id,
    name: friend.name,
    bankBin: friend.bankBin,
    bankShortName: friend.bankShortName,
    accountNo: friend.accountNo,
    accountName: friend.accountName,
    hasStaticQr: Boolean(friend.momoQrDataUrl),
  }
}

/**
 * Tạo tập dữ liệu mẫu đầy đủ (8 bạn bè, 4 chuyến đi chính, 1 chuyến cô lập của Bạn B)
 * khớp chặt `src/data/types.ts` và `firestore.rules`.
 *
 * @returns {{
 *   primaryFriends: Array<Record<string, any>>,
 *   primaryTrips: Array<Record<string, any>>,
 *   secondaryFriends: Array<Record<string, any>>,
 *   secondaryTrips: Array<Record<string, any>>
 * }} Bộ dữ liệu mẫu đã dựng sẵn
 */
function buildMockDataset() {
  const qrSang = buildMockQrDataUrl(1)
  const qrPhung = buildMockQrDataUrl(2)

  const primaryFriends = [
    {
      id: 'f_sang',
      name: 'Sang',
      bankBin: '970436',
      bankShortName: 'Vietcombank',
      accountNo: '1023456789',
      accountName: 'NGUYEN NGOC THANH SANG',
      momoQrDataUrl: qrSang,
    },
    {
      id: 'f_phung',
      name: 'Phụng',
      bankBin: '970407',
      bankShortName: 'Techcombank',
      accountNo: '19034567890011',
      accountName: 'TRAN THI MY PHUNG',
      momoQrDataUrl: qrPhung,
    },
    {
      id: 'f_chung',
      name: 'Chung',
      bankBin: '970422',
      bankShortName: 'MBBank',
      accountNo: '098765432100',
      accountName: 'NGUYEN VAN CHUNG',
    },
    {
      id: 'f_mo',
      name: 'Mơ',
      bankBin: '970423',
      bankShortName: 'TPBank',
      accountNo: '03456789012',
      accountName: 'LE THI MO',
    },
    {
      id: 'f_minh',
      name: 'Minh',
      bankBin: '970418',
      bankShortName: 'BIDV',
      accountNo: '31410001234567',
      accountName: 'PHAM QUANG MINH',
    },
    {
      id: 'f_linh',
      name: 'Linh',
      bankBin: '970416',
      bankShortName: 'ACB',
      accountNo: '228899110',
      accountName: 'VO NGOC LINH',
    },
    {
      id: 'f_khoa',
      name: 'Khoa',
      bankBin: '970432',
      bankShortName: 'VPBank',
      accountNo: '189012345',
      accountName: 'HOANG ANH KHOA',
    },
    {
      // Cố ý để trống thông tin ngân hàng & QR để test fallback trên QrSheet và AdminFriends
      id: 'f_thao',
      name: 'Thảo',
    },
  ]

  const friendById = new Map(primaryFriends.map((f) => [f.id, f]))
  const pickMembers = (ids) => ids.map((id) => toTripMember(friendById.get(id)))

  const primaryTrips = [
    {
      id: 'dalat2026a',
      name: 'Đà Lạt 2026 — Săn mây',
      startDate: '2026-12-18',
      endDate: '2026-12-20',
      memberIds: ['f_sang', 'f_phung', 'f_chung', 'f_mo'],
      members: pickMembers(['f_sang', 'f_phung', 'f_chung', 'f_mo']),
      allowGuestExpenses: true,
      locked: false,
      createdAt: new Date('2026-12-01T08:00:00.000Z'),
      updatedAt: new Date('2026-12-05T10:30:00.000Z'),
      memberQrs: {
        f_sang: qrSang,
        f_phung: qrPhung,
      },
      expenses: [
        {
          id: 'exp_dl_01',
          name: 'Homestay 2 đêm',
          amount: 2400000,
          payerId: 'f_sang',
          participantIds: ['f_sang', 'f_phung', 'f_chung', 'f_mo'],
          fixedAmounts: {},
          note: 'Homestay view đồi thông gần chợ đêm',
          date: '2026-12-18',
          createdBy: 'admin',
          createdAt: new Date('2026-12-18T09:00:00.000Z'),
          updatedAt: new Date('2026-12-18T09:00:00.000Z'),
        },
        {
          id: 'exp_dl_02',
          name: 'Ăn sáng',
          amount: 190000,
          payerId: 'f_sang',
          participantIds: ['f_sang', 'f_phung', 'f_chung', 'f_mo'],
          // Ví dụ kinh điển DESIGN.md §8.2: 190k, Chung 45k + Mơ 45k -> Sang & Phụng mỗi người 50k
          fixedAmounts: { f_chung: 45000, f_mo: 45000 },
          note: 'Bánh căn + sữa đậu nành nóng',
          date: '2026-12-19',
          createdBy: 'admin',
          createdAt: new Date('2026-12-19T01:30:00.000Z'),
          updatedAt: new Date('2026-12-19T01:30:00.000Z'),
        },
        {
          id: 'exp_dl_03',
          name: 'Lẩu gà lá é Tao Ngộ',
          amount: 680000,
          payerId: 'f_phung',
          participantIds: ['f_sang', 'f_phung', 'f_chung', 'f_mo'],
          fixedAmounts: {},
          note: '',
          date: '2026-12-19',
          createdBy: 'admin',
          createdAt: new Date('2026-12-19T12:15:00.000Z'),
          updatedAt: new Date('2026-12-19T12:15:00.000Z'),
        },
        {
          id: 'exp_dl_04',
          name: 'Cà phê săn mây Cầu Đất',
          amount: 250000,
          payerId: 'f_chung',
          // Chia 3 người dư 1đ (83.334 + 83.333 + 83.333) để test làm tròn theo thứ tự thành viên
          participantIds: ['f_sang', 'f_phung', 'f_chung'],
          fixedAmounts: {},
          note: 'Mơ ngủ nướng ở homestay',
          date: '2026-12-19',
          createdBy: 'guest',
          createdAt: new Date('2026-12-19T00:45:00.000Z'),
          updatedAt: new Date('2026-12-19T00:45:00.000Z'),
        },
        {
          id: 'exp_dl_05',
          name: 'Thuê xe máy + đổ xăng',
          amount: 520000,
          payerId: 'f_phung',
          participantIds: ['f_sang', 'f_phung', 'f_chung', 'f_mo'],
          // Cả 4 người đều nhập số cố định khớp tổng 520k
          fixedAmounts: { f_sang: 150000, f_phung: 150000, f_chung: 110000, f_mo: 110000 },
          note: '2 chiếc tay ga + 2 bình xăng',
          date: '2026-12-18',
          createdBy: 'guest',
          createdAt: new Date('2026-12-18T10:15:00.000Z'),
          updatedAt: new Date('2026-12-18T10:15:00.000Z'),
        },
        {
          id: 'exp_dl_06',
          name: 'Mua dâu tây & đặc sản',
          amount: 360000,
          payerId: 'f_mo',
          // Người ứng tiền (Mơ) không nằm trong danh sách người tham gia chia
          participantIds: ['f_sang', 'f_phung'],
          fixedAmounts: {},
          note: 'Mơ mua hộ Sang và Phụng',
          date: '2026-12-20',
          createdBy: 'admin',
          createdAt: new Date('2026-12-20T03:00:00.000Z'),
          updatedAt: new Date('2026-12-20T03:00:00.000Z'),
        },
      ],
      payments: [
        {
          id: 'pay_dl_01',
          fromId: 'f_chung',
          toId: 'f_sang',
          amount: 300000,
          note: 'Trả trước một phần tiền homestay',
          markedBy: 'guest',
          paidAt: new Date('2026-12-20T07:00:00.000Z'),
        },
      ],
    },
    {
      id: 'phuquoc26b',
      name: 'Phú Quốc 4N3Đ',
      startDate: '2026-11-05',
      endDate: '2026-11-08',
      memberIds: ['f_sang', 'f_phung', 'f_minh', 'f_linh', 'f_khoa', 'f_thao'],
      members: pickMembers(['f_sang', 'f_phung', 'f_minh', 'f_linh', 'f_khoa', 'f_thao']),
      allowGuestExpenses: false,
      locked: false,
      createdAt: new Date('2026-11-01T08:00:00.000Z'),
      updatedAt: new Date('2026-11-08T14:00:00.000Z'),
      memberQrs: {
        f_sang: qrSang,
        f_phung: qrPhung,
      },
      expenses: [
        {
          id: 'exp_pq_01',
          name: 'Vé máy bay khứ hồi',
          amount: 10800000,
          payerId: 'f_sang',
          participantIds: ['f_sang', 'f_phung', 'f_minh', 'f_linh', 'f_khoa', 'f_thao'],
          fixedAmounts: {},
          note: 'Vietjet đặt chung 1 mã',
          date: '2026-11-05',
          createdBy: 'admin',
          createdAt: new Date('2026-11-05T04:00:00.000Z'),
          updatedAt: new Date('2026-11-05T04:00:00.000Z'),
        },
        {
          id: 'exp_pq_02',
          name: 'Villa 3 đêm gần biển',
          amount: 7200000,
          payerId: 'f_minh',
          participantIds: ['f_sang', 'f_phung', 'f_minh', 'f_linh', 'f_khoa', 'f_thao'],
          fixedAmounts: {},
          note: '',
          date: '2026-11-05',
          createdBy: 'admin',
          createdAt: new Date('2026-11-05T07:30:00.000Z'),
          updatedAt: new Date('2026-11-05T07:30:00.000Z'),
        },
        {
          id: 'exp_pq_03',
          name: 'Tour 4 đảo + cáp treo Hòn Thơm',
          amount: 4500000,
          payerId: 'f_linh',
          participantIds: ['f_sang', 'f_phung', 'f_minh', 'f_linh', 'f_khoa'],
          fixedAmounts: {},
          note: 'Thảo ở villa nghỉ',
          date: '2026-11-06',
          createdBy: 'admin',
          createdAt: new Date('2026-11-06T03:00:00.000Z'),
          updatedAt: new Date('2026-11-06T03:00:00.000Z'),
        },
        {
          id: 'exp_pq_04',
          name: 'Hải sản chợ đêm Dương Đông',
          amount: 2350000,
          // Thảo chưa có STK/QR nhưng ứng tiền -> test trường hợp chủ nợ thiếu thông tin ngân hàng
          payerId: 'f_thao',
          participantIds: ['f_sang', 'f_phung', 'f_minh', 'f_linh', 'f_khoa', 'f_thao'],
          fixedAmounts: { f_khoa: 550000 },
          note: 'Khoa ăn thêm 1kg ghẹ',
          date: '2026-11-06',
          createdBy: 'admin',
          createdAt: new Date('2026-11-06T12:30:00.000Z'),
          updatedAt: new Date('2026-11-06T12:30:00.000Z'),
        },
        {
          id: 'exp_pq_05',
          name: 'Taxi sân bay & di chuyển',
          amount: 1150000,
          payerId: 'f_khoa',
          participantIds: ['f_sang', 'f_phung', 'f_minh', 'f_linh', 'f_khoa', 'f_thao'],
          fixedAmounts: {},
          note: '',
          date: '2026-11-08',
          createdBy: 'admin',
          createdAt: new Date('2026-11-08T09:00:00.000Z'),
          updatedAt: new Date('2026-11-08T09:00:00.000Z'),
        },
      ],
      payments: [
        {
          id: 'pay_pq_01',
          fromId: 'f_phung',
          toId: 'f_sang',
          amount: 2000000,
          note: 'Chuyển đợt 1 vé máy bay',
          markedBy: 'guest',
          paidAt: new Date('2026-11-07T08:00:00.000Z'),
        },
        {
          id: 'pay_pq_02',
          fromId: 'f_khoa',
          toId: 'f_minh',
          amount: 1500000,
          note: 'Xác nhận đã nhận tiền mặt',
          markedBy: 'admin',
          paidAt: new Date('2026-11-08T11:30:00.000Z'),
        },
      ],
    },
    {
      id: 'vungtau26c',
      name: 'Vũng Tàu cuối tuần (Đã chốt sổ)',
      startDate: '2026-10-10',
      endDate: '2026-10-11',
      memberIds: ['f_sang', 'f_chung', 'f_mo', 'f_linh'],
      members: pickMembers(['f_sang', 'f_chung', 'f_mo', 'f_linh']),
      allowGuestExpenses: false,
      locked: true,
      createdAt: new Date('2026-10-08T08:00:00.000Z'),
      updatedAt: new Date('2026-10-12T10:00:00.000Z'),
      memberQrs: {
        f_sang: qrSang,
      },
      expenses: [
        {
          id: 'exp_vt_01',
          name: 'Thuê xe 7 chỗ + xăng',
          amount: 1000000,
          payerId: 'f_sang',
          participantIds: ['f_sang', 'f_chung', 'f_mo', 'f_linh'],
          fixedAmounts: {},
          note: '',
          date: '2026-10-10',
          createdBy: 'admin',
          createdAt: new Date('2026-10-10T02:00:00.000Z'),
          updatedAt: new Date('2026-10-10T02:00:00.000Z'),
        },
        {
          id: 'exp_vt_02',
          name: 'Hải sản Gành Hào',
          amount: 600000,
          payerId: 'f_chung',
          participantIds: ['f_sang', 'f_chung', 'f_mo', 'f_linh'],
          fixedAmounts: {},
          note: 'Bữa tối ven biển',
          date: '2026-10-10',
          createdBy: 'admin',
          createdAt: new Date('2026-10-10T12:00:00.000Z'),
          updatedAt: new Date('2026-10-10T12:00:00.000Z'),
        },
      ],
      // Tổng chi 1.600k -> 400k/người; Sang +600k, Chung +200k, Mơ -400k, Linh -400k -> trả đủ về 0đ
      payments: [
        {
          id: 'pay_vt_01',
          fromId: 'f_mo',
          toId: 'f_sang',
          amount: 400000,
          note: 'Ck VCB',
          markedBy: 'guest',
          paidAt: new Date('2026-10-11T09:00:00.000Z'),
        },
        {
          id: 'pay_vt_02',
          fromId: 'f_linh',
          toId: 'f_sang',
          amount: 200000,
          note: '',
          markedBy: 'guest',
          paidAt: new Date('2026-10-11T09:30:00.000Z'),
        },
        {
          id: 'pay_vt_03',
          fromId: 'f_linh',
          toId: 'f_chung',
          amount: 200000,
          note: 'Chốt sổ',
          markedBy: 'admin',
          paidAt: new Date('2026-10-11T10:00:00.000Z'),
        },
      ],
    },
    {
      id: 'nhatrang6d',
      name: 'Nha Trang tháng tới',
      startDate: '2027-01-15',
      endDate: '2027-01-18',
      memberIds: ['f_sang', 'f_phung', 'f_minh', 'f_linh'],
      members: pickMembers(['f_sang', 'f_phung', 'f_minh', 'f_linh']),
      allowGuestExpenses: true,
      locked: false,
      createdAt: new Date('2026-12-05T12:00:00.000Z'),
      updatedAt: new Date('2026-12-05T12:00:00.000Z'),
      memberQrs: {
        f_sang: qrSang,
        f_phung: qrPhung,
      },
      // Chuyến mới tạo chưa có khoản chi hay thanh toán nào để test trạng thái trống (empty state)
      expenses: [],
      payments: [],
    },
  ]

  const secondaryFriends = [
    {
      id: 'f_an',
      name: 'An',
      bankBin: '970415',
      bankShortName: 'VietinBank',
      accountNo: '101000123456',
      accountName: 'TRAN VAN AN',
    },
    {
      id: 'f_binh',
      name: 'Bình',
      bankBin: '970407',
      bankShortName: 'Techcombank',
      accountNo: '190200998877',
      accountName: 'LE QUOC BINH',
    },
  ]

  const secondaryTrips = [
    {
      id: 'sapa20269e',
      name: 'Sapa mùa lúa chín (Chuyến của Bạn B)',
      startDate: '2026-09-20',
      endDate: '2026-09-22',
      memberIds: ['f_an', 'f_binh'],
      members: secondaryFriends.map((f) => toTripMember(f)),
      allowGuestExpenses: true,
      locked: false,
      createdAt: new Date('2026-09-15T08:00:00.000Z'),
      updatedAt: new Date('2026-09-20T08:00:00.000Z'),
      memberQrs: {},
      expenses: [
        {
          id: 'exp_sp_01',
          name: 'Xe giường nằm khứ hồi',
          amount: 900000,
          payerId: 'f_an',
          participantIds: ['f_an', 'f_binh'],
          fixedAmounts: {},
          note: '',
          date: '2026-09-20',
          createdBy: 'admin',
          createdAt: new Date('2026-09-20T05:00:00.000Z'),
          updatedAt: new Date('2026-09-20T05:00:00.000Z'),
        },
      ],
      payments: [],
    },
  ]

  return {
    primaryFriends,
    primaryTrips,
    secondaryFriends,
    secondaryTrips,
  }
}

/**
 * Ghi danh sách bạn bè và chuyến đi (kèm `expenses`, `payments`, `memberQrs`) cho một chủ sở hữu cụ thể.
 *
 * @param {string} ownerUid - UID chủ sở hữu trong Firebase Auth Emulator
 * @param {Array<Record<string, any>>} friends - Danh sách bạn bè cần ghi vào `users/{ownerUid}/friends`
 * @param {Array<Record<string, any>>} trips - Danh sách chuyến đi cần ghi vào `trips`
 * @param {boolean} skipSubcollectionCleanup - `true` nếu vừa xóa toàn bộ Firestore bằng `--reset`
 * @returns {Promise<void>} Hoàn tất sau khi ghi xong toàn bộ document
 */
async function seedOwnerDataset(ownerUid, friends, trips, skipSubcollectionCleanup) {
  const now = new Date('2026-12-01T08:00:00.000Z')

  for (const friend of friends) {
    await setFirestoreDoc(`users/${ownerUid}/friends/${friend.id}`, {
      name: friend.name,
      bankBin: friend.bankBin,
      bankShortName: friend.bankShortName,
      accountNo: friend.accountNo,
      accountName: friend.accountName,
      momoQrDataUrl: friend.momoQrDataUrl,
      createdAt: now,
      updatedAt: now,
    })
  }

  for (const trip of trips) {
    if (!skipSubcollectionCleanup) {
      await clearCollectionDocs(`trips/${trip.id}/expenses`)
      await clearCollectionDocs(`trips/${trip.id}/payments`)
      await clearCollectionDocs(`trips/${trip.id}/memberQrs`)
    }

    await setFirestoreDoc(`trips/${trip.id}`, {
      ownerUid,
      name: trip.name,
      startDate: trip.startDate,
      endDate: trip.endDate,
      members: trip.members,
      memberIds: trip.memberIds,
      allowGuestExpenses: trip.allowGuestExpenses,
      locked: trip.locked,
      createdAt: trip.createdAt,
      updatedAt: trip.updatedAt,
    })

    for (const [memberId, dataUrl] of Object.entries(trip.memberQrs)) {
      await setFirestoreDoc(`trips/${trip.id}/memberQrs/${memberId}`, {
        dataUrl,
        updatedAt: trip.updatedAt,
      })
    }

    for (const exp of trip.expenses) {
      await setFirestoreDoc(`trips/${trip.id}/expenses/${exp.id}`, {
        name: exp.name,
        amount: exp.amount,
        payerId: exp.payerId,
        participantIds: exp.participantIds,
        fixedAmounts: exp.fixedAmounts,
        note: exp.note,
        date: exp.date,
        createdBy: exp.createdBy,
        createdAt: exp.createdAt,
        updatedAt: exp.updatedAt,
      })
    }

    for (const pay of trip.payments) {
      await setFirestoreDoc(`trips/${trip.id}/payments/${pay.id}`, {
        fromId: pay.fromId,
        toId: pay.toId,
        amount: pay.amount,
        note: pay.note,
        markedBy: pay.markedBy,
        paidAt: pay.paidAt,
      })
    }
  }
}

/**
 * Điểm vào chính: kiểm tra emulator, chuẩn bị tài khoản test, ghi dữ liệu mẫu và in hướng dẫn kiểm thử.
 *
 * @returns {Promise<void>} Hoàn tất toàn bộ quy trình seed
 */
async function main() {
  const options = parseCliArgs(process.argv.slice(2))
  await ensureEmulatorsRunning()

  if (options.reset) {
    await wipeFirestoreEmulator()
    console.log('Đã xóa sạch dữ liệu Firestore Emulator (--reset).')
  }

  const primary = await resolvePrimaryAccount(options)
  const secondary = await ensureAuthAccount({
    email: 'ban@tripsplit.dev',
    password: DEFAULT_TEST_PASSWORD,
    displayName: 'Bạn B',
    emailVerified: true,
  })
  const unverified = await ensureAuthAccount({
    email: 'chuaxacthuc@tripsplit.dev',
    password: DEFAULT_TEST_PASSWORD,
    displayName: 'Chưa xác thực',
    emailVerified: false,
  })

  const dataset = buildMockDataset()
  await seedOwnerDataset(primary.uid, dataset.primaryFriends, dataset.primaryTrips, options.reset)
  await seedOwnerDataset(
    secondary.uid,
    dataset.secondaryFriends,
    dataset.secondaryTrips,
    options.reset,
  )

  console.log('')
  console.log('=== ĐÃ SEED MOCK DATA VÀO FIREBASE EMULATOR ===')
  console.log(
    `Chủ chuyến đi chính: ${primary.email ?? '(không có email)'} | UID: ${primary.uid}`,
  )
  console.log(
    `  - Danh bạ: ${dataset.primaryFriends.length} bạn bè (users/${primary.uid}/friends)`,
  )
  console.log(`  - Chuyến đi: ${dataset.primaryTrips.length} chuyến`)
  console.log('')
  console.log('Đường dẫn test nhanh trên dev server (http://localhost:5173):')
  console.log('  - Quản lý chuyến đi : http://localhost:5173/trips')
  console.log('  - Danh bạ bạn bè    : http://localhost:5173/friends')
  console.log('  - Đà Lạt (đầy đủ)   : http://localhost:5173/t/dalat2026a')
  console.log('  - Phú Quốc (6 người): http://localhost:5173/t/phuquoc26b')
  console.log('  - Vũng Tàu (đã chốt): http://localhost:5173/t/vungtau26c')
  console.log('  - Nha Trang (trống) : http://localhost:5173/t/nhatrang6d')
  console.log('  - Sapa (của Bạn B)  : http://localhost:5173/t/sapa20269e')
  console.log('')
  console.log('Tài khoản test Email/Mật khẩu (trang http://localhost:5173/login):')
  if (primary.createdDefaultAdmin && primary.email) {
    console.log(`  - Chủ chính (mới tạo): ${primary.email} / ${DEFAULT_TEST_PASSWORD}`)
  }
  console.log(`  - Cách ly đa user    : ${secondary.email} / ${DEFAULT_TEST_PASSWORD}`)
  console.log(`  - Chưa xác thực email: ${unverified.email} / ${DEFAULT_TEST_PASSWORD}`)
  console.log('')
  console.log('Emulator UI: http://127.0.0.1:4000')
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
