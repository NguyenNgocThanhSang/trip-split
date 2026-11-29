/**
 * Hàm thuần hỗ trợ luồng xác thực người dùng: làm sạch tham số chuyển hướng `?next=`
 * và nhận diện trình duyệt nhúng (WebView) trên mạng xã hội/ứng dụng nhắn tin.
 * Không import React hoặc Firebase.
 */

/** Đường dẫn mặc định sau khi đăng nhập thành công nếu không có `?next=` hợp lệ. */
export const DEFAULT_POST_LOGIN_PATH = '/trips'

/** Mẫu User-Agent của các trình duyệt nhúng chặn Google OAuth 2.0 (`disallowed_useragent`). */
const EMBEDDED_WEBVIEW_PATTERN = /\bZalo\b|FBAN|FBAV|FB_IAB|\bInstagram\b|\bLine\//i

/**
 * Kiểm tra và chuẩn hóa tham số đường dẫn chuyển hướng `?next=` sau khi đăng nhập để chống lỗi Open Redirect.
 * Chỉ chấp nhận đường dẫn nội bộ bắt đầu bằng đúng một dấu `/` (loại bỏ `//`, `/\`, `http(s):`, `javascript:`).
 *
 * @param raw - Giá trị thô lấy từ `URLSearchParams.get('next')`
 * @returns Đường dẫn nội bộ an toàn, hoặc `'/trips'` nếu giá trị không hợp lệ
 * @example
 * sanitizeNextPath('/trips/k3x9p2qm7a?tab=edit') // '/trips/k3x9p2qm7a?tab=edit'
 * @example
 * sanitizeNextPath('//evil.com') // '/trips'
 */
export function sanitizeNextPath(raw: string | null): string {
  if (!raw) {
    return DEFAULT_POST_LOGIN_PATH
  }
  const trimmed = raw.trim()
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return DEFAULT_POST_LOGIN_PATH
  }
  return trimmed
}

/**
 * Phát hiện người dùng đang mở trang bằng trình duyệt nhúng trong Zalo, Messenger, Facebook, Instagram hoặc Line.
 * Các WebView này thường bị Google chặn popup OAuth (`403 disallowed_useragent`) và tách biệt cookie/storage với Safari/Chrome.
 *
 * @param userAgent - Chuỗi `navigator.userAgent` của trình duyệt
 * @returns `true` nếu đang chạy trong WebView nhúng
 * @example
 * isEmbeddedWebView('Mozilla/5.0 ... Zalo iOS/24.02.01') // true
 * @example
 * isEmbeddedWebView('Mozilla/5.0 ... Safari/604.1') // false
 */
export function isEmbeddedWebView(userAgent: string): boolean {
  if (!userAgent) {
    return false
  }
  return EMBEDDED_WEBVIEW_PATTERN.test(userAgent)
}
