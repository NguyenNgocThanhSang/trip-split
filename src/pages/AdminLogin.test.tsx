// @vitest-environment jsdom
/**
 * Kiểm thử màn hình đăng nhập `AdminLogin` (`/login`) trên môi trường jsdom:
 * điều hướng `?next=` an toàn chống Open Redirect, hiển thị thẻ `unverified` kèm nút Đăng xuất (B3),
 * đăng nhập Google trên trình duyệt chuẩn và cảnh báo WebView Zalo/Messenger kèm nút Copy link (B6).
 */
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signInWithGoogle, signOut, useAuth } from '@/data/auth'
import { AdminLogin } from './AdminLogin'

vi.mock('@/data/auth', () => ({
  useAuth: vi.fn(),
  signInWithGoogle: vi.fn(),
  signOut: vi.fn(),
  getAuthErrorMessage: vi.fn(() => 'Đăng nhập thất bại.'),
}))

const mockUseAuth = vi.mocked(useAuth)
const mockSignInWithGoogle = vi.mocked(signInWithGoogle)
const mockSignOut = vi.mocked(signOut)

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
  mockSignOut.mockResolvedValue()
})

afterEach(() => {
  setUserAgent(originalUserAgent)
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

  it('hiển thị thẻ cảnh báo chưa xác thực email kèm nút Đăng xuất khi trạng thái là unverified (B3)', async () => {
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

    expect(screen.getByText(/tài khoản này chưa xác thực email/i)).toBeInTheDocument()
    expect(screen.getByText(/unverified@example\.com/i)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /đăng xuất/i }))
    expect(mockSignOut).toHaveBeenCalledTimes(1)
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

  it('ẩn nút Google và hiện hướng dẫn + nút Copy link khi mở trong WebView Zalo/Messenger (B6)', async () => {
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

    expect(screen.queryByRole('button', { name: /google/i })).not.toBeInTheDocument()
    const copyBtn = screen.getByRole('button', { name: /copy link, mở bằng safari\/chrome/i })
    await user.click(copyBtn)
    expect(writeText).toHaveBeenCalledTimes(1)
  })
})
