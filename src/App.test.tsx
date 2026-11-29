// @vitest-environment jsdom
/**
 * Kiểm thử hệ thống định tuyến `AppRoutes` (`LegacyAdminRedirect` cho `/admin/*` giữ nguyên query string)
 * và cơ chế bảo vệ route của `AdminGuard` khi chưa đăng nhập hoặc chưa xác thực email.
 */
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAuth } from '@/data/auth'
import { AppRoutes } from './App'

vi.mock('@/data/firebase', () => ({
  db: {},
  auth: {},
}))

vi.mock('@/data/auth', () => ({
  useAuth: vi.fn(),
  signInWithGoogle: vi.fn(),
  signOut: vi.fn(),
  getAuthErrorMessage: vi.fn(() => 'Lỗi đăng nhập'),
  waitForPendingWritesWithTimeout: vi.fn().mockResolvedValue('synced'),
}))

vi.mock('@/data/trips', () => ({
  useTrip: vi.fn(() => ({ status: 'not-found' })),
  useTripList: vi.fn(() => ({ status: 'ok', trips: [] })),
  createTrip: vi.fn(),
  updateTrip: vi.fn(),
  deleteTripCascade: vi.fn(),
}))

vi.mock('@/data/friends', () => ({
  useFriends: vi.fn(() => ({ status: 'ok', friends: [] })),
  saveFriend: vi.fn(),
  deleteFriend: vi.fn(),
}))

vi.mock('@/data/expenses', () => ({
  useExpenses: vi.fn(() => ({ status: 'ok', expenses: [] })),
  addExpense: vi.fn(),
  updateExpense: vi.fn(),
  deleteExpense: vi.fn(),
}))

vi.mock('@/data/payments', () => ({
  usePayments: vi.fn(() => ({ status: 'ok', payments: [] })),
  addPayment: vi.fn(),
  deletePayment: vi.fn(),
  hasPendingWrites: vi.fn(() => false),
}))

const mockUseAuth = vi.mocked(useAuth)

/** Hiển thị đường dẫn hiện tại (pathname + search) để kiểm chứng redirect giữ nguyên tham số. */
function LocationProbe() {
  const loc = useLocation()
  return (
    <div data-testid="location-probe">
      {loc.pathname}
      {loc.search}
    </div>
  )
}

beforeEach(() => {
  mockUseAuth.mockReturnValue({
    status: 'verified',
    user: { uid: 'alice-uid', email: 'alice@example.com', displayName: 'Alice' },
    tokenRevision: 1,
  })
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('AppRoutes & LegacyAdminRedirect (B4, B5)', () => {
  it('chuyển hướng /admin về /login và /admin/* sang đường dẫn mới giữ nguyên query string', () => {
    const cases: Array<[string, string, 'signed-out' | 'verified']> = [
      ['/admin', '/login', 'signed-out'],
      ['/admin/trips?foo=1', '/trips?foo=1', 'verified'],
      ['/admin/trips/abc1234567?tab=edit', '/trips/abc1234567?tab=edit', 'verified'],
      ['/admin/friends', '/friends', 'verified'],
    ]

    for (const [initial, expected, authMode] of cases) {
      if (authMode === 'signed-out') {
        mockUseAuth.mockReturnValue({ status: 'signed-out' })
      } else {
        mockUseAuth.mockReturnValue({
          status: 'verified',
          user: { uid: 'alice-uid', email: 'alice@example.com', displayName: 'Alice' },
          tokenRevision: 1,
        })
      }
      render(
        <MemoryRouter initialEntries={[initial]}>
          <AppRoutes />
          <LocationProbe />
        </MemoryRouter>,
      )
      expect(screen.getByTestId('location-probe')).toHaveTextContent(expected)
      cleanup()
    }
  })

  it('AdminGuard chuyển hướng sang /login?next=... khi chưa đăng nhập hoặc chưa xác thực email', () => {
    for (const authState of [
      { status: 'signed-out' as const },
      {
        status: 'unverified' as const,
        user: { uid: 'u1', email: 'u1@example.com', displayName: null },
        tokenRevision: 1,
      },
    ]) {
      mockUseAuth.mockReturnValue(authState)
      render(
        <MemoryRouter initialEntries={['/trips/abc1234567?x=1']}>
          <AppRoutes />
          <LocationProbe />
        </MemoryRouter>,
      )
      expect(screen.getByTestId('location-probe')).toHaveTextContent(
        '/login?next=%2Ftrips%2Fabc1234567%3Fx%3D1',
      )
      cleanup()
    }
  })
})
