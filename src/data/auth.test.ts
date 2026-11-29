/**
 * Kiểm thử các hàm thuần xử lý xác thực trong `src/data/auth.ts`:
 * suy luận `AuthState`, đọc claims `email_verified` kèm fallback khi `getIdTokenResult` reject (B1),
 * ánh xạ mã lỗi Firebase Auth sang tiếng Việt và chờ đồng bộ ghi offline có timeout (B7).
 */
import { describe, expect, it, vi } from 'vitest'
import {
  authStateFor,
  getAuthErrorMessage,
  resolveEmailVerified,
  waitForPendingWritesWithTimeout,
} from './auth'

describe('authStateFor', () => {
  it('trả về signed-out khi chưa có người dùng đăng nhập', () => {
    expect(authStateFor(null, false, 0)).toEqual({ status: 'signed-out' })
    expect(authStateFor(null, true, 3)).toEqual({ status: 'signed-out' })
  })

  it('trả về unverified khi đã đăng nhập nhưng email chưa xác thực', () => {
    const user = { uid: 'u1', email: 'ban@example.com', displayName: 'Bạn' }
    expect(authStateFor(user, false, 2)).toEqual({
      status: 'unverified',
      user,
      tokenRevision: 2,
    })
  })

  it('trả về verified khi đã đăng nhập và email đã xác thực', () => {
    const user = { uid: 'u1', email: 'ban@example.com', displayName: 'Bạn' }
    expect(authStateFor(user, true, 4)).toEqual({
      status: 'verified',
      user,
      tokenRevision: 4,
    })
  })
})

describe('resolveEmailVerified (B1)', () => {
  it('ưu tiên đọc claims.email_verified từ JWT thay vì user.emailVerified để tránh race sau reload()', async () => {
    const staleJwtUser = {
      emailVerified: true,
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: { email_verified: false } }),
    }
    expect(await resolveEmailVerified(staleJwtUser)).toBe(false)

    const freshJwtUser = {
      emailVerified: false,
      getIdTokenResult: vi.fn().mockResolvedValue({ claims: { email_verified: true } }),
    }
    expect(await resolveEmailVerified(freshJwtUser)).toBe(true)
  })

  it('rơi về user.emailVerified khi getIdTokenResult() bị reject do mất mạng lúc token hết hạn', async () => {
    const offlineVerifiedUser = {
      emailVerified: true,
      getIdTokenResult: vi.fn().mockRejectedValue(new Error('auth/network-request-failed')),
    }
    expect(await resolveEmailVerified(offlineVerifiedUser)).toBe(true)

    const offlineUnverifiedUser = {
      emailVerified: false,
      getIdTokenResult: vi.fn().mockRejectedValue(new Error('auth/network-request-failed')),
    }
    expect(await resolveEmailVerified(offlineUnverifiedUser)).toBe(false)
  })
})

describe('getAuthErrorMessage', () => {
  it('dịch đầy đủ các mã lỗi Firebase Auth sang thông báo tiếng Việt rõ ràng', () => {
    expect(getAuthErrorMessage({ code: 'auth/unauthorized-domain' })).toContain('Tên miền')
    expect(getAuthErrorMessage({ code: 'auth/account-exists-with-different-credential' })).toContain(
      'phương thức đăng nhập khác',
    )
    expect(getAuthErrorMessage({ code: 'auth/popup-blocked' })).toContain('popup')
    expect(getAuthErrorMessage({ code: 'auth/popup-closed-by-user' })).toContain('đóng cửa sổ')
    expect(getAuthErrorMessage({ code: 'auth/network-request-failed' })).toContain('kết nối mạng')
    expect(getAuthErrorMessage({ code: 'auth/quota-exceeded' })).toContain('hạn mức')
    expect(getAuthErrorMessage({ code: 'auth/user-disabled' })).toContain('vô hiệu hóa')
    expect(getAuthErrorMessage(new Error('unknown'))).toContain('thất bại')
  })
})

describe('waitForPendingWritesWithTimeout (B7)', () => {
  it('trả về synced khi waitForPendingWrites hoàn tất trước thời hạn', async () => {
    const result = await waitForPendingWritesWithTimeout(
      {} as never,
      500,
      () => Promise.resolve(),
    )
    expect(result).toBe('synced')
  })

  it('trả về timed-out khi quá thời hạn chờ đồng bộ', async () => {
    const never = new Promise<void>(() => {})
    const result = await waitForPendingWritesWithTimeout({} as never, 15, () => never)
    expect(result).toBe('timed-out')
  })
})
