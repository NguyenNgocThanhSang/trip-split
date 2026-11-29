// @vitest-environment jsdom
/**
 * Kiểm thử màn hình đăng nhập `AdminLogin` (`/login`) trên môi trường jsdom:
 * điều hướng `?next=` an toàn chống Open Redirect, đăng nhập Google,
 * đăng nhập/đăng ký bằng Email + Mật khẩu, Quên mật khẩu,
 * WebView Zalo/Messenger vẫn cho dùng Email/Mật khẩu trong khi ẩn nút Google (§6.2),
 * và màn hình chờ xác thực email đầy đủ (`unverified`: kiểm tra lại, cooldown 60s, tự kiểm tra qua visibilitychange throttle 3s).
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getAuthErrorMessage,
  refreshEmailVerification,
  resendVerificationEmail,
  sendPasswordReset,
  signInWithEmail,
  signInWithGoogle,
  signOut,
  signUpWithEmail,
  useAuth,
} from '@/data/auth'
import { AdminLogin } from './AdminLogin'

vi.mock('@/data/auth', () => ({
  useAuth: vi.fn(),
  signInWithGoogle: vi.fn(),
  signInWithEmail: vi.fn(),
  signUpWithEmail: vi.fn(),
  resendVerificationEmail: vi.fn(),
  sendPasswordReset: vi.fn(),
  refreshEmailVerification: vi.fn(),
  signOut: vi.fn(),
  getAuthErrorMessage: vi.fn(() => 'Đăng nhập thất bại.'),
}))

const mockUseAuth = vi.mocked(useAuth)
const mockSignInWithGoogle = vi.mocked(signInWithGoogle)
const mockSignInWithEmail = vi.mocked(signInWithEmail)
const mockSignUpWithEmail = vi.mocked(signUpWithEmail)
const mockResendVerificationEmail = vi.mocked(resendVerificationEmail)
const mockSendPasswordReset = vi.mocked(sendPasswordReset)
const mockRefreshEmailVerification = vi.mocked(refreshEmailVerification)
const mockSignOut = vi.mocked(signOut)
const mockGetAuthErrorMessage = vi.mocked(getAuthErrorMessage)

const originalUserAgent = navigator.userAgent

function setUserAgent(ua: string) {
  Object.defineProperty(navigator, 'userAgent', {
    configurable: true,
    value: ua,
  })
}

function DestinationMarker() {
  const loc = useLocation()
  return (
    <div data-testid="dest-marker">
      {loc.pathname}
      {loc.search}
    </div>
  )
}

beforeEach(() => {
  setUserAgent(
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36',
  )
  mockSignInWithGoogle.mockResolvedValue()
  mockSignInWithEmail.mockResolvedValue()
  mockSignUpWithEmail.mockResolvedValue({ verificationEmailSent: true })
  mockResendVerificationEmail.mockResolvedValue()
  mockSendPasswordReset.mockResolvedValue()
  mockRefreshEmailVerification.mockResolvedValue(false)
  mockSignOut.mockResolvedValue()
  mockGetAuthErrorMessage.mockReturnValue('Đăng nhập thất bại.')
})

afterEach(() => {
  setUserAgent(originalUserAgent)
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: 'visible',
  })
  vi.restoreAllMocks()
  cleanup()
  vi.clearAllMocks()
})

describe('AdminLogin (/login)', () => {
  it('tự động chuyển hướng tới ?next= hợp lệ và rơi về /trips nếu ?next= không an toàn', () => {
    mockUseAuth.mockReturnValue({
      status: 'verified',
      user: { uid: 'alice-uid', email: 'alice@example.com', displayName: 'Alice' },
      tokenRevision: 1,
    })

    render(
      <MemoryRouter initialEntries={['/login?next=%2Ft%2Ftrip123%3Fpay%3Da.b']}>
        <Routes>
          <Route path="/login" element={<AdminLogin />} />
          <Route path="/t/:tripId" element={<DestinationMarker />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByTestId('dest-marker')).toHaveTextContent('/t/trip123?pay=a.b')

    cleanup()
    render(
      <MemoryRouter initialEntries={['/login?next=//evil.com']}>
        <Routes>
          <Route path="/login" element={<AdminLogin />} />
          <Route path="/trips" element={<DestinationMarker />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getByTestId('dest-marker')).toHaveTextContent('/trips')
  })

  it('đăng nhập bằng Email + Mật khẩu và hiển thị lỗi tiếng Việt khi thất bại', async () => {
    const user = userEvent.setup()
    mockUseAuth.mockReturnValue({ status: 'signed-out' })
    mockGetAuthErrorMessage.mockReturnValueOnce('Email hoặc mật khẩu không đúng.')
    mockSignInWithEmail.mockRejectedValueOnce({ code: 'auth/invalid-credential' })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AdminLogin />
      </MemoryRouter>,
    )

    await user.type(screen.getByLabelText('Email'), 'alice@example.com')
    await user.type(screen.getByLabelText('Mật khẩu'), 'sai-pass')
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }))

    expect(mockSignInWithEmail).toHaveBeenCalledWith('alice@example.com', 'sai-pass')
    expect(await screen.findByText('Email hoặc mật khẩu không đúng.')).toBeInTheDocument()
  })

  it('tab Đăng ký kiểm tra độ dài mật khẩu, khớp mật khẩu xác nhận và gọi signUpWithEmail khi hợp lệ', async () => {
    const user = userEvent.setup()
    mockUseAuth.mockReturnValue({ status: 'signed-out' })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AdminLogin />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('tab', { name: 'Đăng ký' }))
    await user.type(screen.getByLabelText('Email'), 'new@example.com')
    await user.type(screen.getByLabelText('Mật khẩu'), '12345')
    await user.type(screen.getByLabelText('Nhập lại mật khẩu'), '12345')
    await user.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))

    expect(mockSignUpWithEmail).not.toHaveBeenCalled()
    expect(screen.getByText(/ít nhất 6 ký tự/i)).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Mật khẩu'))
    await user.clear(screen.getByLabelText('Nhập lại mật khẩu'))
    await user.type(screen.getByLabelText('Mật khẩu'), 'matkhau123')
    await user.type(screen.getByLabelText('Nhập lại mật khẩu'), 'khacnhau123')
    await user.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))

    expect(mockSignUpWithEmail).not.toHaveBeenCalled()
    expect(screen.getByText(/không khớp/i)).toBeInTheDocument()

    await user.clear(screen.getByLabelText('Nhập lại mật khẩu'))
    await user.type(screen.getByLabelText('Nhập lại mật khẩu'), 'matkhau123')
    await user.click(screen.getByRole('button', { name: 'Tạo tài khoản' }))

    expect(mockSignUpWithEmail).toHaveBeenCalledWith('new@example.com', 'matkhau123')
  })

  it('luồng Quên mật khẩu gửi email khôi phục và hiển thị xác nhận trung tính kèm lưu ý mục Spam', async () => {
    const user = userEvent.setup()
    mockUseAuth.mockReturnValue({ status: 'signed-out' })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AdminLogin />
      </MemoryRouter>,
    )

    await user.type(screen.getByLabelText('Email'), 'bob@example.com')
    await user.click(screen.getByRole('button', { name: 'Quên mật khẩu?' }))

    const resetEmailInput = screen.getByLabelText('Email')
    expect(resetEmailInput).toHaveValue('bob@example.com')

    await user.click(screen.getByRole('button', { name: 'Gửi email đặt lại mật khẩu' }))
    expect(mockSendPasswordReset).toHaveBeenCalledWith('bob@example.com')
    expect(await screen.findByText(/thư rác \(spam\)/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Quay lại đăng nhập' }))
    expect(screen.getByRole('tab', { name: 'Đăng nhập' })).toBeInTheDocument()
  })

  it('hiển thị nút Tiếp tục với Google trên trình duyệt chuẩn khi chưa đăng nhập', async () => {
    const user = userEvent.setup()
    mockUseAuth.mockReturnValue({ status: 'signed-out' })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AdminLogin />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('button', { name: /tiếp tục với google/i }))
    expect(mockSignInWithGoogle).toHaveBeenCalledTimes(1)
  })

  it('trong WebView Zalo/Messenger vẫn cho dùng Email/Mật khẩu và chỉ thay nút Google bằng Copy link (§6.2)', async () => {
    const user = userEvent.setup()
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    setUserAgent(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 Mobile/21E219 Zalo iOS/24.02.01',
    )
    mockUseAuth.mockReturnValue({ status: 'signed-out' })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AdminLogin />
      </MemoryRouter>,
    )

    // Nút Google bị ẩn, thay bằng nút Copy link mở Safari/Chrome
    expect(screen.queryByRole('button', { name: /tiếp tục với google/i })).not.toBeInTheDocument()
    const copyBtn = screen.getByRole('button', { name: /copy link, mở bằng safari\/chrome/i })
    await user.click(copyBtn)
    expect(writeText).toHaveBeenCalledTimes(1)

    // Form Email/Mật khẩu vẫn dùng được bình thường ngay trong WebView
    await user.type(screen.getByLabelText('Email'), 'webview@example.com')
    await user.type(screen.getByLabelText('Mật khẩu'), 'matkhau123')
    await user.click(screen.getByRole('button', { name: 'Đăng nhập' }))
    expect(mockSignInWithEmail).toHaveBeenCalledWith('webview@example.com', 'matkhau123')
  })

  it('màn hình unverified hiển thị đủ kiểm tra xác thực, gửi lại có cooldown 60s, đăng xuất và nhắc Spam (§6.2)', async () => {
    const user = userEvent.setup()
    mockUseAuth.mockReturnValue({
      status: 'unverified',
      user: { uid: 'u1', email: 'unverified@example.com', displayName: null },
      tokenRevision: 1,
    })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AdminLogin />
      </MemoryRouter>,
    )

    expect(screen.getByText(/xác thực email để tiếp tục/i)).toBeInTheDocument()
    expect(screen.getByText(/unverified@example\.com/i)).toBeInTheDocument()
    expect(screen.getByText(/thư rác \(spam\) \/ quảng cáo/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /tôi đã xác thực email/i }))
    expect(mockRefreshEmailVerification).toHaveBeenCalledTimes(1)

    const resendBtn = screen.getByRole('button', { name: /gửi lại email xác thực/i })
    await user.click(resendBtn)
    expect(mockResendVerificationEmail).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('button', { name: /gửi lại sau \(60s\)/i })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: /đăng xuất/i }))
    expect(mockSignOut).toHaveBeenCalledTimes(1)
  })

  it('tự kiểm tra xác thực qua document.visibilitychange trên màn hình unverified và throttle 3 giây (§4.2 #4)', async () => {
    const nowSpy = vi.spyOn(Date, 'now')
    nowSpy.mockReturnValue(10_000)

    mockUseAuth.mockReturnValue({
      status: 'unverified',
      user: { uid: 'u1', email: 'unverified@example.com', displayName: null },
      tokenRevision: 1,
    })

    render(
      <MemoryRouter initialEntries={['/login']}>
        <AdminLogin />
      </MemoryRouter>,
    )

    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    })

    // Lần quay lại đầu tiên -> kích hoạt kiểm tra và chờ promise .finally() nhả cờ đang kiểm tra
    await act(async () => {
      fireEvent(document, new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(mockRefreshEmailVerification).toHaveBeenCalledTimes(1)

    // Trong vòng < 3 giây tiếp theo -> bị throttle, không gọi thêm
    nowSpy.mockReturnValue(12_000)
    await act(async () => {
      fireEvent(document, new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(mockRefreshEmailVerification).toHaveBeenCalledTimes(1)

    // Sau >= 3 giây -> cho phép tự kiểm tra lại
    nowSpy.mockReturnValue(13_500)
    await act(async () => {
      fireEvent(document, new Event('visibilitychange'))
      await Promise.resolve()
    })
    expect(mockRefreshEmailVerification).toHaveBeenCalledTimes(2)
  })
})
