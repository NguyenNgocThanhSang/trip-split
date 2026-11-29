/**
 * Lớp truy cập danh bạ bạn bè riêng của từng người dùng (`users/{ownerUid}/friends/{friendId}`).
 * Lưu thông tin ngân hàng và ảnh QR MoMo tĩnh để tái sử dụng khi tạo nhiều chuyến đi.
 */
import {
  addDoc,
  collection,
  deleteDoc,
  deleteField,
  doc,
  type Firestore,
  onSnapshot,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore'
import { useEffect, useState } from 'react'
import { logError } from '@/lib/logger'
import { db } from './firebase'
import type { Friend, FriendDoc } from './types'

/** Dữ liệu đầu vào để tạo mới hoặc cập nhật một hồ sơ bạn bè trong danh bạ. */
export type FriendInput = Omit<Friend, 'id' | 'createdAt' | 'updatedAt'> & {
  /** Mã document khi cập nhật; bỏ trống để tạo hồ sơ mới. */
  id?: string
}

/** Kết quả trả về của hook `useFriends`. */
export interface FriendsState {
  /** Trạng thái tải danh bạ bạn bè. */
  status: 'loading' | 'ok' | 'error'
  /** Danh sách bạn bè đã sắp xếp theo tên tiếng Việt. */
  friends: Friend[]
}

/**
 * Lắng nghe realtime danh bạ bạn bè trong ngăn `users/{ownerUid}/friends` và sắp theo tên tiếng Việt (`'vi'`).
 * Đưa `tokenRevision` vào deps để tự đăng ký lại đúng 1 lần khi JWT vừa được làm mới sau lỗi `permission-denied` (B2).
 *
 * @param ownerUid - Firebase Auth UID của người dùng sở hữu danh bạ
 * @param tokenRevision - Số phiên bản token hiện tại từ `useAuth()`
 * @returns Trạng thái tải và danh sách `friends`
 */
export function useFriends(ownerUid: string, tokenRevision = 0): FriendsState {
  const queryKey = `${ownerUid}:${tokenRevision}`
  const [entry, setEntry] = useState<{ key: string; state: FriendsState }>({
    key: queryKey,
    state: { status: 'loading', friends: [] },
  })

  useEffect(() => {
    if (!ownerUid) return

    const unsubscribe = onSnapshot(
      collection(db, 'users', ownerUid, 'friends'),
      (snap) => {
        const friends = snap.docs
          .map((d) => ({ ...(d.data() as FriendDoc), id: d.id }))
          .sort((a, b) => a.name.localeCompare(b.name, 'vi'))
        setEntry({ key: queryKey, state: { status: 'ok', friends } })
      },
      (err) => {
        logError('friends.subscribe', err, { ownerUid, tokenRevision })
        setEntry({ key: queryKey, state: { status: 'error', friends: [] } })
      },
    )
    return () => unsubscribe()
  }, [ownerUid, tokenRevision, queryKey])

  if (!ownerUid) {
    return { status: 'ok', friends: [] }
  }
  return entry.key === queryKey ? entry.state : { status: 'loading', friends: [] }
}

/**
 * Lưu mới hoặc cập nhật một người bạn trong `users/{ownerUid}/friends`.
 * Các trường tùy chọn rỗng sẽ được bỏ qua khi tạo mới hoặc xóa bằng `deleteField()` khi cập nhật
 * để không vi phạm quy tắc `isText` / `isQrDataUrl` trong `firestore.rules`.
 *
 * @param firestore - Thực thể Firestore
 * @param ownerUid - Firebase Auth UID của chủ danh bạ
 * @param f - Dữ liệu bạn bè cần lưu
 * @returns Mã `id` của document vừa tạo hoặc cập nhật
 * @throws {Error} Khi `ownerUid` rỗng
 */
export async function saveFriend(
  firestore: Firestore,
  ownerUid: string,
  f: FriendInput,
): Promise<string> {
  const uid = ownerUid.trim()
  if (!uid) {
    throw new Error('Thiếu mã người dùng (ownerUid) khi lưu danh bạ.')
  }

  const name = f.name.trim()
  const bankBin = f.bankBin?.trim()
  const bankShortName = f.bankShortName?.trim()
  const accountNo = f.accountNo?.trim()
  const accountName = f.accountName?.trim()
  const momoQrDataUrl = f.momoQrDataUrl?.trim()

  if (f.id) {
    await updateDoc(doc(firestore, 'users', uid, 'friends', f.id), {
      name,
      bankBin: bankBin || deleteField(),
      bankShortName: bankShortName || deleteField(),
      accountNo: accountNo || deleteField(),
      accountName: accountName || deleteField(),
      momoQrDataUrl: momoQrDataUrl || deleteField(),
      updatedAt: serverTimestamp(),
    })
    return f.id
  }

  const payload: Record<string, unknown> = {
    name,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }
  if (bankBin) payload.bankBin = bankBin
  if (bankShortName) payload.bankShortName = bankShortName
  if (accountNo) payload.accountNo = accountNo
  if (accountName) payload.accountName = accountName
  if (momoQrDataUrl) payload.momoQrDataUrl = momoQrDataUrl

  const createdRef = await addDoc(collection(firestore, 'users', uid, 'friends'), payload)
  return createdRef.id
}

/**
 * Xóa một hồ sơ bạn bè khỏi danh bạ `users/{ownerUid}/friends/{id}`.
 * Không ảnh hưởng đến các chuyến đi đã tạo vì `members` được snapshot trong mỗi `TripDoc`.
 *
 * @param firestore - Thực thể Firestore
 * @param ownerUid - Firebase Auth UID của chủ danh bạ
 * @param id - Mã document bạn bè cần xóa
 * @throws {Error} Khi `ownerUid` rỗng
 */
export async function deleteFriend(
  firestore: Firestore,
  ownerUid: string,
  id: string,
): Promise<void> {
  const uid = ownerUid.trim()
  if (!uid) {
    throw new Error('Thiếu mã người dùng (ownerUid) khi xóa danh bạ.')
  }
  await deleteDoc(doc(firestore, 'users', uid, 'friends', id))
}
