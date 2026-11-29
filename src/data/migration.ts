/**
 * Tiện ích đồng bộ dữ liệu cũ sang mô hình đa người dùng trong giai đoạn Bridge (PR-A).
 * Gắn `ownerUid` cho các chuyến đi chưa có chủ (bảo toàn `updatedAt`), đồng bộ mirror `/friends`
 * sang `users/{adminUid}/friends` giữ nguyên `Timestamp` gốc và trả về kết quả hậu kiểm.
 * File tạm của PR-A — sẽ được gỡ bỏ ở PR-B sau khi Production hoàn tất đồng bộ.
 */
import {
  collection,
  doc,
  type Firestore,
  getDocs,
  updateDoc,
  writeBatch,
} from 'firebase/firestore'

/** Giới hạn thao tác trong mỗi `writeBatch` của Firestore (trần cứng 500, chừa biên an toàn 450). */
const BATCH_LIMIT = 450

/**
 * Báo cáo kết quả đồng bộ và hậu kiểm sau khi chạy `syncLegacyDataForAdmin`.
 */
export interface LegacySyncReport {
  /** Số chuyến đi mới được gắn thêm `ownerUid` trong lượt chạy này. */
  tripsClaimed: number
  /** Số hồ sơ bạn bè đã ghi đè từ `/friends` sang `users/{adminUid}/friends`. */
  friendsWritten: number
  /** Số hồ sơ dư trong `users/{adminUid}/friends` đã bị xóa do không còn trong `/friends`. */
  friendsRemoved: number
  /** Tổng số chuyến đi hiện có sau đồng bộ. */
  totalTrips: number
  /** Số chuyến đi vẫn còn thiếu `ownerUid` sau hậu kiểm (phải bằng `0` trước khi lên PR-B). */
  missingOwnerTripsCount: number
  /** Tổng số bạn bè trong collection `/friends` gốc tại thời điểm hậu kiểm. */
  legacyFriendsCount: number
  /** Tổng số bạn bè trong `users/{adminUid}/friends` tại thời điểm hậu kiểm. */
  mirroredFriendsCount: number
  /** `true` nếu tập ID của `/friends` và `users/{adminUid}/friends` khớp tuyệt đối 1-1. */
  friendsMatched: boolean
}

/**
 * Thực thi đồng bộ dữ liệu cũ cho Admin dưới Bridge Rules và chạy hậu kiểm đối chiếu.
 *
 * 1. Đọc danh sách `/trips`, `/friends`, và `users/{adminUid}/friends`.
 * 2. Với mọi chuyến chưa có `ownerUid`, chỉ gọi `updateDoc(..., { ownerUid })` để giữ nguyên `updatedAt`.
 * 3. Đồng bộ mirror `/friends` → `users/{adminUid}/friends` theo batch: ghi đè toàn bộ bản ghi gốc
 *    (giữ nguyên `createdAt`/`updatedAt`) và xóa các bản ghi dư không còn ở `/friends`.
 * 4. Đọc lại từ Firestore để hậu kiểm `missingOwnerTripsCount` và sự khớp nhau 1-1 của danh bạ.
 *
 * @param firestore - Thực thể Firestore đang kết nối (Emulator hoặc Production)
 * @param adminUid - UID của tài khoản quản trị hiện tại
 * @returns Báo cáo số lượng đã đồng bộ và kết quả hậu kiểm
 * @throws {Error} Khi `adminUid` rỗng hoặc Firestore từ chối quyền ghi/đọc
 */
export async function syncLegacyDataForAdmin(
  firestore: Firestore,
  adminUid: string,
): Promise<LegacySyncReport> {
  const uid = adminUid.trim()
  if (!uid) {
    throw new Error('Thiếu mã UID quản trị viên để đồng bộ dữ liệu.')
  }

  const tripsCol = collection(firestore, 'trips')
  const legacyFriendsCol = collection(firestore, 'friends')
  const mirrorFriendsCol = collection(firestore, 'users', uid, 'friends')

  const [tripsSnap, legacyFriendsSnap, mirrorFriendsSnap] = await Promise.all([
    getDocs(tripsCol),
    getDocs(legacyFriendsCol),
    getDocs(mirrorFriendsCol),
  ])

  // Bước 1: gắn ownerUid cho các chuyến cũ thiếu trường này (update đúng 1 field để không nhảy updatedAt)
  let tripsClaimed = 0
  for (const tripDoc of tripsSnap.docs) {
    const data = tripDoc.data()
    if (typeof data.ownerUid !== 'string' || data.ownerUid.trim().length === 0) {
      await updateDoc(doc(firestore, 'trips', tripDoc.id), { ownerUid: uid })
      tripsClaimed += 1
    }
  }

  // Bước 2: đồng bộ mirror danh bạ — ghi đè toàn bộ từ /friends và xóa doc dư ở ngăn đích
  const legacyIds = new Set(legacyFriendsSnap.docs.map((d) => d.id))
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = []

  for (const friendDoc of legacyFriendsSnap.docs) {
    const targetRef = doc(firestore, 'users', uid, 'friends', friendDoc.id)
    const payload = friendDoc.data()
    ops.push((batch) => batch.set(targetRef, payload))
  }

  let friendsRemoved = 0
  for (const mirrorDoc of mirrorFriendsSnap.docs) {
    if (!legacyIds.has(mirrorDoc.id)) {
      const staleRef = doc(firestore, 'users', uid, 'friends', mirrorDoc.id)
      ops.push((batch) => batch.delete(staleRef))
      friendsRemoved += 1
    }
  }

  for (let i = 0; i < ops.length; i += BATCH_LIMIT) {
    const batch = writeBatch(firestore)
    for (const applyOp of ops.slice(i, i + BATCH_LIMIT)) {
      applyOp(batch)
    }
    await batch.commit()
  }

  // Bước 3: hậu kiểm độc lập bằng cách đọc lại trạng thái thực tế sau đồng bộ
  const [verifyTripsSnap, verifyLegacySnap, verifyMirrorSnap] = await Promise.all([
    getDocs(tripsCol),
    getDocs(legacyFriendsCol),
    getDocs(mirrorFriendsCol),
  ])

  const missingOwnerTripsCount = verifyTripsSnap.docs.filter((d) => {
    const owner = d.data().ownerUid
    return typeof owner !== 'string' || owner.trim().length === 0
  }).length

  const verifyLegacyIds = new Set(verifyLegacySnap.docs.map((d) => d.id))
  const verifyMirrorIds = new Set(verifyMirrorSnap.docs.map((d) => d.id))
  const friendsMatched =
    verifyLegacyIds.size === verifyMirrorIds.size &&
    [...verifyLegacyIds].every((id) => verifyMirrorIds.has(id))

  return {
    tripsClaimed,
    friendsWritten: legacyFriendsSnap.size,
    friendsRemoved,
    totalTrips: verifyTripsSnap.size,
    missingOwnerTripsCount,
    legacyFriendsCount: verifyLegacySnap.size,
    mirroredFriendsCount: verifyMirrorSnap.size,
    friendsMatched,
  }
}
