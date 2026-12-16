/**
 * Các hàm thuần định dạng và phân tích tiền tệ Việt Nam Đồng (VND).
 * Hàm thuần — không import React hay Firebase.
 */
import type { VND } from './types'

/** Giới hạn số tiền tối đa hợp lệ cho một khoản chi hoặc thanh toán (1 tỷ VND). */
export const MAX_VND: VND = 1_000_000_000

/**
 * Định dạng số nguyên VND thành chuỗi hiển thị chuẩn Việt Nam (`190.000đ`).
 * Dùng regex chèn dấu `.` thay vì `Intl.NumberFormat` để đảm bảo hiển thị đồng nhất trên mọi thiết bị.
 * Trả về `"—"` nếu đầu vào không hữu hạn (`NaN`, `Infinity`) để tránh che giấu lỗi tính toán thành `"0đ"`.
 *
 * @param n - Số tiền nguyên (VND)
 * @returns Chuỗi tiền đã định dạng, ví dụ `"190.000đ"`, `"-50.000đ"`, hoặc `"—"` nếu `n` không hữu hạn
 * @example
 * formatVND(190000) // "190.000đ"
 */
export function formatVND(n: VND): string {
  // Chặn NaN/Infinity sớm vì `Math.round(NaN) || 0` sẽ biến lỗi tính toán thành "0đ" (trông như đã hết nợ)
  if (!Number.isFinite(n)) return '—'
  // Làm tròn phòng vệ và chuẩn hóa -0 về 0 để không bao giờ hiển thị "-0đ"
  const rounded = Math.round(n) || 0
  const sign = rounded < 0 ? '-' : ''
  const formatted = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${sign}${formatted}đ`
}

/**
 * Định dạng số dư VND kèm dấu `+` cho số dương, `-` cho số âm, `0đ` khi cân bằng và `"—"` nếu không hữu hạn.
 *
 * @param n - Số dư nguyên (VND)
 * @returns Chuỗi tiền có dấu ở đầu nếu khác 0, hoặc `"—"` nếu `n` không hữu hạn
 * @example
 * formatSignedVND(826250) // "+826.250đ"
 */
export function formatSignedVND(n: VND): string {
  // Không để lỗi tính toán bị hiển thị nhầm thành "0đ" (đã cân bằng)
  if (!Number.isFinite(n)) return '—'
  const rounded = Math.round(n) || 0
  if (rounded > 0) return `+${formatVND(rounded)}`
  return formatVND(rounded)
}

/**
 * Phân tích một số hạng tiền không âm, chưa áp dụng giới hạn MAX_VND.
 * Hậu tố đơn vị tiền được bỏ riêng cho từng số hạng trước khi thử các định dạng.
 */
function parseSingleVNDTerm(rawTerm: string): number | null {
  const trimmedTerm = rawTerm.trim()
  const hasCurrencySuffix = /(?:vnđ|vnd|đ|d)$/i.test(trimmedTerm)
  const s = trimmedTerm.replace(/\s*(?:vnđ|vnd|đ|d)$/i, '').trim()
  if (!s) return null

  let value: number | null = null
  let match: RegExpMatchArray | null

  // Thử khớp mẫu ghép cụ thể trước mẫu tổng quát (DESIGN.md §8.1).
  if ((match = s.match(/^(\d+)\s*(?:tr|triệu|trieu|m)\s*(\d+)\s*k$/))) {
    value = Number(match[1]) * 1_000_000 + Number(match[2]) * 1_000
  } else if ((match = s.match(/^(\d+)\s*(?:tr|triệu|trieu|m)\s*(\d+)$/))) {
    value = Math.round(Number(match[1]) * 1_000_000 + Number(`0.${match[2]}`) * 1_000_000)
  } else if ((match = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:tr|triệu|trieu|m)$/))) {
    value = Math.round(Number(match[1].replace(',', '.')) * 1_000_000)
  } else if ((match = s.match(/^(\d+)\s*k\s*(\d+)$/))) {
    value = Math.round(Number(match[1]) * 1_000 + Number(`0.${match[2]}`) * 1_000)
  } else if ((match = s.match(/^(\d+(?:[.,]\d+)?)\s*k$/))) {
    value = Math.round(Number(match[1].replace(',', '.')) * 1_000)
  } else if (/^\d+$/.test(s)) {
    // Số trần ngắn được tính theo nghìn để khớp thói quen nhập tiền; hậu tố tiền tường minh giữ nguyên VND.
    const amount = Number(s)
    value = !hasCurrencySuffix && s.length <= 3 ? amount * 1_000 : amount
  } else if (/^\d{1,3}(?:(?:\.\d{3})+|(?:,\d{3})+|(?: \d{3})+)$/.test(s)) {
    value = Number(s.replace(/[., ]/g, ''))
  }

  return value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null
}

/**
 * Phân tích biểu thức tiền có viết tắt tiếng Việt và phép cộng/trừ theo thứ tự từ trái sang phải.
 *
 * @param input - Chuỗi người dùng nhập, có thể gồm nhiều số hạng nối bằng `+` hoặc `-`
 * @param opts - Tùy chọn phân tích; `allowZero: true` cho phép tổng bằng 0
 * @returns Số nguyên VND trong `[allowZero ? 0 : 1, MAX_VND]`, hoặc `null` nếu sai định dạng hay vượt biên
 * @example
 * parseVND('80.000đ + 15k') // 95000
 */
export function parseVND(input: string, opts?: { allowZero?: boolean }): VND | null {
  // 1. Chuẩn hóa Unicode, dấu trừ và khoảng trắng để xử lý cả nội dung dán từ thiết bị khác.
  const s = input
    .normalize('NFC')
    .replace(/[\u2212\u2013]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
  if (!s || s.startsWith('-')) return null

  // 2. Quét tuần tự các số hạng; không dùng eval nên chỉ chấp nhận toán tử + và -.
  let index = s.startsWith('+') ? 1 : 0
  let termStart = index
  let operation: '+' | '-' = '+'
  let total: number | null = null

  while (index <= s.length) {
    const atEnd = index === s.length
    const current = s[index]
    if (atEnd || current === '+' || current === '-') {
      const term = parseSingleVNDTerm(s.slice(termStart, index))
      if (term === null) return null

      if (total === null) {
        total = term
      } else {
        total = operation === '+' ? total + term : total - term
        // 3. Kiểm tra sau từng phép tính để không cho phép tràn số an toàn.
        if (!Number.isSafeInteger(total)) return null
      }

      if (atEnd) break
      operation = current === '-' ? '-' : '+'
      index += 1
      if (index === s.length) return null
      termStart = index
    } else {
      index += 1
    }
  }

  // 4. Áp dụng biên nghiệp vụ lên tổng cuối cùng.
  const min = opts?.allowZero ? 0 : 1
  if (total === null || total < min || total > MAX_VND) return null
  return total
}

/**
 * Kiểm tra biểu thức đang dở ở toán tử cuối nhưng phần đứng trước vẫn hợp lệ.
 *
 * @param input - Chuỗi hiện có trong ô nhập tiền
 * @returns `true` nếu có thể tiếp tục nhập một số hạng sau toán tử cuối
 * @example
 * isIncompleteMoneyExpression('45k + ') // true
 */
export function isIncompleteMoneyExpression(input: string): boolean {
  const s = input.trim().replace(/[\u2212\u2013]/g, '-')
  if (!s.endsWith('+') && !s.endsWith('-')) return false
  const prefix = s.slice(0, -1).trimEnd()
  return parseVND(prefix, { allowZero: true }) !== null
}
