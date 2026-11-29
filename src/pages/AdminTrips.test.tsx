// @vitest-environment jsdom
/**
 * Kiểm thử trang danh sách chuyến đi cá nhân (`AdminTrips` tại `/trips`) trên môi trường jsdom:
 * hiển thị email đang đăng nhập, truyền `(uid, tokenRevision)` vào `useTripList`, liên kết đường dẫn mới
 * và luồng đăng xuất an toàn kiểm tra hàng đợi ghi offline qua `waitForPendingWritesWithTimeout` (B7).
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { signOut, useAuth, waitForPendingWritesWithTimeout } from '@/data/auth'
import { useTripList } from '@/data/trips'
import type { Trip } from '@/data/types'
import { AdminTrips } from './AdminTrips'

vi.mock('@/data/firebase', () => ({
  db: {},
}))

vi.mock('@/data/auth', () => ({
  useAuth: vi.fn(),
  signOut: vi.fn(),
  waitForPendingWritesWithTimeout: vi.fn(),
}))

vi.mock('@/data/trips', () => ({
  useTripList: vi.fn(),
  updateTrip: vi.fn(),
}))

const mockUseAuth = vi.mocked(useAuth)
const mockSignOut = vi.mocked(signOut)
const mockWaitForPendingWritesWithTimeout = vi.mocked(waitForPendingWritesWithTimeout)
const mockUseTripList = vi.mocked(useTripList)

const ts = {} as Trip['createdAt']

function makeTrip(id: string, name: string, ownerUid = 'alice-uid'): Trip {
  return {
    id,
    ownerUid,
    name,
    members: [
      { id: 'sang', name: 'Sang', hasStaticQr: false },
      { id: 'chung', name: 'Chung', hasStaticQr: false },
    ],
    memberIds: ['sang', 'chung'],
    allowGuestExpenses: false,
    locked: false,
    createdAt: ts,
    updatedAt: ts,
  }
}

beforeEach(() => {
  mockUseAuth.mockReturnValue({
    status: 'verified',
    user: { uid: 'alice-uid', email: 'alice@example.com', displayName: 'Alice' },
    tokenRevision: 1,
  })
  mockUseTripList.mockReturnValue({
    status: 'ok',
    trips: [makeTrip('t1', 'Đà Lạt 2026')],
  })
  mockWaitForPendingWritesWithTimeout.mockResolvedValue('synced')
  mockSignOut.mockResolvedValue()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('AdminTrips (/trips)', () => {
  it('hiển thị email đang đăng nhập, truyền (uid, tokenRevision) vào useTripList và dùng đường dẫn /trips, /friends', () => {
    render(
      <MemoryRouter>
        <AdminTrips />
      </MemoryRouter>,
    )

    expect(mockUseTripList).toHaveBeenCalledWith('alice-uid', 1)
    expect(screen.getByText('alice@example.com')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /danh bạ/i })).toHaveAttribute('href', '/friends')
    expect(screen.getByRole('link', { name: /tạo chuyến đi mới/i })).toHaveAttribute(
      'href',
      '/trips/new',
    )
    expect(screen.getByRole('link', { name: /đà lạt 2026/i })).toHaveAttribute('href', '/trips/t1')
  })

  it('đăng xuất ngay khi waitForPendingWritesWithTimeout trả về synced', async () => {
    const user = userEvent.setup()
    render(
      <MemoryRouter>
        <AdminTrips />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('button', { name: 'Đăng xuất' }))

    await waitFor(() => {
      expect(mockWaitForPendingWritesWithTimeout).toHaveBeenCalledWith(expect.anything(), 2500)
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()
  })

  it('mở hộp thoại xác nhận nếu chờ đồng bộ quá hạn 2.5s (timed-out) và chỉ đăng xuất khi người dùng đồng ý (B7)', async () => {
    const user = userEvent.setup()
    mockWaitForPendingWritesWithTimeout.mockResolvedValue('timed-out')

    render(
      <MemoryRouter>
        <AdminTrips />
      </MemoryRouter>,
    )

    await user.click(screen.getByRole('button', { name: 'Đăng xuất' }))

    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    expect(mockSignOut).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Ở lại' }))
    expect(mockSignOut).not.toHaveBeenCalled()
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Đăng xuất' }))
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Vẫn đăng xuất' }))

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1)
    })
  })
})
