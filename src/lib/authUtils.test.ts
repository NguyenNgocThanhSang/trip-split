/**
 * Bộ kiểm thử đơn vị cho các hàm thuần hỗ trợ xác thực trong `src/lib/authUtils.ts`:
 * chống Open Redirect qua tham số `?next=` và nhận diện trình duyệt nhúng (WebView) Zalo/Messenger.
 */
import { describe, expect, it } from 'vitest'
import { isEmbeddedWebView, sanitizeNextPath } from './authUtils'

describe('sanitizeNextPath', () => {
  it('chấp nhận đường dẫn nội bộ hợp lệ bắt đầu bằng một dấu gạch chéo', () => {
    expect(sanitizeNextPath('/trips')).toBe('/trips')
    expect(sanitizeNextPath('/trips/k3x9p2qm7a')).toBe('/trips/k3x9p2qm7a')
    expect(sanitizeNextPath('/t/k3x9p2qm7a?pay=chung.sang')).toBe('/t/k3x9p2qm7a?pay=chung.sang')
  })

  it('trả về /trips khi giá trị rỗng, thiếu gạch chéo đầu hoặc chứa đường dẫn ngoài (chống Open Redirect)', () => {
    expect(sanitizeNextPath(null)).toBe('/trips')
    expect(sanitizeNextPath('')).toBe('/trips')
    expect(sanitizeNextPath('   ')).toBe('/trips')
    expect(sanitizeNextPath('//evil.com')).toBe('/trips')
    expect(sanitizeNextPath('/\\evil.com')).toBe('/trips')
    expect(sanitizeNextPath('https://evil.com/trips')).toBe('/trips')
    expect(sanitizeNextPath('javascript:alert(1)')).toBe('/trips')
    expect(sanitizeNextPath('trips/abc')).toBe('/trips')
  })
})

describe('isEmbeddedWebView', () => {
  it('nhận diện đúng các trình duyệt nhúng phổ biến chặn Google OAuth (Zalo, Messenger, Facebook, Instagram, Line)', () => {
    const zaloIos =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21E219 Zalo iOS/24.02.01'
    const zaloAndroid =
      'Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36 Zalo/24.02.01'
    const messenger =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/21A329 [FBAN/MessengerForiOS;FBAV/440.0.0]'
    const facebook =
      'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/439.0]'
    const instagram =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 Instagram 312.0.0.22.114'
    const line =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1 Line/13.20.0'

    expect(isEmbeddedWebView(zaloIos)).toBe(true)
    expect(isEmbeddedWebView(zaloAndroid)).toBe(true)
    expect(isEmbeddedWebView(messenger)).toBe(true)
    expect(isEmbeddedWebView(facebook)).toBe(true)
    expect(isEmbeddedWebView(instagram)).toBe(true)
    expect(isEmbeddedWebView(line)).toBe(true)
  })

  it('trả về false cho trình duyệt chuẩn (Safari iOS, Chrome Android/Desktop)', () => {
    const safariIos =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1'
    const chromeAndroid =
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36'
    const chromeDesktop =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36'

    expect(isEmbeddedWebView('')).toBe(false)
    expect(isEmbeddedWebView(safariIos)).toBe(false)
    expect(isEmbeddedWebView(chromeAndroid)).toBe(false)
    expect(isEmbeddedWebView(chromeDesktop)).toBe(false)
  })
})
