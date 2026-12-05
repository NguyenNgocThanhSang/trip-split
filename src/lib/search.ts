/**
 * Hàm thuần tìm kiếm và lọc danh sách bạn bè/thành viên hỗ trợ gõ tiếng Việt có dấu hoặc không dấu.
 * Hàm thuần — không import React hay Firebase.
 */
import { toAscii } from './vietqr'

/** Tập trường tối thiểu của một người bạn/thành viên phục vụ lọc tìm kiếm trên giao diện. */
export interface SearchableFriend {
  /** Tên hiển thị (bắt buộc). */
  name: string
  /** Tên ngắn ngân hàng (tùy chọn, vd: `"Vietcombank"`). */
  bankShortName?: string
  /** Số tài khoản ngân hàng (tùy chọn). */
  accountNo?: string
  /** Tên chủ tài khoản không dấu viết hoa (tùy chọn). */
  accountName?: string
}

/**
 * Kiểm tra một hồ sơ bạn bè/thành viên có khớp với từ khóa tìm kiếm hay không.
 * Hỗ trợ tìm theo tên hiển thị, tên ngân hàng, số tài khoản, tên chủ tài khoản,
 * không phân biệt hoa/thường và không phân biệt dấu tiếng Việt (kể cả `đ/Đ`).
 *
 * @param item - Hồ sơ bạn bè hoặc thành viên cần kiểm tra
 * @param query - Chuỗi từ khóa người dùng nhập
 * @returns `true` nếu từ khóa rỗng hoặc mọi từ trong từ khóa đều xuất hiện trong thông tin của `item`
 * @example
 * matchesFriendSearch({ name: 'Phụng', bankShortName: 'Techcombank', accountNo: '1903456' }, 'phung') // true
 * matchesFriendSearch({ name: 'Sang', bankShortName: 'Vietcombank', accountNo: '102345' }, 'sang 1023') // true
 */
export function matchesFriendSearch(item: SearchableFriend, query: string): boolean {
  // 1. Bỏ qua khoảng trắng đầu/cuối; chuỗi rỗng khớp tất cả
  const trimmed = query.trim()
  if (!trimmed) {
    return true
  }

  // 2. Gom toàn bộ trường tìm kiếm thành chuỗi nguồn thống nhất
  const rawHaystack = [item.name, item.bankShortName, item.accountNo, item.accountName]
    .filter(Boolean)
    .join(' ')

  // 3. Chuẩn hóa từ khóa về ASCII thường để gõ "phung", "mo", "duc" vẫn khớp "Phụng", "Mơ", "Đức"
  const normalizedQuery = toAscii(trimmed).toLowerCase()

  // 4. Nếu từ khóa chỉ toàn ký tự đặc biệt (sau toAscii bị rỗng), đối chiếu trực tiếp trên chuỗi gốc để không khớp nhầm mọi mục
  if (!normalizedQuery) {
    return rawHaystack.toLowerCase().includes(trimmed.toLowerCase())
  }

  // 5. Tách theo khoảng trắng (toAscii đã gộp nhiều khoảng trắng liên tiếp thành 1) để khớp mọi từ khóa rời nhau
  const tokens = normalizedQuery.split(' ')
  const normalizedHaystack = toAscii(rawHaystack).toLowerCase()
  return tokens.every((token) => normalizedHaystack.includes(token))
}

/**
 * Lọc danh sách bạn bè/thành viên theo từ khóa tìm kiếm, giữ nguyên thứ tự gốc.
 *
 * @param items - Danh sách bạn bè hoặc thành viên nguồn
 * @param query - Chuỗi từ khóa tìm kiếm
 * @returns Mảng mới gồm các phần tử khớp từ khóa theo đúng thứ tự ban đầu
 * @example
 * filterFriendsByQuery([{ name: 'Sang' }, { name: 'Mơ' }], 'mo') // [{ name: 'Mơ' }]
 */
export function filterFriendsByQuery<T extends SearchableFriend>(
  items: readonly T[],
  query: string,
): T[] {
  if (!query.trim()) {
    return [...items]
  }
  return items.filter((item) => matchesFriendSearch(item, query))
}
