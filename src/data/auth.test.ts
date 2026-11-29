/**
 * Kiểm thử các hàm xử lý xác thực trong `src/data/auth.ts`:
 * suy luận `AuthState`, đọc claims `email_verified` kèm fallback khi `getIdTokenResult` reject (B1),
 * ánh xạ mã lỗi Firebase Auth sang tiếng Việt, chờ đồng bộ ghi offline có timeout (B7),
 * fallback `actionCodeSettings` trên preview URL và luồng Email/Mật khẩu + xác thực email (PR-C).
 */
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
} from 'firebase/auth'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { auth } from './firebase'
import {
  authStateFor,
  getAuthErrorMessage,
  refreshEmailVerification,
  refreshUserEmailVerification,
  resendVerificationEmail,
  resolveEmailVerified,
  sendEmailActionWithFallback,
  sendPasswordReset,
  signInWithEmail,
  signUpWithEmail,
  waitForPendingWritesWithTimeout,
} from './auth'

vi.mock('./firebase', () => ({
  auth: {
    currentUser: null,
  },
}))

vi.mock('firebase/auth', () => ({
  GoogleAuthProvider: vi.fn(),
  onIdTokenChanged: vi.fn(),
  signInWithPopup: vi.fn(),
  signOut: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  sendEmailVerification: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
}))

const mockSignInWithEmailAndPassword = vi.mocked(signInWithEmailAndPassword)
const mockCreateUserWithEmailAndPassword = vi.mocked(createUserWithEmailAndPassword)
const mockSendEmailVerification = vi.mocked(sendEmailVerification)
const mockSendPasswordResetEmail = vi.mocked(sendPasswordResetEmail)

beforeEach(() => {
  vi.clearAllMocks()
  ;(auth as { currentUser: unknown }).currentUser = null
})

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
  it('dịch đầy đủ các mã lỗi Firebase Auth (Google + Email/Password) sang tiếng Việt rõ ràng', () => {
    expect(getAuthErrorMessage({ code: 'auth/invalid-credential' })).toContain('Email hoặc mật khẩu')
    expect(getAuthErrorMessage({ code: 'auth/wrong-password' })).toContain('Email hoặc mật khẩu')
    expect(getAuthErrorMessage({ code: 'auth/user-not-found' })).toContain('Email hoặc mật khẩu')
    expect(getAuthErrorMessage({ code: 'auth/email-already-in-use' })).toContain('đã được đăng ký')
    expect(getAuthErrorMessage({ code: 'auth/weak-password' })).toContain('ít nhất 6 ký tự')
    expect(getAuthErrorMessage({ code: 'auth/invalid-email' })).toContain('không đúng định dạng')
    expect(getAuthErrorMessage({ code: 'auth/too-many-requests' })).toContain('hạn mức')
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

describe('sendEmailActionWithFallback (PR-C §4.3)', () => {
  it('truyền actionCodeSettings với continueUrl khi gửi thành công ngay lần đầu', async () => {
    const sendFn = vi.fn().mockResolvedValue(undefined)
    await sendEmailActionWithFallback(sendFn, 'https://trip-split.example/login')

    expect(sendFn).toHaveBeenCalledTimes(1)
    expect(sendFn).toHaveBeenCalledWith({ url: 'https://trip-split.example/login' })
  })

  it('tự động gọi lại không kèm actionCodeSettings khi gặp auth/unauthorized-continue-uri (PR preview)', async () => {
    const sendFn = vi
      .fn()
      .mockRejectedValueOnce({ code: 'auth/unauthorized-continue-uri' })
      .mockResolvedValueOnce(undefined)

    await sendEmailActionWithFallback(sendFn, 'https://preview-123.workers.dev/login')

    expect(sendFn).toHaveBeenCalledTimes(2)
    expect(sendFn).toHaveBeenNthCalledWith(1, { url: 'https://preview-123.workers.dev/login' })
    expect(sendFn).toHaveBeenNthCalledWith(2, undefined)
  })

  it('ném lại các lỗi khác (vd: auth/quota-exceeded) mà không thử lại không actionCodeSettings', async () => {
    const quotaError = { code: 'auth/quota-exceeded' }
    const sendFn = vi.fn().mockRejectedValueOnce(quotaError)

    await expect(
      sendEmailActionWithFallback(sendFn, 'https://trip-split.example/login'),
    ).rejects.toEqual(quotaError)
    expect(sendFn).toHaveBeenCalledTimes(1)
  })

  it('gọi trực tiếp không truyền actionCodeSettings nếu continueUrl bị bỏ trống', async () => {
    const sendFn = vi.fn().mockResolvedValue(undefined)
    await sendEmailActionWithFallback(sendFn)

    expect(sendFn).toHaveBeenCalledTimes(1)
    expect(sendFn).toHaveBeenCalledWith(undefined)
  })
})

describe('refreshUserEmailVerification (PR-C §4.2)', () => {
  it('trả về false ngay khi không có người dùng hiện tại', async () => {
    expect(await refreshUserEmailVerification(null)).toBe(false)
  })

  it('gọi reload() rồi trả false và không ép getIdToken(true) khi email vẫn chưa xác thực', async () => {
    const user = {
      emailVerified: false,
      reload: vi.fn().mockResolvedValue(undefined),
      getIdToken: vi.fn().mockResolvedValue('jwt'),
    }

    expect(await refreshUserEmailVerification(user)).toBe(false)
    expect(user.reload).toHaveBeenCalledTimes(1)
    expect(user.getIdToken).not.toHaveBeenCalled()
  })

  it('gọi reload() trước rồi ép getIdToken(true) khi emailVerified đã thành true', async () => {
    const order: string[] = []
    const user = {
      emailVerified: false,
      reload: vi.fn().mockImplementation(async () => {
        order.push('reload')
        user.emailVerified = true
      }),
      getIdToken: vi.fn().mockImplementation(async (forceRefresh?: boolean) => {
        order.push(`getIdToken:${String(forceRefresh)}`)
        return 'fresh-jwt'
      }),
    }

    expect(await refreshUserEmailVerification(user)).toBe(true)
    expect(order).toEqual(['reload', 'getIdToken:true'])
  })
})

describe('Email/Password auth wrappers (PR-C)', () => {
  it('signInWithEmail cắt khoảng trắng đầu cuối email rồi gọi signInWithEmailAndPassword', async () => {
    mockSignInWithEmailAndPassword.mockResolvedValueOnce({} as never)

    await signInWithEmail('  alice@example.com  ', 'matkhau123')

    expect(mockSignInWithEmailAndPassword).toHaveBeenCalledWith(
      auth,
      'alice@example.com',
      'matkhau123',
    )
  })

  it('signUpWithEmail tạo tài khoản và gửi email xác thực thành công', async () => {
    const createdUser = { uid: 'u-new' }
    mockCreateUserWithEmailAndPassword.mockResolvedValueOnce({ user: createdUser } as never)
    mockSendEmailVerification.mockResolvedValueOnce(undefined)

    const result = await signUpWithEmail('  new@example.com ', 'matkhau123')

    expect(mockCreateUserWithEmailAndPassword).toHaveBeenCalledWith(
      auth,
      'new@example.com',
      'matkhau123',
    )
    expect(mockSendEmailVerification).toHaveBeenCalledWith(createdUser, undefined)
    expect(result).toEqual({ verificationEmailSent: true })
  })

  it('signUpWithEmail vẫn trả về verificationEmailSent=false nếu bước gửi mail lỗi sau khi tạo user thành công', async () => {
    const createdUser = { uid: 'u-new' }
    mockCreateUserWithEmailAndPassword.mockResolvedValueOnce({ user: createdUser } as never)
    mockSendEmailVerification.mockRejectedValueOnce({ code: 'auth/quota-exceeded' })

    const result = await signUpWithEmail('new@example.com', 'matkhau123')

    expect(result.verificationEmailSent).toBe(false)
    expect(result.verificationErrorMessage).toContain('hạn mức')
  })

  it('sendPasswordReset cắt khoảng trắng email và fallback nếu gặp auth/unauthorized-continue-uri', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://preview.workers.dev' } })
    try {
      mockSendPasswordResetEmail
        .mockRejectedValueOnce({ code: 'auth/unauthorized-continue-uri' })
        .mockResolvedValueOnce(undefined)

      await sendPasswordReset('  bob@example.com ')

      expect(mockSendPasswordResetEmail).toHaveBeenNthCalledWith(
        1,
        auth,
        'bob@example.com',
        { url: 'https://preview.workers.dev/login' },
      )
      expect(mockSendPasswordResetEmail).toHaveBeenNthCalledWith(
        2,
        auth,
        'bob@example.com',
        undefined,
      )
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('resendVerificationEmail bỏ qua khi chưa đăng nhập và gửi lại cho currentUser khi đã đăng nhập', async () => {
    await resendVerificationEmail()
    expect(mockSendEmailVerification).not.toHaveBeenCalled()

    const currentUser = { uid: 'u1' }
    ;(auth as { currentUser: unknown }).currentUser = currentUser
    mockSendEmailVerification.mockResolvedValueOnce(undefined)

    await resendVerificationEmail()
    expect(mockSendEmailVerification).toHaveBeenCalledWith(currentUser, undefined)
  })

  it('refreshEmailVerification gọi reload và getIdToken(true) trên auth.currentUser', async () => {
    const currentUser = {
      emailVerified: false,
      reload: vi.fn().mockImplementation(async () => {
        currentUser.emailVerified = true
      }),
      getIdToken: vi.fn().mockResolvedValue('jwt'),
    }
    ;(auth as { currentUser: unknown }).currentUser = currentUser

    expect(await refreshEmailVerification()).toBe(true)
    expect(currentUser.reload).toHaveBeenCalledTimes(1)
    expect(currentUser.getIdToken).toHaveBeenCalledWith(true)
  })
})
