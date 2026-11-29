/**
 * Tiện ích khởi tạo môi trường kiểm thử Firestore Security Rules trên Emulator.
 * Cung cấp các context đa người dùng (Alice, Bob đã xác thực email; tài khoản chưa xác thực email; khách ẩn danh).
 * Chỉ dùng cho test tích hợp trong thư mục `tests/`; không import vào mã nguồn ứng dụng `src/`.
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  initializeTestEnvironment,
  type RulesTestContext,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { doc, type Firestore, serverTimestamp, setDoc } from 'firebase/firestore'

const RULES_PATH = path.resolve(import.meta.dirname, '../../firestore.rules')

/** UID mẫu đại diện cho chủ chuyến đi thứ nhất (đã xác thực email). */
export const ALICE_UID = 'alice-uid-001'

/** UID mẫu đại diện cho chủ chuyến đi thứ hai (đã xác thực email). */
export const BOB_UID = 'bob-uid-002'

/** UID mẫu đại diện cho tài khoản đã đăng nhập nhưng chưa xác thực email (`email_verified: false`). */
export const UNVERIFIED_UID = 'unverified-uid-003'

/**
 * Khởi tạo môi trường `RulesTestEnvironment` kết nối tới Firestore Emulator và nạp file `firestore.rules`.
 *
 * @returns Đối tượng môi trường test để tạo context khách/người dùng và dọn dữ liệu giữa các test
 */
export async function makeEnv(): Promise<RulesTestEnvironment> {
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080'
  const [host, portText] = emulatorHost.split(':')
  const port = Number(portText) || 8080
  const rules = fs.readFileSync(RULES_PATH, 'utf8')

  return initializeTestEnvironment({
    projectId: 'demo-tripsplit',
    firestore: { host, port, rules },
  })
}

/**
 * Tạo Firestore context cho người dùng đã đăng nhập VÀ đã xác thực email (`email_verified: true`).
 *
 * @param env - Môi trường test Firestore Emulator
 * @param uid - Firebase Auth UID của người dùng
 * @param email - Địa chỉ email gắn trong JWT claims
 * @returns Thực thể Firestore chạy dưới token đã xác thực email
 */
export function verifiedDb(
  env: RulesTestEnvironment,
  uid = ALICE_UID,
  email = `${uid}@example.com`,
): Firestore {
  const ctx: RulesTestContext = env.authenticatedContext(uid, {
    email,
    email_verified: true,
  })
  return ctx.firestore() as unknown as Firestore
}

/**
 * Tạo Firestore context cho người dùng đã đăng nhập NHƯNG chưa xác thực email (`email_verified: false`).
 *
 * @param env - Môi trường test Firestore Emulator
 * @param uid - Firebase Auth UID của người dùng chưa xác thực
 * @param email - Địa chỉ email chưa xác thực
 * @returns Thực thể Firestore chạy dưới token chưa xác thực email
 */
export function unverifiedDb(
  env: RulesTestEnvironment,
  uid = UNVERIFIED_UID,
  email = 'unverified@example.com',
): Firestore {
  const ctx: RulesTestContext = env.authenticatedContext(uid, {
    email,
    email_verified: false,
  })
  return ctx.firestore() as unknown as Firestore
}

/**
 * Tạo Firestore context cho thành viên khách chưa đăng nhập (không có `request.auth`).
 *
 * @param env - Môi trường test Firestore Emulator
 * @returns Thực thể Firestore chạy ở chế độ ẩn danh hoàn toàn
 */
export function guestDb(env: RulesTestEnvironment): Firestore {
  return env.unauthenticatedContext().firestore() as unknown as Firestore
}

/**
 * Tạo nhanh một chuyến đi mẫu hợp lệ bằng quyền bỏ qua security rules để phục vụ test.
 * Chuyến mặc định thuộc sở hữu `ALICE_UID`, gồm 4 thành viên (`sang`, `chung`, `mo`, `phung`),
 * `allowGuestExpenses: false`, `locked: false`.
 *
 * @param env - Môi trường test đang chạy trên Firestore Emulator
 * @param id - Mã chuyến đi (mặc định `'k3x9p2qm7a'`)
 * @param overrides - Các trường cần ghi đè so với chuyến mẫu mặc định
 */
export async function seedTrip(
  env: RulesTestEnvironment,
  id = 'k3x9p2qm7a',
  overrides: Record<string, unknown> = {},
): Promise<void> {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    await setDoc(doc(db, 'trips', id), {
      ownerUid: ALICE_UID,
      name: 'Đà Lạt 2026',
      startDate: '2026-12-20',
      endDate: '2026-12-22',
      members: [
        {
          id: 'sang',
          name: 'Sang',
          bankBin: '970436',
          bankShortName: 'Vietcombank',
          accountNo: '0123456789',
          accountName: 'NGUYEN NGOC SANG',
          hasStaticQr: false,
        },
        { id: 'chung', name: 'Chung', hasStaticQr: false },
        { id: 'mo', name: 'Mơ', hasStaticQr: false },
        { id: 'phung', name: 'Phụng', hasStaticQr: false },
      ],
      memberIds: ['sang', 'chung', 'mo', 'phung'],
      allowGuestExpenses: false,
      locked: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...overrides,
    })
  })
}
